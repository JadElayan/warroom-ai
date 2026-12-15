import assert from "node:assert/strict";
import { startRelay } from "./host.ts";
import { connect, sync } from "../src/room.ts";
import { localDir } from "../src/connection.ts";
import { existsSync } from "node:fs";
async function team(t: import("node:test").TestContext) {
  const relay = await startRelay();
  t.after(() => {
    relay.close();
  });
  const ana = tmp("ana"),
    ben = tmp("ben");
  for (const [name, dir] of [
    ["Ana", ana],
    ["Ben", ben],
  ] as const) {
    git(dir, "init", "-b", "main");
    repo(dir, name);
  }
  const a = await connect(ana, { goal: "Demo" }, undefined, relay.url);
  await connect(ben, { invite: a.code }, undefined, relay.url);
  return { ana, ben };
}
import { test } from "node:test";
import type { ModelCall } from "../src/check.ts";
import { loadState, readEvents } from "../src/log.ts";
import * as tools from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

test("concurrent updates converge without repository changes", async (t) => {
  const { ana, ben } = await team(t);
  tools.goal(ana, "Ship a recipe app demo by Sunday 3pm");
  await tools.decide(ana, "Make the signup button blue", "ui");
  tools.blocked(ben, "Stripe test keys not working", "payments");
  await Promise.all([sync(ben), sync(ana)]);
  await Promise.all([sync(ana), sync(ben)]);
  assert.equal(git(ben, "status", "--porcelain"), "");
  assert.ok(existsSync(localDir(ana)));
  assert.deepEqual(readEvents(ana), readEvents(ben));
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

test("decisions made on separate branches are checked against each other after syncing", async (t) => {
  const noConflict: ModelCall = () =>
    Promise.resolve({ reason: "Fine.", conflict: false, confidence: 0, conflicting_decision_id: null });
  const seen: string[] = [];
  const judge: ModelCall = (_s, user) => {
    seen.push(user);
    const id = user.match(/<decision id="([^"]+)"/)![1];
    return Promise.resolve({
      reason: "Same button, blue vs green.",
      conflict: true,
      confidence: 0.95,
      conflicting_decision_id: id,
    });
  };

  const { ana, ben } = await team(t);
  await tools.decide(ana, "Use Postgres", "backend", "decide", noConflict);
  await sync(ana);
  await sync(ben);
  // Each decides alone; neither can see the other's decision yet.
  await tools.decide(ana, "Make the signup button blue", "ui", "decide", noConflict);
  await tools.decide(ben, "Make the signup button green", "ui", "decide", noConflict);
  await sync(ana);
  await sync(ben);
  assert.equal(git(ben, "status", "--porcelain"), "");
  assert.equal(loadState(ben).openConflicts.length, 0, "no conflict before the re-check");
  assert.match(tools.brief(ben), /1 decision not checked for conflicts yet/);

  const out = await tools.conflicts(ben, judge);
  assert.equal(seen.length, 1, "one model call covers the one new pair");
  assert.doesNotMatch(seen[0]!, /Use Postgres/, "pairs already compared are not sent again");
  assert.match(out, /A \(.*\): Make the signup button (blue|green)\n {2}B \(.*\): Make the signup button (blue|green)/);
  assert.match(out, /Ana/);
  assert.match(out, /Ben/);
  assert.equal(loadState(ben).openConflicts.length, 1);
  assert.doesNotMatch(tools.brief(ben), /not checked for conflicts/);
});
