import { readFileSync, writeFileSync } from "node:fs";
import * as z from "zod/v4";

const expectedSchema = z.object({
  link: z.boolean(),
  providerType: z.boolean(),
  typeDeclaration: z.string(),
  symbol: z.string(),
  typeEvidence: z.string(),
  providerEvidence: z.string(),
  service: z.string(),
  method: z.string(),
  route: z.string(),
  status: z.number(),
  response: z.string(),
  property: z.string(),
  relation: z.string(),
  linkEvidence: z.string(),
});
const cases = z
  .object({ cases: z.array(z.object({ id: z.string(), revision: z.string(), expected: expectedSchema })) })
  .parse(JSON.parse(readFileSync(new URL("./cross-api-final-frozen.json", import.meta.url), "utf8")) as unknown).cases;
const link = z.object({
  method: z.string(),
  route: z.string(),
  service: z.string(),
  responseStatus: z.number(),
  revision: z.string(),
  evidenceFile: z.string(),
  complete: z.boolean(),
  mappings: z.array(z.object({ response: z.string(), property: z.string(), relation: z.string() })),
});
const ref = z.object({
  role: z.string(),
  evidenceFile: z.string(),
  method: z.string().optional(),
  route: z.string().optional(),
  identity: z
    .object({
      resolution: z.string(),
      declaration: z.string().optional(),
      symbol: z.string().optional(),
      revision: z.string().optional(),
    })
    .optional(),
  mode: z.string().optional(),
  properties: z.array(z.string()).optional(),
  complete: z.boolean().optional(),
  responseLinks: z.array(link).optional(),
});
const rowSchema = z.object({
  id: z.string(),
  strictCorrect: z.boolean(),
  scopeDetail: z
    .object({
      consumerTypes: z.array(ref),
      consumerApis: z.array(ref),
      providerApis: z.array(ref),
      providerTypes: z.array(ref),
    })
    .nullable(),
});
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error("Use node evals/cross-api-final-attribution.ts RESULTS NEW_ATTRIBUTION");
const rows = readFileSync(input, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => rowSchema.parse(JSON.parse(line) as unknown));
if (rows.length !== cases.length || new Set(rows.map((r) => r.id)).size !== rows.length)
  throw Error("Incomplete results");
writeFileSync(output, "", { flag: "wx" });
const totals = {
  cases: 0,
  providerExpected: 0,
  providerCorrect: 0,
  consumerExpected: 0,
  consumerCorrect: 0,
  mappingExpected: 0,
  mappingCorrect: 0,
  unexpectedLinks: 0,
  mixedMetadataErrors: 0,
  strictCorrect: 0,
};
for (const item of cases) {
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
  const use = d?.consumerTypes.find(matchType),
    mixed = d?.providerTypes.find(matchType);
  const api = d?.providerApis.find(
    (r) => r.role === "provider" && r.method?.toUpperCase() === e.method && r.route === e.route,
  );
  const uses = [use, ...(e.providerType ? [mixed] : [])];
  let mixedValid = !e.providerType;
  totals.cases++;
  totals.providerExpected++;
  const providerCorrect = api?.evidenceFile === e.providerEvidence;
  if (providerCorrect) totals.providerCorrect++;
  const evidence: { role: string; path: string | null; correct: boolean }[] = [
    { role: "provider", path: api?.evidenceFile ?? null, correct: providerCorrect },
  ];
  for (const [index, r] of uses.entries()) {
    const role = index ? "provider-consumer" : "consumer";
    totals.consumerExpected++;
    const consumerCorrect = r?.evidenceFile === e.typeEvidence;
    if (consumerCorrect) totals.consumerCorrect++;
    evidence.push({ role, path: r?.evidenceFile ?? null, correct: consumerCorrect });
    const links = r?.responseLinks ?? [];
    let mappingCorrect = false;
    if (e.link) {
      totals.mappingExpected++;
      const l = links[0],
        m = l?.mappings[0];
      mappingCorrect =
        links.length === 1 &&
        !!l &&
        l.method.toUpperCase() === e.method &&
        l.route === e.route &&
        l.service === e.service &&
        l.responseStatus === e.status &&
        l.revision === item.revision &&
        l.evidenceFile === e.linkEvidence &&
        l.complete &&
        l.mappings.length === 1 &&
        m?.response === e.response &&
        m.property === e.property &&
        m.relation === e.relation;
      if (mappingCorrect) totals.mappingCorrect++;
      evidence.push({ role: role + "-mapping", path: l?.evidenceFile ?? null, correct: mappingCorrect });
    } else totals.unexpectedLinks += links.length;
    if (index)
      mixedValid =
        !!r &&
        r.mode === "read" &&
        r.complete === true &&
        r.properties?.length === 1 &&
        r.properties[0] === e.property &&
        consumerCorrect &&
        (e.link ? mappingCorrect : links.length === 0);
  }
  if (!mixedValid) totals.mixedMetadataErrors++;
  const strict = row.strictCorrect && mixedValid;
  if (strict) totals.strictCorrect++;
  writeFileSync(output, JSON.stringify({ id: item.id, evidence, mixedValid, strict }) + "\n", { flag: "a" });
}
console.log(JSON.stringify(totals));
