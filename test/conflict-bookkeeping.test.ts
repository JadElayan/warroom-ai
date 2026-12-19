import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { check, reviewRequest, type ModelCall } from "../src/check.ts";
import { loadState, logPath, pairKey, readEvents, replay, type DecisionEvent } from "../src/log.ts";
import { conflicts, recordCheck, resolve } from "../src/tools.ts";
import { git, repo, tmp } from "./helpers.ts";

const decision = (id: string, author: string, text: string, minute: number): DecisionEvent => ({
  id,
  author,
  text,
  ts: `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`,
  type: "decision",
  source: "decide",
  supersedes: [],
});
const blue = decision("d-000001", "Ana", "The signup button is blue", 1);
const red = decision("d-000002", "Ben", "The signup button is red", 2);
const green = decision("d-000003", "Cleo", "The signup button is green", 3);
const yellow = decision("d-000004", "Dee", "The signup button is yellow", 4);
const verdict = (id: string, confidence = 0.95) => ({
  reason: "The same button has incompatible colors.",
  conflict: true,
  confidence,
  conflicting_decision_id: id,
});
function fixture(...events: DecisionEvent[]) {
  const dir = tmp("conflict-bookkeeping");
  git(dir, "init", "-b", "main");
  repo(dir, "Reviewer");
  mkdirSync(dirname(logPath(dir)), { recursive: true });
  add(dir, ...events);
  return dir;
}
function add(dir: string, ...events: DecisionEvent[]) {
  appendFileSync(logPath(dir), events.map((event) => JSON.stringify(event) + "\n").join(""));
}
const checked = (dir: string, a: DecisionEvent, b: DecisionEvent) =>
  loadState(dir).checkedPairs.has(pairKey(a.id, b.id));
const tokenOf = (request: string) => {
  const token = request.match(/review_token "([^"]+)"/)?.[1];
  assert.ok(token);
  return token;
};

test("a single-conflict verdict leaves other candidates available for review", () => {
  const dir = fixture(blue, red, green);
  const request = reviewRequest(dir, green.id);
  assert.match(request, /d-000001/);
  recordCheck(dir, green.id, verdict(red.id), tokenOf(request));
  assert.equal(loadState(dir).openConflicts.length, 1);
  assert.equal(checked(dir, green, red), true);
  assert.equal(checked(dir, green, blue), false, "the verdict did not rule out a second contradiction");
});

test("an invalid cited decision leaves the pair unchecked", () => {
  const dir = fixture(blue, green);
  recordCheck(dir, green.id, verdict("d-ffffff"), tokenOf(reviewRequest(dir, green.id)));
  assert.equal(loadState(dir).openConflicts.length, 0);
  assert.equal(checked(dir, green, blue), false);
});

test("a low-confidence conflict leaves the pair available for review", () => {
  const dir = fixture(blue, green);
  recordCheck(dir, green.id, verdict(blue.id, 0.4), tokenOf(reviewRequest(dir, green.id)));
  assert.equal(loadState(dir).openConflicts.length, 0);
  assert.equal(checked(dir, green, blue), false);
});

test("an unusable verdict leaves the pair unchecked", () => {
  const dir = fixture(blue, green);
  recordCheck(dir, green.id, "not JSON", tokenOf(reviewRequest(dir, green.id)));
  recordCheck(dir, green.id, { conflict: false }, tokenOf(reviewRequest(dir, green.id)));
  assert.equal(checked(dir, green, blue), false);
});

test("an agent verdict does not cover a decision added after the review request", () => {
  const dir = fixture(blue, green);
  const request = reviewRequest(dir, green.id);
  assert.match(request, /d-000001/);
  assert.doesNotMatch(request, /d-000004/);
  add(dir, yellow);
  recordCheck(
    dir,
    green.id,
    {
      reason: "No conflict found.",
      conflict: false,
      confidence: 0.95,
      conflicting_decision_id: null,
    },
    tokenOf(request),
  );
  assert.equal(checked(dir, green, blue), true);
  assert.equal(checked(dir, green, yellow), false, "the new candidate was not shown to the reviewer");
});

test("a concurrent decision during a model call is not covered by its verdict", async () => {
  const dir = fixture(blue, green);
  let release: (value: unknown) => void = () => {};
  let shown = "";
  const scripted: ModelCall = (_system, user) => {
    shown = user;
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const checking = check(dir, green.id, scripted);
  assert.match(shown, /d-000001/);
  assert.doesNotMatch(shown, /d-000004/);
  add(dir, yellow);
  release({ reason: "No conflict found.", conflict: false, confidence: 0.95, conflicting_decision_id: null });
  await checking;
  assert.equal(checked(dir, green, blue), true);
  assert.equal(checked(dir, green, yellow), false, "the model never saw the concurrent decision");
});

test("two concurrent reviews of the same pair do not create duplicate conflicts", async () => {
  const dir = fixture(blue, green);
  const releases: ((value: unknown) => void)[] = [];
  const scripted: ModelCall = () =>
    new Promise((resolve) => {
      releases.push(resolve);
    });
  const first = check(dir, green.id, scripted);
  const second = check(dir, green.id, scripted);
  assert.equal(releases.length, 2);
  for (const release of releases) release(verdict(blue.id));
  await Promise.all([first, second]);
  assert.equal(loadState(dir).openConflicts.length, 1);
});

test("a superseded candidate is not flagged and its replacement stays unchecked", () => {
  const dir = fixture(blue, green);
  const token = tokenOf(reviewRequest(dir, green.id));
  add(dir, { ...yellow, supersedes: [blue.id] });
  recordCheck(dir, green.id, verdict(blue.id), token);
  assert.equal(loadState(dir).openConflicts.length, 0);
  assert.equal(checked(dir, green, yellow), false);
  assert.equal(checked(dir, green, blue), false);
});

test("a superseded reviewed decision cannot produce a stale conflict", () => {
  const dir = fixture(blue, green);
  const token = tokenOf(reviewRequest(dir, green.id));
  add(dir, { ...yellow, supersedes: [green.id] });
  assert.match(recordCheck(dir, green.id, verdict(blue.id), token), /no longer active/);
  assert.equal(loadState(dir).openConflicts.length, 0);
  assert.equal(checked(dir, green, blue), false);
});

test("overlapping agent reviews retain their own candidate sets in either completion order", () => {
  for (const reverse of [false, true]) {
    const dir = fixture(blue, green);
    const first = tokenOf(reviewRequest(dir, green.id));
    add(dir, yellow);
    const second = tokenOf(reviewRequest(dir, green.id));
    const clear = { reason: "No conflict.", conflict: false, confidence: 0, conflicting_decision_id: null };
    if (reverse) {
      recordCheck(dir, green.id, clear, second);
      recordCheck(dir, green.id, verdict(blue.id), first);
      assert.equal(loadState(dir).openConflicts.length, 1);
    } else {
      recordCheck(dir, green.id, verdict(blue.id), first);
      recordCheck(dir, green.id, clear, second);
      assert.equal(loadState(dir).openConflicts.length, 1);
    }
    assert.equal(checked(dir, green, blue), true);
    assert.equal(checked(dir, green, yellow), true);
  }
});

test("a missing or mismatched review token leaves pairs unchecked", () => {
  const dir = fixture(blue, green);
  const token = tokenOf(reviewRequest(dir, green.id));
  assert.match(recordCheck(dir, green.id, verdict(blue.id)), /fresh review/);
  assert.match(recordCheck(dir, blue.id, verdict(green.id), token), /fresh review/);
  assert.equal(checked(dir, green, blue), false);
});

test("a second contradiction remains discoverable after the first verdict", async () => {
  const dir = fixture(blue, red, green);
  const first = tokenOf(reviewRequest(dir, green.id));
  recordCheck(dir, green.id, verdict(red.id), first);
  const judge: ModelCall = (_system, user) => {
    assert.match(user, /d-000001/);
    assert.doesNotMatch(user, /d-000002/);
    return Promise.resolve(verdict(blue.id));
  };
  await check(dir, green.id, judge);
  assert.equal(loadState(dir).openConflicts.length, 2);
});

test("separate reviewers converge on one conflict for the same decision pair", () => {
  const first = fixture(blue, green);
  const second = fixture(blue, green);
  recordCheck(first, green.id, verdict(blue.id), tokenOf(reviewRequest(first, green.id)));
  recordCheck(second, blue.id, verdict(green.id), tokenOf(reviewRequest(second, blue.id)));
  const events = [...readEvents(first), ...readEvents(second)];
  const conflicts = events.filter((event) => event.type === "conflict");
  assert.equal(conflicts.length, 2);
  assert.equal(conflicts[0]?.id, conflicts[1]?.id);
  assert.equal(replay(events).openConflicts.length, 1);
});

test("review tokens cannot be changed or used in another checkout", () => {
  const dir = fixture(blue, green);
  const other = fixture(blue, green, yellow);
  const original = tokenOf(reviewRequest(dir, green.id));
  add(dir, yellow);
  const [payload = "", signature = ""] = original.split(".");
  const parsed = JSON.parse(Buffer.from(payload, "base64url").toString()) as { decision: string; candidates: string[] };
  parsed.candidates.push(yellow.id);
  const tampered = Buffer.from(JSON.stringify(parsed)).toString("base64url") + (signature ? "." + signature : "");
  const clear = { reason: "Clear", conflict: false, confidence: 0, conflicting_decision_id: null };
  recordCheck(dir, green.id, clear, tampered);
  recordCheck(other, green.id, clear, original);
  assert.equal(checked(dir, green, yellow), false);
  assert.equal(checked(other, green, blue), false);
});

test("conflict orientation is identical regardless of reviewer direction", () => {
  const first = fixture(blue, green);
  const second = fixture(blue, green);
  recordCheck(first, green.id, verdict(blue.id), tokenOf(reviewRequest(first, green.id)));
  recordCheck(second, blue.id, verdict(green.id), tokenOf(reviewRequest(second, blue.id)));
  const left = loadState(first).openConflicts[0];
  const right = loadState(second).openConflicts[0];
  assert.ok(left && right);
  assert.deepEqual([left.decision_a, left.decision_b], [right.decision_a, right.decision_b]);
  for (const entries of [
    [left, right],
    [right, left],
  ]) {
    for (const [choice, expected] of [
      ["A", blue.text],
      ["B", green.text],
    ] as const) {
      const dir = fixture(blue, green);
      appendFileSync(logPath(dir), entries.map((event) => JSON.stringify(event) + "\n").join(""));
      assert.match(resolve(dir, left.id, choice), /Resolved/);
      assert.deepEqual(
        loadState(dir).active.map((event) => event.text),
        [expected],
      );
    }
  }
});

test("a positive concurrent review is not suppressed by a prior negative review", () => {
  const dir = fixture(blue, green);
  const first = tokenOf(reviewRequest(dir, green.id));
  const second = tokenOf(reviewRequest(dir, green.id));
  recordCheck(dir, green.id, { reason: "Clear", conflict: false, confidence: 0, conflicting_decision_id: null }, first);
  recordCheck(dir, green.id, verdict(blue.id), second);
  assert.equal(loadState(dir).openConflicts.length, 1);
});

test("an inconclusive verdict does not clear candidates", () => {
  const dir = fixture(blue, green);
  const token = tokenOf(reviewRequest(dir, green.id));
  recordCheck(
    dir,
    green.id,
    { reason: "Unsure", conflict: false, inconclusive: true, confidence: 0.4, conflicting_decision_id: null },
    token,
  );
  assert.equal(checked(dir, green, blue), false);
});

test("a no-progress conflict check stops without repeated model calls and explains why", async () => {
  const dir = fixture(blue, green);
  let calls = 0;
  const judge: ModelCall = () => {
    calls++;
    return Promise.resolve(verdict(blue.id, 0.3));
  };
  const result = await conflicts(dir, judge);
  assert.equal(calls, 1);
  assert.match(result, /confidence/i);
  assert.equal(checked(dir, green, blue), false);
});

test("older clients receive an explicit upgrade and retry path", () => {
  const dir = fixture(blue, green);
  const result = recordCheck(dir, green.id, verdict(blue.id));
  assert.match(result, /upgrade|update/i);
  assert.match(result, /conflicts/);
  assert.equal(checked(dir, green, blue), false);
});
