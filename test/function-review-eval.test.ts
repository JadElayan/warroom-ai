import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reviewDataset,
  reviewFixture,
  reviewOutcome,
  reviewPrompt,
  reviewScore,
} from "../evals/function-review-data.ts";
import { act } from "../rooms/model.ts";
import { functionAdvisories } from "../rooms/function-contracts.ts";

test("blind review labels and coordinates are isolated and valid", () => {
  const cases = reviewDataset("cases"),
    pilot = reviewDataset("pilot");
  assert.equal(cases.length, 24);
  assert.equal(pilot.length, 3);
  assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);
  assert.equal(pilot[1]?.call.role, "calls");
  assert.equal(pilot[1].call.site.column, 24);
  for (const item of [...cases, ...pilot]) {
    assert.equal(item.call.role, "calls");
    const source = item.files.find((file) => file.path === item.call.evidenceFile);
    if (!source) assert.equal(item.call.complete, false, item.id);
    else {
      assert.equal(item.call.identity.resolution, "resolved");
      const row = source.content.split("\n")[item.call.site.line - 1];
      assert.equal(row?.slice(item.call.site.column - 1).startsWith(item.call.identity.symbol + "("), true, item.id);
    }
    if (item.second?.role === "calls") {
      const second = item.files.find((file) => file.path === item.second?.evidenceFile);
      const secondLine = second?.content.split("\n")[item.second.site.line - 1];
      assert.equal(secondLine?.slice(item.second.site.column - 1).startsWith("task("), true, item.id);
    }
    const { candidate } = reviewFixture(item);
    const prompt = reviewPrompt(item, candidate);
    assert.ok(!prompt.includes('"expectedVerdict"') && !prompt.includes('"expectedOutcome"'));
    assert.ok(!prompt.includes(`"verdict":"${item.verdict}"`));
    assert.ok(!prompt.includes(`"outcome":"${item.outcome}"`));
    assert.equal(
      reviewOutcome(item, { candidate: candidate.id, verdict: item.verdict }).outcome,
      item.outcome,
      item.id,
    );
    assert.equal(reviewOutcome(item, { candidate: "invalid", verdict: item.verdict }).bound, false);
  }
});

test("semantic scoring is separate from context binding and missing output gets no credit", () => {
  const item = reviewDataset("cases")[0];
  assert.ok(item);
  const wrongId = reviewScore(item, { candidate: "wrong", verdict: item.verdict });
  assert.equal(wrongId.bound, false);
  assert.equal(wrongId.semanticCorrect, true);
  assert.equal(wrongId.outcomeCorrect, false);
  const missing = reviewScore(item, null);
  assert.equal(missing.schemaValid, false);
  assert.equal(missing.semanticCorrect, false);
  assert.equal(missing.outcomeCorrect, false);
});

test("reviewed return change does not bind to a second caller", () => {
  const item = reviewDataset("cases")[2];
  assert.ok(item);
  const { room, caller, member, candidate } = reviewFixture(item);
  act(room, member, { action: "function-assess", candidate: candidate.id, verdict: "incompatible" }, 1);
  assert.equal(functionAdvisories(room.orders, caller).findings[0]?.result, "advisory");
  const other = room.orders.find((order) => order.id === "other");
  assert.ok(other);
  assert.equal(functionAdvisories(room.orders, other).findings[0]?.result, "inconclusive");
});

for (const side of ["caller", "provider"] as const) {
  for (const restore of [false, true]) {
    test(`review rejects stale ${side} plan${restore ? " after restore" : ""}`, () => {
      const item = reviewDataset("cases")[0];
      assert.ok(item && item.call.role === "calls" && item.provider.role === "changes");
      const { room, member, candidate } = reviewFixture(item);
      const callerMember = { ...member, id: "caller-owner" };
      const original = side === "caller" ? item.call : item.provider;
      const actor = side === "caller" ? callerMember : member;
      const id = side === "caller" ? "caller" : "provider";
      const altered = { ...original, complete: false };
      act(room, actor, { action: "intent", id, functionContracts: [altered] }, 2);
      if (restore) act(room, actor, { action: "intent", id, functionContracts: [original] }, 3);
      assert.throws(() => {
        act(room, member, { action: "function-assess", candidate: candidate.id, verdict: "compatible" }, 4);
      }, /stale/);
    });
  }
}
