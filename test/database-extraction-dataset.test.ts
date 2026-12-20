import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { databaseAdvisories, databaseReferences, type DatabaseReference } from "../rooms/database-contracts.ts";
import { extractionPrompt } from "../evals/extraction-input.ts";
import type { Order } from "../rooms/types.ts";
const schema = z.array(
  z.object({
    id: z.string().regex(/^[dh]\d\d$/),
    split: z.enum(["dev", "heldout"]),
    request: z.string(),
    files: z.array(z.object({ path: z.string(), content: z.string() })),
    expected: databaseReferences.unwrap(),
    abstain: z.boolean(),
    pair: z.string().optional(),
    pairExpected: z.enum(["advisory", "none", "inconclusive"]).optional(),
  }),
);
function order(id: string, refs: DatabaseReference[]): Order {
  return {
    id,
    title: id,
    owner: id,
    after: "",
    acceptance: "",
    done: false,
    artifact: "",
    intent: { files: [], topics: [], needs: [], provides: [], databaseContracts: refs, until: 1, priority: {} },
  };
}
test("synthetic database labels remain hidden and pair outcomes agree with the matcher", () => {
  const cases = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/database-extraction-cases.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(cases.length, 10);
  assert.equal(new Set(cases.map((c) => c.id)).size, 10);
  assert.equal(cases.filter((c) => c.split === "dev").length, 5);
  assert.equal(cases.filter((c) => c.split === "heldout").length, 5);
  for (const c of cases) {
    const prompt = extractionPrompt({
      request: c.request,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot: c.files,
    });
    assert.equal(prompt.includes('"expected"'), false);
    assert.equal(prompt.includes(`"${c.id}"`), false);
    assert.equal(c.abstain, c.expected.length === 0);
    if (c.pair) {
      const pair = cases.filter((x) => x.pair === c.pair);
      assert.equal(pair.length, 2);
      assert.equal(pair[0]?.split, pair[1]?.split);
      const first = order("a", pair[0]?.expected ?? []),
        second = order("b", pair[1]?.expected ?? []);
      const r = databaseAdvisories([first, second], first);
      const actual = r.findings.some((f) => f.result === "advisory")
        ? "advisory"
        : r.findings.some((f) => f.result === "inconclusive")
          ? "inconclusive"
          : "none";
      assert.equal(actual, c.pairExpected);
    }
  }
});

test("expanded database dataset preserves split isolation and hides labels", () => {
  const cases = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/database-extraction-v2.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(cases.length, 32);
  assert.equal(new Set(cases.map((c) => c.id)).size, 32);
  assert.equal(cases.filter((c) => c.split === "dev").length, 16);
  assert.equal(cases.filter((c) => c.split === "heldout").length, 16);
  const devPaths = new Set(cases.filter((c) => c.split === "dev").flatMap((c) => c.files.map((f) => f.path)));
  assert.ok(cases.filter((c) => c.split === "heldout").every((c) => c.files.every((f) => !devPaths.has(f.path))));
  for (const c of cases) {
    const prompt = extractionPrompt({
      request: c.request,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot: c.files,
    });
    assert.equal(prompt.includes('"expected"'), false);
    assert.equal(prompt.includes('"pairExpected"'), false);
    assert.equal(prompt.includes(`"${c.id}"`), false);
    if (c.pair) {
      const pair = cases.filter((x) => x.pair === c.pair);
      assert.equal(pair.length, 2);
      assert.equal(pair[0]?.split, pair[1]?.split);
      const a = order("a", pair[0]?.expected ?? []),
        b = order("b", pair[1]?.expected ?? []);
      const findings = databaseAdvisories([a, b], a).findings;
      const outcome = findings.some((f) => f.result === "advisory")
        ? "advisory"
        : findings.some((f) => f.result === "inconclusive")
          ? "inconclusive"
          : "none";
      assert.equal(outcome, c.pairExpected);
    }
  }
});

test("fresh write and default fixtures hide labels and preserve paired expectations", () => {
  const cases = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/database-extraction-focus.json", import.meta.url), "utf8")) as unknown,
  );
  const prior = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/database-extraction-v2.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(cases.length, 10);
  assert.equal(new Set(cases.map((c) => c.id)).size, 10);
  assert.ok(cases.every((c) => c.split === "heldout" && !prior.some((p) => p.id === c.id)));
  for (const c of cases) {
    const prompt = extractionPrompt({
      request: c.request,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot: c.files,
    });
    assert.equal(prompt.includes('"expected"'), false);
    assert.equal(prompt.includes('"pairExpected"'), false);
    assert.equal(prompt.includes(`"${c.id}"`), false);
    if (c.pair) {
      const pair = cases.filter((p) => p.pair === c.pair);
      assert.equal(pair.length, 2);
      const a = order("a", pair[0]?.expected ?? []),
        b = order("b", pair[1]?.expected ?? []);
      const findings = databaseAdvisories([a, b], a).findings;
      const result = findings.some((f) => f.result === "advisory")
        ? "advisory"
        : findings.some((f) => f.result === "inconclusive")
          ? "inconclusive"
          : "none";
      assert.equal(result, c.pairExpected);
    }
  }
});
