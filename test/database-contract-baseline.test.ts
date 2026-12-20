import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, Room } from "../rooms/types.ts";
import { databaseCases, type DatabaseCase } from "./database-contract-cases.ts";

const now = Date.UTC(2026, 0, 1);
const a = { id: "a", name: "Alice", synced: null, credential: "a", agentKey: null };
const b = { ...a, id: "b", name: "Bob", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "Verify", after: "", done: false, artifact: "" };
}
function baseline(c: DatabaseCase) {
  const room: Room = {
    id: "r",
    name: "R",
    goal: "",
    repo: "",
    deadline: "",
    invite: "i",
    events: [],
    members: [a, b],
    orders: [order("consumer", "a"), order("producer", "b")],
  };
  const api = {
    method: "GET",
    route: "/users",
    service: "users",
    role: "consumer",
    impact: "unknown",
    fields: ["name"],
    evidenceFile: "src/client.ts",
  };
  const identity = { resolution: "resolved", declaration: "src/models/user.ts", symbol: "User" };
  const typeUse = {
    role: "uses",
    identity,
    mode: "read",
    properties: ["name"],
    complete: true,
    evidenceFile: "src/client.ts",
  };
  const typeChange = {
    role: "changes",
    identity,
    changes: [{ kind: "remove", property: "name" }],
    complete: true,
    evidenceFile: "src/models/user.ts",
  };
  act(
    room,
    a,
    {
      action: "intent",
      id: "consumer",
      files: ["src/client.ts"],
      ...(c.labels === "match" ? { needs: ["users"] } : {}),
      ...(c.control === "api" ? { contracts: [api] } : {}),
      ...(c.control === "type" ? { typeContracts: [typeUse] } : {}),
    },
    now,
  );
  act(
    room,
    b,
    {
      action: "intent",
      id: "producer",
      files: ["supabase/migrations/001.sql"],
      ...(c.labels === "match" ? { provides: ["users"] } : {}),
      ...(c.control === "api"
        ? { contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }] }
        : {}),
      ...(c.control === "type" ? { typeContracts: [typeChange] } : {}),
    },
    now,
  );
  if (c.state === "completed") act(room, b, { action: "finish", id: "producer", message: "Verified" }, now + 1);
  if (c.state === "cleared")
    act(room, b, { action: "intent", id: "producer", files: ["supabase/migrations/001.sql"] }, now + 1);
  if (c.state === "replaced") act(room, b, { action: "intent", id: "producer", files: ["src/other.ts"] }, now + 1);
  const check = preflight(room, "a", "consumer", now + 2);
  const current = room.orders.find((o) => o.id === "consumer");
  assert.ok(current);
  assert.deepEqual(check.databaseAdvisories, []);
  assert.equal(Object.hasOwn(current.intent ?? {}, "databaseContracts"), false);
  assert.deepEqual(check.waitsFor, schedule(room.orders, now + 2).pending(current));
  assert.equal(check.mayStart, !c.labels);
  assert.equal(check.contractAdvisories.length, c.control === "api" ? 1 : 0);
  assert.equal(check.typeAdvisories.length, c.control === "type" ? 1 : 0);
  if (c.control === "api") assert.equal(check.contractAdvisories[0]?.result, "advisory");
  if (c.control === "type") assert.equal(check.typeAdvisories[0]?.result, "advisory");
  return { scheduled: check.waitsFor.includes("producer") };
}

test("current preflight baseline against labeled PostgreSQL scenarios", async (t) => {
  const expected = { advisory: 0, inconclusive: 0, none: 0, missing: 0 };
  let silent = 0,
    scheduled = 0;
  assert.equal(new Set(databaseCases.map((c) => c.id)).size, databaseCases.length);
  assert.ok(databaseCases.length >= 30 && databaseCases.length <= 40);
  for (const c of databaseCases)
    await t.test(c.id, () => {
      expected[c.expected]++;
      const result = baseline(c);
      silent++;
      assert.equal(result.scheduled, c.labels === "match");
      if (result.scheduled) scheduled++;
    });
  assert.deepEqual(expected, { advisory: 15, inconclusive: 14, none: 9, missing: 1 });
  assert.equal(silent, databaseCases.length);
  assert.equal(scheduled, 1);
  t.diagnostic(
    `Expected outcomes: ${JSON.stringify(expected)}. Current preflight without database references: ${silent} silent; legacy exact-label scheduling edges: ${scheduled}. Fixture lifecycle labels are expectations, not observed database lifecycle behavior.`,
  );
});
