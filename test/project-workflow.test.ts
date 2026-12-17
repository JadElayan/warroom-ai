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

import { schedule } from "../rooms/schedule.ts";
import { preflight } from "../rooms/preflight.ts";
const marcus = { ...member, id: "m", name: "Marcus" };
test("before first edit a shared path holds the second developer and suggests independent work", () => {
  const room = project(order("signup"), order("layout"), order("auth", "m"));
  room.members.push(marcus);
  const file = "src/Signup.tsx";
  act(room, marcus, { action: "intent", id: "auth", files: [file] }, now);
  act(room, member, { action: "reserve", id: "signup", file }, now);
  act(room, marcus, { action: "reserve", id: "auth", file: "src/session.ts" }, now + 1);
  const result = preflight(room, "a", "signup", now + 2);
  assert.equal(result.mayStart, false);
  assert.match(result.reason, /Marcus/);
  assert.equal(result.alternatives[0]?.id, "layout");
  assert.equal(preflight(room, "m", "auth", now + 2).mayStart, true);
  assert.throws(() => {
    act(room, member, { action: "finish", id: "signup", message: "done" }, now + 2);
  }, /prerequisite/);
  assert.equal(preflight(room, "a", "signup", now + 1800002).mayStart, true);
  act(room, marcus, { action: "release", id: "auth" }, now + 4);
  assert.equal(preflight(room, "a", "signup", now + 5).mayStart, true);
});
test("a topic alone suggests review, matching interfaces block even across files", () => {
  const room = project(order("client"), order("service", "m"));
  room.members.push(marcus);
  act(
    room,
    marcus,
    { action: "intent", id: "service", topics: ["Auth"], provides: ["Session"], files: ["server.ts"] },
    now,
  );
  act(room, member, { action: "intent", id: "client", topics: ["auth"], files: ["client.ts"] }, now);
  const check = preflight(room, "a", "client", now);
  assert.equal(check.mayStart, true);
  assert.equal(check.warnings.length, 1);
  assert.equal(workflow(room, now)[1]?.step, 1);
  act(room, member, { action: "intent", id: "client", needs: ["session"], provides: ["client"] }, now);
  assert.equal(preflight(room, "a", "client", now).mayStart, false);
  assert.throws(() => {
    act(room, marcus, { action: "intent", id: "service", needs: ["client"], provides: ["Session"] }, now);
  }, /cycle/);
  act(room, marcus, { action: "finish", id: "service", message: "done" }, now);
  assert.equal(preflight(room, "a", "client", now).mayStart, true);
  assert.equal(room.messages?.length, 1);
});
test("recording waits on all inputs and counts parallel estimates once", () => {
  const room = project(
    { ...order("video", "m", "ui"), additional: ["script"], minutes: 10 },
    { ...order("script"), minutes: 5 },
    { ...order("ui"), minutes: 25 },
  );
  room.members.push(marcus);
  assert.equal(schedule(room.orders, now).minutes, 35);
  assert.equal(workflow(room, now)[0]?.order.id, "ui");
  assert.throws(() => {
    act(room, member, { action: "reorder", id: "script", additional: ["video"] }, now);
  }, /cycle/);
  act(room, member, { action: "finish", id: "ui", message: "ready", artifact: "https://preview.example.org/" }, now);
  assert.equal(room.messages?.length ?? 0, 0);
  assert.throws(() => {
    act(room, marcus, { action: "finish", id: "video", message: "done" }, now);
  }, /prerequisite/);
  act(room, member, { action: "finish", id: "script", message: "ready" }, now);
  assert.equal(room.messages?.length, 1);
  assert.match(room.messages[0]?.text ?? "", /preview.example.org/);
});
test("invalid or unauthorized reservations leave the order intact", () => {
  const room = project(order("one"));
  for (const file of ["../outside", "/absolute", "C:/keys", "foo/../bar", "token=secret"]) {
    assert.throws(() => {
      act(room, member, { action: "reserve", id: "one", file }, now);
    });
  }
  assert.throws(() => {
    act(room, marcus, { action: "intent", id: "one", topics: ["a"] }, now);
  }, /own/);
  assert.throws(() => {
    act(room, member, { action: "reorder", id: "one", additional: ["unknown"] }, now);
  }, /existing/);
  assert.equal(room.orders[0]?.intent, undefined);
});

test("override is scoped to one blocker, and context matches an individual topic", () => {
  const room = project(order("signup"), order("service", "m"), order("secondary", "m"));
  room.members.push(marcus);
  room.feed = [
    {
      author: "Jad",
      id: "d-111111",
      ts: activity.ts,
      type: "decision",
      area: "colors",
      text: "Use red",
      source: "decide",
      supersedes: [],
    },
  ];
  act(room, marcus, { action: "intent", id: "service", files: ["A"] }, now);
  act(room, marcus, { action: "intent", id: "secondary", files: ["B"] }, now);
  act(room, member, { action: "intent", id: "signup", files: ["A", "B"], topics: ["colors", "auth"] }, now);
  assert.ok(preflight(room, "a", "signup", now).context.some((n) => n.text === "Use red"));
  act(room, member, { action: "override", id: "signup" }, now);
  assert.equal(preflight(room, "a", "signup", now).mayStart, false);
  act(room, member, { action: "override", id: "signup" }, now);
  assert.equal(preflight(room, "a", "signup", now).mayStart, true);
});
