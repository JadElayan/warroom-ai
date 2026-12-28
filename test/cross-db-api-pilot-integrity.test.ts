import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

const load = (name: string) => readFileSync(new URL(`../evals/${name}`, import.meta.url), "utf8");
test("database-to-API pilot labels, guidance and blind audit remain frozen", () => {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const manifestSchema = z.object({ sha256: z.string(), guidanceSha256: z.string() });
  const initial = load("cross-db-api-pilot.json"),
    current = load("cross-db-api-pilot-v2.json");
  const firstFreeze = manifestSchema.parse(JSON.parse(load("cross-db-api-pilot-freeze.json")) as unknown);
  const freeze = manifestSchema.parse(JSON.parse(load("cross-db-api-pilot-v2-freeze.json")) as unknown);
  const guidance = z.string().parse(JSON.parse(load("cross-db-api-pilot-guidance.json")) as unknown);
  assert.equal(hash(initial), firstFreeze.sha256);
  assert.equal(hash(current), freeze.sha256);
  assert.equal(hash(guidance), firstFreeze.guidanceSha256);
  assert.equal(hash(guidance), freeze.guidanceSha256);
  const schema = z.object({ cases: z.array(z.object({ id: z.string(), expected: z.unknown() })) });
  const oldCases = schema.parse(JSON.parse(initial) as unknown).cases,
    cases = schema.parse(JSON.parse(current) as unknown).cases;
  assert.equal(cases.length, 10);
  assert.deepEqual(cases, oldCases);
  const rows = load("cross-db-api-pilot-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string() }).parse(JSON.parse(line) as unknown));
  assert.equal(rows.length, 10);
  assert.equal(new Set(rows.map((row) => row.id)).size, 10);
  const entries = load("cross-db-api-pilot-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), value: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const role of ["api", "database"]) {
      const prompts = own.filter((entry) => entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(own.filter((entry) => [role + "Result", role + "Error"].includes(entry.stage)).length, 1);
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "scenario"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});

test("database evidence development pilot is frozen, blind and audits both agents", () => {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const raw = load("cross-db-api-evidence-dev.json"),
    guidance = z.string().parse(JSON.parse(load("cross-db-api-evidence-dev-guidance.json")) as unknown);
  const manifest = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-db-api-evidence-dev-freeze.json")) as unknown);
  assert.equal(hash(raw), manifest.sha256);
  assert.equal(hash(guidance), manifest.guidanceSha256);
  const cases = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          databaseRequest: z.string(),
          expected: z.object({
            databaseEvidence: z.string(),
            databaseEvidenceAlternatives: z.array(z.string()).optional(),
          }),
        }),
      ),
    })
    .parse(JSON.parse(raw) as unknown).cases;
  assert.equal(cases.length, 6);
  const alternative = cases.find((item) => item.id === "e06");
  assert.ok(alternative);
  assert.equal(alternative.expected.databaseEvidenceAlternatives?.length, 1);
  for (const path of [
    alternative.expected.databaseEvidence,
    ...(alternative.expected.databaseEvidenceAlternatives ?? []),
  ])
    assert.ok(alternative.databaseRequest.includes(path));
  for (const item of cases.filter((item) => item.id !== "e06"))
    assert.equal(item.expected.databaseEvidenceAlternatives, undefined);
  const rows = load("cross-db-api-evidence-dev-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string() }).parse(JSON.parse(line) as unknown));
  assert.equal(rows.length, 6);
  assert.equal(new Set(rows.map((row) => row.id)).size, 6);
  const entries = load("cross-db-api-evidence-dev-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), value: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const role of ["api", "database"]) {
      const prompts = own.filter((entry) => entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(own.filter((entry) => [role + "Result", role + "Error"].includes(entry.stage)).length, 1);
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "scenario"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});

test("resumed evidence pilot preserves both attempts and retries only unavailable cases", () => {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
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
    .parse(JSON.parse(load("cross-db-api-evidence-dev-combined-manifest.json")) as unknown);
  for (const [name, expected] of [
    ["cross-db-api-evidence-dev-results.jsonl", manifest.originalResultsSha256],
    ["cross-db-api-evidence-dev-audit.jsonl", manifest.originalAuditSha256],
    ["cross-db-api-evidence-dev-retry-results.jsonl", manifest.retryResultsSha256],
    ["cross-db-api-evidence-dev-retry-audit.jsonl", manifest.retryAuditSha256],
    ["cross-db-api-evidence-dev-combined-results.jsonl", manifest.combinedResultsSha256],
    ["cross-db-api-evidence-dev-combined-audit.jsonl", manifest.combinedAuditSha256],
  ] as const)
    assert.equal(hash(load(name)), expected);
  assert.deepEqual(manifest.retried, ["e05", "e06"]);
  const resultSchema = z.object({ id: z.string(), pipelineError: z.string().nullable() });
  const readRows = (name: string) =>
    load(name)
      .trim()
      .split("\n")
      .map((line) => resultSchema.parse(JSON.parse(line) as unknown));
  const originals = readRows("cross-db-api-evidence-dev-results.jsonl"),
    retries = readRows("cross-db-api-evidence-dev-retry-results.jsonl"),
    combined = readRows("cross-db-api-evidence-dev-combined-results.jsonl");
  assert.deepEqual(
    originals
      .filter((row) => row.pipelineError !== null)
      .map((row) => row.id)
      .sort(),
    manifest.retried,
  );
  assert.deepEqual(retries.map((row) => row.id).sort(), manifest.retried);
  assert.equal(combined.length, 6);
  assert.equal(combined.filter((row) => row.pipelineError !== null).length, 0);
});

test("four-case mixed-role pilot preserves frozen labels, guidance and first-attempt audit", () => {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const raw = load("cross-db-api-mixed-dev.json"),
    guidance = z.string().parse(JSON.parse(load("cross-db-api-mixed-dev-guidance.json")) as unknown);
  const manifest = z
    .object({ sha256: z.string(), guidanceSha256: z.string() })
    .parse(JSON.parse(load("cross-db-api-mixed-dev-freeze.json")) as unknown);
  assert.equal(hash(raw), manifest.sha256);
  assert.equal(hash(guidance), manifest.guidanceSha256);
  const cases = z.object({ cases: z.array(z.object({ id: z.string() })) }).parse(JSON.parse(raw) as unknown).cases;
  assert.equal(cases.length, 4);
  const entries = load("cross-db-api-mixed-dev-audit.jsonl")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), value: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  for (const item of cases) {
    const own = entries.filter((entry) => entry.id === item.id);
    for (const role of ["api", "database"]) {
      const prompts = own.filter((entry) => entry.stage === role + "Prompt");
      assert.equal(prompts.length, 1);
      assert.equal(own.filter((entry) => [role + "Result", role + "Error"].includes(entry.stage)).length, 1);
      const prompt = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.object({ prompt: z.string() }).parse(prompts[0]?.value).prompt) as unknown);
      assert.equal(prompt.guidance, guidance);
      assert.equal(Object.hasOwn(prompt, "expected"), false);
      assert.equal(Object.hasOwn(prompt, "id"), false);
    }
  }
});

test("mixed pilot uncertainty controls retain known work without inventing changes or aliases", () => {
  const schema = z.object({
    id: z.string(),
    apiDetails: z.object({
      contracts: z.array(
        z.object({ databaseLinks: z.array(z.object({ identity: z.record(z.string(), z.unknown()) })).optional() }),
      ),
    }),
    dbDetails: z.object({
      contracts: z.array(z.unknown()),
      databaseContracts: z.array(z.object({ role: z.string(), identity: z.record(z.string(), z.unknown()) })),
    }),
  });
  const rows = load("cross-db-api-mixed-dev-results.jsonl")
    .trim()
    .split("\n")
    .map((line) => schema.parse(JSON.parse(line) as unknown));
  const unknown = rows.find((row) => row.id === "m03"),
    noChange = rows.find((row) => row.id === "m04");
  assert.ok(unknown && noChange);
  const identity = unknown.apiDetails.contracts[0]?.databaseLinks?.[0]?.identity;
  assert.equal(identity?.resolution, "unresolved");
  assert.equal(identity.database, undefined);
  assert.ok(
    unknown.dbDetails.databaseContracts.some(
      (reference) =>
        reference.role === "changes" &&
        reference.identity.resolution === "unresolved" &&
        reference.identity.database === undefined,
    ),
  );
  assert.equal(
    noChange.dbDetails.databaseContracts.some((reference) => reference.role === "changes"),
    false,
  );
  assert.equal(noChange.dbDetails.contracts.length, 1);
});
