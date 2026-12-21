import { test } from "node:test";
import assert from "node:assert/strict";
import { functionAssessments, functionSnapshots, functionCompatibility } from "../evals/function-extraction-score.ts";
import type { FunctionReference } from "../rooms/function-contracts.ts";
const ref: Extract<FunctionReference, { role: "changes" }> = {
  role: "changes",
  identity: { resolution: "resolved", declaration: "src/f.ts", symbol: "f", revision: "abcdef1" },
  overload: { resolution: "single" },
  rest: "none",
  complete: true,
  evidenceFile: "src/f.ts",
  changes: [
    {
      kind: "return-change",
      compatibility: "compatible",
      assessmentFor: {
        order: "caller",
        evidenceFile: "src/c.ts",
        line: 1,
        column: 1,
        revision: "abcdef1",
        call: {
          language: "typescript",
          argumentCount: 1,
          spread: "none",
          arguments: [{ position: 0, state: "present" }],
          returnUse: "ignored",
          overload: { resolution: "single" },
          complete: true,
        },
      },
    },
  ],
};
test("missing positive assessments and snapshots cannot receive credit", () => {
  assert.notDeepEqual(functionAssessments(undefined), functionAssessments(ref));
  assert.notDeepEqual(functionSnapshots(undefined), functionSnapshots(ref));
  assert.notDeepEqual(functionCompatibility(undefined), functionCompatibility(ref));
  const omitted = { ...ref, changes: [{ kind: "return-change" as const }] };
  assert.notDeepEqual(functionAssessments(omitted), functionAssessments(ref));
  assert.notDeepEqual(functionSnapshots(omitted), functionSnapshots(ref));
  assert.notDeepEqual(functionCompatibility(omitted), functionCompatibility(ref));
});
