import assert from "node:assert/strict";
import { test } from "node:test";
import { score } from "../evals/score.ts";

test("evaluation separates inconclusive and invalid answers from confirmed negatives", () => {
  assert.equal(score(null, null, true, false), "inconclusive");
  assert.equal(score("d-1", null, true, false), "inconclusive");
  assert.equal(score(null, null, false, true), "error");
  assert.equal(score(null, null, false, false), "tn");
  assert.equal(score("d-1", "d-1", false, false), "tp");
  assert.equal(score("d-1", null, false, false), "fn");
  assert.equal(score(null, "d-1", false, false), "fp");
});
