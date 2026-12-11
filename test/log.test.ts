import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { logPath, readEvents, replay } from "../src/log.ts";
import * as tools from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

const fresh = (name = "Ana") => {
  const dir = tmp("log");
  git(dir, "init", "-b", "main");
  return repo(dir, name);
};

test("author comes from git config user.name", () => {
  const dir = fresh("Priya");
  assert.match(tools.decide(dir, "Use Supabase for auth", "backend"), /by Priya/);
});

test("first write adds the union merge rule once", () => {
  const dir = fresh();
  tools.decide(dir, "One");
  tools.decide(dir, "Two");
  const attrs = readFileSync(join(dir, ".gitattributes"), "utf8");
  assert.equal(attrs, ".warroom/log.jsonl merge=union\n");
});

test("replay drops duplicate lines and survives a garbage line", () => {
  const dir = fresh();
  tools.decide(dir, "Make the signup button blue", "ui");
  const line = readFileSync(logPath(dir), "utf8");
  appendFileSync(logPath(dir), line + "not json\n");
  const events = readEvents(dir);
  assert.equal(events.length, 1);
});

test("owner: assign, reassign, view one, view all", () => {
  const dir = fresh();
  assert.equal(tools.owner(dir), "No owners assigned yet.");
  tools.owner(dir, "ui", "Ana");
  tools.owner(dir, "backend", "Ben");
  tools.owner(dir, "UI", "Cam");
  assert.equal(tools.owner(dir, "ui"), "UI: Cam");
  assert.equal(tools.owner(dir), "backend: Ben\nUI: Cam");
  assert.equal(tools.owner(dir, "deploy"), "Nobody owns deploy yet.");
});

test("blockers: open ones show in the brief until cleared", () => {
  const dir = fresh();
  const id = tools.blocked(dir, "API rate limited").match(/Blocker (\S+)/)![1];
  assert.match(tools.brief(dir), /API rate limited/);
  assert.match(tools.unblock(dir, "b-nope00"), /No open blocker b-nope00/);
  assert.match(tools.unblock(dir, id), /Cleared blocker/);
  assert.doesNotMatch(tools.brief(dir), /API rate limited/);
});

test("ids are unique and typed by prefix", () => {
  const dir = fresh();
  for (let i = 0; i < 50; i++) tools.decide(dir, `Decision ${i}`);
  const ids = readEvents(dir).map((e) => e.id);
  assert.equal(new Set(ids).size, 50);
  assert.ok(ids.every((id) => /^d-[0-9a-f]{6}$/.test(id)));
});

test("superseded decisions are not active", () => {
  const state = replay([
    { id: "d-000001", type: "decision", author: "Ana", ts: "2026-12-12T10:00:00Z", text: "Use REST", source: "decide", supersedes: [] },
    { id: "d-000002", type: "decision", author: "Ana", ts: "2026-12-12T14:00:00Z", text: "Use tRPC", source: "decide", supersedes: ["d-000001"] },
  ]);
  assert.deepEqual(state.active.map((d) => d.id), ["d-000002"]);
});
