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
const read = (name: string) => readFileSync(new URL(name, root));
const path = (name: string) => new URL(name, root).pathname;

test("final cases and blinded review are frozen before extraction", () => {
  const freeze = z
    .object({
      datasetSha256: z.string(),
      guidanceSha256: z.string(),
      reviewPacketSha256: z.string(),
      reviewSha256: z.string(),
      reviewAuditSha256: z.string(),
    })
    .parse(JSON.parse(read("multihop-final-freeze.json").toString()) as unknown);
  const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  assert.equal(digest(read("multihop-final-frozen.json")), freeze.datasetSha256);
  assert.equal(digest(read("multihop-pilot-guidance.json")), freeze.guidanceSha256);
  assert.equal(digest(read("multihop-final-review-packet.json")), freeze.reviewPacketSha256);
  assert.equal(digest(read("multihop-final-review-judgments.json")), freeze.reviewSha256);
  assert.equal(digest(gunzipSync(read("multihop-final-review-audit.jsonl.gz"))), freeze.reviewAuditSha256);
  const packet = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(read("multihop-final-review-packet.json").toString()) as unknown);
  assert.equal(packet.cases.length, 24);
  for (const item of packet.cases) assert.equal(Object.hasOwn(item, "expected"), false);
});

test("final evaluator rejects missing links and incorrect JSX sites", () => {
  const result = execFileSync(process.execPath, [path("multihop-final-selftest.mjs")], { encoding: "utf8" });
  assert.match(result, /All 24 frozen evaluator controls passed/);
});

test("review batches use only label-free packet cases", () => {
  const packet = z
    .object({ cases: z.array(z.object({ id: z.string() }).loose()) })
    .parse(JSON.parse(read("multihop-final-review-packet.json").toString()) as unknown);
  const events = gunzipSync(read("multihop-final-review-audit.jsonl.gz"))
    .toString()
    .trim()
    .split("\n")
    .map((line) =>
      z
        .object({ prompt: z.string() })
        .loose()
        .parse(JSON.parse(line) as unknown),
    );
  const ids = new Set<string>();
  for (const event of events) {
    const prompt = z
      .object({ reviewPacket: z.object({ cases: z.array(z.object({ id: z.string() }).loose()) }) })
      .parse(JSON.parse(event.prompt) as unknown);
    for (const item of prompt.reviewPacket.cases) {
      assert.equal(Object.hasOwn(item, "expected"), false);
      const original = packet.cases.find((candidate) => candidate.id === item.id);
      assert.deepEqual(item, original);
      ids.add(item.id);
    }
  }
  assert.equal(ids.size, 24);
});

test("recorded final first attempts replay to the saved score without model calls", () => {
  const temp = mkdtempSync(join(tmpdir(), "multihop-final-replay-"));
  try {
    const output = join(temp, "scored.jsonl");
    execFileSync(
      process.execPath,
      [
        path("multihop-heldout-score.mjs"),
        path("multihop-final-first-results.jsonl"),
        path("multihop-final-first-audit.jsonl.gz"),
        output,
        "final24",
      ],
      { encoding: "utf8" },
    );
    assert.deepEqual(readFileSync(output), read("multihop-final-scored.jsonl"));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("unavailable final evaluations score every expected chain and evidence as missing", () => {
  const data = z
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
    .parse(JSON.parse(read("multihop-final-frozen.json").toString()) as unknown);
  const config = z
    .object({ model: z.string(), reasoningEffort: z.string() })
    .parse(JSON.parse(read("multihop-final-freeze.json").toString()) as unknown);
  const temp = mkdtempSync(join(tmpdir(), "multihop-final-score-"));
  try {
    const results = join(temp, "results.jsonl"),
      audit = join(temp, "audit.jsonl"),
      output = join(temp, "scored.jsonl");
    writeFileSync(
      results,
      data.cases.map((item) => JSON.stringify({ id: item.id, valid: false, pipeline: null })).join("\n") + "\n",
    );
    writeFileSync(
      audit,
      data.cases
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
      [path("multihop-heldout-score.mjs"), results, audit, output, "final24"],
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
      data.cases.reduce(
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
      data.cases.filter((item) => item.expected.sourceLink).length,
    );
    assert.equal(summary.totals.relationships.apiType.fn, data.cases.filter((item) => item.expected.apiType).length);
    assert.equal(
      summary.totals.relationships.typeReact.fn,
      data.cases.reduce((n, item) => n + item.expected.viewSites.length, 0),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
