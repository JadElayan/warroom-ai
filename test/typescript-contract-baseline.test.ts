import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, Room } from "../rooms/types.ts";
import { typeCases, type TypeCase } from "./typescript-contract-cases.ts";

const now = Date.UTC(2026, 0, 1);
const alice = { id: "a", name: "Alice", synced: null, credential: "a", agentKey: null };
const bob = { ...alice, id: "b", name: "Bob", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "Verify", after: "", done: false, artifact: "" };
}
function baseline(c: TypeCase) {
  const room: Room = {
    id: "r",
    name: "R",
    goal: "",
    repo: "",
    deadline: "",
    invite: "i",
    events: [],
    members: [alice, bob],
    orders: [order("consumer", "a"), order("producer", "b")],
  };
  const apiConsumer = {
    method: "GET",
    route: "/users",
    service: "users",
    role: "consumer",
    impact: "unknown",
    fields: ["name"],
    evidenceFile: "src/ui/profile.ts",
  };
  const apiProvider = { ...apiConsumer, role: "provider", impact: "breaking", evidenceFile: "src/models/user.ts" };
  act(
    room,
    alice,
    {
      action: "intent",
      id: "consumer",
      files: ["src/ui/profile.ts"],
      ...(c.labels ? { needs: ["user"] } : {}),
      ...(c.apiOnly ? { contracts: [apiConsumer] } : {}),
    },
    now,
  );
  act(
    room,
    bob,
    {
      action: "intent",
      id: "producer",
      files: ["src/models/user.ts"],
      ...(c.labels ? { provides: ["user"] } : {}),
      ...(c.apiOnly ? { contracts: [apiProvider] } : {}),
    },
    now,
  );
  if (c.state === "completed") act(room, bob, { action: "finish", id: "producer", message: "Verified" }, now + 1);
  if (c.state === "cleared") act(room, bob, { action: "intent", id: "producer", contracts: [] }, now + 1);
  if (c.state === "replaced")
    act(room, bob, { action: "intent", id: "producer", files: ["src/models/order.ts"] }, now + 1);
  const check = preflight(room, "a", "consumer", now + 2);
  assert.deepEqual(check.typeAdvisories, []);
  assert.deepEqual(check.warnings, []);
  const consumer = room.orders.find((o) => o.id === "consumer");
  assert.ok(consumer);
  assert.equal(
    check.waitsFor.includes("producer"),
    schedule(room.orders, now + 2)
      .pending(consumer)
      .includes("producer"),
  );
  return {
    typeOutcome: "silent" as const,
    apiAdvisories: check.contractAdvisories,
    waitsFor: check.waitsFor,
    mayStart: check.mayStart,
  };
}

test("current preflight baseline against labeled TypeScript scenarios", async (t) => {
  const expected = { advisory: 0, inconclusive: 0, none: 0, missing: 0 };
  let silent = 0,
    detectedApi = 0,
    explicitWaits = 0;
  for (const c of typeCases) {
    await t.test(c.id, () => {
      expected[c.expected]++;
      const result = baseline(c);
      assert.equal(result.typeOutcome, "silent");
      silent++;
      assert.equal(result.apiAdvisories.length, c.apiOnly ? 1 : 0);
      if (c.apiOnly) {
        assert.equal(result.apiAdvisories[0]?.result, "advisory");
        detectedApi++;
      }
      assert.equal(result.waitsFor.includes("producer"), Boolean(c.labels));
      assert.equal(result.mayStart, !c.labels);
      if (c.labels) {
        assert.equal(result.mayStart, false);
        explicitWaits++;
      }
    });
  }
  assert.deepEqual(expected, { advisory: 10, inconclusive: 7, none: 7, missing: 1 });
  assert.equal(silent, typeCases.length);
  assert.equal(detectedApi, 1);
  assert.equal(explicitWaits, 1);
  t.diagnostic(
    `Desired labels: ${JSON.stringify(expected)}. Current type-specific results: ${silent} silent; existing API advisory ${detectedApi}; explicit scheduler wait ${explicitWaits}. Silence is not an inconclusive or missing-evidence result.`,
  );
});
