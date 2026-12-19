import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
import { typeCases, type TypeCase } from "./typescript-contract-cases.ts";

const now = Date.UTC(2026, 0, 1);
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null };
const b = { ...a, id: "b", name: "B" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "verify", after: "", done: false, artifact: "" };
}
function identity(i: NonNullable<TypeCase["use"]>["identity"]) {
  if (i.resolution === "verified" && i.declaration && i.symbol)
    return { resolution: "resolved", declaration: i.declaration, symbol: i.symbol };
  return { resolution: "unresolved", ...(i.symbol ? { symbol: i.symbol } : {}) };
}
function evaluate(c: TypeCase) {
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
  const use = c.use && {
    role: "uses",
    identity: identity(c.use.identity),
    mode: c.use.mode,
    properties: c.use.properties,
    complete: c.use.complete,
    evidenceFile: c.use.evidence,
  };
  const changed = c.change && {
    role: "changes",
    identity: identity(c.change.identity),
    changes: [
      {
        kind: c.change.kind,
        property: c.change.property,
        ...(c.change.renamedTo ? { renamedTo: c.change.renamedTo } : {}),
      },
    ],
    complete: c.change.complete,
    evidenceFile: c.change.evidence,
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
    a,
    {
      action: "intent",
      id: "consumer",
      files: ["src/ui/profile.ts"],
      ...(c.labels ? { needs: ["user"] } : {}),
      ...(use ? { typeContracts: [use] } : {}),
      ...(c.apiOnly ? { contracts: [apiConsumer] } : {}),
    },
    now,
  );
  act(
    room,
    b,
    {
      action: "intent",
      id: "producer",
      files: ["src/models/user.ts"],
      ...(c.labels ? { provides: ["user"] } : {}),
      ...(changed ? { typeContracts: [changed] } : {}),
      ...(c.apiOnly ? { contracts: [apiProvider] } : {}),
    },
    now,
  );
  if (c.state === "completed") act(room, b, { action: "finish", id: "producer", message: "verified" }, now + 1);
  if (c.state === "cleared") act(room, b, { action: "intent", id: "producer", typeContracts: [] }, now + 1);
  if (c.state === "replaced")
    act(room, b, { action: "intent", id: "producer", files: ["src/models/order.ts"], typeContracts: [] }, now + 1);
  const result = preflight(room, "a", "consumer", now + 2);
  assert.equal(result.contractAdvisories.length, c.apiOnly ? 1 : 0);
  assert.equal(result.mayStart, !c.labels);
  assert.equal(result.waitsFor.includes("producer"), Boolean(c.labels));
  if (!c.apiOnly && (!c.use || !c.change)) return "missing" as const;
  return result.typeAdvisories[0]?.result ?? "none";
}

test("25 labeled TypeScript plans through intent and preflight", async (t) => {
  let tp = 0,
    fp = 0,
    fn = 0,
    inconclusive = 0,
    missing = 0,
    tn = 0;
  for (const c of typeCases)
    await t.test(c.id, () => {
      const actual = evaluate(c);
      if (actual === "inconclusive") inconclusive++;
      if (actual === "missing") missing++;
      if (c.expected === "advisory" && actual === "advisory") tp++;
      else if (c.expected === "advisory") fn++;
      else if (actual === "advisory") fp++;
      else if (c.expected === "none" && actual === "none") tn++;
      assert.equal(actual, c.expected, c.description);
    });
  t.diagnostic(
    `TP ${tp}, FP ${fp}, FN ${fn}, TN ${tn}, inconclusive ${inconclusive}, missing evidence ${missing}; precision ${tp / (tp + fp)}, recall ${tp / (tp + fn)}. Missing evidence is determined by the evaluation fixture, not inferred by preflight.`,
  );
  assert.deepEqual(
    { tp, fp, fn, tn, inconclusive, missing },
    { tp: 10, fp: 0, fn: 0, tn: 7, inconclusive: 7, missing: 1 },
  );
});
