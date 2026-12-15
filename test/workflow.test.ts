import assert from "node:assert/strict";
import { test } from "node:test";
import { replay, type ActivityKind, type Stored } from "../src/events.ts";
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

const act = (id: string, min: number, member: string, kind: ActivityKind, extra = {}): Stored => ({
  ...base(id, min, member),
  type: "activity",
  kind,
  ...extra,
});

test("prompts, edits and the commit they led to become one bubble; the next prompt starts another", () => {
  const events = [
    act("a-1", 1, "m-ben", "prompt", { text: "Show how many people are going on each card." }),
    act("a-2", 2, "m-ben", "edit", { files: ["ui/EventCard.tsx"] }),
    act("a-3", 3, "m-ben", "prompt", { text: "Also handle zero." }),
    act("a-4", 4, "m-ben", "done", { text: "Added the count" }),
    act("a-5", 5, "m-ben", "commit", { commit: "abc1234", text: "Add RSVP count", files: ["ui/count.ts"] }),
    act("a-6", 6, "m-ben", "prompt", { text: "Now make the count bold." }),
    act("a-7", 7, "m-ben", "edit", { files: ["ui/EventCard.tsx"] }),
  ];
  const [done, working, ...rest] = workItems(replay(events), members, events, Date.parse(at(8))) as [
    WorkItem,
    WorkItem,
  ];
  assert.equal(rest.length, 0);
  assert.equal(done.status, "merged");
  assert.equal(done.member, "Ben");
  assert.equal(done.agent, "Codex");
  assert.equal(done.asked, "Show how many people are going on each card.");
  assert.equal(done.changed, "Add RSVP count");
  assert.deepEqual(done.files, ["ui/EventCard.tsx", "ui/count.ts"]);
  assert.deepEqual(done.prompts, ["Show how many people are going on each card.", "Also handle zero."]);
  assert.deepEqual(done.commits, ["abc1234"]);
  assert.equal(done.step, 1);
  assert.equal(working.status, "working");
  assert.equal(working.asked, "Now make the count bold.");
  assert.equal(working.step, 2);
});

test("a task claims the work its assignee did while it was open", () => {
  const events = [
    task("t-1", 1, "RSVP count on cards", { assignee: "Ben" }),
    act("a-0", 2, "m-ben", "prompt", { text: "Unrelated question from before." }),
    status("p-1", 3, "t-1", "active"),
    act("a-1", 4, "m-ben", "prompt", { text: "Show how many people are going." }),
    act("a-2", 5, "m-ben", "commit", { commit: "abc1234", text: "Add RSVP count" }),
    status("p-2", 6, "t-1", "done", "PR #9"),
  ];
  const items = workItems(replay(events), members, events, Date.parse(at(7)));
  const card = items.find((i) => i.id === "t-1");
  assert.ok(card);
  assert.equal(card.asked, "Show how many people are going.");
  assert.equal(card.task, "RSVP count on cards");
  assert.equal(card.changed, "Add RSVP count");
  assert.deepEqual(card.commits, ["abc1234"]);
  assert.equal(items.length, 2, "the earlier question stays its own (working) bubble");
});

test("without shared prompts, a task's bubble shows its title", () => {
  const events = [
    task("t-1", 1, "RSVP count on cards", { assignee: "Ben" }),
    status("p-1", 2, "t-1", "active"),
    act("a-1", 3, "m-ben", "edit", { files: ["ui/EventCard.tsx"] }),
  ];
  const [card] = view(events) as [WorkItem];
  assert.equal(card.asked, "RSVP count on cards");
  assert.equal(card.task, undefined);
  assert.deepEqual(card.prompts, []);
  assert.deepEqual(card.files, ["ui/EventCard.tsx"]);
});

test("talk with no edits from someone who went quiet is not shown as work", () => {
  const events = [act("a-1", 1, "m-ana", "prompt", { text: "What does this function do?" })];
  assert.equal(workItems(replay(events), members, events, Date.parse(at(5))).length, 1, "still around");
  assert.equal(workItems(replay(events), members, events, Date.parse(at(90))).length, 0, "gone quiet");
});
