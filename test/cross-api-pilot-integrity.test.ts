import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
test("API pilot expectations are frozen and omitted from all agent prompts", () => {
  const raw = load("cross-api-pilot.json");
  const manifest = z.object({ sha256: z.string() }).parse(JSON.parse(load("cross-api-pilot-freeze.json")) as unknown);
  assert.equal(createHash("sha256").update(raw).digest("hex"), manifest.sha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string(), expected: z.unknown() })) })
    .parse(JSON.parse(raw) as unknown).cases;
  assert.equal(cases.length, 8);
  const entries = load("cross-api-pilot-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), data: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const stage of ["consumerPrompt", "providerPrompt", "consumerResult", "providerResult", "preflight"])
      assert.equal(own.filter((entry) => entry.stage === stage).length, 1);
    for (const entry of own.filter((entry) => entry.stage.endsWith("Prompt"))) {
      const data = z.object({ prompt: z.string() }).parse(entry.data);
      const prompt = z.record(z.string(), z.unknown()).parse(JSON.parse(data.prompt) as unknown);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "scenario"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});

test("evidence development cases are frozen, blind, and audit every local validation", () => {
  const raw = load("cross-api-evidence-dev.json");
  const manifest = z
    .object({ sha256: z.string() })
    .parse(JSON.parse(load("cross-api-evidence-dev-freeze.json")) as unknown);
  assert.equal(createHash("sha256").update(raw).digest("hex"), manifest.sha256);
  const cases = z.object({ cases: z.array(z.object({ id: z.string() })) }).parse(JSON.parse(raw) as unknown).cases;
  assert.equal(cases.length, 7);
  const entries = load("cross-api-evidence-dev-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), data: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const stage of [
      "consumerPrompt",
      "providerPrompt",
      "consumerResult",
      "providerResult",
      "evidenceValidation",
      "preflight",
    ])
      assert.equal(own.filter((entry) => entry.stage === stage).length, 1);
    for (const entry of own.filter((entry) => entry.stage.endsWith("Prompt"))) {
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(entry.data).prompt) as unknown);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "scenario"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});

test("held-out API review and extraction remain blinded, frozen, and auditable", () => {
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const raw = load("cross-api-heldout-frozen.json"),
    packet = load("cross-api-heldout-review-packet.json");
  const review = load("cross-api-heldout-review.jsonl"),
    decisions = load("cross-api-heldout-review-decisions.md");
  const manifest = z
    .object({
      sha256: z.string(),
      guidanceSha256: z.string(),
      reviewPacketSha256: z.string(),
      reviewAuditSha256: z.string(),
      reviewDecisionsSha256: z.string(),
      asExecutedSha256: z.string(),
      asExecutedDecisionsSha256: z.string(),
    })
    .parse(JSON.parse(load("cross-api-heldout-freeze.json")) as unknown);
  assert.equal(hash(raw), manifest.sha256);
  assert.equal(hash(packet), manifest.reviewPacketSha256);
  assert.equal(hash(review), manifest.reviewAuditSha256);
  assert.equal(hash(decisions), manifest.reviewDecisionsSha256);
  const original = load("cross-api-heldout-as-executed.txt");
  const originalManifest = z
    .object({ sha256: z.string(), reviewDecisionsSha256: z.string() })
    .parse(JSON.parse(load("cross-api-heldout-freeze-as-executed.txt")) as unknown);
  assert.equal(hash(original), manifest.asExecutedSha256);
  assert.equal(originalManifest.sha256, manifest.asExecutedSha256);
  assert.equal(hash(load("cross-api-heldout-decisions-as-executed.txt")), manifest.asExecutedDecisionsSha256);
  assert.equal(originalManifest.reviewDecisionsSha256, manifest.asExecutedDecisionsSha256);
  assert.deepEqual(JSON.parse(raw) as unknown, JSON.parse(original) as unknown);
  const frozenGuidance = z.string().parse(JSON.parse(load("cross-api-heldout-guidance.json")) as unknown);
  assert.equal(hash(frozenGuidance), manifest.guidanceSha256);
  const firstPrompt = load("cross-api-heldout-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ stage: z.string(), data: z.unknown() }).parse(JSON.parse(line) as unknown))
    .find((entry) => entry.stage === "consumerPrompt");
  const prompt = z.object({ prompt: z.string() }).parse(firstPrompt?.data).prompt;
  assert.equal(z.object({ guidance: z.string() }).parse(JSON.parse(prompt) as unknown).guidance, frozenGuidance);
  const cases = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          files: z.unknown(),
          consumerRequest: z.string(),
          providerRequest: z.string(),
          revision: z.string(),
        }),
      ),
    })
    .parse(JSON.parse(raw) as unknown).cases;
  const rawPacket = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(packet) as unknown);
  for (const item of rawPacket.cases) assert.equal(Object.hasOwn(item, "expected"), false);
  const reviewAudit = z.object({ prompt: z.string() }).parse(JSON.parse(review) as unknown);
  const sent = z.object({ reviewPacket: z.unknown() }).parse(JSON.parse(reviewAudit.prompt) as unknown);
  assert.deepEqual(sent.reviewPacket, JSON.parse(packet) as unknown);
  const blinded = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          files: z.unknown(),
          consumerRequest: z.string(),
          providerRequest: z.string(),
          revision: z.string(),
        }),
      ),
    })
    .parse(JSON.parse(packet) as unknown).cases;
  assert.equal(cases.length, 20);
  assert.deepEqual(blinded, cases);
  const rows = load("cross-api-heldout-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string() }).parse(JSON.parse(line) as unknown));
  assert.equal(rows.length, 20);
  assert.equal(new Set(rows.map((row) => row.id)).size, 20);
  const entries = load("cross-api-heldout-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), data: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const role of ["consumer", "provider"]) {
      assert.equal(own.filter((entry) => entry.stage === role + "Prompt").length, 1);
      assert.equal(own.filter((entry) => [role + "Result", role + "Error"].includes(entry.stage)).length, 1);
      const entry = own.find((candidate) => candidate.stage === role + "Prompt");
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(entry?.data).prompt) as unknown);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
    assert.equal(own.filter((entry) => ["preflight", "pipelineError"].includes(entry.stage)).length <= 1, true);
  }
});

test("transformation development cases and guidance are frozen and withheld from agent labels", () => {
  const raw = load("cross-api-transform-dev.json"),
    guidance = z.string().parse(JSON.parse(load("cross-api-transform-dev-guidance.json")) as unknown);
  const manifest = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-api-transform-dev-freeze.json")) as unknown);
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  assert.equal(hash(raw), manifest.sha256);
  assert.equal(hash(guidance), manifest.guidanceSha256);
  const cases = z.object({ cases: z.array(z.object({ id: z.string() })) }).parse(JSON.parse(raw) as unknown).cases;
  assert.equal(cases.length, 6);
  const entries = load("cross-api-transform-dev-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), data: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const role of ["consumer", "provider"]) {
      const prompts = own.filter((entry) => entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.data).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(own.filter((entry) => [role + "Result", role + "Error"].includes(entry.stage)).length, 1);
    }
  }
});

test("final API held-out review, labels and extraction audit remain frozen and blind", () => {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const raw = load("cross-api-final-frozen.json"),
    packet = load("cross-api-final-review-packet.json");
  const review = load("cross-api-final-review.jsonl"),
    decisions = load("cross-api-final-review-decisions.md"),
    guidance = z.string().parse(JSON.parse(load("cross-api-final-guidance.json")) as unknown);
  const manifest = z
    .object({
      sha256: z.string(),
      guidanceSha256: z.string(),
      reviewPacketSha256: z.string(),
      reviewAuditSha256: z.string(),
      reviewDecisionsSha256: z.string(),
    })
    .parse(JSON.parse(load("cross-api-final-freeze.json")) as unknown);
  assert.equal(hash(raw), manifest.sha256);
  assert.equal(hash(packet), manifest.reviewPacketSha256);
  assert.equal(hash(review), manifest.reviewAuditSha256);
  assert.equal(hash(decisions), manifest.reviewDecisionsSha256);
  assert.equal(hash(guidance), manifest.guidanceSha256);
  const rawPacket = z
    .object({ cases: z.array(z.record(z.string(), z.unknown())) })
    .parse(JSON.parse(packet) as unknown);
  assert.equal(rawPacket.cases.length, 20);
  for (const item of rawPacket.cases) assert.equal(Object.hasOwn(item, "expected"), false);
  const sent = z.object({ prompt: z.string() }).parse(JSON.parse(review) as unknown);
  assert.deepEqual(
    z.object({ reviewPacket: z.unknown() }).parse(JSON.parse(sent.prompt) as unknown).reviewPacket,
    JSON.parse(packet) as unknown,
  );
  const cases = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          files: z.unknown(),
          consumerRequest: z.string(),
          providerRequest: z.string(),
          revision: z.string(),
        }),
      ),
    })
    .parse(JSON.parse(raw) as unknown).cases;
  const blinded = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          files: z.unknown(),
          consumerRequest: z.string(),
          providerRequest: z.string(),
          revision: z.string(),
        }),
      ),
    })
    .parse(JSON.parse(packet) as unknown).cases;
  assert.deepEqual(cases, blinded);
  const rows = load("cross-api-final-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string() }).parse(JSON.parse(line) as unknown));
  assert.equal(rows.length, 20);
  assert.equal(new Set(rows.map((row) => row.id)).size, 20);
  const entries = load("cross-api-final-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), data: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const role of ["consumer", "provider"]) {
      const prompts = own.filter((entry) => entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(own.filter((entry) => [role + "Result", role + "Error"].includes(entry.stage)).length, 1);
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.data).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});
