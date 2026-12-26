import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";
import { contractReferences } from "../rooms/contracts.ts";
import { functionReferences } from "../rooms/function-contracts.ts";

const casesSchema = z.array(
  z.object({
    id: z.string(),
    expected: z.object({
      target: z.enum(["api", "react"]),
      relationshipExpected: z.boolean().optional(),
      mixed: z.boolean(),
      consumerEvidence: z.string(),
      declaration: z.string(),
      functionSymbol: z.string(),
      revision: z.string(),
      service: z.string(),
      route: z.string(),
      site: z.object({ line: z.number(), column: z.number() }),
    }),
  }),
);
const rowsSchema = z.array(
  z.object({
    id: z.string(),
    predicted: z.number().int().nonnegative(),
    supported: z.number().int().nonnegative(),
    referenceCorrect: z.boolean().optional(),
    scope: z.boolean(),
    evidence: z.object({ consumer: z.boolean(), provider: z.boolean(), mapping: z.boolean(), endpoint: z.boolean() }),
    outcome: z.enum(["none", "inconclusive"]).nullable(),
    evidenceOutcomeCorrect: z.boolean().optional(),
    expectedFinding: z.enum(["none", "inconclusive"]),
    pipelineError: z.string().nullable(),
    strict: z.boolean(),
    provider: z.unknown().nullable(),
  }),
);
export function scoreFunctionPilot(casesInput: unknown, rowsInput: unknown) {
  const cases = casesSchema.parse(casesInput),
    rows = rowsSchema.parse(rowsInput);
  if (rows.length !== cases.length || new Set(rows.map((row) => row.id)).size !== rows.length)
    throw Error("Expected one result per case");
  const totals = {
    cases: 0,
    truePositive: 0,
    falsePositive: 0,
    falseNegative: 0,
    evidenceCorrect: 0,
    evidenceExpected: 0,
    scopeCorrect: 0,
    outcomeCorrect: 0,
    strictCorrect: 0,
    unavailable: 0,
    expectedAbstentions: 0,
    correctAbstentions: 0,
  };
  for (const item of cases) {
    const row = rows.find((entry) => entry.id === item.id);
    if (!row) throw Error("Missing result");
    const available = row.pipelineError === null,
      supported = Math.min(1, row.supported),
      tp = available ? supported : 0;
    totals.cases++;
    if (item.expected.relationshipExpected === false) {
      totals.expectedAbstentions++;
      if (available && row.predicted === 0 && row.scope && (row.referenceCorrect ?? true)) totals.correctAbstentions++;
      totals.falsePositive += row.predicted;
    } else {
      totals.truePositive += tp;
      totals.falseNegative += 1 - tp;
      totals.falsePositive += Math.max(0, row.predicted - supported);
    }
    if (!available) totals.unavailable++;
    if (available && row.scope) totals.scopeCorrect++;
    if (available && row.outcome === row.expectedFinding && (row.evidenceOutcomeCorrect ?? true))
      totals.outcomeCorrect++;
    if (available && row.strict) totals.strictCorrect++;
    for (const key of [
      "consumer",
      "provider",
      ...(item.expected.relationshipExpected === false ? [] : ["mapping" as const]),
      ...(item.expected.target === "api" ? ["endpoint" as const] : []),
    ] as const) {
      totals.evidenceExpected++;
      if (available && row.evidence[key]) totals.evidenceCorrect++;
    }
    if (item.expected.mixed) {
      const plan = z
        .object({ contracts: contractReferences.unwrap(), functionContracts: functionReferences.unwrap() })
        .safeParse(row.provider);
      const endpoint = plan.success
        ? plan.data.contracts.find(
            (ref) =>
              ref.role === "provider" && ref.route === item.expected.route && ref.service === item.expected.service,
          )
        : undefined;
      const call = plan.success
        ? plan.data.functionContracts.find(
            (ref) =>
              ref.role === "calls" &&
              ref.identity.resolution === "resolved" &&
              ref.identity.declaration === item.expected.declaration &&
              ref.identity.symbol === item.expected.functionSymbol &&
              ref.identity.revision === item.expected.revision &&
              ref.site.line === item.expected.site.line &&
              ref.site.column === item.expected.site.column,
          )
        : undefined;
      const link =
        call?.role === "calls"
          ? call.returnLinks?.find(
              (entry) =>
                entry.route === item.expected.route &&
                entry.service === item.expected.service &&
                entry.revision === item.expected.revision,
            )
          : undefined;
      for (const path of [endpoint?.evidenceFile, call?.evidenceFile, link?.evidenceFile]) {
        totals.evidenceExpected++;
        if (available && path === item.expected.consumerEvidence) totals.evidenceCorrect++;
      }
    }
  }
  return totals;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.argv[2];
  const dataset = process.argv[3] ?? "cross-function-pilot.json";
  if (!/^[\w.-]+\.json$/.test(dataset)) throw Error("Invalid dataset selection");
  if (!path) throw Error("Use node evals/cross-function-pilot-score.ts RESULTS");
  const data = z
    .object({ cases: z.unknown() })
    .parse(JSON.parse(readFileSync(new URL(`./${dataset}`, import.meta.url), "utf8")) as unknown);
  const rows = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown);
  console.log(JSON.stringify(scoreFunctionPilot(data.cases, rows)));
}
