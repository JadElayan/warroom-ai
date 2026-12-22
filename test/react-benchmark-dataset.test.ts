import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { componentReferences } from "../rooms/component-contracts.ts";
import { visibleComponentReviewCandidates } from "../rooms/component-review.ts";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
const reference = componentReferences.unwrap().element;
const data = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        scenario: z.string(),
        split: z.enum(["dev", "heldout"]),
        role: z.enum(["consumer", "provider", "negative"]),
        expected: componentReferences.unwrap(),
        call: reference.optional(),
        call2: reference.optional(),
        provider: reference.optional(),
        verdict: z.enum(["compatible", "incompatible", "unknown"]).optional(),
        outcome: z.enum(["advisory", "inconclusive", "none"]).optional(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("../evals/react-cases.json", import.meta.url), "utf8")) as unknown);
const member = { id: "provider", name: "Provider", synced: null, credential: "fixture", agentKey: null },
  caller = { ...member, id: "caller", credential: "caller" };
function order(id: string, owner: string): Order {
  return { id, owner, title: id, acceptance: "", after: "", done: false, artifact: "" };
}
test("React evaluation labels and review outcomes are established for distinct splits", () => {
  assert.equal(data.cases.length, 26);
  assert.equal(new Set(data.cases.map((item) => item.id)).size, 26);
  for (const split of ["dev", "heldout"]) assert.equal(data.cases.filter((item) => item.split === split).length, 13);
  for (const item of data.cases.filter((entry) => entry.role === "provider")) {
    assert.ok(item.call && item.provider && item.verdict && item.outcome && item.call.role === "uses", item.id);
    const site = item.call.site;
    const room: Room = {
      id: "fixture",
      name: "",
      goal: "",
      deadline: "",
      repo: "",
      invite: "",
      members: [caller, member],
      events: [],
      orders: [order("caller", caller.id), order("provider", member.id)],
    };
    act(
      room,
      caller,
      { action: "intent", id: "caller", componentContracts: [item.call, ...(item.call2 ? [item.call2] : [])] },
      1,
    );
    act(room, member, { action: "intent", id: "provider", componentContracts: [item.provider] }, 1);
    const candidate = visibleComponentReviewCandidates(room, member).candidates.find(
      (c) => c.caller === "caller" && c.use.site.line === site.line && c.use.site.column === site.column,
    );
    assert.ok(candidate, item.id);
    act(room, member, { action: "component-assess", candidate: candidate.id, verdict: item.verdict }, 2);
    const actual =
      preflight(room, caller.id, "caller", 3).componentAdvisories.find(
        (f) => f.site.line === candidate.use.site.line && f.site.column === candidate.use.site.column,
      )?.result ?? "none";
    assert.equal(actual, item.outcome, item.id);
  }
});
