import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";

const casesSchema = z.array(
  z.object({ id: z.string(), expected: z.object({ service: z.string().nullable(), route: z.string() }) }),
);
const rowsSchema = z.array(
  z.object({
    id: z.string(),
    predictedLinks: z.number().int().nonnegative(),
    supportedLinks: z.number().int().nonnegative(),
    pipelineError: z.string().nullable(),
    apiDetails: z.unknown().nullable(),
  }),
);
export function scoreResolvedServices(casesInput: unknown, rowsInput: unknown) {
  const cases = casesSchema.parse(casesInput),
    rows = rowsSchema.parse(rowsInput);
  if (rows.length !== cases.length || new Set(rows.map((row) => row.id)).size !== rows.length)
    throw Error("Expected one row per case");
  const totals = {
    expectedResolved: 0,
    truePositive: 0,
    falsePositive: 0,
    falseNegative: 0,
    expectedUnresolved: 0,
    correctlyUnresolved: 0,
  };
  for (const item of cases) {
    const row = rows.find((entry) => entry.id === item.id);
    if (!row) throw Error("Missing row");
    if (item.expected.service !== null) {
      totals.expectedResolved++;
      const supported = Math.min(1, row.supportedLinks);
      const correct = row.pipelineError === null ? supported : 0;
      totals.truePositive += correct;
      totals.falseNegative += 1 - correct;
      totals.falsePositive += Math.max(0, row.predictedLinks - supported);
    } else {
      totals.expectedUnresolved++;
      const parsed = z
        .object({ contracts: z.array(z.object({ route: z.string(), service: z.string().optional() })) })
        .safeParse(row.apiDetails);
      const api = parsed.success ? parsed.data.contracts.find((ref) => ref.route === item.expected.route) : undefined;
      if (row.pipelineError === null && api && api.service === undefined) totals.correctlyUnresolved++;
      if (api?.service !== undefined) totals.falsePositive += row.predictedLinks;
    }
  }
  return totals;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dataset, results] = process.argv.slice(2);
  if (!dataset || !results) throw Error("Use node evals/cross-db-api-resolved-score.ts DATASET RESULTS");
  const data = z.object({ cases: z.unknown() }).parse(JSON.parse(readFileSync(dataset, "utf8")) as unknown);
  const rows = readFileSync(results, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown);
  console.log(JSON.stringify(scoreResolvedServices(data.cases, rows)));
}
