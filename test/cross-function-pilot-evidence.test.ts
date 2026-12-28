import { test } from "node:test";
import assert from "node:assert/strict";
import { expectedEvidenceOutcome } from "../evals/cross-function-pilot-evidence.ts";

test("missing evidence and established nonmatches are scored separately without treating either as an execution error", () => {
  assert.equal(expectedEvidenceOutcome("none", true, { missing: 1, nonmatch: 0 }), true);
  assert.equal(expectedEvidenceOutcome("none", true, { missing: 0, nonmatch: 1 }), false);
  assert.equal(expectedEvidenceOutcome("none", false, { missing: 1, nonmatch: 0 }), false);
  assert.equal(expectedEvidenceOutcome("none", false, { missing: 0, nonmatch: 1 }), true);
  assert.equal(expectedEvidenceOutcome("inconclusive", false, { missing: 0, nonmatch: 0 }), true);
});
