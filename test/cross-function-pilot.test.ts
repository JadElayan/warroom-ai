import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { scoreFunctionPilot } from "../evals/cross-function-pilot-score.ts";
const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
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
test("function cross extraction pilot keeps frozen labels and guidance, blind prompts and auditable retries", () => {
  const raw = load("cross-function-pilot.json"),
    guidance = z.string().parse(JSON.parse(load("cross-function-pilot-guidance.json")) as unknown);
  const freeze = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-function-pilot-freeze.json")) as unknown);
  assert.equal(hash(raw), freeze.sha256);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  const data = z.object({ cases: z.array(z.object({ id: z.string() })) }).parse(JSON.parse(raw) as unknown).cases;
  assert.equal(data.length, 10);
  assert.equal(new Set(data.map((item) => item.id)).size, 10);
  const original = lines("cross-function-pilot-audit.jsonl"),
    retry = lines("cross-function-pilot-retry-audit.jsonl");
  for (const item of data)
    for (const role of ["consumer", "provider"]) {
      const prompts = original.filter((event) => event.id === item.id && event.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        original.filter(
          (event) => event.id === item.id && [role + "Result", role + "Error"].includes(event.stage ?? ""),
        ).length,
        1,
      );
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      if (["p02", "p08"].includes(item.id)) {
        const repeated = retry.filter((event) => event.id === item.id && event.stage === role + "Prompt");
        assert.equal(repeated.length, 1);
        assert.deepEqual(repeated[0]?.value, prompts[0]?.value);
      }
    }
  const manifest = z
    .object({
      originalResultsSha256: z.string(),
      originalAuditSha256: z.string(),
      retryResultsSha256: z.string(),
      retryAuditSha256: z.string(),
      combinedResultsSha256: z.string(),
      combinedAuditSha256: z.string(),
      retried: z.array(z.string()),
    })
    .parse(JSON.parse(load("cross-function-pilot-combined-manifest.json")) as unknown);
  for (const [name, expected] of [
    ["cross-function-pilot-results.jsonl", manifest.originalResultsSha256],
    ["cross-function-pilot-audit.jsonl", manifest.originalAuditSha256],
    ["cross-function-pilot-retry-results.jsonl", manifest.retryResultsSha256],
    ["cross-function-pilot-retry-audit.jsonl", manifest.retryAuditSha256],
    ["cross-function-pilot-combined-results.jsonl", manifest.combinedResultsSha256],
    ["cross-function-pilot-combined-audit.jsonl", manifest.combinedAuditSha256],
  ] as const)
    assert.equal(hash(load(name)), expected);
  assert.deepEqual(manifest.retried, ["p02", "p08"]);
});

test("pilot scoring counts unavailable pipelines and mixed-role evidence as failures", () => {
  const cases = [
    {
      id: "x",
      expected: {
        target: "api",
        mixed: true,
        consumerEvidence: "api/route.ts",
        declaration: "fn.ts",
        functionSymbol: "compute",
        revision: "abcdef1",
        service: "api",
        route: "/x",
        site: { line: 1, column: 1 },
      },
    },
  ];
  const rows = [
    {
      id: "x",
      predicted: 1,
      supported: 1,
      scope: true,
      evidence: { consumer: true, provider: true, mapping: true, endpoint: true },
      outcome: null,
      expectedFinding: "inconclusive",
      pipelineError: "unavailable",
      strict: true,
      provider: null,
    },
  ];
  assert.deepEqual(scoreFunctionPilot(cases, rows), {
    cases: 1,
    truePositive: 0,
    falsePositive: 0,
    falseNegative: 1,
    evidenceCorrect: 0,
    evidenceExpected: 7,
    scopeCorrect: 0,
    outcomeCorrect: 0,
    strictCorrect: 0,
    unavailable: 1,
    expectedAbstentions: 0,
    correctAbstentions: 0,
  });
});
