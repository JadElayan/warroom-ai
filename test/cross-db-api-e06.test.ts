import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { contractReferences } from "../rooms/contracts.ts";
import { databaseReferences } from "../rooms/database-contracts.ts";

test("e06 abstention was present in valid raw agent output, not removed by the evaluator", () => {
  const entries = readFileSync(new URL("../evals/cross-db-api-evidence-dev-retry-audit.jsonl", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) =>
      z.object({ id: z.string(), stage: z.string(), value: z.unknown() }).parse(JSON.parse(line) as unknown),
    );
  const rawEvent = entries.find((entry) => entry.id === "e06" && entry.stage === "databaseResult");
  const raw = z.object({ raw: z.unknown() }).parse(rawEvent?.value).raw;
  const schema = z.strictObject({
    contracts: contractReferences.unwrap(),
    databaseContracts: databaseReferences.unwrap(),
    abstained: z.boolean(),
  });
  const parsed = schema.parse(raw);
  assert.equal(parsed.abstained, true);
  assert.equal(parsed.contracts.length, 0);
  assert.deepEqual(
    parsed.databaseContracts.map((ref) => ref.role),
    ["uses"],
  );
  const results = readFileSync(
    new URL("../evals/cross-db-api-evidence-dev-retry-results.jsonl", import.meta.url),
    "utf8",
  )
    .trim()
    .split("\n")
    .map((line) => z.object({ id: z.string(), dbDetails: z.unknown() }).parse(JSON.parse(line) as unknown));
  assert.deepEqual(results.find((result) => result.id === "e06")?.dbDetails, raw);
});
