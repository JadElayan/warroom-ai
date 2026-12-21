import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, Room } from "../rooms/types.ts";
import { functionCases, type FunctionCase } from "./function-contract-cases.ts";
const now = Date.UTC(2026, 0, 1);
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null },
  b = { ...a, id: "b", name: "B", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "verify", after: "", done: false, artifact: "" };
}
function baseline(c: FunctionCase) {
  const room: Room = {
    id: "r",
    name: "R",
    goal: "",
    repo: "",
    deadline: "",
    invite: "i",
    events: [],
    members: [a, b],
    orders: [order("caller", "a"), order("provider", "b")],
  };
  const api = {
    method: "GET",
    route: "/users",
    service: "users",
    role: "consumer",
    impact: "unknown",
    fields: ["name"],
    evidenceFile: "src/ui/view.ts",
  };
  const typeIdentity = { resolution: "resolved", declaration: "src/models/user.ts", symbol: "User" };
  const typeUse = {
    role: "uses",
    identity: typeIdentity,
    mode: "read",
    properties: ["name"],
    complete: true,
    evidenceFile: "src/ui/view.ts",
  };
  const typeChange = {
    role: "changes",
    identity: typeIdentity,
    changes: [{ kind: "remove", property: "name" }],
    complete: true,
    evidenceFile: "src/models/user.ts",
  };
  const dbIdentity = { resolution: "resolved", database: "app", schema: "public", table: "users" };
  const dbUse = {
    role: "uses",
    identity: dbIdentity,
    operation: "select",
    columns: ["name"],
    coverage: "complete",
    evidenceFile: "src/ui/view.ts",
  };
  const dbChange = {
    role: "changes",
    identity: dbIdentity,
    changes: [{ kind: "drop-column", column: "name" }],
    complete: true,
    evidenceFile: "src/db/migration.sql",
  };
  act(
    room,
    a,
    {
      action: "intent",
      id: "caller",
      files: ["src/ui/view.ts"],
      ...(c.labels ? { needs: ["format"] } : {}),
      ...(c.control === "api" ? { contracts: [api] } : {}),
      ...(c.control === "type" ? { typeContracts: [typeUse] } : {}),
      ...(c.control === "database" ? { databaseContracts: [dbUse] } : {}),
    },
    now,
  );
  act(
    room,
    b,
    {
      action: "intent",
      id: "provider",
      files: ["src/lib/format.ts"],
      ...(c.labels ? { provides: ["format"] } : {}),
      ...(c.control === "api"
        ? { contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }] }
        : {}),
      ...(c.control === "type" ? { typeContracts: [typeChange] } : {}),
      ...(c.control === "database" ? { databaseContracts: [dbChange] } : {}),
    },
    now,
  );
  if (c.state === "completed") act(room, b, { action: "finish", id: "provider", message: "verified" }, now + 1);
  if (c.state === "cleared") act(room, b, { action: "intent", id: "provider", files: ["src/lib/format.ts"] }, now + 1);
  if (c.state === "replaced") act(room, b, { action: "intent", id: "provider", files: ["src/lib/other.ts"] }, now + 1);
  const check = preflight(room, "a", "caller", now + 2),
    caller = room.orders.find((o) => o.id === "caller");
  assert.ok(caller);
  assert.deepEqual(check.functionAdvisories, []);
  assert.deepEqual(check.waitsFor, schedule(room.orders, now + 2).pending(caller));
  assert.equal(check.mayStart, !c.labels);
  assert.equal(check.contractAdvisories.length, c.control === "api" ? 1 : 0);
  assert.equal(check.typeAdvisories.length, c.control === "type" ? 1 : 0);
  assert.equal(check.databaseAdvisories.length, c.control === "database" ? 1 : 0);
  if (c.control === "api") assert.equal(check.contractAdvisories[0]?.result, "advisory");
  if (c.control === "type") assert.equal(check.typeAdvisories[0]?.result, "advisory");
  if (c.control === "database") assert.equal(check.databaseAdvisories[0]?.result, "advisory");
  return check.waitsFor.includes("provider");
}
test("current preflight baseline against labeled function signature plans", async (t) => {
  const expected = { advisory: 0, inconclusive: 0, none: 0, missing: 0 };
  let scheduled = 0;
  assert.equal(functionCases.length, 45);
  assert.equal(new Set(functionCases.map((c) => c.id)).size, 45);
  for (const c of functionCases)
    await t.test(c.id, () => {
      expected[c.expected]++;
      const wait = baseline(c);
      assert.equal(wait, Boolean(c.labels));
      if (wait) scheduled++;
    });
  assert.deepEqual(expected, { advisory: 15, inconclusive: 15, none: 14, missing: 1 });
  assert.equal(scheduled, 1);
  t.diagnostic(
    `Expected: ${JSON.stringify(expected)}. Current function-specific results: ${functionCases.length} silent; exact-label scheduler waits: ${scheduled}. Lifecycle labels are future expectations, not observed function-reference behavior.`,
  );
});

test("fixture compatibility assessments are scoped to an evidenced call site", () => {
  for (const c of functionCases) {
    if (!c.call || !c.change) continue;
    const claim = c.change.compatibility;
    if ((claim && claim !== "unknown") || c.change.semanticMapping === "changed") {
      assert.deepEqual(
        c.change.assessmentFor,
        {
          order: "caller",
          evidenceFile: c.call.evidenceFile,
          ...c.call.site,
          revision: c.call.identity.resolution === "resolved" ? c.call.identity.revision : undefined,
        },
        c.id,
      );
    }
    if (c.call.overload.resolution === "resolved" && c.change.overload.resolution === "resolved") {
      assert.equal(c.call.identity.resolution, "resolved");
      assert.equal(c.change.identity.resolution, "resolved");
      assert.ok(c.call.identity.revision);
      assert.equal(c.call.identity.revision, c.change.identity.revision);
    }
  }
});
