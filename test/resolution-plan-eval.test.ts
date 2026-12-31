import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { roomApi } from "../rooms/api.ts";

const bytes = readFileSync(new URL("./resolution-plan-cases.json", import.meta.url));
const cases = z
  .array(z.object({ id: z.string(), scenario: z.string(), expected: z.string() }))
  .parse(JSON.parse(bytes.toString()) as unknown);
import { fixture, api, order, token } from "./resolution-plan-fixture.ts";

async function scenario(name: string) {
  const f = fixture();
  if (name === "valid_candidate") {
    const item = (await f.candidates()).candidates[0];
    if (!item) return "rejected";
    assert.deepEqual(item.source.evidence, ["src/client.ts", "src/server.ts"]);
    assert.deepEqual(
      item.source.participants.map((p) => [p.orderId, p.memberId]),
      [
        ["a1", "a"],
        ["b1", "b"],
      ],
    );
    assert.deepEqual(
      item.references.map((ref) => [ref.order, ref.kind]),
      [
        ["a1", "contracts"],
        ["b1", "contracts"],
      ],
    );
    return "candidate";
  }
  if (name === "candidate_wrong_owner")
    return (await f.call({ action: "resolution-candidates", id: "a1" }, "b")).status === 403 ? "rejected" : "wrong";
  if (name === "candidate_unassigned") {
    const target = f.current().state.orders[1];
    assert.ok(target);
    target.owner = null;
    return (await f.candidates()).candidates.length === 0 ? "rejected" : "wrong";
  }
  if (name === "candidate_ambiguous") {
    const a = f.current().state.members[0],
      b = f.current().state.members[1];
    assert.ok(a && b);
    act(
      f.current().state,
      a,
      {
        action: "intent",
        id: "a1",
        contracts: [],
        functionContracts: [
          {
            role: "calls",
            identity: { resolution: "unresolved", symbol: "run" },
            site: { line: 1, column: 1 },
            language: "typescript",
            argumentCount: 0,
            spread: "none",
            arguments: [],
            returnUse: "unknown",
            overload: { resolution: "unknown" },
            complete: false,
            evidenceFile: "src/client.ts",
          },
        ],
      },
      1,
    );
    act(
      f.current().state,
      b,
      {
        action: "intent",
        id: "b1",
        contracts: [],
        functionContracts: [
          {
            role: "changes",
            identity: { resolution: "resolved", declaration: "src/server.ts", symbol: "run", revision: "abcdef1" },
            changes: [{ kind: "unknown" }],
            overload: { resolution: "unknown" },
            rest: "unknown",
            complete: false,
            evidenceFile: "src/server.ts",
          },
        ],
      },
      1,
    );
    return (await f.candidates()).candidates.length === 0 ? "rejected" : "wrong";
  }
  if (name === "candidate_bad_id") {
    const x = await f.candidates();
    return (
      await f.call({
        action: "resolution-propose",
        id: "a1",
        candidate: "f".repeat(64),
        expectedRoomRevision: x.revision,
      })
    ).status === 409
      ? "rejected"
      : "wrong";
  }
  if (name === "candidate_stale") {
    const x = await f.candidates();
    await f.call({ action: "note", message: "changed" }, "c");
    return (
      await f.call({
        action: "resolution-propose",
        id: "a1",
        candidate: x.candidates[0]?.id,
        expectedRoomRevision: x.revision,
      })
    ).status === 409
      ? "rejected"
      : "wrong";
  }
  if (name === "candidate_truncated") {
    const b = f.current().state.members[1];
    assert.ok(b);
    for (let i = 0; i < 21; i++) {
      const id = `extra${i}`;
      f.current().state.orders.push(order(id, b.id));
      act(
        f.current().state,
        b,
        {
          action: "intent",
          id,
          contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }],
        },
        1,
      );
    }
    const result = await f.candidates();
    return result.truncated && result.candidates.length === 0 ? "rejected" : "wrong";
  }
  if (name === "reject_secret") {
    const x = await f.candidates();
    const result = await f.call({
      action: "resolution-propose",
      id: "a1",
      candidate: x.candidates[0]?.id,
      expectedRoomRevision: x.revision,
      instructions: "secret source text",
    });
    return result.status === 400 ? "rejected" : "wrong";
  }
  if (name === "no_atomic_store") {
    const req = new Request(`https://room.example/api/rooms/${f.room.id}/act`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token("a")}` },
      body: JSON.stringify({ action: "resolution-candidates", id: "a1" }),
    });
    const response = await roomApi(req, {
      read: () => structuredClone(f.room),
      save: () => {},
      remove: () => {},
      findRecovery: () => [],
      revision: () => 1,
    });
    return response.status === 409 ? "rejected" : "wrong";
  }
  if (name === "concurrent_proposals") {
    const x = await f.candidates();
    const body = {
      action: "resolution-propose",
      id: "a1",
      candidate: x.candidates[0]?.id,
      expectedRoomRevision: x.revision,
    };
    const results = await Promise.all([f.call(body), f.call(body)]);
    return JSON.stringify(results.map((x) => x.status).sort()) === JSON.stringify([200, 409])
      ? "one-accepted"
      : "wrong";
  }
  if (name === "different_plan_vote_stales") {
    const c = f.current().state.members[2];
    assert.ok(c);
    f.current().state.orders.push(order("c1", c.id));
    act(
      f.current().state,
      c,
      {
        action: "intent",
        id: "c1",
        contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/second.ts" }],
      },
      1,
    );
  }
  const before = preflight(f.current().state, "a", "a1", 2);
  const made = await f.propose();
  if (made.status !== 200) throw Error(`Proposal failed ${made.status}`);
  const initial = await f.list();
  const plan = initial.plans[0];
  assert.ok(plan);
  if (name === "plan_cap") {
    const existing = z
      .array(z.looseObject({ id: z.string() }))
      .parse(Reflect.get(f.current().state, "resolutionPlans"));
    Reflect.set(
      f.current().state,
      "resolutionPlans",
      Array.from({ length: 20 }, (_, i) => ({ ...existing[0], id: `filled${i}` })),
    );
    return (await f.propose()).status === 409 ? "rejected" : "wrong";
  }
  if (name === "valid_proposal") return plan.status;
  if (name === "approve_unknown_plan")
    return (await f.call({ action: "resolution-review", id: "missing" })).status === 404 ? "rejected" : "wrong";
  if (name === "approve_outsider" || name === "reject_outsider") {
    const x = await f.review(plan.id, "c");
    return (
      await f.call(
        {
          action: "resolution-decide",
          id: plan.id,
          version: x.version,
          candidate: x.candidate,
          expectedRoomRevision: x.revision,
          decision: name.startsWith("reject") ? "reject" : "approve",
        },
        "c",
      )
    ).status === 403
      ? "rejected"
      : "wrong";
  }
  if (name === "approve_agent") {
    const x = await f.review(plan.id, "a");
    return (
      await f.call(
        {
          action: "resolution-decide",
          id: plan.id,
          version: x.version,
          candidate: x.candidate,
          expectedRoomRevision: x.revision,
          decision: "approve",
        },
        "d",
        true,
      )
    ).status === 403
      ? "rejected"
      : "wrong";
  }
  if (name === "approve_invalid_version" || name === "approve_invalid_context") {
    const x = await f.review(plan.id);
    return (
      await f.call({
        action: "resolution-decide",
        id: plan.id,
        version: name === "approve_invalid_version" ? 999 : x.version,
        candidate: name === "approve_invalid_context" ? "bad" : x.candidate,
        expectedRoomRevision: x.revision,
        decision: "approve",
      })
    ).status === 409
      ? "rejected"
      : "wrong";
  }
  if (name === "scheduling_invariant") {
    const after = preflight(f.current().state, "a", "a1", 2);
    return JSON.stringify([before.mayStart, before.waitsFor]) === JSON.stringify([after.mayStart, after.waitsFor])
      ? "unchanged"
      : "wrong";
  }
  if (
    name === "room_change_stales" ||
    name === "plan_change_stales" ||
    name === "plan_restore_stales" ||
    name === "owner_change_stales" ||
    name === "completion_stales" ||
    name === "evidence_change_stales" ||
    name === "different_plan_vote_stales"
  ) {
    if (name === "room_change_stales") await f.call({ action: "note", message: "changed" }, "c");
    else if (name === "different_plan_vote_stales") {
      const x = await f.candidates();
      const second = x.candidates.find((candidate) => candidate.orders.includes("c1"));
      assert.ok(second);
      assert.equal(
        (
          await f.call({
            action: "resolution-propose",
            id: "a1",
            candidate: second.id,
            expectedRoomRevision: x.revision,
          })
        ).status,
        200,
      );
      const plans = await f.list();
      const next = plans.plans.find((item) => item.id !== plan.id);
      assert.ok(next);
      await f.vote(next.id, "c");
    } else if (name === "owner_change_stales")
      f.external((next) => {
        const target = next.orders[1];
        if (target) target.owner = "c";
      });
    else if (name === "completion_stales")
      f.external((next) => {
        const target = next.orders[1];
        if (target) target.done = true;
      });
    else {
      await f.call(
        {
          action: "intent",
          id: "b1",
          contracts: [
            {
              ...api,
              role: "provider",
              impact: "unknown",
              evidenceFile: name === "evidence_change_stales" ? "src/other.ts" : "src/server.ts",
            },
          ],
        },
        "b",
      );
      if (name === "plan_restore_stales")
        await f.call(
          {
            action: "intent",
            id: "b1",
            contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }],
          },
          "b",
        );
    }
    return (await f.list()).plans[0]?.status ?? "missing";
  }
  if (name === "withdraw_other" || name === "revise_other") {
    const x = await f.review(plan.id, "b");
    return (
      await f.call(
        {
          action: name.startsWith("withdraw") ? "resolution-withdraw" : "resolution-revise",
          id: plan.id,
          version: x.version,
          candidate: x.candidate,
          expectedRoomRevision: x.revision,
        },
        "b",
      )
    ).status === 403
      ? "rejected"
      : "wrong";
  }
  if (name.startsWith("revise") || name === "history_cap") {
    if (name === "revise_clears_votes") await f.vote(plan.id, "a");
    const rounds = name === "history_cap" ? 8 : 1;
    for (let i = 0; i < rounds; i++) {
      const x = await f.candidates();
      const current = (await f.list()).plans[0];
      assert.ok(current);
      if (name === "revise_stale_candidate") await f.call({ action: "note", message: "changed" }, "c");
      const result = await f.call({
        action: "resolution-revise",
        id: plan.id,
        orderId: "a1",
        version: current.version,
        candidate: x.candidates[0]?.id,
        expectedRoomRevision: x.revision,
      });
      if (name === "revise_stale_candidate") return result.status === 409 ? "rejected" : "wrong";
      assert.equal(result.status, 200);
    }
    const revised = (await f.list()).plans[0];
    assert.ok(revised);
    if (name === "history_cap")
      return Array.isArray(revised.history) && revised.history.length <= 5 ? "bounded" : "wrong";
    if (name === "revise_clears_votes")
      return Array.isArray(revised.votes) && revised.votes.length === 0 ? "pending" : "wrong";
    return revised.version === 2 ? "revised" : "wrong";
  }
  if (name.startsWith("withdraw")) {
    if (name === "withdraw_approved") {
      await f.vote(plan.id, "a");
      await f.vote(plan.id, "b");
    }
    const x = await f.review(plan.id);
    const result = await f.call({
      action: "resolution-withdraw",
      id: plan.id,
      version: x.version,
      candidate: x.candidate,
      expectedRoomRevision: x.revision,
    });
    if (name === "withdraw_twice")
      return (
        await f.call({
          action: "resolution-withdraw",
          id: plan.id,
          version: x.version,
          candidate: x.candidate,
          expectedRoomRevision: x.revision,
        })
      ).status === 409
        ? "rejected"
        : "wrong";
    assert.equal(result.status, 200);
    return (await f.list()).plans[0]?.status ?? "missing";
  }
  if (name === "concurrent_owners" || name === "concurrent_conflicting_vote") {
    const x = await f.review(plan.id, "a"),
      y = await f.review(plan.id, name === "concurrent_owners" ? "b" : "a");
    const body = (review: typeof x, decision: string) => ({
      action: "resolution-decide",
      id: plan.id,
      version: review.version,
      candidate: review.candidate,
      expectedRoomRevision: review.revision,
      decision,
    });
    const results = await Promise.all([
      f.call(body(x, "approve"), "a"),
      f.call(body(y, name === "concurrent_owners" ? "approve" : "reject"), name === "concurrent_owners" ? "b" : "a"),
    ]);
    if (JSON.stringify(results.map((r) => r.status).sort()) !== JSON.stringify([200, 409])) return "wrong";
    if (name === "concurrent_conflicting_vote") return "one-accepted";
    const loser = results[0].status === 409 ? "a" : "b";
    await f.vote(plan.id, loser);
    return (await f.list()).plans[0]?.status === "approved" ? "no-lost-votes" : "wrong";
  }
  if (name === "reject_owner" || name === "reject_other_owner" || name === "reject_after_approval") {
    if (name === "reject_after_approval") await f.vote(plan.id, "a");
    await f.vote(plan.id, name === "reject_other_owner" ? "b" : "a", "reject");
    return (await f.list()).plans[0]?.status ?? "missing";
  }
  await f.vote(plan.id, "a");
  if (name === "first_approval") return (await f.list()).plans[0]?.status ?? "missing";
  if (name === "approve_repeat") {
    const again = await f.vote(plan.id, "a");
    return again.status === 200 ? "idempotent" : "wrong";
  }
  if (name === "all_approve" || name === "vote_only_preserves") {
    await f.vote(plan.id, "b");
    return (await f.list()).plans[0]?.status ?? "missing";
  }
  throw Error(`Unknown scenario ${name}`);
}
test("44 frozen resolution-plan cases through hosted operations", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "d7605cf85202ebc2e8e895ece55ff46dfc4e1e7e2e57ca4e8369d4b8f5b5fbeb",
  );
  assert.equal(cases.length, 44);
  for (const c of cases)
    await t.test(c.id + " " + c.scenario, async () => {
      assert.equal(await scenario(c.scenario), c.expected);
    });
});

test("paired hosted agents can inspect and propose but cannot approve", async () => {
  const f = fixture();
  await f.rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  const response = await f.rpc("tools/call", {
    name: "room_resolution",
    arguments: { action: "resolution-candidates", id: "a1" },
  });
  const envelope = z.object({ result: z.object({ content: z.array(z.object({ text: z.string() })) }) }).parse(response);
  const data = z
    .object({ revision: z.number(), candidates: z.array(z.object({ id: z.string() })) })
    .parse(JSON.parse(envelope.result.content[0]?.text ?? "{}") as unknown);
  const candidate = data.candidates[0];
  assert.ok(candidate);
  const created = await f.rpc("tools/call", {
    name: "room_resolution",
    arguments: { action: "resolution-propose", id: "a1", candidate: candidate.id, expectedRoomRevision: data.revision },
  });
  const result = z.object({ result: z.object({ content: z.array(z.object({ text: z.string() })) }) }).parse(created);
  const plan = z.object({ id: z.string() }).parse(JSON.parse(result.result.content[0]?.text ?? "{}") as unknown);
  const review = await f.review(plan.id);
  const rejected = await f.call(
    {
      action: "resolution-decide",
      id: plan.id,
      version: review.version,
      candidate: review.candidate,
      expectedRoomRevision: review.revision,
      decision: "approve",
    },
    "d",
    true,
  );
  assert.equal(rejected.status, 403);
});

test("candidate selection abstains when one evidence path names multiple possible references", async () => {
  const f = fixture();
  const b = f.current().state.members[1];
  assert.ok(b);
  act(
    f.current().state,
    b,
    {
      action: "intent",
      id: "b1",
      contracts: [
        { ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" },
        { ...api, route: "/other", role: "provider", impact: "breaking", evidenceFile: "src/server.ts" },
      ],
    },
    1,
  );
  assert.equal((await f.candidates()).candidates.length, 0);
});

test("candidate selection withholds ambiguous identities in reviewed references", async () => {
  const f = fixture();
  const a = f.current().state.members[0];
  assert.ok(a);
  act(
    f.current().state,
    a,
    {
      action: "intent",
      id: "a1",
      contracts: [{ ...api, role: "consumer", impact: "unknown", evidenceFile: "src/client.ts" }],
      functionContracts: [
        {
          role: "calls",
          identity: { resolution: "unresolved", symbol: "run" },
          site: { line: 1, column: 1 },
          language: "typescript",
          argumentCount: 0,
          spread: "none",
          arguments: [],
          returnUse: "unknown",
          overload: { resolution: "unknown" },
          complete: false,
          evidenceFile: "src/client.ts",
        },
      ],
    },
    1,
  );
  assert.equal((await f.candidates()).candidates.length, 0);
});

test("a rejection blocks approval of that version until the proposer revises", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a", "reject")).status, 200);
  assert.equal((await f.vote(plan.id, "a", "approve")).status, 409);
  assert.equal((await f.vote(plan.id, "b", "approve")).status, 409);
  assert.equal((await f.list()).plans[0]?.status, "rejected-plan");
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
  assert.equal((await f.vote(plan.id, "a", "approve")).status, 200);
  assert.equal((await f.vote(plan.id, "b", "approve")).status, 200);
  assert.equal((await f.list()).plans[0]?.status, "approved");
});

test("stale reviews cannot be accepted even after their original facts return", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  const old = await f.review(plan.id, "a");
  await f.call(
    {
      action: "intent",
      id: "b1",
      contracts: [{ ...api, role: "provider", impact: "unknown", evidenceFile: "src/server.ts" }],
    },
    "b",
  );
  await f.call(
    {
      action: "intent",
      id: "b1",
      contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }],
    },
    "b",
  );
  assert.equal(
    (
      await f.call(
        {
          action: "resolution-decide",
          id: plan.id,
          version: old.version,
          candidate: old.candidate,
          expectedRoomRevision: old.revision,
          decision: "approve",
        },
        "a",
      )
    ).status,
    409,
  );
  const refreshed = await f.review(plan.id, "a");
  assert.equal(
    (
      await f.call(
        {
          action: "resolution-decide",
          id: plan.id,
          version: refreshed.version,
          candidate: refreshed.candidate,
          expectedRoomRevision: refreshed.revision,
          decision: "approve",
        },
        "a",
      )
    ).status,
    409,
  );
  const after = (await f.list()).plans[0];
  assert.ok(after);
  assert.equal(after.status, "stale");
  assert.deepEqual(after.votes, []);
});

test("approval changes only plan metadata, not scheduling, reservations or work", async () => {
  const f = fixture();
  const before = structuredClone(f.current().state);
  const prior = preflight(before, "a", "a1", 2);
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const after = f.current().state;
  const next = preflight(after, "a", "a1", 2);
  assert.deepEqual(after.orders, before.orders);
  assert.deepEqual(after.events, before.events);
  assert.deepEqual([next.mayStart, next.waitsFor], [prior.mayStart, prior.waitsFor]);
  assert.deepEqual([...schedule(after.orders, 2).reservations], [...schedule(before.orders, 2).reservations]);
});

test("proposals and revisions can explicitly change bounded plan details without reserving files", async () => {
  const f = fixture();
  const candidate = await f.candidates();
  const created = await f.call({
    action: "resolution-propose",
    id: "a1",
    candidate: candidate.candidates[0]?.id,
    expectedRoomRevision: candidate.revision,
    choices: ["coordinate-updates"],
    files: ["src/client.ts"],
    testFiles: ["test/users.test.ts"],
    rollback: "manual-review",
  });
  assert.equal(created.status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.deepEqual((plan.steps as { files: string[] }[])[0]?.files, ["src/client.ts"]);
  assert.match(String(plan.verification), /test\/users\.test\.ts/);
  assert.ok(f.current().state.orders.every((item) => !item.intent?.files.includes("src/client.ts")));
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  const next = await f.candidates();
  assert.equal(
    (
      await f.call({
        action: "resolution-revise",
        id: plan.id,
        orderId: "a1",
        version: plan.version,
        candidate: next.candidates[0]?.id,
        expectedRoomRevision: next.revision,
        choices: ["coordinate-updates"],
        testFiles: ["test/other.test.ts"],
        rollback: "unknown",
      })
    ).status,
    200,
  );
  const revised = (await f.list()).plans[0];
  assert.ok(revised);
  assert.equal(revised.version, 2);
  assert.deepEqual(revised.votes, []);
  assert.match(String(revised.verification), /test\/other\.test\.ts/);
});

test("plan customization rejects unsupported options, paths and raw text without mutation", async () => {
  const f = fixture();
  const candidate = await f.candidates();
  for (const extra of [
    { choices: ["execute-code"] },
    { files: ["../secret"] },
    { testFiles: [".env"] },
    { rollback: "run rm -rf" },
  ]) {
    const before = structuredClone(f.current());
    assert.equal(
      (
        await f.call({
          action: "resolution-propose",
          id: "a1",
          candidate: candidate.candidates[0]?.id,
          expectedRoomRevision: candidate.revision,
          ...extra,
        })
      ).status,
      400,
    );
    assert.deepEqual(f.current(), before);
  }
});

test("only the proposer may explicitly forget a reviewed withdrawn plan and recover capacity", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  const review = await f.review(plan.id);
  const forget = {
    action: "resolution-forget",
    id: plan.id,
    version: plan.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    confirm: "forget",
  };
  assert.equal((await f.call(forget)).status, 409, "active plans cannot be forgotten");
  assert.equal(
    (
      await f.call({
        action: "resolution-withdraw",
        id: plan.id,
        version: plan.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
      })
    ).status,
    200,
  );
  const stored = f.current().state.resolutionPlans;
  assert.ok(stored?.[0]);
  for (let i = 1; i < 20; i++) stored.push({ ...structuredClone(stored[0]), id: `archived-${i}` });
  assert.equal((await f.propose()).status, 409, "withdrawn records count against capacity");
  const old = await f.call(forget);
  assert.equal(old.status, 409, "a pre-withdrawal review is stale");
  const outsider = await f.review(plan.id, "b");
  assert.equal(
    (await f.call({ ...forget, candidate: outsider.candidate, expectedRoomRevision: outsider.revision }, "b")).status,
    403,
  );
  assert.equal(
    (await f.call({ ...forget, candidate: outsider.candidate, expectedRoomRevision: outsider.revision }, "d", true))
      .status,
    403,
  );
  const fresh = await f.review(plan.id);
  assert.equal(
    (await f.call({ ...forget, confirm: "", candidate: fresh.candidate, expectedRoomRevision: fresh.revision })).status,
    409,
  );
  assert.equal(
    (await f.call({ ...forget, candidate: fresh.candidate, expectedRoomRevision: fresh.revision })).status,
    200,
  );
  assert.equal((await f.list()).plans.length, 19);
  assert.equal((await f.propose()).status, 200);
});

test("a room manager can retire an orphaned plan, but cannot retire another current member's plan", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  let review = await f.review(plan.id, "b");
  const withdraw = () => ({
    action: "resolution-withdraw",
    id: plan.id,
    version: plan.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
  });
  assert.equal((await f.call(withdraw(), "b")).status, 403);
  f.current().state.members = f.current().state.members.filter((member) => member.id !== "a");
  assert.equal((await f.call({ action: "note", message: "Membership changed" }, "b")).status, 200);
  review = await f.review(plan.id, "b");
  assert.equal((await f.call(withdraw(), "b")).status, 200);
  review = await f.review(plan.id, "b");
  assert.equal((await f.call({ ...withdraw(), action: "resolution-forget", confirm: "forget" }, "b")).status, 200);
  assert.deepEqual((await f.call({ action: "resolution-list" }, "b")).data.plans, []);
});

test("legacy intent updates preserve plan metadata and invalidate the old review", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  const review = await f.review(plan.id);
  const orders = structuredClone(f.current().state.orders);
  assert.equal((await f.call({ action: "intent", id: "b1", topics: ["legacy client"] }, "b")).status, 200);
  const updated = f.current().state.orders.find((item) => item.id === "b1");
  assert.deepEqual(updated?.intent?.contracts, orders.find((item) => item.id === "b1")?.intent?.contracts);
  assert.equal((await f.list()).plans[0]?.status, "stale");
  assert.equal(
    (
      await f.call({
        action: "resolution-decide",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        decision: "approve",
      })
    ).status,
    409,
  );
});

test("ownership changing away and back cannot revive an old review", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  const review = await f.review(plan.id);
  for (const owner of ["c", "b"])
    f.external((room) => {
      const changed = room.orders.find((item) => item.id === "b1");
      assert.ok(changed);
      changed.owner = owner;
    });
  assert.equal(
    (
      await f.call({
        action: "resolution-decide",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        decision: "approve",
      })
    ).status,
    409,
  );
  const fresh = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-decide",
        id: plan.id,
        version: fresh.version,
        candidate: fresh.candidate,
        expectedRoomRevision: fresh.revision,
        decision: "approve",
      })
    ).status,
    409,
  );
  assert.deepEqual((await f.list()).plans[0]?.votes, []);
});

test("concurrent deletion requests remove only the reviewed withdrawn plan", async () => {
  const f = fixture();
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  const review = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-withdraw",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
      })
    ).status,
    200,
  );
  const withdrawn = await f.review(plan.id);
  const body = {
    action: "resolution-forget",
    id: plan.id,
    version: withdrawn.version,
    candidate: withdrawn.candidate,
    expectedRoomRevision: withdrawn.revision,
    confirm: "forget",
  };
  const results = await Promise.all([f.call(body), f.call(body)]);
  assert.equal(results.filter((item) => item.status === 200).length, 1);
  assert.ok(results.some((item) => item.status === 409 || item.status === 404));
  assert.deepEqual((await f.list()).plans, []);
});
