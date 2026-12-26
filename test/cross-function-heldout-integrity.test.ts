import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
test("held-out function labels, blinded review and first-attempt audits remain frozen", () => {
  const freeze = z
    .object({ sha256: z.string(), guidanceSha256: z.string(), hashes: z.record(z.string(), z.string()) })
    .parse(JSON.parse(load("cross-function-heldout-freeze.json")) as unknown);
  for (const [name, expected] of Object.entries(freeze.hashes)) assert.equal(hash(load(name)), expected);
  const guidance = z.string().parse(JSON.parse(load("cross-function-heldout-guidance.json")) as unknown);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string() })).length(20) })
    .parse(JSON.parse(load("cross-function-heldout-frozen.json")) as unknown).cases;
  assert.equal(new Set(cases.map((item) => item.id)).size, 20);
  const packetText = load("cross-function-heldout-review-packet.json");
  const packet = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())).length(20) })
    .parse(JSON.parse(packetText) as unknown);
  assert.ok(packet.cases.every((item) => !Object.hasOwn(item, "expected")));
  const review = z
    .object({
      packetSha256: z.string(),
      audits: z
        .array(
          z.object({
            prompt: z.string(),
            result: z.object({ raw: z.object({ cases: z.array(z.object({ id: z.string() })) }) }),
          }),
        )
        .length(2),
    })
    .parse(JSON.parse(load("cross-function-heldout-review-audit.json")) as unknown);
  assert.equal(review.packetSha256, hash(packetText));
  assert.deepEqual(
    review.audits.flatMap((audit) => audit.result.raw.cases.map((item) => item.id)).sort(),
    cases.map((item) => item.id).sort(),
  );
  for (const item of review.audits) {
    const prompt = z
      .object({ reviewPacket: z.object({ cases: z.array(z.record(z.string(), z.unknown())) }) })
      .parse(JSON.parse(item.prompt) as unknown);
    assert.ok(prompt.reviewPacket.cases.every((entry) => !Object.hasOwn(entry, "expected")));
    for (const entry of prompt.reviewPacket.cases)
      assert.ok(packet.cases.some((candidate) => JSON.stringify(candidate) === JSON.stringify(entry)));
  }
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
  const results = lines("cross-function-heldout-results.jsonl"),
    audit = lines("cross-function-heldout-audit.jsonl");
  assert.equal(results.length, 20);
  for (const item of cases) {
    assert.equal(results.filter((row) => row.id === item.id).length, 1);
    for (const role of ["consumer", "provider"]) {
      const prompts = audit.filter((event) => event.id === item.id && event.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        audit.filter((event) => event.id === item.id && [role + "Result", role + "Error"].includes(event.stage ?? ""))
          .length,
        1,
      );
      const text = z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt;
      const prompt = z.record(z.string(), z.unknown()).parse(JSON.parse(text) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
    }
  }
});
