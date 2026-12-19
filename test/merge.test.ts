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
import { reviewRequest, type ModelCall } from "../src/check.ts";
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

test("opposite reviewers agree on A and B after syncing in either order", async (t) => {
  for (const reverse of [false, true]) {
    for (const choice of ["A", "B"] as const) {
      const { ana, ben } = await team(t);
      await tools.decide(ana, "Make the signup button blue", "ui");
      await tools.decide(ben, "Make the signup button green", "ui");
      await sync(ana);
      await sync(ben);
      await sync(ana);
      const decisions = loadState(ana).active;
      const blue = decisions.find((d) => d.author === "Ana");
      const green = decisions.find((d) => d.author === "Ben");
      assert.ok(blue && green);
      const token = (dir: string, id: string) => {
        const value = reviewRequest(dir, id).match(/review_token "([^"]+)"/)?.[1];
        assert.ok(value);
        return value;
      };
      const verdict = (id: string) => ({
        reason: "The button cannot be both colors.",
        conflict: true,
        confidence: 0.95,
        conflicting_decision_id: id,
      });
      tools.recordCheck(ana, green.id, verdict(blue.id), token(ana, green.id));
      tools.recordCheck(ben, blue.id, verdict(green.id), token(ben, blue.id));
      const [first, second] = reverse ? [ben, ana] : [ana, ben];
      await sync(first);
      await sync(second);
      await sync(first);
      const a = loadState(ana).openConflicts[0];
      const b = loadState(ben).openConflicts[0];
      assert.ok(a && b);
      assert.deepEqual([a.id, a.decision_a, a.decision_b], [b.id, b.decision_a, b.decision_b]);
      const wanted = loadState(ana).decisions.get(choice === "A" ? a.decision_a : a.decision_b)?.text;
      assert.match(tools.resolve(ana, a.id, choice), /Resolved/);
      await sync(ana);
      await sync(ben);
      assert.deepEqual(
        loadState(ana).active.map((d) => d.text),
        [wanted],
      );
      assert.deepEqual(
        loadState(ben).active.map((d) => d.text),
        [wanted],
      );
    }
  }
});
