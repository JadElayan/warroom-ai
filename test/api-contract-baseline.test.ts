import { test } from "node:test";
import assert from "node:assert/strict";
import { updatePlan } from "../rooms/intent.ts";
import { schedule } from "../rooms/schedule.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Board, Fields, Order } from "../rooms/types.ts";

// Ground truth describes whether the plans warrant an API coordination advisory,
// not whether either order must wait. Descriptions are evidence for a future
// evaluator; the current scheduler only receives the plan fields below.
type Case = {
  id: string;
  consumer: string;
  provider: string;
  clientPlan: Fields;
  serverPlan: Fields;
  expected: "warn" | "none" | "unknown";
  observed: boolean;
  replaceServer?: Fields;
  completed?: boolean;
};
const cases: Case[] = [
  {
    id: "exact labels",
    consumer: "Read GET /users response name",
    provider: "Remove name from GET /users response",
    clientPlan: { needs: ["users-api"] },
    serverPlan: { provides: ["users-api"] },
    expected: "warn",
    observed: true,
  },
  {
    id: "inconsistent labels",
    consumer: "Read GET /users response name",
    provider: "Remove name from GET /users response",
    clientPlan: { needs: ["user-profile"] },
    serverPlan: { provides: ["users-api"] },
    expected: "warn",
    observed: false,
  },
  {
    id: "missing labels",
    consumer: "Read GET /users response name",
    provider: "Rename name to displayName in GET /users response",
    clientPlan: {},
    serverPlan: {},
    expected: "warn",
    observed: false,
  },
  {
    id: "harmless parallel changes",
    consumer: "Restyle UI displaying GET /users",
    provider: "Optimize GET /users query without changing response",
    clientPlan: { needs: ["users-api"] },
    serverPlan: { provides: ["users-api"] },
    expected: "none",
    observed: true,
  },
  {
    id: "same route different methods",
    consumer: "Read GET /users",
    provider: "Change POST /users request body",
    clientPlan: { needs: ["users"] },
    serverPlan: { provides: ["users"] },
    expected: "none",
    observed: true,
  },
  {
    id: "response field addition",
    consumer: "Use new displayName from GET /users",
    provider: "Add displayName to GET /users response",
    clientPlan: {},
    serverPlan: {},
    expected: "warn",
    observed: false,
  },
  {
    id: "missing evidence",
    consumer: "Update user screen",
    provider: "Update user API",
    clientPlan: {},
    serverPlan: {},
    expected: "unknown",
    observed: false,
  },
  {
    id: "ambiguous field",
    consumer: "Read GET /users profile",
    provider: "Change GET /users response",
    clientPlan: {},
    serverPlan: {},
    expected: "unknown",
    observed: false,
  },
  {
    id: "replaced plan",
    consumer: "Read GET /users response name",
    provider: "Now change GET /orders response",
    clientPlan: { needs: ["users-api"] },
    serverPlan: { provides: ["users-api"] },
    replaceServer: { provides: ["orders-api"] },
    expected: "none",
    observed: false,
  },
  {
    id: "completed provider",
    consumer: "Read GET /users response name",
    provider: "Removed name from GET /users response",
    clientPlan: { needs: ["users-api"] },
    serverPlan: { provides: ["users-api"] },
    completed: true,
    expected: "none",
    observed: false,
  },
  {
    id: "unrelated contracts",
    consumer: "Read GET /users",
    provider: "Change GET /orders response",
    clientPlan: { needs: ["users-api"] },
    serverPlan: { provides: ["orders-api"] },
    expected: "none",
    observed: false,
  },
];
const now = Date.UTC(2026, 0, 1);
function order(id: string, owner: string, title: string): Order {
  return { id, owner, title, acceptance: "Verify the change", after: "", done: false, artifact: "" };
}
function evaluate(c: Case) {
  let client = order("client", "a", c.consumer);
  let server = order("server", "b", c.provider);
  client = updatePlan([client, server], client, { action: "intent", files: ["web/client.ts"], ...c.clientPlan }, now);
  server = updatePlan(
    [client, server],
    server,
    { action: "intent", files: ["server/routes.ts"], ...c.serverPlan },
    now,
  );
  if (c.replaceServer)
    server = updatePlan(
      [client, server],
      server,
      { action: "intent", files: ["server/routes.ts"], ...c.replaceServer },
      now + 1,
    );
  if (c.completed) server = { ...server, done: true };
  const orders = [client, server];
  const room: Board = {
    id: "demo",
    name: "Demo",
    goal: "",
    repo: "",
    deadline: "",
    events: [],
    members: [
      { id: "a", name: "A", synced: null },
      { id: "b", name: "B", synced: null },
    ],
    orders,
  };
  const graph = schedule(orders, now + 2);
  const check = preflight(room, "a", "client", now + 2);
  const edge = graph.pending(client).includes(server.id);
  assert.equal(check.waitsFor.includes(server.id), edge);
  assert.deepEqual(check.warnings, []);
  return edge;
}

test("cross-file API baseline records current scheduler outcomes against labeled expectations", async (t) => {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0,
    unknown = 0;
  for (const c of cases) {
    await t.test(c.id, () => {
      const actual = evaluate(c);
      assert.equal(actual, c.observed);
      if (c.expected === "unknown") {
        unknown++;
        return;
      }
      if (c.expected === "warn" && actual) tp++;
      else if (c.expected === "warn") fn++;
      else if (actual) fp++;
      else tn++;
    });
  }
  assert.deepEqual({ tp, fp, fn, tn, unknown }, { tp: 1, fp: 2, fn: 3, tn: 3, unknown: 2 });
  t.diagnostic(
    `Exact-label edges as advisory proxy: TP ${tp}, FP ${fp}, FN ${fn}, TN ${tn}; ${unknown} ambiguous excluded. Edges block; advisories would not.`,
  );
});

import { contractCases, type Reference } from "./api-contract-cases.ts";
import { scorePairs, type Outcome } from "./api-contract-scoring.ts";
const consumerRef: Reference = {
  method: "GET",
  route: "/users",
  service: "accounts",
  role: "consumer",
  impact: "unknown",
  fields: ["name"],
  evidenceFile: "web/client.ts",
};
const providerRef: Reference = {
  method: "GET",
  route: "/users",
  service: "accounts",
  role: "provider",
  impact: "breaking",
  fields: ["name"],
  evidenceFile: "server/routes.ts",
};
function advisoryCheck(
  clientRef: Reference | undefined,
  serverRef: Reference | undefined,
  done = false,
  replace = false,
) {
  let client = order("client", "a", "client");
  let server = order("server", "b", "server");
  client = updatePlan(
    [client, server],
    client,
    { action: "intent", files: ["web/client.ts"], ...(clientRef ? { contracts: [clientRef] } : {}) },
    now,
  );
  server = updatePlan(
    [client, server],
    server,
    { action: "intent", files: ["server/routes.ts"], ...(serverRef ? { contracts: [serverRef] } : {}) },
    now,
  );
  if (replace)
    server = updatePlan(
      [client, server],
      server,
      { action: "intent", files: ["server/routes.ts"], contracts: [] },
      now + 1,
    );
  if (done) server = { ...server, done: true };
  const room: Board = {
    id: "demo",
    name: "Demo",
    goal: "",
    repo: "",
    deadline: "",
    events: [],
    members: [
      { id: "a", name: "A", synced: null },
      { id: "b", name: "B", synced: null },
    ],
    orders: [client, server],
  };
  const before = preflight(
    { ...room, orders: room.orders.map((o) => (o.intent ? { ...o, intent: { ...o.intent, contracts: [] } } : o)) },
    "a",
    "client",
    now + 2,
  );
  const after = preflight(room, "a", "client", now + 2);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  return after.contractAdvisories;
}
const baselineRefs: { client?: Reference; server?: Reference; done?: boolean; replace?: boolean }[] = [
  { client: consumerRef, server: providerRef },
  { client: consumerRef, server: providerRef },
  { client: consumerRef, server: providerRef },
  { client: consumerRef, server: { ...providerRef, impact: "unchanged" } },
  { client: consumerRef, server: { ...providerRef, method: "POST" } },
  {
    client: { ...consumerRef, fields: ["displayName"] },
    server: { ...providerRef, impact: "additive", fields: ["displayName"] },
  },
  {},
  { client: consumerRef, server: { ...providerRef, impact: "unknown", fields: [] } },
  { client: consumerRef, server: providerRef, replace: true },
  { client: consumerRef, server: providerRef, done: true },
  { client: consumerRef, server: { ...providerRef, route: "/orders" } },
];
test("structured API references: baseline and additional fixtures", async (t) => {
  const expected = new Map<string, Outcome>(),
    actual = new Map<string, Outcome>();
  const fixtures = [
    ...cases.map((c, i) => ({
      id: `baseline: ${c.id}`,
      ...baselineRefs[i],
      expected:
        c.expected === "warn"
          ? ("advisory" as const)
          : c.expected === "unknown"
            ? !baselineRefs[i]?.client || !baselineRefs[i].server
              ? ("missing" as const)
              : ("inconclusive" as const)
            : ("none" as const),
    })),
    ...contractCases,
  ];
  for (const c of fixtures) {
    const key = c.id + ":server";
    expected.set(key, c.expected);
    await t.test(c.id, () => {
      try {
        const findings = advisoryCheck(
          c.client,
          c.server,
          "done" in c && c.done === true,
          "replace" in c && c.replace === true,
        );
        for (const finding of findings) {
          const pair = c.id + ":" + finding.order;
          if (!actual.has(pair) || finding.result === "advisory") actual.set(pair, finding.result);
        }
        if (!c.client || !c.server) actual.set(key, "missing");
      } catch {
        actual.set(key, "error");
      }
      assert.equal(actual.get(key) ?? "none", c.expected);
    });
  }
  const counts = scorePairs(expected, actual);
  t.diagnostic(JSON.stringify(counts));
  assert.equal(counts.errors, 0, JSON.stringify(counts));
  assert.equal(counts.mismatches, 0, JSON.stringify(counts));
});

test("contract input rejects unapproved evidence and raw or sensitive content", () => {
  const client = order("client", "a", "client");
  for (const ref of [
    { ...consumerRef, evidenceFile: "../secret" },
    { ...consumerRef, evidenceFile: ".env" },
    { ...consumerRef, route: "/users?token=secret" },
    { ...consumerRef, fields: ["password=secret"] },
    { ...consumerRef, source: "const secret = 1" },
    { ...consumerRef, impact: "breaking" },
  ])
    assert.throws(() =>
      updatePlan([client], client, { action: "intent", files: ["web/client.ts"], contracts: [ref] }, now),
    );
});

test("legacy plans and explicit dependencies keep their scheduling with contract references", () => {
  let client = order("client", "a", "client");
  let server = order("server", "b", "server");
  client = updatePlan([client, server], client, { action: "intent", files: ["web/client.ts"], needs: ["users"] }, now);
  server = updatePlan(
    [client, server],
    server,
    { action: "intent", files: ["server/routes.ts"], provides: ["users"] },
    now,
  );
  const prior = schedule([client, server], now).pending(client);
  client = updatePlan(
    [client, server],
    client,
    { action: "intent", files: ["web/client.ts"], needs: ["users"], contracts: [consumerRef] },
    now,
  );
  server = updatePlan(
    [client, server],
    server,
    { action: "intent", files: ["server/routes.ts"], provides: ["users"], contracts: [providerRef] },
    now,
  );
  assert.deepEqual(schedule([client, server], now).pending(client), prior);
});
