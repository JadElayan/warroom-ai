import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { componentReferences } from "../rooms/component-contracts.ts";
import { visibleComponentReviewCandidates } from "../rooms/component-review.ts";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
const schema = z.object({
  cases: z.array(
    z.object({
      id: z.string(),
      consumerExpected: z.array(z.unknown()),
      providerExpected: z.array(z.unknown()),
      verdict: z.enum(["compatible", "incompatible", "unknown"]).nullable(),
      outcome: z.enum(["advisory", "inconclusive", "none"]),
    }),
  ),
});
const dataset = schema.parse(
  JSON.parse(readFileSync(new URL("../evals/jsx-scope-development.json", import.meta.url), "utf8")) as unknown,
);
const removals = schema.parse(
  JSON.parse(readFileSync(new URL("../evals/jsx-removal-development.json", import.meta.url), "utf8")) as unknown,
);
const finalHeldout = schema.parse(
  JSON.parse(readFileSync(new URL("../evals/jsx-final-heldout.json", import.meta.url), "utf8")) as unknown,
);
const providerScope = schema.parse(
  JSON.parse(readFileSync(new URL("../evals/jsx-provider-scope-pilot.json", import.meta.url), "utf8")) as unknown,
);
const caller = { id: "caller", name: "Caller", synced: null, credential: "c", agentKey: null },
  provider = { ...caller, id: "provider", credential: "p" };
function order(id: string, owner: string): Order {
  return { id, owner, title: id, acceptance: "", after: "", done: false, artifact: "" };
}
for (const [name, data, count] of [
  ["scope", dataset, 8],
  ["removal", removals, 5],
  ["final held-out", finalHeldout, 24],
  ["provider scope", providerScope, 5],
] as const)
  test(`${name} development labels are fixed and expected findings are reproducible`, () => {
    assert.equal(data.cases.length, count);
    assert.equal(new Set(data.cases.map((x) => x.id)).size, count);
    for (const item of data.cases) {
      const uses = componentReferences
          .unwrap()
          .parse(JSON.parse(JSON.stringify(item.consumerExpected).replaceAll("$REV", "abcdef1")) as unknown),
        changes = componentReferences
          .unwrap()
          .parse(JSON.parse(JSON.stringify(item.providerExpected).replaceAll("$REV", "abcdef1")) as unknown);
      const room: Room = {
        id: "fixture",
        name: "",
        goal: "",
        deadline: "",
        repo: "",
        invite: "",
        members: [caller, provider],
        events: [],
        orders: [order("caller", caller.id), order("provider", provider.id)],
      };
      if (uses.length) act(room, caller, { action: "intent", id: "caller", componentContracts: uses }, 1);
      if (changes.length) act(room, provider, { action: "intent", id: "provider", componentContracts: changes }, 1);
      if (!uses.length) {
        assert.equal(preflight(room, provider.id, "provider", 2).componentAdvisories.length, 0, item.id);
        continue;
      }
      const candidate = visibleComponentReviewCandidates(room, provider).candidates.find((c) => c.caller === "caller");
      assert.ok(candidate, item.id);
      assert.ok(item.verdict);
      act(room, provider, { action: "component-assess", candidate: candidate.id, verdict: item.verdict }, 2);
      assert.equal(
        preflight(room, caller.id, "caller", 3).componentAdvisories[0]?.result ?? "none",
        item.outcome,
        item.id,
      );
    }
  });
