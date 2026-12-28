import { strict as assert } from "node:assert";
import { test } from "node:test";
import { matchesDatabaseChange } from "../evals/cross-db-api-change.ts";

test("database evaluation scores constraint identities and default classifications", () => {
  const identity = {
    resolution: "resolved" as const,
    database: "app",
    schema: "public",
    table: "items",
    revision: "abcdef1",
  };
  const foreignKey = {
    kind: "add-constraint" as const,
    constraint: "foreign-key" as const,
    column: "parent_id",
    related: identity,
  };
  assert.equal(matchesDatabaseChange(foreignKey, foreignKey), true);
  assert.equal(matchesDatabaseChange(foreignKey, { ...foreignKey, related: { ...identity, table: "other" } }), false);
  const addition = {
    kind: "add-column" as const,
    column: "tag",
    nullability: "not-null" as const,
    supplied: "unknown" as const,
  };
  assert.equal(matchesDatabaseChange(addition, { ...addition, supplied: "compatible" }), false);
  assert.equal(matchesDatabaseChange(addition, addition), true);
  assert.equal(
    matchesDatabaseChange(
      { kind: "rename-column", column: "old", renamedTo: "new" },
      { kind: "rename-column", column: "old", renamedTo: "other" },
    ),
    false,
  );
});
