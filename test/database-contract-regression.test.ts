import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Room, Order } from "../rooms/types.ts";
const now = 1000000;
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null },
  b = { ...a, id: "b", name: "B", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "verify", after: "", done: false, artifact: "" };
}
function room(): Room {
  return {
    id: "r",
    name: "R",
    goal: "",
    repo: "",
    deadline: "",
    invite: "i",
    events: [],
    members: [a, b],
    orders: [order("a1", "a"), order("b1", "b")],
  };
}
const identity = { resolution: "resolved", database: "app", schema: "public", table: "users" };
const use = {
  role: "uses",
  identity,
  operation: "select",
  columns: ["email"],
  coverage: "complete",
  evidenceFile: "src/shared.ts",
};
const change = {
  role: "changes",
  identity,
  changes: [{ kind: "drop-column", column: "email" }],
  complete: true,
  evidenceFile: "supabase/migrations/001.sql",
};
const api = {
  method: "GET",
  route: "/users",
  service: "users",
  role: "consumer",
  impact: "unknown",
  fields: ["name"],
  evidenceFile: "src/query.ts",
};
const typ = {
  role: "uses",
  identity: { resolution: "resolved", declaration: "src/user.ts", symbol: "User" },
  mode: "read",
  properties: ["name"],
  complete: true,
  evidenceFile: "src/query.ts",
};
test("combined contract updates preserve reservations, prerequisites and readiness in a room", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", files: ["src/query.ts"], needs: ["users"] }, now);
  act(r, b, { action: "intent", id: "b1", files: ["src/query.ts"], provides: ["users"] }, now);
  const before = preflight(r, "a", "a1", now + 1),
    graph = schedule(r.orders, now + 1),
    prior = r.orders[0]?.intent;
  act(r, a, { action: "intent", id: "a1", contracts: [api], typeContracts: [typ], databaseContracts: [use] }, now + 2);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now + 2);
  const after = preflight(r, "a", "a1", now + 2);
  assert.deepEqual(r.orders[0]?.intent, { ...prior, contracts: [api], typeContracts: [typ], databaseContracts: [use] });
  assert.equal(after.databaseAdvisories[0]?.result, "advisory");
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, now + 2).reservations], [...graph.reservations]);
  assert.deepEqual([...schedule(r.orders, now + 2).parents], [...graph.parents]);
  assert.ok(!r.orders[0].intent.files.includes(use.evidenceFile));
});
test("omission preserves, replacement changes, clearing removes and completion excludes references", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", files: ["src/query.ts"], databaseContracts: [use] }, now);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now);
  act(r, a, { action: "intent", id: "a1", files: ["src/query.ts"] }, now + 1);
  assert.equal(r.orders[0]?.intent?.databaseContracts?.length, 1);
  act(r, a, { action: "release", id: "a1" }, now + 2);
  assert.equal(r.orders[0].intent.databaseContracts.length, 1);
  act(
    r,
    b,
    {
      action: "intent",
      id: "b1",
      databaseContracts: [{ ...change, changes: [{ kind: "drop-column", column: "other" }] }],
    },
    now + 3,
  );
  assert.deepEqual(preflight(r, "a", "a1", now + 3).databaseAdvisories, []);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now + 4);
  assert.equal(preflight(r, "a", "a1", now + 4).databaseAdvisories.length, 1);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [] }, now + 5);
  assert.deepEqual(preflight(r, "a", "a1", now + 5).databaseAdvisories, []);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now + 6);
  act(r, b, { action: "finish", id: "b1", message: "done" }, now + 7);
  assert.deepEqual(preflight(r, "a", "a1", now + 7).databaseAdvisories, []);
});
test("invalid, sensitive and contradictory metadata is rejected without mutation", () => {
  const bad = [
    { ...use, identity: { ...identity, database: "postgres://user:pass@host/db" } },
    { ...use, evidenceFile: ".env" },
    { ...use, sql: "select * from users" },
    { ...use, records: [{ email: "someone" }] },
    { ...use, columns: ["email=someone"] },
    { ...use, identity: { ...identity, schema: "Public" } },
    { ...change, changes: [{ kind: "add-column", column: "x", nullability: "not-null", supplied: "42" }] },
    { ...use, operation: "insert", writes: [{ column: "email", behavior: "omits" }] },
    {
      ...use,
      operation: "insert",
      writes: [
        { column: "x", behavior: "null" },
        { column: "x", behavior: "nonnull" },
      ],
    },
  ];
  for (const ref of bad) {
    const r = room(),
      before = JSON.stringify(r);
    assert.throws(() => {
      act(r, a, { action: "intent", id: "a1", databaseContracts: [ref] }, now);
    });
    assert.equal(JSON.stringify(r), before);
  }
  assert.throws(() => {
    act(room(), a, { action: "intent", id: "a1", databaseContracts: Array(11).fill(use) }, now);
  });
});
test("empty projections and foreign-key target dependencies remain inconclusive", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", databaseContracts: [{ ...use, columns: [] }] }, now);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now);
  assert.equal(preflight(r, "a", "a1", now).databaseAdvisories[0]?.result, "inconclusive");
  act(
    r,
    a,
    { action: "intent", id: "a1", databaseContracts: [{ ...use, identity: { ...identity, table: "teams" } }] },
    now + 1,
  );
  act(
    r,
    b,
    {
      action: "intent",
      id: "b1",
      databaseContracts: [
        {
          ...change,
          changes: [{ kind: "add-constraint", constraint: "foreign-key", related: { ...identity, table: "teams" } }],
        },
      ],
    },
    now + 1,
  );
  assert.equal(preflight(r, "a", "a1", now + 1).databaseAdvisories[0]?.result, "inconclusive");
});
test("deduplicates findings and reports truncation", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", databaseContracts: [use, use] }, now);
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change, change] }, now);
  assert.equal(preflight(r, "a", "a1", now).databaseAdvisories.length, 1);
  const other = r.orders[1];
  assert.ok(other);
  r.orders = [
    r.orders[0] ?? order("a1", "a"),
    ...Array.from({ length: 25 }, (_, i) => ({ ...other, id: `b${String(i).padStart(2, "0")}` })),
  ];
  const result = preflight(r, "a", "a1", now);
  assert.equal(result.databaseAdvisories.length, 20);
  assert.equal(result.databaseAdvisoriesTruncated, true);
});

test("column-specific writes are considered even when projection columns omit the write", () => {
  const r = room();
  act(
    r,
    a,
    {
      action: "intent",
      id: "a1",
      databaseContracts: [
        { ...use, operation: "update", columns: ["other"], writes: [{ column: "email", behavior: "nonnull" }] },
      ],
    },
    now,
  );
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now);
  assert.equal(preflight(r, "a", "a1", now).databaseAdvisories[0]?.result, "advisory");
});

test("unknown column write behavior does not establish a definite dependency", () => {
  const r = room();
  act(
    r,
    a,
    {
      action: "intent",
      id: "a1",
      databaseContracts: [
        { ...use, operation: "update", columns: ["other"], writes: [{ column: "email", behavior: "unknown" }] },
      ],
    },
    now,
  );
  act(r, b, { action: "intent", id: "b1", databaseContracts: [change] }, now);
  assert.equal(preflight(r, "a", "a1", now).databaseAdvisories[0]?.result, "inconclusive");
});
