import type { Board, Order } from "../../rooms/types.ts";
import type { Stored } from "../../src/events.ts";

// Each phase is an isolated example. No room token, listener, network call or browser storage.
export function demoRoom(now: number, phase: 0 | 1 | 2 = 0) {
  const at = (minutes: number) => new Date(now - minutes * 60000).toISOString();
  const members = [
    { id: "maya", name: "Maya", agent: "Claude Code", synced: at(2) },
    { id: "sam", name: "Sam", agent: "Codex", synced: at(1) },
    { id: "leo", name: "Leo", agent: "Codex", synced: at(1) },
    { id: "you", name: "You", agent: "Claude Code", synced: at(0) },
  ];
  const goal = "Ship signup and record the demo";
  const file = "app/signup/Signup.tsx";
  const orders: Order[] = [
    {
      id: "schema",
      title: "Create the accounts table",
      acceptance: "Each email belongs to one account.",
      done: true,
      summary: "Added the accounts table and tested the migration.",
      owner: "maya",
      finishedAt: at(18),
      artifact: "",
      after: "",
      work: {
        prompts: [],
        files: ["db/schema.sql"],
        commits: ["Add accounts table"],
        updatedAt: at(18),
        firstEdits: { "db/schema.sql": now - 1800000 },
      },
    },
    {
      id: "validation",
      title: "Validate the signup form",
      acceptance: "Flag an invalid email before submission.",
      done: phase >= 1,
      owner: "sam",
      artifact: "",
      after: "schema",
      minutes: 8,
      finishedAt: phase >= 1 ? at(1) : undefined,
      work: {
        prompts: ["Validate the signup form"],
        files: [file],
        commits: phase >= 1 ? ["Validate email on blur"] : [],
        updatedAt: at(1),
        firstEdits: { [file]: now - 480000 },
      },
    },
    {
      id: "layout",
      title: "Update the signup layout",
      acceptance: "Keep the validation message visible on mobile.",
      done: phase === 2,
      owner: "you",
      artifact: phase === 2 ? "#signup-preview" : "",
      after: "schema",
      minutes: 5,
      releasedBy: phase >= 1 ? "sam" : undefined,
      finishedAt: phase === 2 ? at(0) : undefined,
      work: {
        prompts: ["Update the signup layout"],
        files: [file],
        commits: phase === 2 ? ["Adjust signup spacing"] : [],
        updatedAt: at(0),
        firstEdits: { [file]: now - 240000 },
      },
    },
    {
      id: "record",
      title: "Record the demo",
      acceptance: "Show a successful signup from start to finish.",
      done: false,
      owner: "leo",
      artifact: "",
      after: "layout",
      minutes: 12,
    },
  ];
  const board: Board = {
    id: "demo",
    name: "Campus Events",
    goal,
    deadline: "Friday, 5 PM",
    repo: "",
    members,
    orders,
    events: [],
    feed: [
      { type: "goal", id: "goal", author: "Maya", member: "maya", ts: at(45), text: goal },
      {
        type: "decision",
        id: "style",
        author: "Maya",
        member: "maya",
        agent: "Claude Code",
        ts: at(32),
        area: "Signup",
        text: "Use white text on black. Reserve red for validation errors.",
        supersedes: [],
        source: "decide",
      },
      {
        type: "activity",
        id: "review",
        kind: "status",
        member: "maya",
        author: "Maya",
        ts: at(2),
        text: "Reviewing changes",
        orderId: "schema",
      },
      {
        type: "activity",
        id: "editing",
        kind: "edit",
        member: "sam",
        author: "Sam",
        agent: "Codex",
        ts: at(1),
        files: [file],
        orderId: "validation",
      },
      {
        type: "activity",
        id: "next",
        kind: "status",
        member: "leo",
        author: "Leo",
        agent: "Codex",
        ts: at(1),
        text: phase === 2 ? "Recording the demo" : "Waiting for signup",
        orderId: "record",
      },
      {
        type: "activity",
        id: "layout-edit",
        kind: "edit",
        member: "you",
        author: "You",
        agent: "Claude Code",
        ts: at(0),
        files: [file],
        orderId: "layout",
      },
    ],
  };
  const events: Stored[] = [...(board.feed ?? [])];
  for (const o of board.orders) {
    const member = members.find((m) => m.id === o.owner);
    const by = { author: member?.name ?? "Team", member: o.owner ?? undefined, agent: member?.agent };
    events.push({
      ...by,
      type: "task",
      id: o.id,
      title: o.title,
      ts: at(35),
      acceptance: o.acceptance,
      after: o.after,
      assignee: member?.name,
    });
    if (o.done || o.work || phase === 2)
      events.push({
        ...by,
        id: o.id + "-status",
        type: "task_status",
        task_id: o.id,
        ts: o.finishedAt ?? o.work?.updatedAt ?? at(0),
        status: o.done ? "done" : "active",
        proof: o.summary ?? o.work?.commits.at(-1),
      });
  }
  events.sort((a, b) => a.ts.localeCompare(b.ts));
  return { board, events };
}
