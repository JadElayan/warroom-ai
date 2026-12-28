import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSnapshotEvidence } from "../evals/cross-api-evidence.ts";

test("local snapshot evidence validation rejects unsafe, absent and ambiguous paths without substitution", () => {
  const files = [
    { path: "src/client.ts" },
    { path: "src/provider.ts" },
    { path: "src/duplicate.ts" },
    { path: "src/duplicate.ts" },
  ];
  const claims = [
    { role: "provider" as const, path: "src/provider.ts" },
    { role: "mapping" as const, path: "src/client.ts" },
    { role: "consumer" as const, path: "src/missing.ts" },
    { role: "provider" as const, path: "src/duplicate.ts" },
    { role: "mapping" as const, path: "../secret.env" },
  ];
  assert.deepEqual(
    validateSnapshotEvidence(files, claims).map((claim) => claim.result),
    ["present", "present", "missing", "ambiguous", "invalid"],
  );
  assert.equal(validateSnapshotEvidence(files, claims)[2]?.path, "src/missing.ts");
  assert.throws(() =>
    validateSnapshotEvidence(
      Array.from({ length: 101 }, () => ({ path: "src/a.ts" })),
      [],
    ),
  );
});

test("path presence alone does not assert a role or source relationship", () => {
  const result = validateSnapshotEvidence([{ path: "src/client.ts" }], [{ role: "provider", path: "src/client.ts" }]);
  assert.deepEqual(result, [{ role: "provider", path: "src/client.ts", result: "present" }]);
});

test("role attribution uses independently reviewed assertions, allowing alternatives only when evidenced", async () => {
  const { assessReviewedEvidence } = await import("../evals/cross-api-evidence.ts");
  const reviewed = {
    provider: ["api/handler.ts", "api/public-schema.ts"],
    consumer: ["ui/view.ts"],
    mapping: ["api/adapter.ts"],
  };
  const claims = [
    { role: "provider" as const, path: "api/adapter.ts" },
    { role: "provider" as const, path: "api/public-schema.ts" },
    { role: "consumer" as const, path: "shared/types.ts" },
    { role: "mapping" as const, path: "api/adapter.ts" },
  ];
  assert.deepEqual(
    assessReviewedEvidence(claims, reviewed).map((claim) => claim.supported),
    [false, true, false, true],
  );
});
