import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import * as z from "zod/v4";
import { componentReferences, type ComponentReference } from "../rooms/component-contracts.ts";
const fixture = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        role: z.enum(["consumer", "provider", "negative"]),
        expected: componentReferences.unwrap(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./react-cases.json", import.meta.url), "utf8")) as unknown);
const output = z.strictObject({
  action: z.literal("intent"),
  id: z.literal("order"),
  componentContracts: componentReferences.unwrap(),
  abstained: z.boolean(),
});
const raw = z.object({
  id: z.string(),
  extraction: z.object({ raw: z.unknown() }).optional(),
  oracleReview: z.record(z.string(), z.unknown()).optional(),
  pipeline: z.record(z.string(), z.unknown()).optional(),
  error: z.string().optional(),
});
const entries = process.argv.slice(2).flatMap((p) =>
  readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => raw.parse(JSON.parse(line) as unknown)),
);
const seen = new Set<string>();
const totals = {
  requests: 0,
  expected: 0,
  predicted: 0,
  matched: 0,
  missing: 0,
  unsupported: 0,
  invalid: 0,
  executionErrors: 0,
  abstentionCorrect: 0,
  negativeCorrect: 0,
  negativeTotal: 0,
  oracle: 0,
  oracleBound: 0,
  semanticCorrect: 0,
  oracleOutcomeCorrect: 0,
  pipeline: 0,
  pipelineCorrect: 0,
  pipelineMissing: 0,
};
const attrs: Record<string, { correct: number; total: number }> = {};
const roles: Record<string, { expected: number; predicted: number; matched: number }> = {};
const failures: unknown[] = [];
function attr(name: string, correct: boolean) {
  const count = attrs[name] ?? { correct: 0, total: 0 };
  count.total++;
  count.correct += Number(correct);
  attrs[name] = count;
}
function same(a: ComponentReference, b: ComponentReference) {
  return a.role === b.role && isDeepStrictEqual(a.identity, b.identity);
}
function sameSite(a: ComponentReference, b: ComponentReference) {
  return (
    a.role === "uses" && b.role === "uses" && isDeepStrictEqual(a.site, b.site) && a.evidenceFile === b.evidenceFile
  );
}
for (const row of entries) {
  if (seen.has(row.id)) throw Error("Duplicate result " + row.id);
  seen.add(row.id);
  const item = fixture.cases.find((c) => c.id === row.id);
  if (!item) throw Error("Unknown case " + row.id);
  totals.requests++;
  totals.expected += item.expected.length;
  const rc = roles[item.role] ?? { expected: 0, predicted: 0, matched: 0 };
  rc.expected += item.expected.length;
  if (row.error) totals.executionErrors++;
  const bad: string[] = [];
  if (row.oracleReview) {
    totals.oracle++;
    totals.oracleBound += Number(row.oracleReview.bound === true);
    totals.semanticCorrect += Number(row.oracleReview.semanticCorrect === true);
    totals.oracleOutcomeCorrect += Number(row.oracleReview.outcomeCorrect === true);
    if (row.oracleReview.semanticCorrect !== true) bad.push("semantic verdict");
    if (row.oracleReview.bound !== true) bad.push("context binding");
  }
  if (row.pipeline) {
    totals.pipeline++;
    totals.pipelineCorrect += Number(row.pipeline.correct === true);
    totals.pipelineMissing += Number(row.pipeline.outcome === "missing-evidence");
    if (row.pipeline.correct !== true) bad.push("pipeline " + String(row.pipeline.outcome));
  }
  const parsed = output.safeParse(row.extraction?.raw);
  if (!parsed.success) {
    totals.invalid++;
    totals.missing += item.expected.length;
    failures.push({ id: row.id, error: row.error ?? "invalid or missing output", issues: bad });
    roles[item.role] = rc;
    continue;
  }
  const found = [...parsed.data.componentContracts];
  totals.predicted += found.length;
  rc.predicted += found.length;
  const expectedAbstain = item.expected.length === 0;
  if (expectedAbstain) {
    totals.negativeTotal++;
    if (parsed.data.abstained && !found.length) totals.negativeCorrect++;
  }
  if (parsed.data.abstained === expectedAbstain && (!expectedAbstain || !found.length)) totals.abstentionCorrect++;
  for (const e of item.expected) {
    let index = found.findIndex((f) => same(e, f) && sameSite(e, f));
    if (index < 0) index = found.findIndex((f) => same(e, f));
    if (index < 0) {
      totals.missing++;
      bad.push("missing reference");
      continue;
    }
    const f = found.splice(index, 1)[0];
    if (!f) continue;
    totals.matched++;
    rc.matched++;
    function check(name: string, value: boolean) {
      attr(name, value);
      if (!value) bad.push(name);
    }
    check("identity", same(e, f));
    if (e.role === "uses" && f.role === "uses") {
      check("site", isDeepStrictEqual(e.site, f.site));
      check("evidence", e.evidenceFile === f.evidenceFile);
      check("language", e.language === f.language);
      check("props", isDeepStrictEqual(e.props, f.props));
      check("spread", e.spread === f.spread);
      check("children", e.children === f.children);
      check("ref", e.ref === f.ref);
      check("complete", e.complete === f.complete);
    } else if (e.role === "changes" && f.role === "changes") {
      check("evidence", e.evidenceFile === f.evidenceFile);
      check(
        "changeClassification",
        isDeepStrictEqual(
          e.changes.map(({ kind, property, renamedTo }) => ({ kind, property, renamedTo })),
          f.changes.map(({ kind, property, renamedTo }) => ({ kind, property, renamedTo })),
        ),
      );
      check("changesExact", isDeepStrictEqual(e.changes, f.changes));
      check("acceptsExtra", e.acceptsExtra === f.acceptsExtra);
      check("complete", e.complete === f.complete);
    }
  }
  totals.unsupported += found.length;
  if (found.length) bad.push(`unsupported ${String(found.length)}`);
  if (parsed.data.abstained !== expectedAbstain) bad.push("abstention");
  if (bad.length) failures.push({ id: row.id, issues: bad });
  roles[item.role] = rc;
}
console.log(JSON.stringify({ totals, roles, attributes: attrs, failures }, null, 2));
