import { performance } from "node:perf_hooks";
import { act } from "../rooms/model.ts";
import { api, fixture, order } from "../test/resolution-plan-fixture.ts";

const sequence = ["review-evidence", "coordinate-owners", "review-verification", "review-rollback"];
const starts: number[] = [],
  steps: number[] = [],
  totals: number[] = [],
  growth: number[] = [];
for (let i = 0; i < 35; i++) {
  const f = fixture();
  f.external((room) => {
    const owner = room.members[2];
    if (!owner) throw Error("Missing member");
    for (let n = 0; n < 198; n++) {
      const id = `extra-${n}`;
      room.orders.push(order(id, owner.id));
      act(
        room,
        owner,
        {
          action: "intent",
          id,
          contracts: [
            { ...api, route: `/other/${n}`, role: "provider", impact: "breaking", evidenceFile: `src/other-${n}.ts` },
          ],
        },
        1,
      );
    }
  });
  const candidate = await f.candidates();
  if (candidate.truncated || !candidate.candidates[0]) throw Error("Candidate unavailable");
  if (
    (
      await f.call({
        action: "resolution-propose",
        id: "a1",
        candidate: candidate.candidates[0].id,
        expectedRoomRevision: candidate.revision,
        choices: ["coordinate-updates"],
        sequence,
      })
    ).status !== 200
  )
    throw Error("Proposal failed");
  const plan = (await f.list()).plans[0];
  if (!plan) throw Error("Missing plan");
  if ((await f.vote(plan.id, "a")).status !== 200 || (await f.vote(plan.id, "b")).status !== 200)
    throw Error("Approval failed");
  const size = Buffer.byteLength(JSON.stringify(f.current().state));
  let review = await f.review(plan.id);
  const totalStart = performance.now();
  let begin = performance.now();
  if (
    (
      await f.call({
        action: "resolution-sim-start",
        id: plan.id,
        version: review.version,
        candidate: review.candidate,
        expectedRoomRevision: review.revision,
        requestId: "start",
      })
    ).status !== 200
  )
    throw Error("Start failed");
  const startMs = performance.now() - begin;
  const stepTimes: number[] = [];
  for (let step = 1; step <= 4; step++) {
    review = await f.review(plan.id);
    begin = performance.now();
    if (
      (
        await f.call({
          action: "resolution-sim-complete",
          id: plan.id,
          version: review.version,
          candidate: review.candidate,
          expectedRoomRevision: review.revision,
          requestId: `step-${step}`,
          step: `s${step}`,
        })
      ).status !== 200
    )
      throw Error("Step failed");
    stepTimes.push(performance.now() - begin);
  }
  if (i >= 5) {
    starts.push(startMs);
    steps.push(...stepTimes);
    totals.push(performance.now() - totalStart);
    growth.push(Buffer.byteLength(JSON.stringify(f.current().state)) - size);
  }
}
const quantiles = (values: number[]) => {
  const ordered = [...values].sort((a, b) => a - b);
  return { p50: ordered[Math.ceil(ordered.length * 0.5) - 1], p95: ordered[Math.ceil(ordered.length * 0.95) - 1] };
};
process.stdout.write(
  JSON.stringify({
    fixture: "200 orders, four steps, hostedApi with in-memory CAS RPC",
    runs: 30,
    warmups: 5,
    latencyMs: { start: quantiles(starts), step: quantiles(steps), total: quantiles(totals) },
    roomGrowthBytes: quantiles(growth),
  }) + "\n",
);
