import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as z from "zod/v4";

test("historical reviews replay without inventing missing verdicts", () => {
  const output = execFileSync(
    process.execPath,
    [
      "evals/jsx-heldout-replay.ts",
      ...["results", "b", "c", "d", "e"].map((name) => `evals/jsx-final-heldout-${name}.jsonl`),
    ],
    { encoding: "utf8" },
  );
  const rows = z
    .array(
      z.object({
        id: z.string(),
        status: z.string(),
        matchesOriginal: z.boolean().optional(),
        candidateCount: z.number().optional(),
      }),
    )
    .parse(JSON.parse(output) as unknown);
  assert.equal(rows.length, 24);
  assert.equal(rows.filter((row) => row.status === "replayed" && row.matchesOriginal).length, 20);
  assert.equal(rows.filter((row) => row.status === "negative" && row.matchesOriginal).length, 2);
  assert.deepEqual(
    rows.filter((row) => row.status === "missing-original-review").map((row) => [row.id, row.candidateCount]),
    [
      ["h10", 2],
      ["h22", 2],
    ],
  );
  assert.equal(rows.filter((row) => row.status === "unreplayable").length, 0);
});
