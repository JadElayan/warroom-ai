import assert from "node:assert/strict";
import { test } from "node:test";
import type { Stored } from "../src/events.ts";
import { colorsFor, seats, type Seat } from "../web/lib/seats.ts";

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
