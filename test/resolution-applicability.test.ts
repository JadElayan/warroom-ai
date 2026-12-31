import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act, hash } from "../rooms/model.ts";
import { resolutionOperation } from "../rooms/resolution-plans.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, PrivateMember, Room } from "../rooms/types.ts";
const bytes = readFileSync(new URL("./resolution-applicability-cases.json", import.meta.url));
const labels = z
  .array(z.object({ id: z.string(), expected: z.enum(["candidate", "none", "ambiguous", "missing", "unsupported"]) }))
  .parse(JSON.parse(bytes.toString()) as unknown);
const orderSchema = z.object({
  id: z.string(),
  owner: z.string().nullable(),
  title: z.string(),
  acceptance: z.string(),
  after: z.string(),
  done: z.boolean(),
  artifact: z.string(),
  intent: z.record(z.string(), z.unknown()).optional(),
});
const packet = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        category: z.string(),
        current: z.string(),
        target: z.string().optional(),
        orders: z.array(orderSchema).optional(),
      }),
    ),
  })
  .parse(
    JSON.parse(
      readFileSync(new URL("../evals/recommendation-fresh-packet.json.txt", import.meta.url), "utf8"),
    ) as unknown,
  );
const prior = z
  .object({
    cases: z.array(z.object({ id: z.string(), evidence: z.array(z.string()), participants: z.array(z.string()) })),
  })
  .parse(
    JSON.parse(
      readFileSync(new URL("../evals/recommendation-fresh-labels.json.txt", import.meta.url), "utf8"),
    ) as unknown,
  );
const member = (id: string): PrivateMember => ({
  id,
  name: id,
  synced: null,
  credential: hash(`fixture:${id}`),
  agentKey: null,
});
test("24 frozen applicability and attribution cases", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "e2583bef683a24a7376c23cd5d679e550bf5f8371d5d88c40d9178e93ac961b3",
  );
  const counts = {
    tp: 0,
    fp: 0,
    fn: 0,
    tn: 0,
    ambiguous: 0,
    missing: 0,
    unsupported: 0,
    evidence: 0,
    participants: 0,
    errors: 0,
  };
  for (const label of labels)
    await t.test(label.id, () => {
      const item = packet.cases.find((c) => c.id === label.id),
        gold = prior.cases.find((c) => c.id === label.id);
      assert.ok(item && gold);
      if (label.expected === "unsupported") {
        counts.unsupported++;
        assert.equal(item.category, "semantic");
        return;
      }
      assert.ok(item.orders);
      const owners = [...new Set(item.orders.flatMap((o) => (o.owner ? [o.owner] : [])))];
      const room: Room = {
        id: "room",
        name: "room",
        goal: "",
        deadline: "",
        repo: "",
        invite: "",
        events: [],
        members: owners.map(member),
        orders: item.orders.map(({ intent: _intent, ...order }): Order => order),
      };
      for (const order of item.orders) {
        if (!order.intent || !order.owner) continue;
        const m = room.members.find((x) => x.id === order.owner);
        assert.ok(m);
        act(room, m, { action: "intent", id: order.id, ...order.intent }, 1);
      }
      const caller = room.members.find((m) => m.id === item.current);
      assert.ok(caller);
      const result = resolutionOperation(
        room,
        caller,
        { action: "resolution-candidates", id: item.current },
        1,
        true,
        false,
      );
      const data = z
        .object({
          revision: z.number(),
          candidates: z.array(
            z.object({
              id: z.string(),
              source: z.object({
                evidence: z.array(z.string()),
                participants: z.array(z.object({ orderId: z.string() })),
                sources: z.array(z.object({ kind: z.string(), finding: z.looseObject({}) })),
              }),
            }),
          ),
        })
        .parse(result.data);
      const candidates = data.candidates.filter((c) =>
        c.source.sources.some(
          (s) => s.kind === item.category && (item.category !== "multi-hop" || s.finding.destination === item.target),
        ),
      );
      if (label.expected === "candidate") {
        if (candidates.length) counts.tp++;
        else counts.fn++;
        assert.equal(candidates.length, 1);
        const candidate = candidates[0];
        assert.ok(candidate);
        const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
        counts.evidence += Number(same(candidate.source.evidence, gold.evidence));
        counts.participants += Number(
          same(
            candidate.source.participants.map((p) => p.orderId),
            gold.participants,
          ),
        );
        assert.ok(same(candidate.source.evidence, gold.evidence));
        assert.ok(
          same(
            candidate.source.participants.map((p) => p.orderId),
            gold.participants,
          ),
        );
        const before = structuredClone(room);
        const proposed = resolutionOperation(
          room,
          caller,
          {
            action: "resolution-propose",
            id: item.current,
            candidate: candidate.id,
            expectedRoomRevision: data.revision,
          },
          1,
          true,
          false,
        );
        assert.equal(proposed.changed, true);
        const plan = room.resolutionPlans?.[0];
        assert.ok(plan);
        assert.ok(same(plan.orders, gold.participants));
        assert.ok(same(plan.source.evidence, gold.evidence));
        assert.ok(
          plan.steps.length > 0 && plan.steps.every((step) => step.files.length === 0 && step.condition.length > 0),
        );
        assert.match(plan.verification, /No specific tests are established/);
        assert.match(plan.rollback, /No safe rollback is established/);
        assert.deepEqual(room.orders, before.orders);
        assert.deepEqual([...schedule(room.orders, 2).reservations], [...schedule(before.orders, 2).reservations]);
      } else {
        if (candidates.length) counts.fp++;
        else counts.tn++;
        if (label.expected === "ambiguous") counts.ambiguous++;
        if (label.expected === "missing") counts.missing++;
        assert.equal(candidates.length, 0);
      }
    });
  t.diagnostic(JSON.stringify(counts));
});
