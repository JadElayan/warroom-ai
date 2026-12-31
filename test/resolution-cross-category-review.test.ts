import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act, hash } from "../rooms/model.ts";
import { resolutionOperation } from "../rooms/resolution-plans.ts";
import type { Order, PrivateMember, Room } from "../rooms/types.ts";

const bytes = readFileSync(new URL("./resolution-cross-category-review.json", import.meta.url));
const order = z.object({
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
        expected: z.enum(["candidate", "no-candidate"]),
        evidence: z.array(z.string()).optional(),
        participants: z.array(z.string()).optional(),
        orders: z.array(order),
      }),
    ),
  })
  .parse(JSON.parse(bytes.toString()) as unknown);
const results = z.object({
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
});
const member = (id: string): PrivateMember => ({
  id,
  name: id,
  synced: null,
  credential: hash(`review:${id}`),
  agentKey: null,
});

test("independently reviewed cross-category applicability expectations", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "84126d8cb461fc59a8dc5aff8fef83cbcf0b2f83db93e796846d24faab4a4830",
  );
  const counts = { tp: 0, fp: 0, tn: 0, fn: 0, evidence: 0, participants: 0, errors: 0 };
  for (const item of packet.cases)
    await t.test(item.id, () => {
      const owners = [...new Set(item.orders.flatMap((o) => (o.owner ? [o.owner] : [])))];
      const room: Room = {
        id: "independent-review",
        name: "review",
        goal: "",
        deadline: "",
        repo: "",
        invite: "",
        events: [],
        members: owners.map(member),
        orders: item.orders.map(({ intent: _intent, ...base }): Order => base),
      };
      for (const planned of item.orders) {
        if (!planned.intent || !planned.owner) continue;
        const owner = room.members.find((m) => m.id === planned.owner);
        assert.ok(owner);
        act(room, owner, { action: "intent", id: planned.id, ...planned.intent }, 1);
      }
      const caller = room.members.find((m) => m.id === item.current);
      assert.ok(caller);
      const response = results.parse(
        resolutionOperation(room, caller, { action: "resolution-candidates", id: item.current }, 1, true, false).data,
      );
      const found = response.candidates.filter((candidate) =>
        candidate.source.sources.some(
          (source) =>
            source.kind === item.category &&
            (item.category !== "multi-hop" || source.finding.destination === item.target),
        ),
      );
      if (item.expected === "candidate") {
        if (found.length === 1) counts.tp++;
        else counts.fn++;
        assert.equal(found.length, 1);
        const candidate = found[0];
        assert.ok(candidate);
        const evidence =
          JSON.stringify([...candidate.source.evidence].sort()) === JSON.stringify([...(item.evidence ?? [])].sort());
        const participants =
          JSON.stringify(candidate.source.participants.map((p) => p.orderId).sort()) ===
          JSON.stringify([...(item.participants ?? [])].sort());
        counts.evidence += Number(evidence);
        counts.participants += Number(participants);
        assert.ok(evidence);
        assert.ok(participants);
        const before = structuredClone(room.orders);
        assert.equal(
          resolutionOperation(
            room,
            caller,
            {
              action: "resolution-propose",
              id: item.current,
              candidate: candidate.id,
              expectedRoomRevision: response.revision,
            },
            1,
            true,
            false,
          ).changed,
          true,
        );
        assert.deepEqual(room.orders, before);
      } else {
        if (found.length) counts.fp++;
        else counts.tn++;
        assert.equal(found.length, 0);
      }
    });
  t.diagnostic(JSON.stringify(counts));
});
