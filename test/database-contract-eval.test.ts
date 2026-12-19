import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { databaseCases, type DatabaseCase } from "./database-contract-cases.ts";
import type { Order, Room } from "../rooms/types.ts";

const now = Date.UTC(2026, 0, 1);
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null };
const b = { ...a, id: "b", name: "B", credential: "b" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "verify", after: "", done: false, artifact: "" };
}
function evaluate(c: DatabaseCase) {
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
  const use =
    c.use &&
    (() => {
      const { write, ...rest } = c.use;
      const column = c.change?.column;
      return { ...rest, role: "uses", ...(write && column ? { writes: [{ column, behavior: write }] } : {}) };
    })();
  const changed =
    c.change &&
    (() => {
      const { identity, complete, evidenceFile, ...rest } = c.change;
      return { role: "changes", identity, changes: [rest], complete, evidenceFile };
    })();
  act(
    room,
    a,
    {
      action: "intent",
      id: "consumer",
      files: ["src/client.ts"],
      ...(c.labels ? { needs: ["users"] } : {}),
      ...(use ? { databaseContracts: [use] } : {}),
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
      ...(c.labels ? { provides: ["users"] } : {}),
      ...(changed ? { databaseContracts: [changed] } : {}),
    },
    now,
  );
  if (c.state === "completed") act(room, b, { action: "finish", id: "producer", message: "verified" }, now + 1);
  if (c.state === "cleared" || c.state === "replaced")
    act(room, b, { action: "intent", id: "producer", databaseContracts: [] }, now + 1);
  const result = preflight(room, "a", "consumer", now + 2);
  assert.equal(result.mayStart, !c.labels);
  assert.equal(result.waitsFor.includes("producer"), Boolean(c.labels));
  if (!c.control && (!use || !changed)) return "missing" as const;
  return result.databaseAdvisories[0]?.result ?? "none";
}
test("39 PostgreSQL plans through intent and preflight", async (t) => {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0,
    inconclusive = 0,
    missing = 0;
  for (const c of databaseCases)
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
    { tp: 15, fp: 0, fn: 0, tn: 9, inconclusive: 14, missing: 1 },
  );
});
