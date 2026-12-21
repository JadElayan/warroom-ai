import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { functionAdvisories, functionReferences, type FunctionReference } from "../rooms/function-contracts.ts";
import type { Order } from "../rooms/types.ts";
import { extractionPrompt } from "../evals/extraction-input.ts";
const schema = z.object({
  cases: z.array(
    z.object({
      id: z.string().regex(/^[dh]\d\d$/),
      split: z.enum(["dev", "heldout"]),
      request: z.string(),
      files: z.array(z.object({ path: z.string(), content: z.string() })),
      expected: functionReferences.unwrap(),
      abstain: z.boolean(),
    }),
  ),
  pairs: z.array(
    z.object({
      caller: z.string(),
      provider: z.string(),
      callerOrder: z.string().optional(),
      expected: z.enum(["advisory", "inconclusive", "none"]),
    }),
  ),
});
function order(id: string, refs: FunctionReference[]): Order {
  return {
    id,
    title: id,
    owner: id,
    after: "",
    acceptance: "",
    done: false,
    artifact: "",
    intent: { files: [], topics: [], needs: [], provides: [], functionContracts: refs, until: 1, priority: {} },
  };
}
test("function extraction prompts exclude neutral case IDs and labels; pair labels use the matcher", () => {
  const d = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/function-extraction-cases.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(d.cases.length, 12);
  assert.equal(new Set(d.cases.map((c) => c.id)).size, 12);
  for (const c of d.cases) {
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
  }
  for (const p of d.pairs) {
    const first = d.cases.find((c) => c.id === p.caller),
      second = d.cases.find((c) => c.id === p.provider);
    assert.ok(first);
    assert.ok(second);
    assert.equal(first.split, second.split);
    const a = order(p.callerOrder ?? "caller", first.expected),
      b = order("provider", second.expected),
      r = functionAdvisories([a, b], a);
    const actual = r.findings.some((f) => f.result === "advisory")
      ? "advisory"
      : r.findings.some((f) => f.result === "inconclusive")
        ? "inconclusive"
        : "none";
    assert.equal(actual, p.expected);
  }
});

test("expanded function dataset hides labels and separates fresh repositories", () => {
  const data = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/function-extraction-v2.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(data.cases.length, 32);
  assert.equal(new Set(data.cases.map((c) => c.id)).size, 32);
  assert.equal(data.cases.filter((c) => c.split === "dev").length, 16);
  assert.equal(data.cases.filter((c) => c.split === "heldout").length, 16);
  const devPaths = new Set(data.cases.filter((c) => c.split === "dev").flatMap((c) => c.files.map((f) => f.path)));
  assert.ok(data.cases.filter((c) => c.split === "heldout").every((c) => c.files.every((f) => !devPaths.has(f.path))));
  for (const c of data.cases) {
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
  }
  for (const p of data.pairs) {
    const first = data.cases.find((c) => c.id === p.caller),
      second = data.cases.find((c) => c.id === p.provider);
    assert.ok(first);
    assert.ok(second);
    assert.equal(first.split, second.split);
    const a = order(p.callerOrder ?? "caller", first.expected),
      b = order("provider", second.expected),
      result = functionAdvisories([a, b], a);
    const actual = result.findings.some((f) => f.result === "advisory")
      ? "advisory"
      : result.findings.some((f) => f.result === "inconclusive")
        ? "inconclusive"
        : "none";
    assert.equal(actual, p.expected, `${p.caller}/${p.provider}`);
  }
});
