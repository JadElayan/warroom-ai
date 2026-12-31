import { performance } from "node:perf_hooks";
import { fixture } from "../test/resolution-plan-fixture.ts";
const latency: Record<string, number[]> = { candidate: [], proposal: [], review: [], approval: [] },
  growth: number[] = [];
for (let run = 0; run < 110; run++) {
  const f = fixture(),
    size = Buffer.byteLength(JSON.stringify(f.current().state));
  let start = performance.now();
  const candidates = await f.candidates();
  const candidate = candidates.candidates[0];
  if (!candidate) throw Error("Missing candidate");
  const c = performance.now() - start;
  start = performance.now();
  const created = await f.call({
    action: "resolution-propose",
    id: "a1",
    candidate: candidate.id,
    expectedRoomRevision: candidates.revision,
  });
  if (created.status !== 200) throw Error("Proposal failed");
  const p = performance.now() - start;
  const plan = (await f.list()).plans[0];
  if (!plan) throw Error("Missing plan");
  start = performance.now();
  const review = await f.review(plan.id);
  const r = performance.now() - start;
  start = performance.now();
  const vote = await f.call({
    action: "resolution-decide",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    decision: "approve",
  });
  if (vote.status !== 200) throw Error("Approval failed");
  const a = performance.now() - start;
  if (run >= 10) {
    latency.candidate?.push(c);
    latency.proposal?.push(p);
    latency.review?.push(r);
    latency.approval?.push(a);
    growth.push(Buffer.byteLength(JSON.stringify(f.current().state)) - size);
  }
}
const quantiles = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
};
process.stdout.write(
  JSON.stringify({
    fixture: "two active API orders via hostedApi and in-memory CAS RPC",
    runs: 100,
    warmups: 10,
    latencyMs: Object.fromEntries(Object.entries(latency).map(([key, values]) => [key, quantiles(values)])),
    roomGrowthBytes: quantiles(growth),
  }) + "\n",
);
