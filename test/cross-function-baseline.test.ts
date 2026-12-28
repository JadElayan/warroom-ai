import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

test("43 function cross-contract labels were frozen before implementation", () => {
  const raw = readFileSync(new URL("./cross-function-cases.json", import.meta.url));
  const freeze = z
    .object({ sha256: z.string(), cases: z.number() })
    .parse(JSON.parse(readFileSync(new URL("./cross-function-freeze.json", import.meta.url), "utf8")) as unknown);
  assert.equal(createHash("sha256").update(raw).digest("hex"), freeze.sha256);
  const cases = z
    .object({
      cases: z.array(z.object({ id: z.string(), expected: z.enum(["inconclusive", "nonmatch", "missing", "none"]) })),
    })
    .parse(JSON.parse(raw.toString()) as unknown).cases;
  assert.equal(cases.length, 43);
  assert.equal(freeze.cases, cases.length);
  assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);
  const counts = { inconclusive: 0, nonmatch: 0, missing: 0, none: 0 };
  for (const item of cases) counts[item.expected]++;
  assert.deepEqual(counts, { inconclusive: 24, nonmatch: 5, missing: 10, none: 4 });
});
