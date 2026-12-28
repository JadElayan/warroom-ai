import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const root = new URL("../evals/", import.meta.url);
const path = (name: string) => new URL(name, root).pathname;

test("pilot scoring counts unavailable classifications as failures and keeps labels out of prompts", () => {
  const temp = mkdtempSync(join(tmpdir(), "multihop-score-"));
  try {
    const args = [
      "multihop-pilot-first-results.jsonl",
      "multihop-pilot-first-audit.jsonl.gz",
      "multihop-pilot-rest-results.jsonl",
      "multihop-pilot-rest-audit.jsonl.gz",
    ].map(path);
    const output = execFileSync(
      process.execPath,
      [path("multihop-pilot-score.mjs"), join(temp, "score.jsonl"), ...args],
      { encoding: "utf8" },
    );
    const summary = JSON.parse(output) as {
      totals: { cases: number; available: number; strictCorrect: number };
      discrepancies: { id: string; pipeline: string }[];
    };
    assert.equal(summary.totals.cases, 10);
    assert.equal(summary.totals.available, 9);
    assert.equal(summary.totals.strictCorrect, 9);
    assert.ok(summary.discrepancies.some((item) => item.id === "m10" && item.pipeline === "unavailable"));
    let prompts = 0;
    for (const name of ["multihop-pilot-first-audit.jsonl.gz", "multihop-pilot-rest-audit.jsonl.gz"]) {
      const lines = gunzipSync(readFileSync(path(name)))
        .toString()
        .trim()
        .split("\n");
      for (const line of lines) {
        const row = JSON.parse(line) as { stage: string; prompt?: string };
        if (row.stage !== "prompt") continue;
        assert.ok(row.prompt);
        const prompt = JSON.parse(row.prompt) as Record<string, unknown>;
        assert.equal(Object.hasOwn(prompt, "expected"), false);
        assert.equal(Object.hasOwn(prompt, "outcome"), false);
        prompts++;
      }
    }
    assert.equal(prompts, 10);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("a failed first attempt counts its expected relationships and evidence as missing", () => {
  const temp = mkdtempSync(join(tmpdir(), "multihop-score-failure-"));
  try {
    const original = JSON.parse(readFileSync(path("multihop-pilot-first-results.jsonl"), "utf8")) as Record<
      string,
      unknown
    >;
    const failed = join(temp, "failed.jsonl");
    writeFileSync(failed, JSON.stringify({ ...original, valid: false, pipeline: null }) + "\n");
    const args = [
      failed,
      path("multihop-pilot-first-audit.jsonl.gz"),
      path("multihop-pilot-rest-results.jsonl"),
      path("multihop-pilot-rest-audit.jsonl.gz"),
    ];
    const output = execFileSync(
      process.execPath,
      [path("multihop-pilot-score.mjs"), join(temp, "score.jsonl"), ...args],
      { encoding: "utf8" },
    );
    const summary = JSON.parse(output) as {
      totals: {
        available: number;
        evidenceCorrect: number;
        evidenceTotal: number;
        relationships: Record<string, { fn: number }>;
      };
    };
    assert.equal(summary.totals.available, 8);
    assert.equal(summary.totals.evidenceTotal, 51);
    assert.equal(summary.totals.evidenceCorrect, 45);
    for (const name of ["sourceApi", "apiType", "typeReact"]) assert.equal(summary.totals.relationships[name]?.fn, 1);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
