import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ModelCall } from "../src/check.ts";
import { loadState, readEvents } from "../src/log.ts";
import * as tools from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

test("two teammates log on separate clones and merge with no git conflict", async () => {
  const origin = tmp("origin");
  git(origin, "init", "--bare", "-b", "main");

  // Ana starts the War Room and pushes it.
  const ana = tmp("ana");
  git(ana, "init", "-b", "main");
  repo(ana, "Ana");
  tools.goal(ana, "Ship a recipe app demo by Sunday 3pm");
  git(ana, "add", "-A");
  git(ana, "commit", "-m", "start war room");
  git(ana, "remote", "add", "origin", origin);
  git(ana, "push", "-u", "origin", "main");

  // Ben clones it.
  const benDir = tmp("ben");
  git(benDir, "clone", origin, "app");
  const ben = repo(join(benDir, "app"), "Ben");

  // Both append at the end of the same file, then commit, without seeing each other.
  await tools.decide(ana, "Make the signup button blue", "ui");
  git(ana, "commit", "-am", "ana decides");
  git(ana, "push");

  tools.blocked(ben, "Stripe test keys not working", "payments");
  git(ben, "commit", "-am", "ben is blocked");

  // Ben pulls: the union merge rule keeps both lines.
  git(ben, "pull", "--no-rebase", "--no-edit");
  const status = git(ben, "status", "--porcelain");
  assert.equal(status, "", "no unmerged files after the pull");

  const log = readFileSync(join(ben, ".warroom", "log.jsonl"), "utf8");
  assert.doesNotMatch(log, /^(<<<<<<<|=======|>>>>>>>)/m, "no conflict markers");

  const events = readEvents(ben);
  assert.deepEqual(
    events
      .filter((e) => e.type !== "check")
      .map((e) => `${e.type}:${e.author}`)
      .sort(),
    ["blocker:Ben", "decision:Ana", "goal:Ana"],
  );

  // The brief puts the blocker first.
  const brief = tools.brief(ben);
  const blockerAt = brief.indexOf("Stripe test keys not working");
  const decisionAt = brief.indexOf("Make the signup button blue");
  assert.ok(blockerAt > 0 && decisionAt > 0, "both appear in the brief");
  assert.ok(blockerAt < decisionAt, "blocker is listed before decisions");
  assert.ok(brief.indexOf("## Blockers") < brief.indexOf("## Goal"), "blockers section comes first");
});

test("decisions made on separate branches are checked against each other after the merge", async () => {
  const noConflict: ModelCall = async () => ({
    reason: "Fine.",
    conflict: false,
    confidence: 0,
    conflicting_decision_id: null,
  });
  const seen: string[] = [];
  const judge: ModelCall = async (_s, user) => {
    seen.push(user);
    const id = user.match(/<decision id="([^"]+)"/)![1];
    return { reason: "Same button, blue vs green.", conflict: true, confidence: 0.95, conflicting_decision_id: id };
  };

  const origin = tmp("origin2");
  git(origin, "init", "--bare", "-b", "main");
  const ana = tmp("ana2");
  git(ana, "init", "-b", "main");
  repo(ana, "Ana");
  await tools.decide(ana, "Use Postgres", "backend", "decide", noConflict);
  git(ana, "add", "-A");
  git(ana, "commit", "-m", "start");
  git(ana, "remote", "add", "origin", origin);
  git(ana, "push", "-u", "origin", "main");
  const benDir = tmp("ben2");
  git(benDir, "clone", origin, "app");
  const ben = repo(join(benDir, "app"), "Ben");

  // Each decides alone; neither can see the other's decision yet.
  await tools.decide(ana, "Make the signup button blue", "ui", "decide", noConflict);
  git(ana, "commit", "-am", "blue");
  git(ana, "push");
  await tools.decide(ben, "Make the signup button green", "ui", "decide", noConflict);
  git(ben, "commit", "-am", "green");
  git(ben, "pull", "--no-rebase", "--no-edit");
  assert.equal(git(ben, "status", "--porcelain"), "");
  assert.equal(loadState(ben).openConflicts.length, 0, "no conflict before the re-check");
  assert.match(tools.brief(ben), /1 decision not checked for conflicts yet/);

  const out = await tools.conflicts(ben, judge);
  assert.equal(seen.length, 1, "one model call covers the one new pair");
  assert.doesNotMatch(seen[0] ?? "", /Use Postgres/, "pairs already compared are not sent again");
  assert.match(out, /A \(.*\): Make the signup button (blue|green)\n  B \(.*\): Make the signup button (blue|green)/);
  assert.match(out, /Ana/);
  assert.match(out, /Ben/);
  assert.equal(loadState(ben).openConflicts.length, 1);
  assert.doesNotMatch(tools.brief(ben), /not checked for conflicts/);
});
