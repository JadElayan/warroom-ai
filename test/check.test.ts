import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { earlierDecisions, flags, normalize, pendingDecisions, type ModelCall } from "../src/check.ts";
import { loadState, setAgent } from "../src/log.ts";
import * as tools from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

const fresh = (name = "Ana") => {
  const dir = tmp("check");
  git(dir, "init", "-b", "main");
  return repo(dir, name);
};

/** A fake model that flags the newest earlier decision it is shown, with a fixed confidence. */
const flagFirst =
  (confidence: number, id?: string): ModelCall =>
  (_system, user) => {
    const first = id ?? user.match(/<decision id="([^"]+)"/)?.[1] ?? null;
    return Promise.resolve(
      JSON.stringify({ reason: "They clash.", conflict: true, confidence, conflicting_decision_id: first }),
    );
  };
const noConflict: ModelCall = () =>
  Promise.resolve({ reason: "Fine.", conflict: false, confidence: 0.1, conflicting_decision_id: null });
const idOf = (s: string) => s.match(/Logged decision (d-[0-9a-f]+)/)![1]!;

test("normalize clamps confidence and rejects junk", () => {
  assert.equal(normalize("not json"), null);
  assert.equal(normalize({ conflict: "yes" }), null);
  assert.equal(
    normalize({ conflict: true, confidence: 7, reason: "x", conflicting_decision_id: "d-1" })!.confidence,
    1,
  );
  assert.equal(
    normalize('{"conflict":true,"confidence":-2,"reason":"x","conflicting_decision_id":null}')!.confidence,
    0,
  );
});

test("flags only above the threshold and only for a listed id", () => {
  const v = { reason: "", conflict: true, confidence: 0.8, conflicting_decision_id: "d-aaaaaa" };
  assert.equal(flags(v, ["d-aaaaaa"], 0.75), "d-aaaaaa");
  assert.equal(flags({ ...v, confidence: 0.7 }, ["d-aaaaaa"], 0.75), null);
  assert.equal(flags(v, ["d-bbbbbb"], 0.75), null, "an id that wasn't shown is ignored");
  assert.equal(flags({ ...v, conflict: false }, ["d-aaaaaa"], 0.75), null);
});

test("a confident clash between two people creates a conflict naming both", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Make the signup button blue", "ui", "decide", noConflict);
  git(dir, "config", "user.name", "Ben");
  const out = await tools.decide(dir, "Make the signup button green", "ui", "decide", flagFirst(0.9));
  assert.match(out, /CONFLICT c-[0-9a-f]+/);
  assert.match(out, /A \(Ana, .*\): Make the signup button blue/);
  assert.match(out, /B \(Ben\): Make the signup button green/);
  assert.equal(loadState(dir).openConflicts.length, 1);
});

test("below the threshold nothing is created", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Use Postgres", "backend", "decide", noConflict);
  git(dir, "config", "user.name", "Ben");
  const out = await tools.decide(dir, "Store users in Supabase", "backend", "decide", flagFirst(0.6));
  assert.match(out, /No conflict flagged/);
  assert.equal(loadState(dir).openConflicts.length, 0);
});

test("the threshold comes from .warroom/config.json", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Use Postgres", "backend", "decide", noConflict);
  mkdirSync(join(dir, ".warroom"), { recursive: true });
  writeFileSync(join(dir, ".warroom", "config.json"), JSON.stringify({ threshold: 0.5 }));
  git(dir, "config", "user.name", "Ben");
  await tools.decide(dir, "Use MongoDB", "backend", "decide", flagFirst(0.6));
  assert.equal(loadState(dir).openConflicts.length, 1);
});

test("an id the model made up is rejected", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Make the signup button blue", "ui", "decide", noConflict);
  git(dir, "config", "user.name", "Ben");
  await tools.decide(dir, "Make the signup button green", "ui", "decide", flagFirst(0.99, "d-ffffff"));
  assert.equal(loadState(dir).openConflicts.length, 0);
});

test("the same person changing their mind supersedes instead of conflicting", async () => {
  const dir = fresh("Ana");
  const rest = idOf(await tools.decide(dir, "Use REST for the API", "backend", "decide", noConflict));
  const out = await tools.decide(dir, "Switch the API to tRPC", "backend", "decide", flagFirst(0.95));
  assert.match(out, /Ana changed their mind/);
  const state = loadState(dir);
  assert.equal(state.openConflicts.length, 0);
  assert.ok(!state.active.some((d) => d.id === rest), "the old decision is no longer active");
});

test("the same person's Claude and Codex disagreeing is a conflict that names both agents", async () => {
  const dir = fresh("Jad");
  try {
    setAgent("Claude");
    await tools.decide(dir, "Use REST for the API", "backend", "decide", noConflict);
    setAgent("Codex");
    const out = await tools.decide(dir, "Switch the API to tRPC", "backend", "decide", flagFirst(0.95));
    assert.match(out, /CONFLICT c-/);
    assert.match(
      out,
      /A \(Jad \(Claude\), [0-9-]+\): Use REST for the API\nB \(Jad \(Codex\)\): Switch the API to tRPC/,
    );
    assert.equal(loadState(dir).openConflicts.length, 1);
  } finally {
    setAgent(undefined);
  }
});

test("a decision from before agents were recorded still counts as the same person", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Use REST for the API", "backend", "decide", noConflict);
  setAgent("Codex");
  try {
    const out = await tools.decide(dir, "Switch the API to tRPC", "backend", "decide", flagFirst(0.95));
    assert.match(out, /Ana \(Codex\) changed their mind/);
  } finally {
    setAgent(undefined);
  }
});

test("resolve A, B and other each save a decision that replaces both sides", async () => {
  for (const [choice, text, expected] of [
    ["A", undefined, "Make the signup button blue"],
    ["b", undefined, "Make the signup button green"],
    ["other", "Make the signup button teal", "Make the signup button teal"],
  ] as const) {
    const dir = fresh("Ana");
    await tools.decide(dir, "Make the signup button blue", "ui", "decide", noConflict);
    git(dir, "config", "user.name", "Ben");
    const out = await tools.decide(dir, "Make the signup button green", "ui", "decide", flagFirst(0.9));
    const cid = out.match(/CONFLICT (c-[0-9a-f]+)/)![1]!;
    assert.match(tools.resolve(dir, cid, "other"), /Choose A, B, or other/);
    assert.match(tools.resolve(dir, cid, choice, text), new RegExp(`Resolved ${cid}`));
    const state = loadState(dir);
    assert.equal(state.openConflicts.length, 0);
    assert.deepEqual(
      state.active.map((d) => d.text),
      [expected],
    );
    assert.match(tools.resolve(dir, cid, "A"), /already resolved/);
  }
});

test("an API failure leaves the decision unchecked, and conflicts retries it", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Make the signup button blue", "ui", "decide", noConflict);
  git(dir, "config", "user.name", "Ben");
  const failing: ModelCall = () => Promise.reject(new Error("network down"));
  assert.match(
    await tools.decide(dir, "Make the signup button green", "ui", "decide", failing),
    /Couldn't run the conflict check/,
  );
  assert.equal(pendingDecisions(loadState(dir)).length, 1);
  assert.match(await tools.conflicts(dir, flagFirst(0.9)), /CONFLICT c-/);
  assert.equal(pendingDecisions(loadState(dir)).length, 0);
});

test("open decision conflicts suggest comparison only until resolved", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Use one format", "format", "decide", noConflict);
  git(dir, "config", "user.name", "Ben");
  const result = await tools.decide(dir, "Use another format", "format", "decide", flagFirst(0.9));
  const match = result.match(/CONFLICT (c-[0-9a-f]+)/);
  assert.ok(match?.[1]);
  assert.match(await tools.conflicts(dir, noConflict), /Recommendation: Compare the recorded decisions/);
  assert.equal(loadState(dir).openConflicts.length, 1);
  tools.resolve(dir, match[1], "A");
  assert.doesNotMatch(await tools.conflicts(dir, noConflict), /Recommendation: Compare/);
});

test("with no API key, the agent gets a review request and its verdict is recorded", async () => {
  const dir = fresh("Ana");
  const blue = idOf(await tools.decide(dir, "Make the signup button blue", "ui"));
  git(dir, "config", "user.name", "Ben");
  const out = await tools.decide(dir, "Make the signup button green", "ui");
  assert.match(out, /CONFLICT CHECK NEEDED/);
  const green = idOf(out);
  const recorded = tools.recordCheck(
    dir,
    green,
    {
      reason: "Same button.",
      conflict: true,
      confidence: 0.9,
      conflicting_decision_id: blue,
    },
    out.match(/review_token "([^"]+)"/)?.[1],
  );
  assert.match(recorded, /CONFLICT/);
  const event = loadState(dir);
  assert.equal(event.openConflicts.length, 1);
});

test("decisions already compared are not sent again", async () => {
  const dir = fresh("Ana");
  await tools.decide(dir, "Use Postgres", "backend", "decide", noConflict);
  const d2 = idOf(await tools.decide(dir, "Deploy on Fly.io", "deploy", "decide", noConflict));
  const state = loadState(dir);
  assert.equal(earlierDecisions(state, state.decisions.get(d2)!).length, 0);
  assert.equal(pendingDecisions(state).length, 0);
});

test("inherited provider credentials do not opt a team into paid conflict checks", async () => {
  const { hasApiKey } = await import("../src/check.ts");
  const previous = process.env.WARROOM_CHECK_MODE;
  try {
    process.env.ANTHROPIC_API_KEY = "test-credential";
    delete process.env.WARROOM_CHECK_MODE;
    assert.equal(hasApiKey(), false);
    process.env.WARROOM_CHECK_MODE = "api";
    assert.equal(hasApiKey(), true);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    if (previous === undefined) delete process.env.WARROOM_CHECK_MODE;
    else process.env.WARROOM_CHECK_MODE = previous;
  }
});
