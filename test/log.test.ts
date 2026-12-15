import assert from "node:assert/strict";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { userInfo } from "node:os";
import { author } from "../src/git.ts";
import { logPath, readEvents, replay } from "../src/log.ts";
import * as tools from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

const fresh = (name = "Ana") => {
  const dir = tmp("log");
  git(dir, "init", "-b", "main");
  return repo(dir, name);
};

test("author comes from git config user.name", async () => {
  const dir = fresh("Priya");
  assert.match(await tools.decide(dir, "Use Supabase for auth", "backend"), /by Priya/);
});

test("local decisions never change a Git checkout", async () => {
  const dir = fresh();
  await tools.decide(dir, "One");
  await tools.decide(dir, "Two");
  assert.equal(existsSync(join(dir, ".gitattributes")), false);
  assert.equal(git(dir, "status", "--porcelain"), "");
});

test("replay drops duplicate lines and survives a garbage line", async () => {
  const dir = fresh();
  await tools.decide(dir, "Make the signup button blue", "ui");
  const text = readFileSync(logPath(dir), "utf8");
  appendFileSync(logPath(dir), text + "not json\n");
  const events = readEvents(dir);
  assert.equal(events.length, 2, "the decision and its check, once each");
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
  assert.match(tools.unblock(dir, id!), /Cleared blocker/);
  assert.doesNotMatch(tools.brief(dir), /API rate limited/);
});

test("ids are unique and typed by prefix", async () => {
  const dir = fresh();
  for (let i = 0; i < 50; i++) await tools.decide(dir, `Decision ${i}`);
  const ids = readEvents(dir)
    .filter((e) => e.type === "decision")
    .map((e) => e.id);
  assert.equal(new Set(ids).size, 50);
  assert.ok(ids.every((id) => /^d-[0-9a-f]{6}$/.test(id)));
});

test("superseded decisions are not active", () => {
  const state = replay([
    {
      id: "d-000001",
      type: "decision",
      author: "Ana",
      ts: "2026-12-12T10:00:00Z",
      text: "Use REST",
      source: "decide",
      supersedes: [],
    },
    {
      id: "d-000002",
      type: "decision",
      author: "Ana",
      ts: "2026-12-12T14:00:00Z",
      text: "Use tRPC",
      source: "decide",
      supersedes: ["d-000001"],
    },
  ]);
  assert.deepEqual(
    state.active.map((d) => d.id),
    ["d-000002"],
  );
});

test("author falls back to the email name, then the OS account, when git has no user.name", () => {
  const dir = tmp("noname");
  git(dir, "init", "-b", "main");
  const saved = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };
  process.env.GIT_CONFIG_GLOBAL = join(dir, "no-global-config");
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  try {
    assert.equal(author(dir), userInfo().username, "no name or email: the OS account");
    git(dir, "config", "user.email", "priya.k@uci.edu");
    assert.equal(author(dir), "priya.k", "email only: its name part");
    git(dir, "config", "user.name", "Priya");
    assert.equal(author(dir), "Priya");
  } finally {
    if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved.global;
    if (saved.system === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = saved.system;
  }
});
