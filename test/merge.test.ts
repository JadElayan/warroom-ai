import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readEvents } from "../src/log.ts";
import * as tools from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

test("two teammates log on separate clones and merge with no git conflict", () => {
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
  tools.decide(ana, "Make the signup button blue", "ui");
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
    events.map((e) => `${e.type}:${e.author}`).sort(),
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
