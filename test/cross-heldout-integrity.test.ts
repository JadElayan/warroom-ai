import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as z from "zod/v4";
import { extractionPrompt } from "../evals/extraction-input.ts";
import { providerComponentScope } from "../evals/cross-pilot-labels.ts";

const manifest = z
  .object({ dataset: z.string(), datasetSha256: z.string(), guidance: z.string(), guidanceSha256: z.string() })
  .parse(JSON.parse(readFileSync(new URL("../evals/cross-heldout-freeze.json", import.meta.url), "utf8")) as unknown);
const bytes = (file: string) => readFileSync(new URL(`../evals/${file}`, import.meta.url));
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
test("held-out expectations and guidance match their frozen hashes", () => {
  assert.equal(digest(bytes(manifest.dataset)), manifest.datasetSha256);
  assert.equal(digest(bytes(manifest.guidance)), manifest.guidanceSha256);
  const data = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          revision: z.string().regex(/^[a-f0-9]{40}$/),
          expectedLink: z.boolean(),
          expectedEvidence: z.enum(["linked", "nonmatch", "missing"]),
          expectedOutcome: z.enum(["inconclusive", "none"]),
          consumerRequest: z.string(),
          files: z.array(z.object({ path: z.string(), content: z.string() })),
          expectedComponent: z.object({ declaration: z.string() }),
          expectedType: z.object({ declaration: z.string(), symbol: z.string() }),
          expectedPropsType: z.object({ declaration: z.string(), symbol: z.string() }).nullable(),
          expectedProviderScope: z.array(z.object({ evidenceFile: z.string() })),
        }),
      ),
    })
    .parse(JSON.parse(bytes(manifest.dataset).toString("utf8")) as unknown);
  assert.equal(data.cases.length, 20);
  assert.equal(new Set(data.cases.map((item) => item.id)).size, 20);
  assert.deepEqual(
    ["linked", "nonmatch", "missing"].map((kind) => data.cases.filter((item) => item.expectedEvidence === kind).length),
    [14, 3, 3],
  );
  for (const item of data.cases) {
    assert.equal(item.expectedLink, item.expectedEvidence === "linked", item.id);
    const paths = new Set(item.files.map((file) => file.path));
    assert.ok(paths.has(item.expectedComponent.declaration), item.id);
    assert.ok(paths.has(item.expectedType.declaration), item.id);
    if (item.expectedEvidence === "missing") assert.equal(item.expectedPropsType, null, item.id);
    else {
      assert.ok(item.expectedPropsType, item.id);
      assert.ok(paths.has(item.expectedPropsType.declaration), item.id);
      assert.equal(
        JSON.stringify(item.expectedPropsType) === JSON.stringify(item.expectedType),
        item.expectedEvidence === "linked",
        item.id,
      );
    }
    for (const ref of item.expectedProviderScope) assert.ok(paths.has(ref.evidenceFile), item.id);
    for (const ref of providerComponentScope(manifest.dataset, item.id))
      assert.ok(paths.has(ref.evidenceFile), item.id);
    const prompt = extractionPrompt({
      request: item.consumerRequest,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot: item.files,
    });
    assert.doesNotMatch(prompt, /expectedLink|expectedEvidence|expectedOutcome|expectedProviderScope/);
  }
});

test("blinded AI review and held-out run retain complete per-case audit stages", () => {
  const review = z
    .object({
      prompt: z.string(),
      result: z.object({ raw: z.object({ cases: z.array(z.object({ id: z.string() })) }) }),
    })
    .parse(
      JSON.parse(readFileSync(new URL("../evals/cross-heldout-ai-review.jsonl", import.meta.url), "utf8")) as unknown,
    );
  const prompt = z
    .object({ reviewPacket: z.string(), outputSchema: z.unknown() })
    .parse(JSON.parse(review.prompt) as unknown);
  assert.equal(
    prompt.reviewPacket,
    readFileSync(new URL("../evals/cross-heldout-independent-review.md", import.meta.url), "utf8"),
  );
  assert.doesNotMatch(review.prompt, /expectedLink|expectedEvidence|expectedProviderScope|expectedOutcome/);
  assert.equal(new Set(review.result.raw.cases.map((item) => item.id)).size, 20);
  const rows = readFileSync(new URL("../evals/cross-heldout-audit.jsonl", import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => z.object({ id: z.string(), stage: z.string() }).parse(JSON.parse(line) as unknown));
  const expected = [
    "consumerPrompt",
    "providerPrompt",
    "consumerResult",
    "providerResult",
    "siteDiscovery",
    "boundReferences",
    "preflight",
  ];
  for (const { id } of review.result.raw.cases) {
    const stages = new Set(rows.filter((row) => row.id === id).map((row) => row.stage));
    for (const stage of expected) assert.ok(stages.has(stage), `${id}: ${stage}`);
  }
});
