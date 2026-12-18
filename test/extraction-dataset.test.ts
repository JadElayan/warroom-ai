import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod/v4";
import { contractReferences } from "../rooms/contracts.ts";

const item = z.object({
  id: z.string().min(1),
  split: z.enum(["dev", "heldout"]),
  request: z.string().min(1),
  files: z.array(z.string()).min(1),
  expected: contractReferences.unwrap(),
  abstain: z.boolean(),
});
test("extraction dataset has disjoint service splits and valid local evidence", () => {
  const cases = z.array(item).parse(JSON.parse(readFileSync("evals/extraction-cases.json", "utf8")) as unknown);
  assert.ok(cases.length >= 30 && cases.length <= 50);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const dev = new Set<string>(),
    held = new Set<string>();
  for (const c of cases) {
    assert.equal(c.abstain, c.expected.length === 0);
    for (const file of c.files) {
      assert.match(file, /^[a-z0-9-]+\.(?:ts|css)$/);
      assert.ok(existsSync(join("evals/extraction-fixtures/shop", file)));
    }
    for (const ref of c.expected) {
      assert.ok(c.files.includes(ref.evidenceFile));
      if (ref.service) (c.split === "dev" ? dev : held).add(ref.service);
    }
  }
  assert.ok(dev.size >= 2 && held.size >= 2);
  assert.deepEqual(
    [...dev].filter((service) => held.has(service)),
    [],
  );
});

import { extractionPrompt } from "../evals/extraction-input.ts";
test("agent prompt excludes case identifiers and answer keys", () => {
  const record = {
    id: "provider-breaking",
    expected: [{ role: "provider" }],
    request: "Update the page",
    guidance: "Use evidence",
    intentSchema: {},
    outputSchema: {},
    repositorySnapshot: [{ path: "x.ts", content: "export const x = 1" }],
  };
  const prompt = extractionPrompt(record);
  assert.doesNotMatch(prompt, /provider-breaking|"expected"|"provider"/);
  assert.equal((JSON.parse(prompt) as { orderId: string }).orderId, "order");
});
