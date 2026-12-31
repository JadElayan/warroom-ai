import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { fixture, api, order } from "./resolution-plan-fixture.ts";
import { act } from "../rooms/model.ts";
import { resolutionOperation } from "../rooms/resolution-plans.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";

const bytes = readFileSync(new URL("./dry-run-cases.json", import.meta.url));
const cases = z
  .array(z.object({ id: z.string(), scenario: z.string(), expected: z.number() }))
  .parse(JSON.parse(bytes.toString()) as unknown);

async function runCase(name: string) {
  const f = fixture();
  if (name === "start_multiple_options") {
    const identity = { resolution: "resolved", declaration: "src/user.ts", symbol: "User" };
    assert.equal(
      (
        await f.call({
          action: "intent",
          id: "a1",
          contracts: [],
          typeContracts: [
            {
              role: "uses",
              identity,
              mode: "read",
              properties: ["name"],
              complete: true,
              evidenceFile: "src/client.ts",
            },
          ],
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await f.call(
          {
            action: "intent",
            id: "b1",
            contracts: [],
            typeContracts: [
              {
                role: "changes",
                identity,
                changes: [{ kind: "rename", property: "name", renamedTo: "fullName" }],
                complete: true,
                evidenceFile: "src/server.ts",
              },
            ],
          },
          "b",
        )
      ).status,
      200,
    );
  }
  assert.equal((await f.propose()).status, 200);
  const initial = (await f.list()).plans[0];
  assert.ok(initial);
  const id = initial.id;
  if (name !== "start_pending" && name !== "start_rejected") {
    assert.equal((await f.vote(id, "a")).status, 200);
    assert.equal((await f.vote(id, "b")).status, 200);
  }
  if (name === "start_rejected") assert.equal((await f.vote(id, "a", "reject")).status, 200);
  const before = structuredClone(f.current().state);
  const body = async (action: string, requestId: string, who = "a") => {
    const review = await f.review(id, who);
    return {
      action: `resolution-sim-${action}`,
      id,
      version: review.version,
      candidate: review.candidate,
      expectedRoomRevision: review.revision,
      requestId,
      ...(action === "start" || action === "cancel" ? {} : { step: "s1" }),
    };
  };
  let start = await body("start", "start-1");
  if (name === "start_nonowner") return (await f.call(await body("start", "outsider-1", "c"), "c")).status;
  if (name === "start_agent") return (await f.call(start, "d", true)).status;
  if (name === "start_plan_missing") return (await f.call({ ...start, id: "missing" })).status;
  if (name === "start_bad_context") return (await f.call({ ...start, candidate: "0".repeat(64) })).status;
  if (name === "start_stale" || name === "start_stale_review") {
    await f.call({ action: "note", message: "changed" }, "c");
    if (name === "start_stale") start = await body("start", "start-1");
    return (await f.call(start)).status;
  }
  if (name === "start_multiple_options") {
    assert.equal(z.array(z.unknown()).parse((await f.list()).plans[0]?.steps).length, 2);
    return (await f.call(await body("start", "start-1"))).status;
  }
  if (name === "start_truncated") {
    f.external((room) => {
      const b = room.members[1];
      assert.ok(b);
      for (let i = 0; i < 21; i++) {
        const next = `extra${i}`;
        room.orders.push(order(next, b.id));
        act(
          room,
          b,
          {
            action: "intent",
            id: next,
            contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }],
          },
          1,
        );
      }
      const plan = room.resolutionPlans?.[0];
      assert.ok(plan);
      plan.validRevision += 1;
    });
    const check = preflight(f.current().state, "a", "a1");
    assert.ok(check.resolutionRecommendationsTruncated || check.resolutionRecommendationSourcesTruncated);
    return (await f.call(await body("start", "start-1"))).status;
  }
  if (name === "start_no_atomic") {
    const member = f.current().state.members[0];
    assert.ok(member);
    try {
      resolutionOperation(f.current().state, member, start, f.current().revision, false, false);
      return 200;
    } catch (e) {
      return (e as Error & { status?: number }).status ?? 400;
    }
  }
  if (name === "start_room_limit") {
    f.external((room) => {
      room.goal = "x".repeat(948000);
      const plan = room.resolutionPlans?.[0];
      assert.ok(plan);
      plan.validRevision += 1;
    });
    return (await f.call(await body("start", "start-1"))).status;
  }
  if (name === "invalid_id") return (await f.call({ ...start, requestId: "../secret" })).status;
  if (name === "invalid_payload") return (await f.call({ ...start, execute: true })).status;
  if (name === "sensitive_payload") return (await f.call({ ...start, command: "cat .env" })).status;
  if (name === "concurrent_start") {
    const responses = await Promise.all([f.call(start), f.call({ ...start, requestId: "start-2" })]);
    return responses
      .map((r) => r.status)
      .sort()
      .join(",") === "200,409"
      ? 200
      : 400;
  }
  const first = await f.call(start);
  if (name === "start_approved" || name === "start_pending" || name === "start_rejected") return first.status;
  if (name === "start_duplicate_retry" || name === "lost_response_start") {
    const retry = await f.call(start);
    return first.status === 200 && retry.status === 200 ? 200 : retry.status;
  }
  if (first.status !== 200) return first.status;
  if (name === "start_duplicate") return (await f.call(await body("start", "start-2"))).status;
  if (name === "start_reused_id") return (await f.call(await body("complete", "start-1"))).status;
  if (name === "unknown_operation") return (await f.call(await body("launch", "unknown-1"))).status;
  if (name === "unknown_step") return (await f.call({ ...(await body("complete", "bad-step")), step: "s9" })).status;
  if (name === "plan_changed" || name === "owner_changed" || name === "restored_owner") {
    if (name === "plan_changed")
      await f.call(
        {
          action: "intent",
          id: "b1",
          contracts: [{ ...api, role: "provider", impact: "unknown", evidenceFile: "src/server.ts" }],
        },
        "b",
      );
    else
      for (const owner of name === "restored_owner" ? ["c", "b"] : ["c"])
        f.external((room) => {
          const order = room.orders.find((o) => o.id === "b1");
          assert.ok(order);
          order.owner = owner;
        });
    return (await f.call(await body("complete", "stale-1"))).status;
  }
  if (name === "cancel_stale") {
    await f.call({ action: "note", message: "changed" }, "c");
    return (await f.call(await body("cancel", "cancel-1"))).status;
  }
  if (name === "cancel_nonowner") return (await f.call(await body("cancel", "cancel-1", "c"), "c")).status;
  if (name === "forget_active") {
    const review = await f.review(id);
    const withdrawn = await f.call({
      action: "resolution-withdraw",
      id,
      version: review.version,
      candidate: review.candidate,
      expectedRoomRevision: review.revision,
    });
    return withdrawn.status;
  }
  if (name === "retry_before_failed") return (await f.call(await body("retry", "retry-1"))).status;
  if (["retry_failed", "retry_limit", "complete_failed", "history_bound"].includes(name)) {
    const fail = await f.call(await body("fail", "fail-1"));
    if (fail.status !== 200) return fail.status;
    if (name === "complete_failed") return (await f.call(await body("complete", "complete-1"))).status;
    const retry = await f.call(await body("retry", "retry-1"));
    if (name === "retry_failed") return retry.status;
    if (retry.status !== 200) return retry.status;
    for (let i = 2; i <= 3; i++) {
      if ((await f.call(await body("fail", `fail-${i}`))).status !== 200) return 400;
      if (i < 3 && (await f.call(await body("retry", `retry-${i}`))).status !== 200) return 400;
    }
    if (name === "retry_limit") return (await f.call(await body("retry", "retry-3"))).status;
    const plan = (await f.list()).plans[0];
    const runs = z.array(z.object({ history: z.array(z.unknown()) })).parse(plan?.dryRuns);
    return runs[0] && runs[0].history.length <= 16 ? 200 : 400;
  }
  if (name === "concurrent_complete" || name === "concurrent_cancel_complete") {
    const complete = await body("complete", "complete-1");
    const other =
      name === "concurrent_complete"
        ? { ...complete, requestId: "complete-2" }
        : { ...(await body("cancel", "cancel-1")) };
    const results = await Promise.all([f.call(complete), f.call(other)]);
    return results
      .map((r) => r.status)
      .sort()
      .join(",") === "200,409"
      ? 200
      : 400;
  }
  if (name === "cancel_active" || name === "cancel_duplicate" || name === "cancel_terminal") {
    const cancel = await body("cancel", "cancel-1");
    const result = await f.call(cancel);
    if (name === "cancel_active") return result.status;
    if (name === "cancel_duplicate") return (await f.call(cancel)).status;
    return (await f.call(await body("complete", "after-cancel"))).status;
  }
  const complete = await body("complete", "complete-1");
  const result = await f.call(complete);
  if (name === "lost_response_complete") return (await f.call(complete)).status;
  if (name === "completed_terminal") return (await f.call(await body("fail", "after-complete"))).status;
  if (name === "scheduling" || name === "legacy_omission") {
    if (result.status !== 200) return result.status;
    if (name === "legacy_omission") {
      const update = await f.call({ action: "intent", id: "b1", topics: ["legacy"] }, "b");
      if (update.status !== 200) return update.status;
      return (await f.list()).plans[0]?.dryRuns ? 200 : 400;
    }
    const after = f.current().state;
    assert.deepEqual(after.orders, before.orders);
    assert.deepEqual(after.events, before.events);
    assert.deepEqual([...schedule(after.orders, 2).reservations], [...schedule(before.orders, 2).reservations]);
    assert.equal(preflight(after, "a", "a1", 2).mayStart, preflight(before, "a", "a1", 2).mayStart);
  }
  return result.status;
}

test("45 frozen dry-run scenarios through hosted operations", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "30b077432d2f531811b7803170cc0cd6237956972d20806fbf1d9c73107be0c5",
  );
  assert.equal(cases.length, 45);
  for (const c of cases)
    await t.test(`${c.id} ${c.scenario}`, async () => {
      assert.equal(await runCase(c.scenario), c.expected);
    });
});

test("concurrent retries of one request record one transition and return a replay", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const review = await f.review(plan.id);
  const body = {
    action: "resolution-sim-start",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    requestId: "same-request",
  };
  const results = await Promise.all([f.call(body), f.call(body)]);
  assert.deepEqual(
    results.map((result) => result.status),
    [200, 200],
  );
  assert.equal(results.filter((result) => result.data.replayed === true).length, 1);
  const runs = z.array(z.object({ history: z.array(z.unknown()) })).parse((await f.list()).plans[0]?.dryRuns);
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.history.length, 1);
});

test("a stale cancellation does not revive prior approvals", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const initial = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: initial.version,
        candidate: initial.candidate,
        expectedRoomRevision: initial.revision,
        requestId: "start",
      })
    ).status,
    200,
  );
  assert.equal((await f.call({ action: "note", message: "context changed" }, "c")).status, 200);
  const stale = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-cancel",
        id: plan.id,
        version: stale.version,
        candidate: stale.candidate,
        expectedRoomRevision: stale.revision,
        requestId: "cancel",
      })
    ).status,
    200,
  );
  const after = (await f.list()).plans[0];
  assert.ok(after);
  assert.equal(after.status, "stale");
  const review = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId: "new",
      })
    ).status,
    409,
  );
});

test("a rejected plan can cancel its active simulation without reviving approvals", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const initial = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: initial.version,
        candidate: initial.candidate,
        expectedRoomRevision: initial.revision,
        requestId: "start",
      })
    ).status,
    200,
  );
  assert.equal((await f.vote(plan.id, "a", "reject")).status, 200);
  const rejected = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-cancel",
        id: plan.id,
        version: rejected.version,
        candidate: rejected.candidate,
        expectedRoomRevision: rejected.revision,
        requestId: "cancel",
      })
    ).status,
    200,
  );
  const after = (await f.list()).plans[0];
  assert.ok(after);
  assert.notEqual(after.status, "approved");
  const runs = z.array(z.object({ status: z.string() })).parse(after.dryRuns);
  assert.equal(runs[0]?.status, "cancelled");
});

test("a room manager can cancel an orphaned simulation after all affected owners leave", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const initial = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: initial.version,
        candidate: initial.candidate,
        expectedRoomRevision: initial.revision,
        requestId: "start",
      })
    ).status,
    200,
  );
  f.external((room) => {
    room.members = room.members.filter((member) => member.id === "c");
  });
  const orphan = await f.review(plan.id, "c");
  assert.equal(
    (
      await f.call(
        {
          action: "resolution-sim-cancel",
          id: plan.id,
          version: orphan.version,
          candidate: orphan.candidate,
          expectedRoomRevision: orphan.revision,
          requestId: "cancel",
        },
        "c",
      )
    ).status,
    200,
  );
});

test("sensitive-looking request identifiers are rejected before sharing simulation metadata", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const review = await f.review(plan.id);
  const before = structuredClone(f.current());
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId: "ghp_abcdefghijklmnopqrstuvwxyz1234567890",
      })
    ).status,
    400,
  );
  assert.deepEqual(f.current(), before);
});

test("completed simulation history survives plan revision without carrying approvals", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  let review = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId: "start",
      })
    ).status,
    200,
  );
  review = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-complete",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId: "finish",
        step: "s1",
      })
    ).status,
    200,
  );
  const candidate = await f.candidates();
  assert.equal(
    (
      await f.call({
        action: "resolution-revise",
        id: plan.id,
        orderId: "a1",
        version: plan.version,
        candidate: candidate.candidates[0]?.id,
        expectedRoomRevision: candidate.revision,
      })
    ).status,
    200,
  );
  const revised = (await f.list()).plans[0];
  assert.ok(revised);
  assert.equal(revised.version, 2);
  assert.deepEqual(revised.votes, []);
  assert.equal(
    z.array(z.object({ planVersion: z.number(), status: z.string() })).parse(revised.dryRuns)[0]?.status,
    "completed",
  );
});
