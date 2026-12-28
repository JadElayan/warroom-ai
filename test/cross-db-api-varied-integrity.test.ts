import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const lines = (name: string) =>
  load(name)
    .trim()
    .split("\n")
    .map((line) =>
      z
        .object({ id: z.string(), stage: z.string().optional(), value: z.unknown().optional() })
        .parse(JSON.parse(line) as unknown),
    );
test("varied database-to-API labels and guidance are frozen and both review and extraction are blinded", () => {
  const freeze = z
    .object({ sha256: z.string(), guidanceSha256: z.string(), hashes: z.record(z.string(), z.string()) })
    .parse(JSON.parse(load("cross-db-api-varied-freeze.json")) as unknown);
  for (const [name, expected] of Object.entries(freeze.hashes)) assert.equal(hash(load(name)), expected);
  const guidance = z.string().parse(JSON.parse(load("cross-db-api-varied-guidance.json")) as unknown);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  assert.equal(hash(load("cross-db-api-varied-frozen.json")), freeze.sha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string() })) })
    .parse(JSON.parse(load("cross-db-api-varied-frozen.json")) as unknown).cases;
  assert.equal(cases.length, 20);
  assert.equal(new Set(cases.map((item) => item.id)).size, 20);
  const packetText = load("cross-db-api-varied-review-packet.json");
  const packet = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(packetText) as unknown);
  assert.equal(packet.cases.length, 20);
  assert.ok(packet.cases.every((item) => !Object.hasOwn(item, "expected")));
  const review = z
    .object({
      packetSha256: z.string(),
      audits: z.array(
        z.object({
          prompt: z.string(),
          result: z.object({ raw: z.object({ cases: z.array(z.object({ id: z.string() })) }) }),
        }),
      ),
    })
    .parse(JSON.parse(load("cross-db-api-varied-review-audit.json")) as unknown);
  assert.equal(review.packetSha256, hash(packetText));
  assert.equal(review.audits.length, 2);
  const reviewed = review.audits.flatMap((item) => item.result.raw.cases);
  assert.deepEqual(reviewed.map((item) => item.id).sort(), cases.map((item) => item.id).sort());
  for (const item of review.audits) {
    const prompt = z
      .object({ reviewPacket: z.object({ cases: z.array(z.record(z.string(), z.unknown())) }) })
      .parse(JSON.parse(item.prompt) as unknown);
    assert.ok(prompt.reviewPacket.cases.every((entry) => !Object.hasOwn(entry, "expected")));
    for (const entry of prompt.reviewPacket.cases)
      assert.ok(packet.cases.some((candidate) => JSON.stringify(candidate) === JSON.stringify(entry)));
  }
  const results = lines("cross-db-api-varied-results.jsonl"),
    audit = lines("cross-db-api-varied-audit.jsonl");
  assert.equal(results.length, 20);
  for (const item of cases) {
    assert.equal(results.filter((entry) => entry.id === item.id).length, 1);
    for (const role of ["api", "database"]) {
      const prompts = audit.filter((entry) => entry.id === item.id && entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        audit.filter((entry) => entry.id === item.id && [role + "Result", role + "Error"].includes(entry.stage ?? ""))
          .length,
        1,
      );
      const promptText = z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt;
      const prompt = z.record(z.string(), z.unknown()).parse(JSON.parse(promptText) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
    }
  }
});
