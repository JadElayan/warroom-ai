import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import * as z from "zod/v4";
const root = new URL("../evals/", import.meta.url);
const read = (name: string) =>
  name === "multihop-heldout-frozen.json" || name === "multihop-heldout-independent-review.json"
    ? gunzipSync(readFileSync(new URL(name + ".gz", root)))
    : readFileSync(new URL(name, root));

test("held-out labels are frozen and the blind packet excludes expectations", () => {
  const freeze = z
    .object({
      datasetSha256: z.string(),
      reviewPacketSha256: z.string(),
      reviewSha256: z.string(),
      guidanceSha256: z.string(),
    })
    .parse(JSON.parse(read("multihop-heldout-freeze.json").toString()) as unknown);
  for (const [name, expected] of [
    ["multihop-heldout-frozen.json", freeze.datasetSha256],
    ["multihop-heldout-review-packet.json", freeze.reviewPacketSha256],
    ["multihop-heldout-independent-review.json", freeze.reviewSha256],
    ["multihop-pilot-guidance.json", freeze.guidanceSha256],
  ] as const)
    assert.equal(createHash("sha256").update(read(name)).digest("hex"), expected);
  const packet = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(read("multihop-heldout-review-packet.json").toString()) as unknown);
  assert.equal(packet.cases.length, 24);
  for (const item of packet.cases) assert.equal(Object.hasOwn(item, "expected"), false);
});

test("held-out scorer detects missing links and wrong JSX sites", () => {
  const script = new URL("multihop-heldout-selftest.mjs", root).pathname;
  const result = execFileSync(process.execPath, [script], { encoding: "utf8" });
  assert.match(result, /Seven evaluator controls passed/);
});

test("held-out broad function changes retain their historical missing-evidence classification", () => {
  const temp = mkdtempSync(join(tmpdir(), "heldout-replay-"));
  try {
    const script = new URL("multihop-heldout-score.mjs", root).pathname;
    const results = new URL("multihop-heldout-first-results.jsonl", root).pathname;
    const audit = new URL("multihop-heldout-first-audit.jsonl.gz", root).pathname;
    const output = join(temp, "scored.jsonl");
    execFileSync(process.execPath, [script, results, audit, output], { encoding: "utf8" });
    const rows = readFileSync(output, "utf8")
      .trim()
      .split("\n")
      .map((line) =>
        z
          .object({ id: z.string(), pipeline: z.string().nullable(), expectedOutcome: z.string() })
          .parse(JSON.parse(line) as unknown),
      );
    for (const id of ["h13", "h21"]) {
      const item = rows.find((row) => row.id === id);
      assert.ok(item);
      assert.equal(item.pipeline, "missing");
      assert.equal(item.expectedOutcome, "nonmatch");
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("failed extractions receive no credit for chains, relationships or evidence", () => {
  const dataset = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          expected: z.object({
            outcome: z.string(),
            target: z.string(),
            viewSites: z.array(z.number()),
            sourceLink: z.boolean(),
            apiType: z.boolean(),
          }),
        }),
      ),
    })
    .parse(JSON.parse(read("multihop-heldout-frozen.json").toString()) as unknown);
  const config = z
    .object({ model: z.string(), reasoningEffort: z.string() })
    .parse(JSON.parse(read("multihop-heldout-freeze.json").toString()) as unknown);
  const temp = mkdtempSync(join(tmpdir(), "heldout-score-"));
  try {
    const results = join(temp, "results.jsonl"),
      audit = join(temp, "audit.jsonl"),
      output = join(temp, "scored.jsonl");
    writeFileSync(
      results,
      dataset.cases.map((item) => JSON.stringify({ id: item.id, valid: false, pipeline: null })).join("\n") + "\n",
    );
    writeFileSync(
      audit,
      dataset.cases
        .map((item) =>
          JSON.stringify({
            id: item.id,
            stage: "prompt",
            prompt: JSON.stringify({ request: "synthetic" }),
            model: config.model,
            reasoningEffort: config.reasoningEffort,
          }),
        )
        .join("\n") + "\n",
    );
    const raw = execFileSync(
      process.execPath,
      [new URL("multihop-heldout-score.mjs", root).pathname, results, audit, output],
      { encoding: "utf8" },
    );
    const summary = z
      .object({
        totals: z.object({
          pipelineAvailable: z.number(),
          strictCorrect: z.number(),
          evidenceCorrect: z.number(),
          chain: z.object({ fn: z.number() }),
          relationships: z.object({
            sourceApi: z.object({ fn: z.number() }),
            apiType: z.object({ fn: z.number() }),
            typeReact: z.object({ fn: z.number() }),
          }),
        }),
      })
      .parse(JSON.parse(raw) as unknown);
    assert.equal(summary.totals.pipelineAvailable, 0);
    assert.equal(summary.totals.strictCorrect, 0);
    assert.equal(summary.totals.evidenceCorrect, 0);
    assert.equal(
      summary.totals.chain.fn,
      dataset.cases.reduce(
        (n, item) =>
          n +
          (item.expected.outcome === "finding"
            ? item.expected.target === "react"
              ? item.expected.viewSites.length
              : 1
            : 0),
        0,
      ),
    );
    assert.equal(
      summary.totals.relationships.sourceApi.fn,
      dataset.cases.filter((item) => item.expected.sourceLink).length,
    );
    assert.equal(summary.totals.relationships.apiType.fn, dataset.cases.filter((item) => item.expected.apiType).length);
    assert.equal(
      summary.totals.relationships.typeReact.fn,
      dataset.cases.reduce((n, item) => n + item.expected.viewSites.length, 0),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("six-case disjoint development run is frozen, label-free and reproducible", () => {
  const freeze = z
    .object({ datasetSha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(read("multihop-disjoint-dev-freeze.json").toString()) as unknown);
  assert.equal(createHash("sha256").update(read("multihop-disjoint-dev.json")).digest("hex"), freeze.datasetSha256);
  assert.equal(createHash("sha256").update(read("multihop-pilot-guidance.json")).digest("hex"), freeze.guidanceSha256);
  const auditPath = new URL("multihop-disjoint-dev-first-audit.jsonl.gz", root).pathname;
  const audit = gunzipSync(readFileSync(auditPath))
    .toString()
    .trim()
    .split("\n")
    .map((line) =>
      z
        .object({ stage: z.string(), prompt: z.string().optional() })
        .loose()
        .parse(JSON.parse(line) as unknown),
    );
  const prompts = audit.filter((entry) => entry.stage === "prompt");
  assert.equal(prompts.length, 6);
  for (const entry of prompts) {
    assert.ok(entry.prompt);
    const prompt = JSON.parse(entry.prompt) as Record<string, unknown>;
    assert.equal(Object.hasOwn(prompt, "expected"), false);
    assert.equal(Object.hasOwn(prompt, "outcome"), false);
  }
  const temp = mkdtempSync(join(tmpdir(), "disjoint-dev-score-"));
  try {
    const raw = execFileSync(
      process.execPath,
      [
        new URL("multihop-heldout-score.mjs", root).pathname,
        new URL("multihop-disjoint-dev-first-results.jsonl", root).pathname,
        auditPath,
        join(temp, "scored.jsonl"),
        "disjoint-dev",
      ],
      { encoding: "utf8" },
    );
    const summary = z
      .object({
        totals: z.object({
          cases: z.number(),
          strictCorrect: z.number(),
          evidenceCorrect: z.number(),
          evidenceTotal: z.number(),
        }),
      })
      .parse(JSON.parse(raw) as unknown);
    assert.deepEqual(summary.totals, { cases: 6, strictCorrect: 6, evidenceCorrect: 30, evidenceTotal: 30 });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
