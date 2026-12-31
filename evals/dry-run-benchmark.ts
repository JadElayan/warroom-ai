import { performance } from "node:perf_hooks";
import { fixture } from "../test/resolution-plan-fixture.ts";

const starts: number[] = [],
  completes: number[] = [],
  growth: number[] = [];
for (let i = 0; i < 110; i++) {
  const f = fixture();
  if ((await f.propose()).status !== 200) throw Error("Proposal failed");
  const plan = (await f.list()).plans[0];
  if (!plan) throw Error("Plan missing");
  if ((await f.vote(plan.id, "a")).status !== 200 || (await f.vote(plan.id, "b")).status !== 200)
    throw Error("Approval failed");
  const size = Buffer.byteLength(JSON.stringify(f.current().state));
  let review = await f.review(plan.id);
  let start = performance.now();
  const opened = await f.call({
    action: "resolution-sim-start",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    requestId: "start",
  });
  const startTime = performance.now() - start;
  if (opened.status !== 200) throw Error("Simulation failed");
  review = await f.review(plan.id);
  start = performance.now();
  const completed = await f.call({
    action: "resolution-sim-complete",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    requestId: "complete",
    step: "s1",
  });
  const completeTime = performance.now() - start;
  if (completed.status !== 200) throw Error("Completion failed");
  if (i >= 10) {
    starts.push(startTime);
    completes.push(completeTime);
    growth.push(Buffer.byteLength(JSON.stringify(f.current().state)) - size);
  }
}
const percentiles = (values: number[]) => {
  const ordered = [...values].sort((a, b) => a - b);
  return { p50: ordered[Math.ceil(ordered.length * 0.5) - 1], p95: ordered[Math.ceil(ordered.length * 0.95) - 1] };
};
process.stdout.write(
  JSON.stringify({
    fixture: "two-order hostedApi with in-memory CAS RPC",
    warmups: 10,
    runs: 100,
    latencyMs: { start: percentiles(starts), complete: percentiles(completes) },
    roomGrowthBytes: percentiles(growth),
  }) + "\n",
);
