import assert from "node:assert/strict";
import { test } from "node:test";
import { recall, roomMemory, searchMemory } from "../rooms/memory.ts";
import { activeSubagents } from "../rooms/subagents.ts";
import { ingest, remember } from "../rooms/updates.ts";
import { presence } from "../rooms/workflow.ts";
import type { Room } from "../rooms/types.ts";

const now = Date.UTC(2026, 11, 15, 18);
function project() {
  const owner = {
    id: "a",
    name: "Ana",
    credential: "example",
    agentKey: null,
    synced: new Date(now).toISOString(),
    agent: "Claude",
  };
  const peer = { ...owner, id: "b", name: "Ben" };
  const room: Room = {
    id: "room",
    name: "Signup",
    members: [owner, peer],
    invite: "private",
    goal: "Record the demo",
    repo: "",
    deadline: "",
    events: [],
    orders: [
      { id: "first", title: "Build signup", owner: "a", after: "", done: false, acceptance: "Test it", artifact: "" },
    ],
  };
  return { room, owner, peer };
}
test("room decisions stay current and never fake a sync or expose a credential", () => {
  const { room, owner, peer } = project();
  remember(room, owner, { area: "Color scheme", text: "Use dark blue" });
  const replaces = room.feed?.[0]?.id;
  assert.ok(replaces);
  const change = { area: "Color scheme", text: "Use black and #ff4d4d", replaces };
  assert.throws(() => {
    remember(room, peer, change);
  }, /author or room owner/);
  remember(room, owner, change);
  assert.throws(() => {
    remember(room, owner, change);
  }, /has changed/);
  assert.throws(() => {
    remember(room, owner, { area: "UI", text: "password=hunter2" });
  }, /plain text/);
  assert.equal(owner.synced, new Date(now).toISOString());
  assert.equal(recall(room, "COLOR scheme").length, 1);
  assert.equal(recall(room, "ff4d4d")[0]?.author, "Ana");
  assert.deepEqual(recall(room, "blue"), []);
  assert.deepEqual(recall(room, " "), []);
  assert.doesNotMatch(JSON.stringify(roomMemory(room)), /private|credential|hunter2/);
  for (let i = 0; i < 7; i++) remember(room, owner, { area: "Design", text: "Rule " + String(i) });
  assert.equal(recall(room, "design").length, 5);
  assert.equal(searchMemory(roomMemory(room), "design").length, 7);
});
test("memory follows real file and prerequisite edges without collecting prompt history", () => {
  const { room, owner } = project();
  const first = room.orders[0];
  assert.ok(first);
  room.orders.push({ ...first, id: "next", title: "Record signup", owner: "b", after: first.id });
  const event = { type: "activity", ts: new Date(now).toISOString() };
  ingest(room, owner, {
    events: [
      { ...event, id: "a-000001", kind: "prompt", text: "The prompt stays out of the index" },
      { ...event, id: "a-000002", kind: "edit", files: ["ui/Card.tsx"] },
    ],
  });
  const nodes = roomMemory(room);
  assert.deepEqual(nodes.find((n) => n.kind === "File")?.links, ["first"]);
  assert.deepEqual(nodes.find((n) => n.id === "next")?.links, ["first"]);
  assert.ok(nodes.find((n) => n.id === "first")?.links.includes("file:ui/Card.tsx"));
  assert.deepEqual(recall(room, "prompt"), []);
});
test("subagents are scoped to their parent, clear on stop or expiry and never overwrite an order", () => {
  const { room, owner, peer } = project();
  const status = {
    type: "activity",
    kind: "status",
    ts: new Date(now).toISOString(),
    id: "a-123456",
    text: "Subagent started · Explore · 0123456789abcdef",
  };
  ingest(room, owner, { events: [status] });
  ingest(room, peer, { events: [{ ...status, id: "a-123457" }] });
  const feed = room.feed ?? [];
  assert.deepEqual(activeSubagents(feed, "a", now), ["Explore"]);
  assert.deepEqual(activeSubagents(feed, "a", now + 1800000), []);
  assert.equal(room.orders[0]?.work, undefined);
  assert.equal(presence(room, owner, now).status, "Build signup");
  ingest(room, owner, { events: [{ ...status, id: "a-123458", text: status.text.replace("started", "finished") }] });
  assert.deepEqual(activeSubagents(feed, "a", now), []);
  assert.deepEqual(activeSubagents(feed, "b", now), ["Explore"]);
});
