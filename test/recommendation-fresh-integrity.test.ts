import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as z from "zod/v4";
const read = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url));
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const record = z.looseObject({ id: z.string() });
const packetBytes = read("recommendation-fresh-packet.json.txt"),
  labelBytes = read("recommendation-fresh-labels.json.txt"),
  auditBytes = read("recommendation-fresh-review-audit.jsonl");
const freeze = z
  .object({ packetSha256: z.string(), reviewAuditSha256: z.string(), labelsSha256: z.string(), caseCount: z.number() })
  .parse(JSON.parse(read("recommendation-fresh-freeze.json").toString()) as unknown);
const packet = z.object({ cases: z.array(record) }).parse(JSON.parse(packetBytes.toString()) as unknown);
const labels = z.object({ cases: z.array(record) }).parse(JSON.parse(labelBytes.toString()) as unknown);
const batches = auditBytes
  .toString()
  .trim()
  .split("\n")
  .map((line) =>
    z
      .object({
        packetSha256: z.string(),
        prompt: z.string(),
        result: z.object({ raw: z.object({ cases: z.array(record) }) }),
      })
      .parse(JSON.parse(line) as unknown),
  );
test("fresh expectations and blinded review are bound to the frozen 24-case packet", () => {
  assert.equal(sha(packetBytes), freeze.packetSha256);
  assert.equal(sha(labelBytes), freeze.labelsSha256);
  assert.equal(sha(auditBytes), freeze.reviewAuditSha256);
  assert.equal(freeze.caseCount, 24);
  assert.equal(packet.cases.length, 24);
  assert.equal(labels.cases.length, 24);
  assert.equal(batches.length, 3);
  assert.deepEqual(packet.cases.map((x) => x.id).sort(), labels.cases.map((x) => x.id).sort());
  const reviewed: string[] = [];
  for (const batch of batches) {
    assert.equal(batch.packetSha256, freeze.packetSha256);
    const prompt = z.object({ cases: z.array(record) }).parse(JSON.parse(batch.prompt) as unknown);
    for (const item of prompt.cases) {
      assert.deepEqual(
        item,
        packet.cases.find((x) => x.id === item.id),
      );
      assert.doesNotMatch(JSON.stringify(item), /"(?:expected|options|prediction|score)"\s*:/i);
    }
    assert.deepEqual(batch.result.raw.cases.map((x) => x.id).sort(), prompt.cases.map((x) => x.id).sort());
    reviewed.push(...batch.result.raw.cases.map((x) => x.id));
  }
  assert.equal(new Set(reviewed).size, 24);
});
