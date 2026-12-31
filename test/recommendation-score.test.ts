import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreOptions } from "../evals/recommendation-score.ts";

test("option scoring accepts equivalent conditional alternatives without requiring both", () => {
  const required = ["coordinate"],
    optional = ["compatibility"];
  assert.deepEqual(scoreOptions(["coordinate-updates", "consider-adapter"], required, optional), {
    actions: ["coordinate", "compatibility"],
    tp: 2,
    fp: 0,
    fn: 0,
    duplicates: 0,
    equivalentVariants: 0,
  });
  assert.deepEqual(
    scoreOptions(["coordinate-updates", "preserve-compatibility", "consider-adapter"], required, optional),
    { actions: ["coordinate", "compatibility"], tp: 2, fp: 0, fn: 0, duplicates: 0, equivalentVariants: 1 },
  );
  assert.deepEqual(scoreOptions(["coordinate-updates"], required, optional), {
    actions: ["coordinate"],
    tp: 1,
    fp: 0,
    fn: 0,
    duplicates: 0,
    equivalentVariants: 0,
  });
});

test("option scoring counts duplicate, unsupported and missing actions separately", () => {
  assert.deepEqual(scoreOptions(["investigate", "investigate", "consider-adapter"], ["coordinate"], []), {
    actions: ["investigate", "compatibility"],
    tp: 0,
    fp: 3,
    fn: 1,
    duplicates: 1,
    equivalentVariants: 0,
  });
  assert.deepEqual(scoreOptions([], ["investigate"], []), {
    actions: [],
    tp: 0,
    fp: 0,
    fn: 1,
    duplicates: 0,
    equivalentVariants: 0,
  });
  assert.deepEqual(scoreOptions(["consider-adapter"], ["coordinate"], ["compatibility"]), {
    actions: ["compatibility"],
    tp: 1,
    fp: 0,
    fn: 1,
    duplicates: 0,
    equivalentVariants: 0,
  });
});
