import { test } from "node:test";
import assert from "node:assert/strict";
import { presence, workflow, agentNotices } from "../rooms/workflow.ts";
import type { Board } from "../rooms/types.ts";
const now = Date.UTC(2026, 11, 15, 18);
const a = { id: "a", name: "Ana", agent: "Claude", synced: new Date(now).toISOString() };
const board: Board = {
  id: "demo",
  goal: "Demo",
  name: "Test",
  repo: "",
  deadline: "",
  events: [],
  members: [a],
  orders: [],
};
test("presence expires and an empty project has no invented work", () => {
  assert.equal(presence(board, a, now).online, true);
  assert.equal(presence(board, a, now + 720000).status, "Offline for 12 min");
  assert.deepEqual(workflow(board), []);
});

import { ingest } from "../rooms/updates.ts";
import type { Room, Order } from "../rooms/types.ts";
const member = { ...a, agentKey: null, credential: "example" };
function order(id: string, owner = "a", after = ""): Order {
  return { id, title: id, owner, after, acceptance: "Test it", done: false, artifact: "" };
}
function project(...orders: Order[]): Room {
  return { ...board, invite: "test", members: [member], orders };
}
const activity = {
  type: "activity",
  kind: "prompt",
  ts: new Date(now).toISOString(),
  id: "a-123456",
  text: "Please add signup.",
};
test("a prompt thread and a commit stay with a single claimed order across retries", () => {
  const item = order("signup"),
    r = project(item);
  const events = [
    activity,
    { ...activity, id: "a-123457", text: "Use the new layout." },
    { ...activity, id: "a-123458", kind: "edit", files: ["src/signup.ts"], text: "Added signup", commit: "abc1234" },
  ];
  ingest(r, member, { events });
  ingest(r, member, { events });
  assert.deepEqual(item.work?.prompts, ["Please add signup.", "Use the new layout."]);
  assert.deepEqual(item.work.commits, ["abc1234"]);
  assert.deepEqual(item.work.files, ["src/signup.ts"]);
  assert.equal(item.work.changed, "Added signup");
  assert.equal(item.done, false);
});
test("ignore sensitive prompts, ambiguous orders and invalid file reports", () => {
  const item = order("one"),
    r = project(item, order("two"));
  ingest(r, member, {
    events: [
      activity,
      { ...activity, id: "a-222222", orderId: item.id, text: "Use Bearer hidden value" },
      { ...activity, id: "a-333333", text: "My password is hidden" },
    ],
  });
  assert.equal(item.work, undefined);
  assert.doesNotMatch(JSON.stringify(r), /hidden/);
  for (const invalid of [{ orderId: "unknown" }, { files: ["../outside"] }, { commit: "no" }])
    assert.throws(() => {
      ingest(r, member, { events: [{ ...activity, id: "a-654321", ...invalid }] });
    });
});

import { act } from "../rooms/model.ts";
function editing(id: string, seq: number, file: string, after = ""): Order {
  return {
    ...order(id, id, after),
    work: { prompts: [], files: [file], firstEdits: { [file]: seq }, updatedAt: activity.ts, commits: [] },
  };
}
test("finished handoffs precede pending work by completion time", () => {
  const earlier = { ...order("early"), done: true, finishedAt: "2026-12-12" };
  const later = { ...order("late"), done: true, finishedAt: "2026-12-13" };
  assert.deepEqual(
    workflow(project(later, order("next"), earlier)).map((w) => w.order.id),
    ["early", "late", "next"],
  );
});
test("prioritize downstream work, allow independent files and separate dependencies", () => {
  const room = project(
    editing("slow", 3, "a"),
    editing("second", 2, "b", "first"),
    editing("first", 1, "c"),
    order("last", "a", "second"),
  );
  assert.deepEqual(
    workflow(room).map((w) => [w.order.id, w.step]),
    [
      ["first", 1],
      ["slow", 1],
      ["second", 2],
      ["last", 3],
    ],
  );
  assert.equal(workflow(room)[2]?.status, "Up next");
});
test("a prior editor wins over fan-out, and a human prerequisite wins over file timing", () => {
  const sam = editing("Sam", 1, "ui/card"),
    jad = editing("Jad", 2, "ui/card");
  const room = project(jad, order("next", "Leo", "Jad"), sam);
  assert.deepEqual(
    workflow(room).map((w) => w.order.id),
    ["Sam", "Jad", "next"],
  );
  assert.equal(workflow(room)[1]?.waitingOn?.id, "Sam");
  act(room, member, { action: "reorder", id: "Sam", after: "Jad" });
  assert.equal(workflow(room)[0]?.order.id, "Jad");
  assert.throws(() => {
    act(room, member, { action: "reorder", id: "Jad", after: "Sam" });
  }, /cycle/);
  assert.throws(() => {
    act(room, { ...member, id: "outsider" }, { action: "reorder", id: "Sam", after: "" });
  }, /owner/);
});
test("unknown files never imply concurrency", () => {
  const steps = workflow(project(order("A"), order("B")));
  assert.deepEqual(
    steps.map((w) => w.step),
    [1, 2],
  );
  assert.match(steps[0]?.reason ?? "", /unknown/);
});
test("an unresolved pair holds both authors until resolution", () => {
  const r = project(editing("a", 1, "db"), editing("b", 2, "ui"));
  const common = { author: "Ana", ts: activity.ts };
  const d = { ...common, type: "decision" as const, text: "Use postgres", source: "decide" as const, supersedes: [] };
  r.feed = [
    { ...d, id: "d-111111", member: "a" },
    { ...d, id: "d-222222", text: "Use sqlite", member: "b" },
    {
      ...common,
      id: "c-123456",
      type: "conflict",
      decision_a: "d-111111",
      decision_b: "d-222222",
      reason: "Choose a database",
      confidence: 1,
    },
  ];
  assert.deepEqual(
    workflow(r).map((w) => w.status),
    ["On hold", "On hold"],
  );
  r.feed.push({
    ...common,
    id: "r-123456",
    type: "resolution",
    choice: "A",
    decision_id: "d-111111",
    conflict_id: "c-123456",
  });
  assert.deepEqual(
    workflow(r).map((w) => w.status),
    ["Working now", "Working now"],
  );
});

test("a third editor stays on hold until both earlier editors finish", () => {
  const r = project(editing("a", 1, "card"), editing("b", 2, "card"), editing("c", 3, "card"));
  const second = { ...member, id: "b", name: "Bob" };
  r.members.push(second, { ...member, id: "c", name: "Cora" });
  act(r, member, { action: "finish", id: "a", message: "Ready" });
  assert.match(agentNotices(r, "c")[0]?.notice ?? "", /Hold your commit.*Bob/);
  assert.equal(
    r.messages?.some((m) => m.to === "c"),
    false,
  );
  act(r, second, { action: "finish", id: "b", message: "Ready" });
  assert.match(agentNotices(r, "c")[0]?.notice ?? "", /Your turn/);
});
