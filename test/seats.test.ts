import assert from "node:assert/strict";
import { test } from "node:test";
import type { Stored } from "../src/events.ts";
import { colorsFor, seats, VIEWER_AGENT, type Seat } from "../web/lib/seats.ts";

const members = [
  { id: "m-ana", name: "Ana", role: "host" as const, joined_at: "2026-12-14T10:00:00Z" },
  { id: "m-ben", name: "Ben", role: "member" as const, joined_at: "2026-12-14T10:01:00Z" },
];
const at = (min: number) => new Date(Date.parse("2026-12-14T10:00:00Z") + min * 60_000).toISOString();
const act = (id: string, member: string, min: number, kind: "status" | "edit" | "leave", extra = {}): Stored => ({
  id,
  type: "activity",
  kind,
  member,
  author: member,
  agent: "Claude",
  ts: at(min),
  ...extra,
});

test("seats show each member's latest work, files and whether they are active", () => {
  const events: Stored[] = [
    act("a-1", "m-ana", 1, "status", { text: "Login form" }),
    act("a-2", "m-ana", 2, "edit", { files: ["src/a.ts"] }),
    act("a-3", "m-ana", 3, "edit", { files: ["src/b.ts", "src/a.ts"] }),
    act("a-4", "m-ben", 1, "status", { text: "API" }),
    act("a-5", "m-ben", 2, "leave"),
    act("a-6", "m-stranger", 2, "status", { text: "ignored" }),
  ];
  const [ana, ben] = seats(members, events, Date.parse(at(10))) as [Seat, Seat];
  assert.equal(ana.working, "Login form");
  assert.deepEqual(ana.files, ["src/b.ts", "src/a.ts"]);
  assert.deepEqual(ana.agents, ["Claude"]);
  assert.equal(ana.active, true);
  assert.equal(ben.active, false, "left the room");
  assert.equal(ben.working, undefined);
  assert.equal(seats(members, events, Date.parse(at(60)))[0]?.active, false, "idle for half an hour");
});

test("member colors are distinct and never red", () => {
  const ids = Array.from({ length: 10 }, (_, i) => `m-${i}`);
  const colors = [...colorsFor(ids).values()];
  assert.equal(new Set(colors).size, 10);
  assert.ok(!colors.includes("#FF4D4D"));
});

test("a member who joined from the website is a viewer, and stays here longer than an agent", () => {
  const events: Stored[] = [
    { ...act("a-1", "m-ana", 0, "status", { text: "Login form" }) },
    { id: "a-2", type: "activity", kind: "join", member: "m-ben", author: "Ben", agent: VIEWER_AGENT, ts: at(0) },
  ];
  const [ana, ben] = seats(members, events, Date.parse(at(120))) as [Seat, Seat];
  assert.equal(ana.viewer, false);
  assert.equal(ana.active, false, "an agent idle for two hours is away");
  assert.equal(ben.viewer, true);
  assert.deepEqual(ben.agents, [], "the website is not an agent");
  assert.equal(ben.active, true, "a viewer two hours in is still watching");
  assert.equal(seats(members, events, Date.parse(at(13 * 60)))[1]?.active, false, "gone after half a day");
  const left = [...events, act("a-3", "m-ben", 5, "leave")];
  assert.equal(seats(members, left, Date.parse(at(10)))[1]?.active, false, "left");
  const connected = [...events, act("a-4", "m-ben", 5, "status", { text: "Now with Claude" })];
  assert.equal(seats(members, connected, Date.parse(at(10)))[1]?.viewer, false, "connected an agent later");
});
