import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { componentReferences } from "../rooms/component-contracts.ts";
import { visibleComponentReviewCandidates } from "../rooms/component-review.ts";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
const raw = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        negative: z.boolean(),
        consumerExpected: z.array(z.unknown()),
        providerExpected: z.array(z.unknown()),
        verdict: z.enum(["compatible", "incompatible", "unknown"]).nullable(),
        outcome: z.enum(["advisory", "inconclusive", "none"]),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("../evals/jsx-heldout-fresh.json", import.meta.url), "utf8")) as unknown);
const c = { id: "caller", name: "C", synced: null, credential: "c", agentKey: null },
  p = { ...c, id: "provider", credential: "p" };
function order(id: string, owner: string): Order {
  return { id, owner, title: id, acceptance: "", after: "", done: false, artifact: "" };
}
test("fresh JSX held-out labels are fixed, distinct, valid and exercise each expected matcher outcome", () => {
  assert.equal(raw.cases.length, 24);
  assert.equal(new Set(raw.cases.map((x) => x.id)).size, 24);
  for (const item of raw.cases) {
    if (item.negative) {
      assert.deepEqual(item.consumerExpected, []);
      assert.deepEqual(item.providerExpected, []);
      assert.equal(item.outcome, "none");
      continue;
    }
    const uses = componentReferences
        .unwrap()
        .parse(JSON.parse(JSON.stringify(item.consumerExpected).replaceAll("$REV", "abcdef1")) as unknown),
      providers = componentReferences
        .unwrap()
        .parse(JSON.parse(JSON.stringify(item.providerExpected).replaceAll("$REV", "abcdef1")) as unknown);
    const room: Room = {
      id: "test",
      name: "",
      goal: "",
      deadline: "",
      repo: "",
      invite: "",
      members: [c, p],
      events: [],
      orders: [order("caller", c.id), order("provider", p.id)],
    };
    act(room, c, { action: "intent", id: "caller", componentContracts: uses }, 1);
    act(room, p, { action: "intent", id: "provider", componentContracts: providers }, 1);
    const candidate = visibleComponentReviewCandidates(room, p).candidates.find((x) => x.caller === "caller");
    assert.ok(candidate, item.id);
    assert.ok(item.verdict);
    act(room, p, { action: "component-assess", candidate: candidate.id, verdict: item.verdict }, 2);
    assert.equal(preflight(room, c.id, "caller", 3).componentAdvisories[0]?.result ?? "none", item.outcome, item.id);
  }
});
