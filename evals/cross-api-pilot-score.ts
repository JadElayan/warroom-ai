import { readFileSync, writeFileSync } from "node:fs";
import * as z from "zod/v4";
import { assessReviewedEvidence, type EvidenceClaim } from "./cross-api-evidence.ts";

const datasetName = process.argv[4] ?? "cross-api-pilot.json";
if (!/^[\w.-]+\.json$/.test(datasetName)) throw Error("Invalid dataset selection");
const source = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        revision: z.string(),
        expected: z.object({
          link: z.boolean(),
          outcome: z.enum(["none", "inconclusive"]),
          providerType: z.boolean(),
          typeDeclaration: z.string(),
          symbol: z.string(),
          typeEvidence: z.string(),
          providerEvidence: z.string(),
          method: z.string(),
          route: z.string(),
          providerField: z.string(),
          providerFields: z.array(z.string()).optional(),
        }),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL(`./${datasetName}`, import.meta.url), "utf8")) as unknown);
const ref = z.object({
  role: z.string(),
  evidenceFile: z.string(),
  method: z.string().optional(),
  route: z.string().optional(),
  fields: z.array(z.string()).optional(),
  identity: z
    .object({
      resolution: z.string(),
      declaration: z.string().optional(),
      symbol: z.string().optional(),
      revision: z.string().optional(),
    })
    .optional(),
});
const detail = z.object({
  consumerTypes: z.array(ref),
  consumerApis: z.array(ref),
  providerApis: z.array(ref),
  providerTypes: z.array(ref),
});
const rowSchema = z.object({
  id: z.string(),
  consumerValid: z.boolean(),
  providerValid: z.boolean(),
  predictedLink: z.boolean(),
  supportedLink: z.boolean(),
  allLinks: z.number(),
  outcome: z.enum(["none", "inconclusive"]).nullable(),
  scopeDetail: detail.nullable(),
  pipelineError: z.string().nullable(),
  metadataCorrect: z.boolean().optional(),
  definiteClaims: z.number().int().nonnegative().optional(),
});
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error("Use node evals/cross-api-pilot-score.ts RESULTS NEW_SCORE_FILE");
const rows = readFileSync(input, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => rowSchema.parse(JSON.parse(line) as unknown));
if (rows.length !== source.cases.length || new Set(rows.map((r) => r.id)).size !== rows.length)
  throw Error("Expected exactly one result per case");
writeFileSync(output, "", { flag: "wx" });
const totals = {
  cases: 0,
  expectedLinks: 0,
  relationshipTP: 0,
  relationshipFP: 0,
  relationshipFN: 0,
  relationshipTN: 0,
  relationshipUnavailable: 0,
  scopeCorrect: 0,
  providerEvidenceCorrect: 0,
  consumerEvidenceCorrect: 0,
  mappingEvidenceCorrect: 0,
  mappingEvidenceExpected: 0,
  metadataCorrect: 0,
  outcomeCorrect: 0,
  outcomeUnavailable: 0,
  strictCorrect: 0,
  definiteClaims: 0,
};
for (const item of source.cases) {
  const row = rows.find((candidate) => candidate.id === item.id);
  if (!row) throw Error("Missing case");
  const e = item.expected,
    d = row.scopeDetail;
  const matchType = (r: z.infer<typeof ref>) =>
    r.role === "uses" &&
    r.identity?.resolution === "resolved" &&
    r.identity.declaration === e.typeDeclaration &&
    r.identity.symbol === e.symbol &&
    r.identity.revision === item.revision;
  const matchApi = (r: z.infer<typeof ref>) =>
    r.role === "provider" && r.method?.toUpperCase() === e.method && r.route === e.route;
  const use = d?.consumerTypes.find(matchType),
    api = d?.providerApis.find(matchApi),
    mixed = d?.providerTypes.find(matchType);
  const scope =
    !!d &&
    !!use &&
    d.consumerTypes.length === 1 &&
    d.consumerApis.length === 0 &&
    !!api &&
    d.providerApis.length === 1 &&
    d.providerTypes.length === (e.providerType ? 1 : 0) &&
    (!e.providerType || !!mixed);
  const claims: EvidenceClaim[] = [
    ...(use ? [{ role: "consumer" as const, path: use.evidenceFile }] : []),
    ...(api ? [{ role: "provider" as const, path: api.evidenceFile }] : []),
    ...(e.providerType && mixed ? [{ role: "consumer" as const, path: mixed.evidenceFile }] : []),
  ];
  const evidence =
    !!use &&
    !!api &&
    (!e.providerType || !!mixed) &&
    (e.providerFields?.length === 0 || api.fields?.includes(e.providerField) === true) &&
    assessReviewedEvidence(claims, { provider: [e.providerEvidence], consumer: [e.typeEvidence], mapping: [] }).every(
      (claim) => claim.supported,
    );
  const available = row.consumerValid && row.providerValid;
  const relationshipCorrect = available && (e.link ? row.supportedLink && row.allLinks === 1 : !row.predictedLink);
  const correctOutcome = row.outcome !== null && row.outcome === e.outcome;
  const strict =
    relationshipCorrect &&
    scope &&
    evidence &&
    (row.metadataCorrect ?? true) &&
    correctOutcome &&
    (row.definiteClaims ?? 0) === 0;
  totals.cases++;
  if (e.link) totals.expectedLinks++;
  totals.definiteClaims += row.definiteClaims ?? 0;
  if (!available) totals.relationshipUnavailable++;
  else if (e.link && row.supportedLink && row.allLinks === 1) totals.relationshipTP++;
  else if (e.link) {
    totals.relationshipFN++;
    if (row.predictedLink) totals.relationshipFP++;
  } else if (row.predictedLink) totals.relationshipFP++;
  else totals.relationshipTN++;
  if (scope) totals.scopeCorrect++;
  if (api?.evidenceFile === e.providerEvidence) totals.providerEvidenceCorrect++;
  if (use?.evidenceFile === e.typeEvidence && (!e.providerType || mixed?.evidenceFile === e.typeEvidence))
    totals.consumerEvidenceCorrect++;
  if (e.link) {
    totals.mappingEvidenceExpected++;
    if (row.supportedLink && row.allLinks === 1) totals.mappingEvidenceCorrect++;
  }
  if (row.metadataCorrect ?? true) totals.metadataCorrect++;
  if (correctOutcome) totals.outcomeCorrect++;
  if (row.outcome === null) totals.outcomeUnavailable++;
  if (strict) totals.strictCorrect++;
  writeFileSync(
    output,
    JSON.stringify({
      id: item.id,
      relationshipCorrect,
      scope,
      evidence,
      outcome: row.outcome,
      correctOutcome,
      strict,
      originalScope: undefined,
    }) + "\n",
    { flag: "a" },
  );
}
console.log(JSON.stringify(totals));
