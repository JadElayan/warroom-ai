import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, Room } from "../rooms/types.ts";
const now = 1000000;
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null };
const b = { ...a, id: "b", name: "B", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "test", after: "", artifact: "", done: false };
}
function clientIntent(r: Room) {
  return r.orders.find((o) => o.id === "client")?.intent;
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
    orders: [order("client", "a"), order("server", "b")],
  };
}
const id = { resolution: "resolved", declaration: "src/models/user.ts", symbol: "User" };
const use = {
  role: "uses",
  identity: id,
  mode: "read",
  properties: ["profile.name"],
  complete: true,
  evidenceFile: "src/models/user.ts",
};
const change = {
  role: "changes",
  identity: id,
  changes: [{ kind: "remove", property: "profile.name" }],
  complete: true,
  evidenceFile: "src/models/user.ts",
};
const apiUse = {
  method: "GET",
  route: "/users",
  service: "users",
  role: "consumer",
  impact: "unknown",
  fields: ["name"],
  evidenceFile: "src/client.ts",
};
const apiChange = { ...apiUse, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" };
test("shared type evidence and advisories leave actual reservations and prerequisites unchanged", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", files: ["src/client.ts"], needs: ["api"], contracts: [apiUse] }, now);
  act(
    r,
    b,
    { action: "intent", id: "server", files: ["src/server.ts"], provides: ["api"], contracts: [apiChange] },
    now,
  );
  const before = preflight(r, "a", "client", now + 1),
    parents = [...(schedule(r.orders, now + 1).parents.get("client") ?? [])];
  act(
    r,
    a,
    { action: "intent", id: "client", files: ["src/client.ts"], needs: ["api"], typeContracts: [use] },
    now + 2,
  );
  act(
    r,
    b,
    { action: "intent", id: "server", files: ["src/server.ts"], provides: ["api"], typeContracts: [change] },
    now + 2,
  );
  const after = preflight(r, "a", "client", now + 3);
  assert.equal(after.typeAdvisories[0]?.result, "advisory");
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...(schedule(r.orders, now + 3).parents.get("client") ?? [])], parents);
  assert.deepEqual([...schedule(r.orders, now + 3).reservations], []);
  assert.equal(after.contractAdvisories.length, before.contractAdvisories.length);
});
test("omission preserves type references; replacement and clear affect only requested metadata", () => {
  const r = room();
  act(
    r,
    a,
    { action: "intent", id: "client", files: ["src/client.ts"], contracts: [apiUse], typeContracts: [use] },
    now,
  );
  act(r, a, { action: "intent", id: "client", files: ["src/client.ts"] }, now + 1);
  assert.equal(clientIntent(r)?.typeContracts?.length, 1);
  act(r, a, { action: "release", id: "client" }, now + 2);
  act(r, a, { action: "reserve", id: "client", file: "src/client.ts" }, now + 1800001);
  assert.equal(clientIntent(r)?.typeContracts?.length, 1);
  act(r, a, { action: "intent", id: "client", typeContracts: [] }, now + 1800002);
  assert.deepEqual(clientIntent(r)?.typeContracts, []);
  assert.equal(clientIntent(r)?.contracts?.length, 1);
  act(r, a, { action: "intent", id: "client", files: ["src/client.ts"], typeContracts: [use] }, now + 1800003);
  act(r, a, { action: "intent", id: "client", contracts: [] }, now + 1800004);
  assert.equal(clientIntent(r)?.typeContracts?.length, 1);
  assert.deepEqual(clientIntent(r)?.contracts, []);
  act(
    r,
    a,
    {
      action: "intent",
      id: "client",
      files: ["src/client.ts"],
      typeContracts: [{ ...use, identity: { ...id, symbol: "Account" } }],
    },
    now + 1800005,
  );
  assert.equal(clientIntent(r)?.typeContracts?.[0]?.identity.symbol, "Account");
});
test("invalid references and sensitive paths are rejected without mutating the room", () => {
  const bad = [
    { ...use, identity: { ...id, declaration: "../secret" } },
    { ...use, evidenceFile: ".env" },
    { ...use, evidenceFile: "src/credentials.json" },
    { ...use, identity: { ...id, symbol: "token=secret" } },
    { ...use, identity: { ...id, revision: "not-a-hash" } },
    { ...use, properties: ["profile.name = secret"] },
    { ...use, source: "const secret = 1" },
    { ...change, changes: [{ kind: "rename", property: "name" }] },
    { ...change, changes: [{ kind: "remove", property: "name", renamedTo: "newName" }] },
  ];
  for (const ref of bad) {
    const r = room(),
      before = JSON.stringify(r);
    assert.throws(() => {
      act(r, a, { action: "intent", id: "client", typeContracts: [ref] }, now);
    });
    assert.equal(JSON.stringify(r), before);
  }
  assert.throws(() => {
    act(room(), a, { action: "intent", id: "client", typeContracts: Array(11).fill(use) }, now);
  });
});
test("different declarations never match; mismatched revisions remain inconclusive", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [use] }, now);
  act(
    r,
    b,
    {
      action: "intent",
      id: "server",
      typeContracts: [{ ...change, identity: { ...id, declaration: "src/admin/user.ts" } }],
    },
    now,
  );
  assert.deepEqual(preflight(r, "a", "client", now).typeAdvisories, []);
  act(
    r,
    a,
    { action: "intent", id: "client", typeContracts: [{ ...use, identity: { ...id, revision: "abcdef1" } }] },
    now + 1,
  );
  act(
    r,
    b,
    { action: "intent", id: "server", typeContracts: [{ ...change, identity: { ...id, revision: "abcdef2" } }] },
    now + 1,
  );
  assert.equal(preflight(r, "a", "client", now + 1).typeAdvisories[0]?.result, "inconclusive");
});
test("duplicate findings are collapsed, prioritized and expose truncation", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [use, use] }, now);
  const producer = r.orders[1];
  assert.ok(producer);
  act(r, b, { action: "intent", id: "server", typeContracts: [change, change] }, now);
  assert.equal(preflight(r, "a", "client", now).typeAdvisories.length, 1);
  const populated = r.orders[1];
  assert.ok(populated);
  r.orders = [
    r.orders[0] ?? order("client", "a"),
    ...Array.from({ length: 25 }, (_, i) => ({ ...populated, id: `s${String(i).padStart(2, "0")}` })),
  ];
  const check = preflight(r, "a", "client", now);
  assert.equal(check.typeAdvisories.length, 20);
  assert.equal(check.typeAdvisoriesTruncated, true);
});

test("a consumer planning to use a newly added optional field gets an advisory", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [{ ...use, properties: ["nickname"] }] }, now);
  act(
    r,
    b,
    {
      action: "intent",
      id: "server",
      typeContracts: [{ ...change, changes: [{ kind: "add-optional", property: "nickname" }] }],
    },
    now,
  );
  assert.equal(preflight(r, "a", "client", now).typeAdvisories[0]?.result, "advisory");
});

test("known overlapping changes are advisory even if the complete impact is unknown", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [use] }, now);
  act(r, b, { action: "intent", id: "server", typeContracts: [{ ...change, complete: false }] }, now);
  assert.equal(preflight(r, "a", "client", now).typeAdvisories[0]?.result, "advisory");
});

test("type-only replacement preserves an existing plan and its scheduling", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", files: ["src/client.ts"], needs: ["api"], contracts: [apiUse] }, now);
  act(
    r,
    b,
    { action: "intent", id: "server", files: ["src/server.ts"], provides: ["api"], contracts: [apiChange] },
    now,
  );
  const before = preflight(r, "a", "client", now + 1);
  const prior = r.orders[0]?.intent;
  act(r, a, { action: "intent", id: "client", typeContracts: [use] }, now + 2);
  const after = preflight(r, "a", "client", now + 2);
  assert.deepEqual(r.orders[0]?.intent, { ...prior, typeContracts: [use] });
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual([...schedule(r.orders, now + 2).reservations], [...schedule(r.orders, now + 1).reservations]);
});

test("unresolved aliases and one-sided revisions do not imply different symbols or verified matches", () => {
  const r = room();
  act(
    r,
    a,
    {
      action: "intent",
      id: "client",
      typeContracts: [{ ...use, identity: { resolution: "unresolved", symbol: "Account" } }],
    },
    now,
  );
  act(r, b, { action: "intent", id: "server", typeContracts: [change] }, now);
  assert.equal(preflight(r, "a", "client", now).typeAdvisories[0]?.result, "inconclusive");
  act(
    r,
    a,
    { action: "intent", id: "client", typeContracts: [{ ...use, identity: { ...id, revision: "abcdef1" } }] },
    now + 1,
  );
  assert.equal(preflight(r, "a", "client", now + 1).typeAdvisories[0]?.result, "inconclusive");
});

test("advisories retain distinct property changes while deduplicating identical reports", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [use] }, now);
  const otherChange = { ...change, changes: [{ kind: "type-change", property: "profile.name" }] };
  act(r, b, { action: "intent", id: "server", typeContracts: [change, change, otherChange] }, now);
  const findings = preflight(r, "a", "client", now).typeAdvisories;
  assert.equal(findings.length, 2);
  assert.deepEqual(findings.map((f) => f.changes[0]?.kind).sort(), ["remove", "type-change"]);
});

test("a consumer of a renamed destination is warned about the planned rename", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [{ ...use, properties: ["profile.displayName"] }] }, now);
  act(
    r,
    b,
    {
      action: "intent",
      id: "server",
      typeContracts: [
        { ...change, changes: [{ kind: "rename", property: "profile.name", renamedTo: "profile.displayName" }] },
      ],
    },
    now,
  );
  assert.equal(preflight(r, "a", "client", now).typeAdvisories[0]?.result, "advisory");
});

test("different declaration paths across revisions are inconclusive rather than unrelated", () => {
  const r = room();
  act(
    r,
    a,
    { action: "intent", id: "client", typeContracts: [{ ...use, identity: { ...id, revision: "abcdef1" } }] },
    now,
  );
  act(
    r,
    b,
    {
      action: "intent",
      id: "server",
      typeContracts: [{ ...change, identity: { ...id, declaration: "src/models/person.ts", revision: "abcdef2" } }],
    },
    now,
  );
  assert.equal(preflight(r, "a", "client", now).typeAdvisories[0]?.result, "inconclusive");
});

test("an unknown type change can omit a property without fabricating evidence", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", typeContracts: [use] }, now);
  act(
    r,
    b,
    { action: "intent", id: "server", typeContracts: [{ ...change, changes: [{ kind: "unknown" }], complete: false }] },
    now,
  );
  assert.equal(preflight(r, "a", "client", now).typeAdvisories[0]?.result, "inconclusive");
});

test("replacing API and type references together preserves scheduling metadata", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", files: ["src/client.ts"], needs: ["api"] }, now);
  act(r, b, { action: "intent", id: "server", files: ["src/server.ts"], provides: ["api"] }, now);
  const before = preflight(r, "a", "client", now + 1);
  const prior = r.orders[0]?.intent;
  const reservations = [...schedule(r.orders, now + 1).reservations];
  act(r, a, { action: "intent", id: "client", contracts: [apiUse], typeContracts: [use] }, now + 2);
  const after = preflight(r, "a", "client", now + 2);
  assert.deepEqual(r.orders[0]?.intent, { ...prior, contracts: [apiUse], typeContracts: [use] });
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, now + 2).reservations], reservations);
});
