import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, Room } from "../rooms/types.ts";
const now = 1000000;
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null };
const b = { ...a, id: "b", name: "B", credential: "b" };
const order = (id: string, owner: string): Order => ({
  id,
  owner,
  title: id,
  acceptance: "test",
  after: "",
  artifact: "",
  done: false,
});
const room = (): Room => ({
  id: "r",
  name: "R",
  goal: "",
  repo: "",
  deadline: "",
  invite: "i",
  events: [],
  members: [a, b],
  orders: [order("client", "a"), order("server", "b")],
});
const client = {
  method: "GET",
  route: "/users/:id",
  service: "users",
  role: "consumer",
  impact: "unknown",
  fields: ["name"],
  evidenceFile: "shared/api.ts",
};
const server = { ...client, role: "provider" as const, impact: "breaking" as const };
function plan(r: Room, member: typeof a, id: string, ref: object) {
  act(r, member, { action: "intent", id, files: [id + ".ts"], contracts: [ref] }, now);
}
test("evidence-only shared paths do not reserve files or change readiness", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", files: ["client.ts"] }, now);
  act(r, b, { action: "intent", id: "server", files: ["server.ts"] }, now);
  const before = preflight(r, "a", "client", now);
  plan(r, a, "client", client);
  plan(r, b, "server", server);
  const after = preflight(r, "a", "client", now);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, now).reservations], []);
  assert.equal(after.contractAdvisories.length, 1);
});
test("contracts persist on omitted intent fields and reservation lifecycle; explicit empty clears", () => {
  const r = room();
  plan(r, a, "client", client);
  act(r, a, { action: "intent", id: "client", files: ["other.ts"] }, now + 1);
  assert.equal(r.orders[0]?.intent?.contracts?.length, 1);
  act(r, a, { action: "release", id: "client" }, now + 2);
  act(r, a, { action: "reserve", id: "client", file: "other.ts" }, now + 1800001);
  assert.equal(r.orders[0].intent.contracts.length, 1);
  act(r, a, { action: "intent", id: "client", files: ["other.ts"], contracts: [] }, now + 1800002);
  assert.deepEqual(r.orders[0].intent.contracts, []);
});
test("partial field lists, aliases, and uncertain route identities remain inconclusive", () => {
  for (const ref of [
    { ...server, fields: ["age"] },
    { ...server, service: "identity" },
    { ...server, route: "/users/current" },
    { ...server, route: "/users/{id}" },
  ]) {
    const r = room();
    plan(r, a, "client", client);
    plan(r, b, "server", ref);
    assert.equal(preflight(r, "a", "client", now).contractAdvisories[0]?.result, "inconclusive");
  }
});
test("reject sensitive-looking evidence and concrete secret route segments", () => {
  for (const ref of [
    { ...client, evidenceFile: "config/credentials.json" },
    { ...client, route: "/users/secret-abcdef" },
    { ...client, evidenceFile: "src/id_rsa" },
  ]) {
    assert.throws(() => {
      plan(room(), a, "client", ref);
    });
  }
});
test("duplicate findings are collapsed and bounded with truncation reported", () => {
  const r = room();
  plan(r, a, "client", client);
  const extra = Array.from({ length: 25 }, (_, i) => ({
    ...order("s" + String(i).padStart(2, "0"), "b"),
    intent: {
      files: [],
      topics: [],
      needs: [],
      provides: [],
      contracts: [server, server],
      until: now + 10,
      priority: {},
    },
  }));
  r.orders = [r.orders[0] ?? order("client", "a"), ...extra];
  const result = preflight(r, "a", "client", now);
  assert.equal(result.contractAdvisories.length, 20);
  assert.equal(new Set(result.contractAdvisories.map((v) => v.order)).size, 20);
  assert.equal(result.contractAdvisoriesTruncated, true);
});

test("complete field lists can rule out disjoint changes, partial ones cannot", () => {
  const r = room();
  plan(r, a, "client", { ...client, fieldsComplete: true });
  plan(r, b, "server", { ...server, fields: ["age"], fieldsComplete: true });
  assert.equal(preflight(r, "a", "client", now).contractAdvisories.length, 0);
  plan(r, a, "client", client);
  assert.equal(preflight(r, "a", "client", now).contractAdvisories[0]?.result, "inconclusive");
});

import { scorePairs } from "./api-contract-scoring.ts";
test("evaluation scores every order pair, including missing, inconclusive and errors", () => {
  const expected = new Map([
    ["one", "advisory"],
    ["two", "advisory"],
    ["three", "none"],
    ["four", "inconclusive"],
    ["five", "missing"],
    ["six", "advisory"],
  ] as const);
  const actual = new Map([
    ["one", "advisory"],
    ["two", "none"],
    ["three", "advisory"],
    ["four", "inconclusive"],
    ["five", "missing"],
    ["six", "error"],
    ["extra", "advisory"],
  ] as const);
  assert.deepEqual(scorePairs(expected, actual), {
    tp: 1,
    fp: 2,
    fn: 1,
    tn: 0,
    inconclusive: 1,
    missing: 1,
    errors: 1,
    mismatches: 4,
  });
});

test("advisories take priority over inconclusive results when truncated", () => {
  const r = room();
  plan(r, a, "client", client);
  r.orders = [
    r.orders[0] ?? order("client", "a"),
    ...Array.from({ length: 22 }, (_, i) => ({
      ...order("a" + String(i).padStart(2, "0"), "b"),
      intent: {
        files: [],
        topics: [],
        needs: [],
        provides: [],
        contracts: [{ ...server, service: "alias" }],
        until: now + 10,
        priority: {},
      },
    })),
    {
      ...order("z", "b"),
      intent: { files: [], topics: [], needs: [], provides: [], contracts: [server], until: now + 10, priority: {} },
    },
  ];
  const result = preflight(r, "a", "client", now);
  assert.equal(result.contractAdvisoriesTruncated, true);
  assert.equal(result.contractAdvisories[0]?.order, "z");
});

test("clear-only intent removes contract-only references without altering scheduling", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", contracts: [client] }, now);
  act(r, b, { action: "intent", id: "server", contracts: [server] }, now);
  const before = preflight(r, "a", "client", now + 1);
  const original = r.orders[0]?.intent;
  assert.equal(before.contractAdvisories.length, 1);
  act(r, a, { action: "intent", id: "client", contracts: [] }, now + 2);
  const after = preflight(r, "a", "client", now + 2);
  assert.deepEqual(r.orders[0]?.intent, { ...original, contracts: [] });
  assert.equal(after.contractAdvisories.length, 0);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, now + 2).reservations], []);
  assert.throws(() => {
    act(room(), a, { action: "intent", id: "client", contracts: [] }, now);
  });
});

test("clear-only intent preserves an existing edit reservation and explicit dependencies", () => {
  const r = room();
  act(r, a, { action: "intent", id: "client", files: ["client.ts"], needs: ["api"], contracts: [client] }, now);
  act(r, b, { action: "intent", id: "server", files: ["server.ts"], provides: ["api"], contracts: [server] }, now);
  const before = preflight(r, "a", "client", now + 1);
  const intent = r.orders[0]?.intent;
  act(r, a, { action: "intent", id: "client", contracts: [] }, now + 2);
  const after = preflight(r, "a", "client", now + 2);
  assert.deepEqual(r.orders[0]?.intent, { ...intent, contracts: [] });
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
});
