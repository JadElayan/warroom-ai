import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as z from "zod/v4";

test("40 database-to-API labels were frozen before matcher implementation", () => {
  const raw = readFileSync(new URL("./cross-db-api-cases.json", import.meta.url));
  const manifest = z
    .object({ sha256: z.string() })
    .parse(JSON.parse(readFileSync(new URL("./cross-db-api-freeze.json", import.meta.url), "utf8")) as unknown);
  assert.equal(createHash("sha256").update(raw).digest("hex"), manifest.sha256);
  const cases = z
    .object({ cases: z.array(z.object({ id: z.string(), expected: z.enum(["inconclusive", "nonmatch", "missing"]) })) })
    .parse(JSON.parse(raw.toString()) as unknown).cases;
  assert.equal(cases.length, 40);
  assert.equal(new Set(cases.map((item) => item.id)).size, 40);
  const counts = { inconclusive: 0, nonmatch: 0, missing: 0 };
  for (const item of cases) counts[item.expected]++;
  assert.deepEqual(counts, { inconclusive: 27, nonmatch: 5, missing: 8 });
});
