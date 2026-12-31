import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { api, fixture } from "./resolution-plan-fixture.ts";

const bytes = readFileSync(new URL("./resolution-independent-review.json", import.meta.url));
const packet = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        expected: z.string(),
        confidence: z.string().optional(),
        owners: z.array(z.string()).optional(),
        evidence: z.array(z.string()).optional(),
      }),
    ),
  })
  .parse(JSON.parse(bytes.toString()) as unknown);
const candidateSchema = z.object({
  revision: z.number(),
  candidates: z.array(
    z.object({
      id: z.string(),
      source: z.object({
        confidence: z.string(),
        participants: z.array(z.object({ memberId: z.string().optional() })),
        evidence: z.array(z.string()),
      }),
    }),
  ),
});

async function observed(id: string) {
  const f = fixture();
  const setProvider = async (ref: Record<string, unknown>) => {
    const result = await f.call({ action: "intent", id: "b1", contracts: [ref] }, "b");
    assert.equal(result.status, 200);
  };
  const provider = { ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" };
  if (id === "i02") await setProvider({ ...provider, service: "other" });
  if (id === "i03") await setProvider({ ...provider, method: "POST" });
  if (id === "i04") {
    const { service: _service, ...unknown } = provider;
    await setProvider(unknown);
  }
  if (id === "i05")
    f.external((room) => {
      const order = room.orders.find((item) => item.id === "b1");
      assert.ok(order);
      order.owner = null;
    });
  if (id === "i06") assert.equal((await f.call({ action: "finish", id: "b1", message: "complete" }, "b")).status, 200);
  if (id === "i07")
    assert.equal(
      (await f.call({ action: "intent", id: "b1", contracts: [provider, { ...provider, route: "/other" }] }, "b"))
        .status,
      200,
    );
  if (id === "i08")
    assert.equal(
      (
        await f.call({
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
        })
      ).status,
      200,
    );
  if (id === "i09") await setProvider({ ...provider, impact: "unknown", fieldsComplete: false });
  if (["i01", "i02", "i03", "i04", "i05", "i06", "i07", "i08", "i09"].includes(id)) {
    const data = candidateSchema.parse((await f.call({ action: "resolution-candidates", id: "a1" })).data);
    return { outcome: data.candidates.length ? "candidate" : "no-candidate", candidate: data.candidates[0] };
  }
  if (id === "i17") return { outcome: "unsupported" };
  if (id === "i18") {
    const candidate = await f.candidates();
    const body = {
      action: "resolution-propose",
      id: "a1",
      candidate: candidate.candidates[0]?.id,
      expectedRoomRevision: candidate.revision,
    };
    const results = await Promise.all([
      f.call({ ...body, testFiles: ["test/a.test.ts"] }),
      f.call({ ...body, testFiles: ["test/b.test.ts"] }),
    ]);
    return {
      outcome:
        results
          .map((r) => r.status)
          .sort()
          .join(",") === "200,409"
          ? "one-accepted-one-409"
          : `statuses:${results.map((r) => r.status).join(",")}`,
    };
  }
  if (id === "i16") {
    const current = await f.candidates();
    return {
      outcome: `reject-${(await f.call({ action: "resolution-propose", id: "a1", candidate: current.candidates[0]?.id, expectedRoomRevision: current.revision, testFiles: [".env"] })).status}`,
    };
  }
  assert.equal((await f.propose()).status, 200);
  const plan = (await f.list()).plans[0];
  assert.ok(plan);
  const review = await f.review(plan.id, id === "i10" ? "c" : "a");
  const decide = {
    action: "resolution-decide",
    id: plan.id,
    version: review.version,
    candidate: review.candidate,
    expectedRoomRevision: review.revision,
    decision: "approve",
  };
  if (id === "i10") return { outcome: `reject-${(await f.call(decide, "c")).status}` };
  if (id === "i11") return { outcome: `reject-${(await f.call(decide, "d", true)).status}` };
  if (id === "i12") {
    f.external((room) => {
      const order = room.orders.find((item) => item.id === "b1");
      assert.ok(order);
      order.owner = "c";
    });
    return { outcome: `reject-${(await f.call(decide)).status}` };
  }
  if (id === "i13") {
    await setProvider({ ...provider, impact: "unknown" });
    await setProvider(provider);
    return { outcome: `reject-${(await f.call(decide)).status}` };
  }
  if (id === "i14") {
    const other = await f.review(plan.id, "b");
    const results = await Promise.all([f.call(decide), f.call({ ...decide, candidate: other.candidate }, "b")]);
    const statuses = results.map((r) => r.status).sort();
    if (statuses.join(",") !== "200,409") return { outcome: `statuses:${statuses.join(",")}` };
    const loser = results[0].status === 409 ? "a" : "b";
    assert.equal((await f.vote(plan.id, loser)).status, 200);
    assert.equal((await f.list()).plans[0]?.status, "approved");
    return { outcome: "one-accepted-one-409" };
  }
  if (id === "i15") {
    f.external((room) => {
      const first = room.resolutionPlans?.[0];
      assert.ok(first);
      room.resolutionPlans = Array.from({ length: 20 }, (_, n) => ({
        ...structuredClone(first),
        id: `plan${n}`,
        withdrawn: true,
      }));
    });
    const current = await f.candidates();
    return {
      outcome: `reject-${(await f.call({ action: "resolution-propose", id: "a1", candidate: current.candidates[0]?.id, expectedRoomRevision: current.revision })).status}`,
    };
  }
  throw Error(`Unhandled case ${id}`);
}

test("independent Phase 8 expectations frozen before execution", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "bba132bc6a8640000a8d4054d055b869d1bbd83f261f6886378166c155302724",
  );
  for (const item of packet.cases)
    await t.test(item.id, async () => {
      const result = await observed(item.id);
      assert.equal(result.outcome, item.expected);
      if (item.confidence) {
        assert.ok(result.candidate);
        assert.equal(result.candidate.source.confidence, item.confidence);
        assert.deepEqual([...result.candidate.source.evidence].sort(), [...(item.evidence ?? [])].sort());
        assert.deepEqual(
          result.candidate.source.participants.map((p) => p.memberId).sort(),
          [...(item.owners ?? [])].sort(),
        );
      }
    });
});
