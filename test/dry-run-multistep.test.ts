import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import { fixture } from "./resolution-plan-fixture.ts";

const sequence = ["review-evidence", "coordinate-owners", "review-verification", "review-rollback"];
async function setup() {
  const f = fixture();
  const candidate = await f.candidates();
  assert.equal(
    (
      await f.call({
        action: "resolution-propose",
        id: "a1",
        candidate: candidate.candidates[0]?.id,
        expectedRoomRevision: candidate.revision,
        choices: ["coordinate-updates"],
        sequence,
      })
    ).status,
    200,
  );
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  assert.equal((await f.vote(plan.id, "a")).status, 200);
  assert.equal((await f.vote(plan.id, "b")).status, 200);
  const send = async (action: string, requestId: string, step?: string, who = "a") => {
    const review = await f.review(plan.id, who);
    return f.call(
      {
        action: `resolution-sim-${action}`,
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId,
        ...(step ? { step } : {}),
      },
      who,
    );
  };
  return { f, plan, send };
}

test("approved explicit sequence advances only in order and records each simulated step", async () => {
  const { f, plan, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  assert.equal((await send("complete", "out-of-order", "s2")).status, 409);
  for (let i = 1; i <= 4; i++) assert.equal((await send("complete", `complete-${i}`, `s${i}`)).status, 200);
  const after = (await f.list()).plans[0];
  assert.ok(after);
  const runs = z
    .array(
      z.object({
        status: z.string(),
        steps: z.array(z.object({ status: z.string() })),
        history: z.array(z.object({ step: z.string().optional() })),
      }),
    )
    .parse(after.dryRuns);
  assert.equal(runs[0]?.status, "completed");
  assert.deepEqual(
    runs[0].steps.map((step) => step.status),
    ["completed", "completed", "completed", "completed"],
  );
  assert.deepEqual(runs[0].history.map((entry) => entry.step).filter(Boolean), ["s1", "s2", "s3", "s4"]);
  assert.equal(after.id, plan.id);
});

test("a partial failure blocks later steps; retry resumes only the failed step", async () => {
  const { f, plan, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  assert.equal((await send("complete", "first", "s1")).status, 200);
  assert.equal((await send("fail", "fail", "s2")).status, 200);
  assert.equal((await send("complete", "skip", "s3")).status, 409);
  assert.equal((await send("retry", "wrong-retry", "s1")).status, 409);
  assert.equal((await send("retry", "retry", "s2")).status, 200);
  assert.equal((await send("complete", "second", "s2")).status, 200);
  const runs = z
    .array(z.object({ steps: z.array(z.object({ status: z.string(), attempts: z.number() })) }))
    .parse((await f.list()).plans[0]?.dryRuns);
  assert.deepEqual(
    runs[0]?.steps.map((step) => [step.status, step.attempts]),
    [
      ["completed", 1],
      ["completed", 2],
      ["active", 1],
      ["pending", 0],
    ],
  );
  assert.equal((await f.list()).plans[0]?.id, plan.id);
});

test("changing the sequence creates a new version and clears every approval", async () => {
  const { f, plan } = await setup();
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
        choices: ["coordinate-updates"],
        sequence: ["review-evidence", "review-rollback"],
      })
    ).status,
    200,
  );
  const revised = (await f.list()).plans[0];
  assert.ok(revised);
  assert.equal(revised.version, 2);
  assert.deepEqual(revised.votes, []);
  const review = await f.review(plan.id);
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
    409,
  );
});

test("omitting the sequence on revision clears the prior sequence", async () => {
  const { f, plan } = await setup();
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
        choices: ["coordinate-updates"],
      })
    ).status,
    200,
  );
  assert.equal((await f.list()).plans[0]?.simulationSteps, undefined);
});

test("recommendation alternatives require an explicit single choice before an ordered sequence", async () => {
  const f = fixture();
  const identity = { resolution: "resolved", declaration: "src/user.ts", symbol: "User" };
  assert.equal(
    (
      await f.call({
        action: "intent",
        id: "a1",
        contracts: [],
        typeContracts: [
          { role: "uses", identity, mode: "read", properties: ["name"], complete: true, evidenceFile: "src/client.ts" },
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
  const candidate = await f.candidates();
  const body = {
    action: "resolution-propose",
    id: "a1",
    candidate: candidate.candidates[0]?.id,
    expectedRoomRevision: candidate.revision,
    sequence,
  };
  assert.equal((await f.call(body)).status, 400);
  assert.equal((await f.call({ ...body, choices: ["coordinate-updates"] })).status, 200);
});

test("unapproved and malformed sequences are rejected without changing the room", async () => {
  const f = fixture();
  const candidate = await f.candidates();
  for (const bad of [
    [],
    ["execute-command"],
    ["review-evidence", "review-evidence"],
    Array(5).fill("review-evidence"),
  ]) {
    const before = structuredClone(f.current());
    assert.equal(
      (
        await f.call({
          action: "resolution-propose",
          id: "a1",
          candidate: candidate.candidates[0]?.id,
          expectedRoomRevision: candidate.revision,
          choices: ["coordinate-updates"],
          sequence: bad,
        })
      ).status,
      400,
    );
    assert.deepEqual(f.current(), before);
  }
});

test("simultaneous updates to the same step do not lose or duplicate progress", async () => {
  const { f, plan, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  const review = await f.review(plan.id);
  const body = {
    action: "resolution-sim-complete",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    step: "s1",
    requestId: "same",
  };
  const replies = await Promise.all([f.call(body), f.call(body)]);
  assert.deepEqual(
    replies.map((reply) => reply.status),
    [200, 200],
  );
  assert.equal(replies.filter((reply) => reply.data.replayed === true).length, 1);
  const runs = z.array(z.object({ history: z.array(z.unknown()) })).parse((await f.list()).plans[0]?.dryRuns);
  assert.equal(runs[0]?.history.length, 2);
});

test("different simultaneous requests cannot both advance the same step", async () => {
  const { f, plan, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  const review = await f.review(plan.id);
  const body = {
    action: "resolution-sim-complete",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    step: "s1",
  };
  const replies = await Promise.all([
    f.call({ ...body, requestId: "first" }),
    f.call({ ...body, requestId: "second" }),
  ]);
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
  const runs = z
    .array(z.object({ steps: z.array(z.object({ status: z.string() })), history: z.array(z.unknown()) }))
    .parse((await f.list()).plans[0]?.dryRuns);
  assert.equal(runs[0]?.history.length, 2);
  assert.deepEqual(
    runs[0].steps.map((step) => step.status),
    ["completed", "active", "pending", "pending"],
  );
});

test("outsiders and paired agents cannot progress a multi-step run", async () => {
  const { f, plan, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  const outsider = await f.review(plan.id, "c");
  const body = {
    action: "resolution-sim-complete",
    id: plan.id,
    version: outsider.version,
    candidate: outsider.candidate,
    expectedRoomRevision: outsider.revision,
    step: "s1",
    requestId: "outsider",
  };
  assert.equal((await f.call(body, "c")).status, 403);
  assert.equal((await f.call(body, "d", true)).status, 403);
});

test("paired agent can propose an explicit sequence through the existing tool", async () => {
  const f = fixture();
  await f.rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  const list = await f.rpc("tools/call", {
    name: "room_resolution",
    arguments: { action: "resolution-candidates", id: "a1" },
  });
  const envelope = z.object({ result: z.object({ content: z.array(z.object({ text: z.string() })) }) });
  const context = z
    .object({ revision: z.number(), candidates: z.array(z.object({ id: z.string() })) })
    .parse(JSON.parse(envelope.parse(list).result.content[0]?.text ?? "{}") as unknown);
  const result = await f.rpc("tools/call", {
    name: "room_resolution",
    arguments: {
      action: "resolution-propose",
      id: "a1",
      candidate: context.candidates[0]?.id,
      expectedRoomRevision: context.revision,
      choices: ["coordinate-updates"],
      sequence,
    },
  });
  const created = z
    .object({ id: z.string() })
    .parse(JSON.parse(envelope.parse(result).result.content[0]?.text ?? "{}") as unknown);
  assert.ok(created.id);
  assert.equal(z.array(z.unknown()).parse((await f.list()).plans[0]?.simulationSteps).length, 4);
});

test("a room change stales a partially completed sequence", async () => {
  const { f, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  assert.equal((await send("complete", "first", "s1")).status, 200);
  assert.equal((await f.call({ action: "note", message: "changed" }, "c")).status, 200);
  assert.equal((await send("complete", "second", "s2")).status, 409);
  assert.equal((await send("cancel", "cancel")).status, 200);
});

test("four steps can each recover twice without exceeding bounded history", async () => {
  const { f, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  for (let i = 1; i <= 4; i++) {
    const step = `s${i}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      assert.equal((await send("fail", `fail-${i}-${attempt}`, step)).status, 200);
      assert.equal((await send("retry", `retry-${i}-${attempt}`, step)).status, 200);
    }
    assert.equal((await send("complete", `complete-${i}`, step)).status, 200);
  }
  const runs = z
    .array(
      z.object({
        status: z.string(),
        history: z.array(z.unknown()),
        steps: z.array(z.object({ attempts: z.number() })),
      }),
    )
    .parse((await f.list()).plans[0]?.dryRuns);
  assert.equal(runs[0]?.status, "completed");
  assert.equal(runs[0].history.length, 21);
  assert.deepEqual(
    runs[0].steps.map((step) => step.attempts),
    [3, 3, 3, 3],
  );
});

test("a legacy single-step in-progress run remains usable", async () => {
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
  f.external((room) => {
    const current = room.resolutionPlans?.[0];
    const run = current?.dryRuns?.[0];
    assert.ok(current && run);
    delete run.steps;
    delete run.sequenceSnapshot;
    current.validRevision += 1;
  });
  review = await f.review(plan.id);
  assert.equal(
    (
      await f.call({
        action: "resolution-sim-complete",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId: "complete",
        step: "s1",
      })
    ).status,
    200,
  );
  const runs = z.array(z.object({ status: z.string() })).parse((await f.list()).plans[0]?.dryRuns);
  assert.equal(runs[0]?.status, "completed");
});

test("inconsistent stored step progress cannot bypass prerequisite ordering", async () => {
  const { f, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  f.external((room) => {
    const plan = room.resolutionPlans?.[0];
    const run = plan?.dryRuns?.[0];
    assert.ok(plan && run?.steps?.[0] && run.steps[1]);
    run.steps[0].status = "pending";
    run.steps[1].status = "active";
    plan.validRevision += 1;
  });
  assert.equal((await send("complete", "skip", "s2")).status, 409);
  assert.equal((await send("cancel", "cancel-corrupt")).status, 200);
});

test("altered stored step dependencies cannot advance a running simulation", async () => {
  const { f, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  f.external((room) => {
    const plan = room.resolutionPlans?.[0];
    assert.ok(plan?.simulationSteps?.[1]);
    plan.simulationSteps[1].after = [];
    plan.validRevision += 1;
  });
  assert.equal((await send("complete", "first", "s1")).status, 409);
  assert.equal((await send("cancel", "cancel-corrupt")).status, 200);
  assert.equal((await f.list()).plans[0]?.status, "stale");
});

test("a changed but structurally valid sequence cannot reuse a run's approvals", async () => {
  const { f, send } = await setup();
  assert.equal((await send("start", "start")).status, 200);
  f.external((room) => {
    const plan = room.resolutionPlans?.[0];
    assert.ok(plan?.simulationSteps?.[1] && plan.simulationSteps[2]);
    [plan.simulationSteps[1].kind, plan.simulationSteps[2].kind] = [
      plan.simulationSteps[2].kind,
      plan.simulationSteps[1].kind,
    ];
    plan.validRevision += 1;
  });
  assert.equal((await send("complete", "first", "s1")).status, 409);
  assert.equal((await send("cancel", "cancel-changed")).status, 200);
  assert.equal((await f.list()).plans[0]?.status, "stale");
});
