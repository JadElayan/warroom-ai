import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import * as z from "zod/v4";
test("missing React references cannot earn reference or abstention credit", () => {
  const dir = mkdtempSync(join(tmpdir(), "react-score-"));
  try {
    const path = join(dir, "results.jsonl");
    writeFileSync(
      path,
      JSON.stringify({
        id: "d01a",
        extraction: { raw: { action: "intent", id: "order", componentContracts: [], abstained: true } },
      }) + "\n",
    );
    const result = JSON.parse(
      execFileSync(process.execPath, ["evals/react-score.ts", path], { encoding: "utf8" }),
    ) as unknown;
    const score = z
      .object({
        totals: z.object({
          expected: z.number(),
          matched: z.number(),
          missing: z.number(),
          abstentionCorrect: z.number(),
        }),
      })
      .parse(result);
    assert.deepEqual(score.totals, { expected: 1, matched: 0, missing: 1, abstentionCorrect: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
