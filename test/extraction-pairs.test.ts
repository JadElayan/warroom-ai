import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod/v4";
import { contractReferences } from "../rooms/contracts.ts";
import { pairOutcome } from "../evals/extraction-pairs.ts";

const example = z.object({
  id: z.string(),
  pair: z.string(),
  pairExpected: z.enum(["advisory", "none", "inconclusive"]),
  files: z.array(z.string()),
  expected: contractReferences.unwrap(),
});
test("paired evaluation covers breaking, compatible, unrelated and ambiguous plans", () => {
  const cases = z.array(example).parse(JSON.parse(readFileSync("evals/extraction-pairs.json", "utf8")) as unknown);
  assert.equal(cases.length, 10);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const names = ["break", "compatible", "unrelated", "ambiguous", "additive"];
  for (const name of names) {
    const pair = cases.filter((c) => c.pair === name);
    assert.equal(pair.length, 2);
    const [first, second] = pair;
    assert.ok(first && second);
    assert.equal(first.pairExpected, second.pairExpected);
    assert.equal(pairOutcome(first.expected, second.expected), first.pairExpected);
    for (const c of pair)
      for (const file of c.files) {
        assert.match(file, /^[a-z0-9-]+\.(?:ts|css)$/);
        assert.ok(existsSync(join("evals/extraction-fixtures/shop", file)));
      }
  }
});
test("missing extracted references are unavailable, never a compatible result", () => {
  const one = [
    {
      method: "GET",
      route: "/x",
      role: "consumer" as const,
      impact: "unknown" as const,
      fields: [],
      evidenceFile: "x.ts",
    },
  ];
  assert.equal(pairOutcome(one, []), "unavailable");
  assert.equal(pairOutcome(undefined, one), "unavailable");
  assert.equal(pairOutcome(one, one), "unavailable");
});
