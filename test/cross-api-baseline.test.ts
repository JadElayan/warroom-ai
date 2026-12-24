import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

export const apiCases = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        description: z.string(),
        expected: z.enum(["inconclusive", "nonmatch", "missing"]),
        setup: z.record(z.string(), z.unknown()),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./cross-api-cases.json", import.meta.url), "utf8")) as unknown).cases;

test("36 API-to-TypeScript scenarios establish labels before matcher implementation", () => {
  assert.equal(apiCases.length, 36);
  assert.equal(new Set(apiCases.map((item) => item.id)).size, 36);
  const counts = { inconclusive: 0, nonmatch: 0, missing: 0 };
  for (const item of apiCases) counts[item.expected]++;
  assert.deepEqual(counts, { inconclusive: 18, nonmatch: 7, missing: 11 });
});
