import { test } from "node:test";
import assert from "node:assert/strict";
import { completenessScore } from "../evals/type-completeness-score.ts";
import type { TypeReference } from "../rooms/type-contracts.ts";

const use: TypeReference = {
  role: "uses",
  identity: { resolution: "resolved", declaration: "src/model.ts", symbol: "Model" },
  mode: "read",
  properties: ["profile.name"],
  complete: true,
  evidenceFile: "src/view.ts",
};
test("completeness scoring separates unsafe claims, conservatism and missing evidence", () => {
  assert.equal(completenessScore(use, use), "correct");
  assert.equal(completenessScore({ ...use, complete: false }, use), "false-complete");
  assert.equal(completenessScore(use, { ...use, complete: false }), "unnecessary-incomplete");
  assert.equal(completenessScore(use, { ...use, properties: [] }), "false-complete");
  assert.equal(completenessScore(use, undefined), "missing");
  assert.equal(completenessScore(use, { ...use, identity: { resolution: "unresolved" } }), "missing");
});
