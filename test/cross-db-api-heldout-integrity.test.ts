import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
test("held-out database-to-API expectations, reviewer packet and extraction audits are frozen and blinded", () => {
  const manifest = z
    .object({ sha256: z.string(), guidanceSha256: z.string(), hashes: z.record(z.string(), z.string()) })
    .parse(JSON.parse(load("cross-db-api-heldout-freeze.json")) as unknown);
  for (const [file, digest] of Object.entries(manifest.hashes)) assert.equal(hash(load(file)), digest);
  const guidance = z.string().parse(JSON.parse(load("cross-db-api-heldout-guidance.json")) as unknown);
  assert.equal(hash(guidance), manifest.guidanceSha256);
  assert.equal(hash(load("cross-db-api-heldout-frozen.json")), manifest.sha256);
  const dataSchema = z.object({ cases: z.array(z.object({ id: z.string(), expected: z.unknown() })) });
  const cases = dataSchema.parse(JSON.parse(load("cross-db-api-heldout-frozen.json")) as unknown).cases;
  assert.equal(cases.length, 20);
  const packet = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(load("cross-db-api-heldout-review-packet.json")) as unknown);
  assert.equal(packet.cases.length, 20);
  assert.ok(packet.cases.every((item) => !Object.hasOwn(item, "expected") && !Object.hasOwn(item, "scenario")));
  const review = z
    .object({ packetSha256: z.string(), prompt: z.string() })
    .parse(JSON.parse(load("cross-db-api-heldout-review-audit.json")) as unknown);
  assert.equal(review.packetSha256, hash(load("cross-db-api-heldout-review-packet.json")));
  const reviewPrompt = z.object({ reviewPacket: z.unknown() }).parse(JSON.parse(review.prompt) as unknown);
  assert.deepEqual(reviewPrompt.reviewPacket, packet);
  const entries = load("cross-db-api-heldout-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), value: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  const results = load("cross-db-api-heldout-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string() }).parse(JSON.parse(line) as unknown));
  assert.equal(results.length, 20);
  assert.equal(new Set(results.map((row) => row.id)).size, 20);
  for (const item of cases) {
    assert.equal(results.filter((row) => row.id === item.id).length, 1);
    for (const role of ["api", "database"]) {
      const prompts = entries.filter((entry) => entry.id === item.id && entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        entries.filter((entry) => entry.id === item.id && [role + "Result", role + "Error"].includes(entry.stage))
          .length,
        1,
      );
      const promptText = z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt;
      const prompt = z.record(z.string(), z.unknown()).parse(JSON.parse(promptText) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});

test("dispute review and six-case development pilot preserve blinded audit and frozen inputs", () => {
  const packetText = load("cross-db-api-dispute-review-packet.json");
  const packet = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(packetText) as unknown);
  assert.equal(packet.cases.length, 4);
  assert.ok(packet.cases.every((item) => !Object.hasOwn(item, "expected") && !Object.hasOwn(item, "prediction")));
  const review = z
    .object({ packetSha256: z.string(), prompt: z.string() })
    .parse(JSON.parse(load("cross-db-api-dispute-review-audit.json")) as unknown);
  assert.equal(review.packetSha256, hash(packetText));
  const reviewed = z.object({ packet: z.unknown() }).parse(JSON.parse(review.prompt) as unknown);
  assert.deepEqual(reviewed.packet, JSON.parse(packetText) as unknown);
  const freeze = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-db-api-relation-dev-freeze.json")) as unknown);
  assert.equal(hash(load("cross-db-api-relation-dev.json")), freeze.sha256);
  const guidance = z.string().parse(JSON.parse(load("cross-db-api-relation-dev-guidance.json")) as unknown);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string() })) })
    .parse(JSON.parse(load("cross-db-api-relation-dev.json")) as unknown).cases;
  assert.equal(cases.length, 6);
  const entries = load("cross-db-api-relation-dev-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), value: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  const results = load("cross-db-api-relation-dev-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string() }).parse(JSON.parse(line) as unknown));
  assert.equal(results.length, 6);
  for (const item of cases) {
    assert.equal(results.filter((row) => row.id === item.id).length, 1);
    for (const role of ["api", "database"]) {
      const prompts = entries.filter((entry) => entry.id === item.id && entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        entries.filter((entry) => entry.id === item.id && [role + "Result", role + "Error"].includes(entry.stage))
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

test("service identity development pilot preserves frozen inputs and blinded first-attempt audits", () => {
  const freeze = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-db-api-service-dev-freeze.json")) as unknown);
  assert.equal(hash(load("cross-db-api-service-dev.json")), freeze.sha256);
  const guidance = z.string().parse(JSON.parse(load("cross-db-api-service-dev-guidance.json")) as unknown);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string() })) })
    .parse(JSON.parse(load("cross-db-api-service-dev.json")) as unknown).cases;
  assert.equal(cases.length, 6);
  const parseLines = (name: string) =>
    load(name)
      .trim()
      .split("\n")
      .map((line) =>
        z
          .object({ id: z.string(), stage: z.string().optional(), value: z.unknown().optional() })
          .parse(JSON.parse(line) as unknown),
      );
  const entries = parseLines("cross-db-api-service-dev-audit.jsonl"),
    results = parseLines("cross-db-api-service-dev-results.jsonl");
  assert.equal(results.length, 6);
  for (const item of cases) {
    assert.equal(results.filter((row) => row.id === item.id).length, 1);
    for (const role of ["api", "database"]) {
      const prompts = entries.filter((entry) => entry.id === item.id && entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(
        entries.filter((entry) => entry.id === item.id && [role + "Result", role + "Error"].includes(entry.stage ?? ""))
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
