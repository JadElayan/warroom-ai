import { performance } from "node:perf_hooks";
import { act } from "../rooms/model.ts";
import { api, fixture, order } from "../test/resolution-plan-fixture.ts";

const samples = { candidates: [] as number[], concurrent: [] as number[] };
let accepted = 0;
let stale = 0;
for (let run = 0; run < 35; run++) {
  const f = fixture();
  f.external((room) => {
    const member = room.members[2];
    if (!member) throw Error("Missing fixture member");
    for (let i = 0; i < 198; i++) {
      const id = `extra-${i}`;
      room.orders.push(order(id, member.id));
      act(
        room,
        member,
        {
          action: "intent",
          id,
          contracts: [
            { ...api, route: `/other/${i}`, role: "provider", impact: "breaking", evidenceFile: `src/other-${i}.ts` },
          ],
        },
        1,
      );
    }
  });
  let start = performance.now();
  const candidates = await f.candidates();
  const candidateTime = performance.now() - start;
  const candidate = candidates.candidates[0];
  if (!candidate || candidates.truncated) throw Error("Expected one untruncated candidate");
  const proposal = await f.call({
    action: "resolution-propose",
    id: "a1",
    candidate: candidate.id,
    expectedRoomRevision: candidates.revision,
  });
  if (proposal.status !== 200) throw Error("Proposal failed");
  const plan = (await f.list()).plans[0];
  if (!plan) throw Error("Missing plan");
  const a = await f.review(plan.id, "a");
  const b = await f.review(plan.id, "b");
  start = performance.now();
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, index) => {
      const context = index % 2 ? b : a;
      return f.call(
        {
          action: "resolution-decide",
          id: plan.id,
          version: context.version,
          candidate: context.candidate,
          expectedRoomRevision: context.revision,
          decision: "approve",
        },
        index % 2 ? "b" : "a",
      );
    }),
  );
  const elapsed = performance.now() - start;
  const ok = results.filter((result) => result.status === 200).length;
  const conflict = results.filter((result) => result.status === 409).length;
  if (ok !== 1 || conflict !== 9) throw Error("Concurrent decisions did not serialize");
  const loser = results[0]?.status === 200 ? "b" : "a";
  if ((await f.vote(plan.id, loser)).status !== 200 || (await f.list()).plans[0]?.status !== "approved")
    throw Error("Retry did not preserve the first decision");
  if (run >= 5) {
    samples.candidates.push(candidateTime);
    samples.concurrent.push(elapsed);
    accepted += ok;
    stale += conflict;
  }
}
const quantiles = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
};
process.stdout.write(
  JSON.stringify({
    fixture: "200 active orders, hostedApi with in-memory CAS; 10 simultaneous decisions",
    warmups: 5,
    runs: 30,
    latencyMs: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, quantiles(values)])),
    accepted,
    stale,
    lostVotes: 0,
  }) + "\n",
);
