import { test } from "node:test";
import assert from "node:assert/strict";
import { contractReferences } from "../rooms/contracts.ts";
import { databaseReferences } from "../rooms/database-contracts.ts";
import { assessReviewedEvidence } from "../evals/cross-api-evidence.ts";
import { databaseOrderScope } from "../evals/cross-db-api-scope.ts";

const contract = contractReferences.parse([
  {
    role: "provider",
    method: "GET",
    route: "/receipts/:id",
    impact: "unchanged",
    fields: [],
    evidenceFile: "server/route.ts",
  },
])?.[0];
const use = databaseReferences.parse([
  {
    role: "uses",
    identity: { resolution: "resolved", database: "app", schema: "public", table: "receipts" },
    operation: "select",
    columns: ["amount"],
    coverage: "complete",
    evidenceFile: "server/query.ts",
  },
])?.[0];
assert.ok(contract && use);

test("database-only tasks reject contextual API and query uses while mixed tasks retain them", () => {
  assert.equal(databaseOrderScope([], [], false, "/receipts/:id"), true);
  assert.equal(databaseOrderScope([contract], [], false, "/receipts/:id"), false);
  assert.equal(databaseOrderScope([], [use], false, "/receipts/:id"), false);
  assert.equal(databaseOrderScope([contract], [use], true, "/receipts/:id"), true);
  assert.equal(databaseOrderScope([contract], [use], true, "/other"), false);
});

test("only independently substantiated alternative paths support a planned database change", () => {
  const paths = {
    provider: ["migrations/change.sql", "db/assigned-schema.ts"],
    consumer: ["server/query.ts"],
    mapping: ["server/route.ts"],
  };
  const claims = [
    { role: "provider" as const, path: "migrations/change.sql" },
    { role: "provider" as const, path: "db/assigned-schema.ts" },
    { role: "provider" as const, path: "db/context-schema.ts" },
    { role: "provider" as const, path: "server/query.ts" },
    { role: "consumer" as const, path: "server/query.ts" },
    { role: "mapping" as const, path: "server/route.ts" },
  ];
  assert.deepEqual(
    assessReviewedEvidence(claims, paths).map((claim) => claim.supported),
    [true, true, false, false, true, true],
  );
});

test("missing database changes cannot earn credit, while unassigned changes must be absent", async () => {
  const { databaseChangeScope } = await import("../evals/cross-db-api-scope.ts");
  const change = databaseReferences.parse([
    {
      role: "changes",
      identity: { resolution: "unresolved" },
      changes: [{ kind: "unknown" }],
      complete: false,
      evidenceFile: "db/change.sql",
    },
  ])?.[0];
  assert.ok(change);
  assert.equal(databaseChangeScope([], 0, true), false);
  assert.equal(databaseChangeScope([], 0, false), true);
  assert.equal(databaseChangeScope([change], 1, true), true);
  assert.equal(databaseChangeScope([change], 1, false), false);
});

test("unresolved identity cannot claim an unverified database or contradictory known facts", async () => {
  const { unresolvedDatabaseEvidence } = await import("../evals/cross-db-api-scope.ts");
  assert.equal(
    unresolvedDatabaseEvidence(
      { resolution: "unresolved", schema: "public", table: "receipts", revision: "abcdef1" },
      "public",
      "receipts",
      "abcdef1",
    ),
    true,
  );
  assert.equal(
    unresolvedDatabaseEvidence(
      { resolution: "unresolved", database: "invented", schema: "public", table: "receipts" },
      "public",
      "receipts",
      "abcdef1",
    ),
    false,
  );
  assert.equal(
    unresolvedDatabaseEvidence(
      { resolution: "unresolved", schema: "private", table: "receipts" },
      "public",
      "receipts",
      "abcdef1",
    ),
    false,
  );
  assert.equal(
    unresolvedDatabaseEvidence(
      { resolution: "unresolved", schema: "public", table: "other" },
      "public",
      "receipts",
      "abcdef1",
    ),
    false,
  );
  assert.equal(
    unresolvedDatabaseEvidence({ resolution: "unresolved", revision: "abcdef2" }, "public", "receipts", "abcdef1"),
    false,
  );
});

test("service scoring accepts omission only when an unresolved service is expected", async () => {
  const { expectedServiceMatches } = await import("../evals/cross-db-api-scope.ts");
  assert.equal(expectedServiceMatches(undefined, null), true);
  assert.equal(expectedServiceMatches("catalog", null), false);
  assert.equal(expectedServiceMatches(undefined, "catalog"), false);
  assert.equal(expectedServiceMatches("catalog", "catalog"), true);
  assert.equal(expectedServiceMatches("billing", "catalog"), false);
});
