import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { scoreFunctionPilot } from "../evals/cross-function-pilot-score.ts";
const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
test("callback development pilot preserves frozen labels, guidance and blinded first-attempt audit", () => {
  const raw = load("cross-function-callback-dev.json"),
    guidance = z.string().parse(JSON.parse(load("cross-function-callback-dev-guidance.json")) as unknown);
  const freeze = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-function-callback-dev-freeze.json")) as unknown);
  assert.equal(hash(raw), freeze.sha256);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string() })).length(6) })
    .parse(JSON.parse(raw) as unknown).cases;
  const lines = (name: string) =>
    load(name)
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) =>
        z
          .object({ id: z.string(), stage: z.string().optional(), value: z.unknown().optional() })
          .parse(JSON.parse(line) as unknown),
      );
  const results = lines("cross-function-callback-dev-results.jsonl"),
    audit = lines("cross-function-callback-dev-audit.jsonl");
  assert.equal(results.length, 6);
  for (const item of cases) {
    assert.equal(results.filter((entry) => entry.id === item.id).length, 1);
    for (const role of ["consumer", "provider"]) {
      const prompts = audit.filter((event) => event.id === item.id && event.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        audit.filter((event) => event.id === item.id && [role + "Result", role + "Error"].includes(event.stage ?? ""))
          .length,
        1,
      );
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
    }
  }
});
test("ambiguous callback controls score unsupported links as false positives and distinguish missing from nonmatch", () => {
  const cases = [
    {
      id: "x",
      expected: {
        target: "react",
        relationshipExpected: false,
        mixed: false,
        consumerEvidence: "ui/View.tsx",
        declaration: "fn.ts",
        functionSymbol: "handler",
        revision: "abcdef1",
        service: "unused",
        route: "/x",
        site: { line: 1, column: 1 },
      },
    },
  ];
  const rows = [
    {
      id: "x",
      predicted: 1,
      supported: 0,
      scope: true,
      evidence: { consumer: true, provider: true, mapping: false, endpoint: true },
      outcome: "none",
      evidenceOutcomeCorrect: false,
      expectedFinding: "none",
      pipelineError: null,
      strict: false,
      provider: null,
    },
  ];
  assert.deepEqual(scoreFunctionPilot(cases, rows), {
    cases: 1,
    truePositive: 0,
    falsePositive: 1,
    falseNegative: 0,
    evidenceCorrect: 2,
    evidenceExpected: 2,
    scopeCorrect: 1,
    outcomeCorrect: 0,
    strictCorrect: 0,
    unavailable: 0,
    expectedAbstentions: 1,
    correctAbstentions: 0,
  });
});

test("a structurally invalid ambiguous reference cannot earn abstention credit", () => {
  const cases = [
    {
      id: "x",
      expected: {
        target: "react",
        relationshipExpected: false,
        mixed: false,
        consumerEvidence: "ui/View.tsx",
        declaration: "fn.ts",
        functionSymbol: "handler",
        revision: "abcdef1",
        service: "unused",
        route: "/x",
        site: { line: 1, column: 1 },
      },
    },
  ];
  const rows = [
    {
      id: "x",
      predicted: 0,
      supported: 0,
      referenceCorrect: false,
      scope: true,
      evidence: { consumer: true, provider: true, mapping: false, endpoint: true },
      outcome: "none",
      evidenceOutcomeCorrect: true,
      expectedFinding: "none",
      pipelineError: null,
      strict: false,
      provider: null,
    },
  ];
  const score = scoreFunctionPilot(cases, rows);
  assert.equal(score.expectedAbstentions, 1);
  assert.equal(score.correctAbstentions, 0);
});
