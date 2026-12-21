import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
import { functionCases, type FunctionCase } from "./function-contract-cases.ts";
const now = Date.UTC(2026, 0, 1);
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null },
  b = { ...a, id: "b", name: "B", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "verify", after: "", done: false, artifact: "" };
}
function evaluate(c: FunctionCase) {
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
  const caller = c.call && { ...c.call, role: "calls" };
  const changed =
    c.change &&
    (() => {
      const { identity, overload, rest, complete, evidenceFile, ...item } = c.change;
      const snapshot = c.call && {
        language: c.call.language,
        argumentCount: c.call.argumentCount,
        spread: c.call.spread,
        arguments: c.call.arguments,
        returnUse: c.call.returnUse,
        overload: c.call.overload,
        complete: c.call.complete,
      };
      const scopedItem =
        item.assessmentFor && snapshot ? { ...item, assessmentFor: { ...item.assessmentFor, call: snapshot } } : item;
      return { role: "changes", identity, overload, rest, complete, evidenceFile, changes: [scopedItem] };
    })();
  act(
    room,
    a,
    {
      action: "intent",
      id: "caller",
      files: ["src/ui/view.ts"],
      ...(c.labels ? { needs: ["format"] } : {}),
      ...(caller ? { functionContracts: [caller] } : {}),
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
      ...(changed ? { functionContracts: [changed] } : {}),
    },
    now,
  );
  if (c.state === "completed") act(room, b, { action: "finish", id: "provider", message: "verified" }, now + 1);
  if (c.state === "cleared" || c.state === "replaced")
    act(room, b, { action: "intent", id: "provider", functionContracts: [] }, now + 1);
  const check = preflight(room, "a", "caller", now + 2);
  assert.equal(check.mayStart, !c.labels);
  assert.equal(check.waitsFor.includes("provider"), Boolean(c.labels));
  if (!c.control && (!caller || !changed)) return "missing" as const;
  return check.functionAdvisories[0]?.result ?? "none";
}
test("45 function plans through intent and preflight", async (t) => {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0,
    inconclusive = 0,
    missing = 0;
  for (const c of functionCases)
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
    `TP ${tp}, FP ${fp}, FN ${fn}, TN ${tn}, inconclusive ${inconclusive}, missing ${missing}; precision ${tp / (tp + fp)}, recall ${tp / (tp + fn)}. Missing is fixture-labeled.`,
  );
  assert.deepEqual(
    { tp, fp, fn, tn, inconclusive, missing },
    { tp: 15, fp: 0, fn: 0, tn: 14, inconclusive: 15, missing: 1 },
  );
});
