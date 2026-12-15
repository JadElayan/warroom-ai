import assert from "node:assert/strict";
import { test } from "node:test";
import { replay, type Stored } from "../src/events.ts";
import { since } from "../web/lib/seats.ts";
import { steps, workItems, type WorkItem } from "../web/lib/workflow.ts";

const members = [
  { id: "m-ana", name: "Ana", role: "host" as const, joined_at: "2026-12-14T10:00:00Z" },
  { id: "m-ben", name: "Ben", role: "member" as const, joined_at: "2026-12-14T10:01:00Z" },
];
const at = (min: number) => new Date(Date.parse("2026-12-14T10:00:00Z") + min * 60_000).toISOString();
const base = (id: string, min: number, member = "m-ana") => ({
  id,
  author: member === "m-ana" ? "Ana" : "Ben",
  agent: member === "m-ana" ? "Claude" : "Codex",
  member,
  ts: at(min),
});
const task = (id: string, min: number, title: string, extra = {}): Stored => ({
  ...base(id, min),
  type: "task",
  title,
  ...extra,
});
const status = (id: string, min: number, task_id: string, s: "active" | "done", proof?: string): Stored => ({
  ...base(id, min),
  type: "task_status",
  task_id,
  status: s,
  ...(proof ? { proof } : {}),
});

const view = (events: Stored[]) => workItems(replay(events), members, events);

test("finished work keeps the order it finished in, one step each", () => {
  const events = [
    task("t-1", 1, "Schema", { assignee: "Ana" }),
    task("t-2", 2, "API", { assignee: "Ben" }),
    { ...base("a-1", 2, "m-ben"), type: "activity", kind: "status", text: "API" } as Stored,
    status("p-1", 3, "t-2", "done", "PR #4"),
    status("p-2", 4, "t-1", "done", "PR #5"),
  ];
  const items = view(events);
  assert.deepEqual(
    items.map((i) => [i.id, i.step, i.status]),
    [
      ["t-2", 1, "merged"],
      ["t-1", 2, "merged"],
    ],
  );
  const [first] = items as [WorkItem];
  assert.equal(first.changed, "PR #4");
  assert.equal(first.agent, "Codex", "the assignee's agent");
  assert.equal(first.updatedAt, at(3));
});

test("work that depends on other work always sits below it", () => {
  const events = [
    task("t-3", 1, "RSVP button", { after: "t-2", assignee: "Ben" }),
    task("t-2", 2, "Card layout", { after: "t-1" }),
    task("t-1", 3, "Schema", { assignee: "Ana" }),
    status("p-1", 4, "t-1", "active"),
  ];
  const items = view(events);
  const step = new Map(items.map((i) => [i.id, i.step]));
  assert.deepEqual([step.get("t-1"), step.get("t-2"), step.get("t-3")], [1, 2, 3]);
  const button = items.find((i) => i.id === "t-3");
  assert.ok(button);
  assert.equal(button.status, "next");
  assert.equal(button.waitingOn, "t-2");
  assert.equal(button.changed, '"Card layout"');
  assert.deepEqual(button.after, ["t-2"]);
});

test("unrelated work that is ready shares a step", () => {
  const events = [
    task("t-1", 1, "Schema", { assignee: "Ana" }),
    status("p-1", 2, "t-1", "done"),
    task("t-2", 3, "API", { assignee: "Ben", after: "t-1" }),
    task("t-3", 4, "Tokens", { assignee: "Ana" }),
  ];
  const grouped = steps(view(events));
  assert.deepEqual(
    grouped.map((s) => [s.step, s.items.map((i) => i.id)]),
    [
      [1, ["t-1"]],
      [2, ["t-2", "t-3"]],
    ],
  );
});

test("work in progress shows what the assignee is doing and the files they touch", () => {
  const events: Stored[] = [
    task("t-1", 1, "Event card", { assignee: "Ben", acceptance: "count shows" }),
    status("p-1", 2, "t-1", "active"),
    { ...base("a-1", 3, "m-ben"), type: "activity", kind: "status", text: "adding an RSVP count" },
    { ...base("a-2", 4, "m-ben"), type: "activity", kind: "edit", files: ["ui/EventCard.tsx"] },
    { ...base("a-3", 5), type: "activity", kind: "edit", files: ["db/schema.sql"] },
  ];
  const [item] = view(events) as [WorkItem];
  assert.equal(item.status, "working");
  assert.equal(item.changed, "adding an RSVP count");
  assert.deepEqual(item.files, ["ui/EventCard.tsx"]);
});

test("work not started shows when it is done; a dependency loop does not hang", () => {
  const events = [
    task("t-1", 1, "A", { acceptance: "tests pass", after: "t-2" }),
    task("t-2", 2, "B", { after: "t-1" }),
  ];
  const items = view(events);
  assert.equal(items.length, 2);
  assert.ok(items.every((i) => i.status === "next" && i.member === "Unassigned"));
  assert.equal(view([task("t-9", 1, "C", { acceptance: "tests pass" })])[0]?.changed, "tests pass");
});

test("an empty room has no steps", () => {
  assert.deepEqual(steps(view([])), []);
});

test("since says how long ago, in words", () => {
  const now = Date.parse(at(0));
  assert.equal(since(at(-12), now), "12 min");
  assert.equal(since(at(-180), now), "3 h");
  assert.equal(since(at(-60 * 72), now), "3 days");
  assert.equal(since(at(0), now), "1 min");
});
