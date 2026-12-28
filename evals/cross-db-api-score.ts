import { readFileSync, writeFileSync } from "node:fs";
import * as z from "zod/v4";
import { contractReferences } from "../rooms/contracts.ts";
import { databaseReferences } from "../rooms/database-contracts.ts";
import { expectedDatabaseChange, matchesDatabaseChange } from "./cross-db-api-change.ts";

const datasetName = process.argv[4] ?? "cross-db-api-pilot-v2.json";
if (!/^[\w.-]+\.json$/.test(datasetName)) throw Error("Invalid dataset selection");
const labels = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        revision: z.string(),
        expected: z.object({
          link: z.boolean(),
          mixed: z.boolean(),
          route: z.string(),
          apiEvidence: z.string(),
          databaseEvidence: z.string(),
          databaseEvidenceAlternatives: z.array(z.string()).max(3).optional(),
          databaseReference: z.boolean().optional(),
          queryEvidenceRequired: z.boolean().optional(),
          database: z.string(),
          schema: z.string(),
          table: z.string(),
          changeDatabase: z.string().optional(),
          changeSchema: z.string().optional(),
          changeTable: z.string().optional(),
          change: expectedDatabaseChange,
          queryEvidence: z.string(),
          mappingEvidence: z.string(),
        }),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL(`./${datasetName}`, import.meta.url), "utf8")) as unknown).cases;
const plan = z.object({ contracts: contractReferences.unwrap(), databaseContracts: databaseReferences.unwrap() });
const rowSchema = z.object({
  id: z.string(),
  apiValid: z.boolean(),
  databaseValid: z.boolean(),
  predictedLinks: z.number().int().nonnegative(),
  supportedLinks: z.number().int().nonnegative(),
  relationCorrect: z.boolean(),
  scopeCorrect: z.boolean(),
  evidenceCorrect: z.boolean(),
  metadataCorrect: z.boolean(),
  outcome: z.enum(["none", "inconclusive"]).nullable(),
  expectedOutcome: z.enum(["none", "inconclusive"]),
  strictCorrect: z.boolean(),
  pipelineError: z.string().nullable(),
  apiDetails: z.unknown().nullable(),
  dbDetails: z.unknown().nullable(),
});
export function scoreDbApiPilot(input: unknown[]) {
  const rows = input.map((row) => rowSchema.parse(row));
  if (rows.length !== labels.length || new Set(rows.map((row) => row.id)).size !== rows.length)
    throw Error("Expected exactly one result per case");
  const totals = {
    cases: 0,
    expectedLinks: 0,
    linkTP: 0,
    linkFP: 0,
    linkFN: 0,
    missingControls: 0,
    appropriateMissing: 0,
    apiEvidenceExpected: 0,
    apiEvidenceCorrect: 0,
    databaseEvidenceExpected: 0,
    databaseEvidenceCorrect: 0,
    queryEvidenceExpected: 0,
    queryEvidenceCorrect: 0,
    mappingEvidenceExpected: 0,
    mappingEvidenceCorrect: 0,
    scopeCorrect: 0,
    metadataCorrect: 0,
    outcomeCorrect: 0,
    unavailable: 0,
    strictCorrect: 0,
  };
  const details: unknown[] = [];
  for (const item of labels) {
    const row = rows.find((candidate) => candidate.id === item.id);
    if (!row) throw Error("Missing case");
    const e = item.expected,
      ap = plan.safeParse(row.apiDetails),
      db = plan.safeParse(row.dbDetails);
    const api = ap.success
      ? ap.data.contracts.find((r) => r.role === "provider" && r.method.toUpperCase() === "GET" && r.route === e.route)
      : undefined;
    const changed = db.success
      ? db.data.databaseContracts.find(
          (r) =>
            r.role === "changes" &&
            (e.link
              ? r.identity.resolution === "resolved" &&
                r.identity.database === (e.changeDatabase ?? e.database) &&
                r.identity.schema === (e.changeSchema ?? e.schema) &&
                r.identity.table === (e.changeTable ?? e.table) &&
                r.identity.revision === item.revision
              : r.identity.resolution === "unresolved") &&
            r.changes.some((c) => matchesDatabaseChange(c, e.change)),
        )
      : undefined;
    const mixed =
      e.mixed && db.success ? db.data.contracts.find((r) => r.role === "provider" && r.route === e.route) : undefined;
    const providers = [api, ...(e.mixed ? [mixed] : [])];
    totals.cases++;
    if (e.link) {
      totals.expectedLinks++;
      const tp = Math.min(row.supportedLinks, 1);
      totals.linkTP += tp;
      totals.linkFN += 1 - tp;
      totals.linkFP += Math.max(0, row.predictedLinks - tp);
    } else {
      totals.missingControls++;
      if (row.apiValid && row.databaseValid && row.predictedLinks === 0 && row.relationCorrect)
        totals.appropriateMissing++;
      totals.linkFP += row.predictedLinks;
    }
    const evidence: { role: string; path: string | null; correct: boolean }[] = [];
    if (e.databaseReference ?? true) {
      totals.databaseEvidenceExpected++;
      const dbCorrect =
        !!changed && [e.databaseEvidence, ...(e.databaseEvidenceAlternatives ?? [])].includes(changed.evidenceFile);
      if (dbCorrect) totals.databaseEvidenceCorrect++;
      evidence.push({ role: "database-change", path: changed?.evidenceFile ?? null, correct: dbCorrect });
    }
    for (const [index, provider] of providers.entries()) {
      const role = index ? "mixed-api" : "api";
      totals.apiEvidenceExpected++;
      const apiCorrect = provider?.evidenceFile === e.apiEvidence;
      if (apiCorrect) totals.apiEvidenceCorrect++;
      evidence.push({ role, path: provider?.evidenceFile ?? null, correct: apiCorrect });
      const link = provider?.databaseLinks?.[0];
      if (e.queryEvidenceRequired ?? true) {
        totals.queryEvidenceExpected++;
        const q = link?.queryEvidenceFile === e.queryEvidence;
        if (q) totals.queryEvidenceCorrect++;
        evidence.push({ role: role + "-query", path: link?.queryEvidenceFile ?? null, correct: q });
        totals.mappingEvidenceExpected++;
        const m = link?.mappingEvidenceFile === e.mappingEvidence;
        if (m) totals.mappingEvidenceCorrect++;
        evidence.push({ role: role + "-mapping", path: link?.mappingEvidenceFile ?? null, correct: m });
      }
    }
    if (row.scopeCorrect) totals.scopeCorrect++;
    if (row.metadataCorrect) totals.metadataCorrect++;
    if (row.outcome !== null && row.outcome === row.expectedOutcome) totals.outcomeCorrect++;
    if (row.outcome === null) totals.unavailable++;
    if (row.strictCorrect) totals.strictCorrect++;
    details.push({
      id: item.id,
      evidence,
      scopeCorrect: row.scopeCorrect,
      metadataCorrect: row.metadataCorrect,
      outcome: row.outcome,
      strictCorrect: row.strictCorrect,
      pipelineError: row.pipelineError,
    });
  }
  return { totals, details };
}
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error("Use node evals/cross-db-api-score.ts RESULTS NEW_SCORES");
const rows = readFileSync(input, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as unknown);
const result = scoreDbApiPilot(rows);
writeFileSync(output, result.details.map((detail) => JSON.stringify(detail)).join("\n") + "\n", { flag: "wx" });
console.log(JSON.stringify(result.totals));
