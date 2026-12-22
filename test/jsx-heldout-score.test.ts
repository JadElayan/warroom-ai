import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import * as z from "zod/v4";
test("held-out scoring counts missing scenarios and unavailable pipelines as failures", () => {
  const dir = mkdtempSync(join(tmpdir(), "jsx-heldout-score-"));
  try {
    const file = join(dir, "result.jsonl");
    writeFileSync(
      file,
      JSON.stringify({
        id: "v01",
        consumerValid: true,
        providerValid: true,
        consumerScore: { expected: 1, predicted: 0, matched: 0, extra: 0, attributes: [] },
        providerScore: { expected: 1, predicted: 1, matched: 1, extra: 0, attributes: [] },
        outcome: "missing-evidence",
        outcomeCorrect: false,
      }) + "\n",
    );
    const result = JSON.parse(
      execFileSync(process.execPath, ["evals/jsx-heldout-score.ts", file], { encoding: "utf8" }),
    ) as unknown;
    const score = z
      .object({
        totals: z.object({
          cases: z.number(),
          completed: z.number(),
          expected: z.number(),
          matched: z.number(),
          missing: z.number(),
          pipelineCorrect: z.number(),
          pipelineUnavailable: z.number(),
        }),
      })
      .parse(result);
    assert.equal(score.totals.cases, 24);
    assert.equal(score.totals.completed, 1);
    assert.equal(score.totals.matched, 1);
    assert.equal(score.totals.missing, score.totals.expected - 1);
    assert.equal(score.totals.pipelineCorrect, 0);
    assert.equal(score.totals.pipelineUnavailable, 24);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("provider-only plans require no invented consumer selection or review", () => {
  const dir = mkdtempSync(join(tmpdir(), "jsx-scope-score-"));
  try {
    const file = join(dir, "result.jsonl");
    writeFileSync(
      file,
      JSON.stringify({
        id: "s08",
        consumerValid: true,
        providerValid: true,
        consumerScore: { expected: 0, predicted: 0, matched: 0, extra: 0, attributes: [] },
        providerScore: { expected: 1, predicted: 1, matched: 1, extra: 0, attributes: [] },
        outcome: "none",
        outcomeCorrect: true,
      }) + "\n",
    );
    const result = JSON.parse(
      execFileSync(process.execPath, ["evals/jsx-heldout-score.ts", "--dataset", "jsx-scope-development.json", file], {
        encoding: "utf8",
      }),
    ) as unknown;
    const score = z
      .object({
        totals: z.object({
          cases: z.number(),
          selectionExpected: z.number(),
          reviewExpected: z.number(),
          pipelineCorrect: z.number(),
        }),
      })
      .parse(result);
    assert.deepEqual(score.totals, { cases: 8, selectionExpected: 6, reviewExpected: 6, pipelineCorrect: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("empty multi-review records do not count as an attempted review", () => {
  const dir = mkdtempSync(join(tmpdir(), "jsx-review-score-"));
  try {
    const file = join(dir, "result.jsonl");
    writeFileSync(file, JSON.stringify({ id: "s01", review: [], reviewBound: false, outcome: "unavailable" }) + "\n");
    const result = JSON.parse(
      execFileSync(process.execPath, ["evals/jsx-heldout-score.ts", "--dataset", "jsx-scope-development.json", file], {
        encoding: "utf8",
      }),
    ) as unknown;
    const score = z.object({ totals: z.object({ reviewAttempts: z.number(), reviewBound: z.number() }) }).parse(result);
    assert.deepEqual(score.totals, { reviewAttempts: 0, reviewBound: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
