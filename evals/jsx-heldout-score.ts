import { readFileSync } from "node:fs";
import * as z from "zod/v4";
const argv = process.argv.slice(2),
  datasetIndex = argv.indexOf("--dataset");
const dataset = datasetIndex < 0 ? "jsx-heldout-fresh.json" : argv[datasetIndex + 1];
if (!dataset || !/^[\w.-]+\.json$/.test(dataset)) throw Error("Invalid dataset");
if (datasetIndex >= 0) argv.splice(datasetIndex, 2);
const cases = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        negative: z.boolean(),
        consumerExpected: z.array(z.unknown()),
        providerExpected: z.array(z.unknown()),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL(`./${dataset}`, import.meta.url), "utf8")) as unknown).cases;
const raw = z.object({
  id: z.string(),
  consumerScore: z
    .object({
      expected: z.number(),
      predicted: z.number(),
      matched: z.number(),
      extra: z.number(),
      attributes: z.array(z.record(z.string(), z.boolean())),
    })
    .optional(),
  providerScore: z
    .object({
      expected: z.number(),
      predicted: z.number(),
      matched: z.number(),
      extra: z.number(),
      attributes: z.array(z.record(z.string(), z.boolean())),
    })
    .optional(),
  consumerExtraction: z.unknown().optional(),
  providerExtraction: z.unknown().optional(),
  consumerSelection: z.unknown().optional(),
  providerSelection: z.unknown().optional(),
  review: z.unknown().optional(),
  consumerValid: z.boolean().optional(),
  providerValid: z.boolean().optional(),
  consumerAbstention: z.boolean().optional(),
  providerAbstention: z.boolean().optional(),
  selectionCorrect: z.boolean().optional(),
  locationCorrect: z.boolean().optional(),
  contextBound: z.boolean().optional(),
  reviewBound: z.boolean().optional(),
  semanticCorrect: z.boolean().optional(),
  outcome: z.string().optional(),
  outcomeCorrect: z.boolean().optional(),
  error: z.string().optional(),
});
const input = argv.flatMap((p) =>
  readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => raw.parse(JSON.parse(line) as unknown)),
);
const byId = new Map<string, z.infer<typeof raw>>();
for (const r of input) {
  if (byId.has(r.id)) throw Error("Duplicate " + r.id);
  byId.set(r.id, r);
}
const totals = {
  cases: cases.length,
  completed: 0,
  expected: 0,
  predicted: 0,
  matched: 0,
  extra: 0,
  missing: 0,
  invalid: 0,
  selectionExpected: 0,
  selectionAttempts: 0,
  selectionCorrect: 0,
  locationCorrect: 0,
  contextBound: 0,
  reviewExpected: 0,
  reviewAttempts: 0,
  reviewBound: 0,
  semanticCorrect: 0,
  pipelineOutcomeOnlyCorrect: 0,
  pipelineCorrect: 0,
  pipelineUnavailable: 0,
  negatives: 0,
  negativeCorrect: 0,
};
const roles: Record<string, { expected: number; predicted: number; matched: number }> = {
  consumer: { expected: 0, predicted: 0, matched: 0 },
  provider: { expected: 0, predicted: 0, matched: 0 },
};
const attrs: Record<string, { correct: number; total: number }> = {};
const failures: unknown[] = [];
for (const item of cases) {
  const row = byId.get(item.id),
    issues: string[] = [];
  if (row) totals.completed++;
  else issues.push("no execution result");
  for (const role of ["consumer", "provider"] as const) {
    const expected = (role === "consumer" ? item.consumerExpected : item.providerExpected).length,
      score = role === "consumer" ? row?.consumerScore : row?.providerScore;
    const counter = roles[role];
    if (!counter) throw Error("Missing role");
    counter.expected += expected;
    totals.expected += expected;
    if (!score) {
      totals.missing += expected;
      if (row && (role === "consumer" ? row.consumerValid : row.providerValid) === false) totals.invalid++;
      if (expected) issues.push(role + " reference unavailable");
      continue;
    }
    counter.predicted += score.predicted;
    counter.matched += score.matched;
    totals.predicted += score.predicted;
    totals.matched += score.matched;
    totals.extra += score.extra;
    totals.missing += expected - score.matched;
    if (expected !== score.matched) issues.push(role + " missing references");
    if (score.extra) issues.push(role + " extra references");
    for (const a of score.attributes)
      for (const [name, value] of Object.entries(a)) {
        const key = role + "." + name,
          count = attrs[key] ?? { correct: 0, total: 0 };
        count.total++;
        count.correct += Number(value);
        attrs[key] = count;
        if (!value) issues.push(key);
      }
  }
  if (item.negative) {
    totals.negatives++;
    if (row?.outcomeCorrect === true) totals.negativeCorrect++;
  } else if (item.consumerExpected.length > 0) {
    totals.selectionExpected++;
    totals.reviewExpected++;
    if (row?.consumerSelection) totals.selectionAttempts++;
    const target =
      row?.selectionCorrect === true && row.locationCorrect === true && (row.consumerScore?.matched ?? 0) > 0;
    if (target) totals.selectionCorrect++;
    if (row?.locationCorrect === true && (row.consumerScore?.matched ?? 0) > 0) totals.locationCorrect++;
    if (row?.contextBound === true && target) totals.contextBound++;
    if (row?.review && (!Array.isArray(row.review) || row.review.length > 0)) totals.reviewAttempts++;
    if (row?.reviewBound === true) totals.reviewBound++;
    if (row?.semanticCorrect === true) totals.semanticCorrect++;
    if (!target) issues.push("selection unavailable or incorrect");
    if (row?.reviewBound !== true) issues.push("review unavailable or unbound");
    if (row?.semanticCorrect !== true) issues.push("semantic verdict unavailable or incorrect");
  }
  if (row?.outcomeCorrect === true) totals.pipelineOutcomeOnlyCorrect++;
  const strictReferences =
    row?.consumerScore &&
    row.providerScore &&
    row.consumerScore.matched === item.consumerExpected.length &&
    row.consumerScore.extra === 0 &&
    row.providerScore.matched === item.providerExpected.length &&
    row.providerScore.extra === 0;
  if (row?.outcomeCorrect === true && strictReferences) totals.pipelineCorrect++;
  else {
    if (row?.outcomeCorrect === true && !strictReferences)
      issues.push("pipeline outcome matched but reference scope did not");
    if (
      !row?.outcome ||
      ["unavailable", "missing-evidence", "missing-review-candidate", "invalid-review", "truncated"].includes(
        row.outcome,
      )
    )
      totals.pipelineUnavailable++;
    issues.push("pipeline " + (row?.outcome ?? "unavailable"));
  }
  if (row?.error) issues.push(row.error);
  if (issues.length) failures.push({ id: item.id, issues });
}
console.log(JSON.stringify({ totals, roles, attributes: attrs, failures }, null, 2));
