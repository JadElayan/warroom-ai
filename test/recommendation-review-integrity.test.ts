import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as z from "zod/v4";

const packet = JSON.parse(
  readFileSync(new URL("../evals/recommendation-blind-review-packet.json", import.meta.url), "utf8"),
) as unknown;
const packetSchema = z.object({ cases: z.array(z.looseObject({ id: z.string() })) });
const parsed = packetSchema.parse(packet);
const audit = readFileSync(new URL("../evals/recommendation-blind-review-audit.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((line) =>
    z
      .object({
        packetSha256: z.string(),
        prompt: z.string(),
        result: z.object({ raw: z.object({ cases: z.array(z.looseObject({ id: z.string() })) }) }),
      })
      .parse(JSON.parse(line) as unknown),
  );

test("blinded recommendation review is complete, label-free and bound to its packet", () => {
  assert.equal(parsed.cases.length, 48);
  assert.equal(new Set(parsed.cases.map((item) => item.id)).size, 48);
  const canonical = JSON.stringify(packet, null, 2) + "\n";
  const hash = createHash("sha256").update(canonical).digest("hex");
  assert.equal(audit.length, 6);
  const ids: string[] = [];
  for (const batch of audit) {
    assert.equal(batch.packetSha256, hash);
    const prompt = z
      .object({ cases: z.array(z.looseObject({ id: z.string() })) })
      .parse(JSON.parse(batch.prompt) as unknown);
    for (const item of prompt.cases) {
      assert.deepEqual(
        item,
        parsed.cases.find((candidate) => candidate.id === item.id),
      );
      assert.doesNotMatch(JSON.stringify(item), /"(?:expected|prediction|score)"\s*:/i);
    }
    assert.deepEqual(batch.result.raw.cases.map((item) => item.id).sort(), prompt.cases.map((item) => item.id).sort());
    ids.push(...batch.result.raw.cases.map((item) => item.id));
  }
  assert.equal(new Set(ids).size, 48);
});
