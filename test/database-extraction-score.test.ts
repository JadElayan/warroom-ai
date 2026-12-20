import { test } from "node:test";
import assert from "node:assert/strict";
import { databaseCompleteness } from "../evals/database-extraction-score.ts";
import type { DatabaseReference } from "../rooms/database-contracts.ts";
const use: DatabaseReference = {
  role: "uses",
  identity: { resolution: "resolved", database: "app", schema: "public", table: "users" },
  operation: "select",
  columns: ["email"],
  coverage: "complete",
  evidenceFile: "src/query.ts",
};
test("database completeness scoring separates false claims, caution and missing evidence", () => {
  assert.equal(databaseCompleteness(use, use), "correct");
  assert.equal(databaseCompleteness({ ...use, coverage: "partial" }, use), "false-complete");
  assert.equal(databaseCompleteness(use, { ...use, columns: [] }), "false-complete");
  assert.equal(databaseCompleteness(use, { ...use, coverage: "partial" }), "unnecessary-incomplete");
  assert.equal(databaseCompleteness(use, undefined), "missing");
});

test("reference matching separates exact identities from same-role fallbacks", async () => {
  const { selectDatabaseReference } = await import("../evals/database-extraction-score.ts");
  const uncertain = { ...use, identity: { resolution: "unresolved" as const, table: "users" } };
  assert.deepEqual(selectDatabaseReference(use, [uncertain], new Set()), { index: 0, exact: false });
  assert.deepEqual(selectDatabaseReference(use, [uncertain, use], new Set()), { index: 1, exact: true });
  assert.deepEqual(selectDatabaseReference(use, [uncertain], new Set([0])), { index: -1, exact: false });
});

test("a missing predicted reference cannot score as an empty write set", async () => {
  const { databaseWrites } = await import("../evals/database-extraction-score.ts");
  assert.equal(databaseWrites(undefined), null);
  assert.deepEqual(databaseWrites(use), []);
  assert.notDeepEqual(databaseWrites(undefined), use.writes ?? []);
});
