import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { visibleComponentReviewCandidates } from "../rooms/component-review.ts";
import { componentReferences } from "../rooms/component-contracts.ts";
import type { Order, Room } from "../rooms/types.ts";

const argv = process.argv.slice(2);
if (!argv.length) throw Error("Provide original result JSONL files");
const stored = z.looseObject({
  id: z.string(),
  providerExtraction: z.object({ raw: z.object({ references: z.array(z.unknown()) }) }).optional(),
  consumerExtraction: z.object({ raw: z.object({ references: z.array(z.unknown()) }) }).optional(),
  providerSelectedCandidates: z
    .array(z.object({ site: z.object({ line: z.number(), column: z.number() }) }))
    .optional(),
  consumerSelectedCandidates: z
    .array(z.object({ site: z.object({ line: z.number(), column: z.number() }) }))
    .optional(),
  reviewCandidate: z
    .looseObject({ id: z.string(), use: z.unknown(), providerContext: z.unknown(), change: z.unknown() })
    .optional(),
  review: z
    .object({ raw: z.object({ candidate: z.string(), verdict: z.enum(["compatible", "incompatible", "unknown"]) }) })
    .optional(),
  outcome: z.string().optional(),
});
const caller = { id: "caller", name: "Caller", synced: null, credential: "caller", agentKey: null };
const provider = { ...caller, id: "provider", credential: "provider" };
function order(id: string): Order {
  return { id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" };
}
function withSites(refs: unknown[], selected: { site: { line: number; column: number } }[] | undefined) {
  let index = 0;
  const value = refs.map((ref) => {
    const obj = z.looseObject({ role: z.string() }).parse(ref);
    if (obj.role !== "uses") return obj;
    const match = selected?.[index++];
    if (!match) throw Error("Missing selected site");
    return { ...obj, site: match.site };
  });
  if (index !== (selected?.length ?? 0)) throw Error("Unexpected selected site");
  return componentReferences.unwrap().parse(value);
}
const output = [];
for (const path of argv) {
  for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean)) {
    const row = stored.parse(JSON.parse(line) as unknown);
    try {
      if (!row.providerExtraction || !row.consumerExtraction) throw Error("Missing extraction");
      const uses = withSites(row.consumerExtraction.raw.references, row.consumerSelectedCandidates);
      const changes = withSites(row.providerExtraction.raw.references, row.providerSelectedCandidates);
      if (!uses.length && !changes.length) {
        output.push({ id: row.id, status: "negative", matchesOriginal: row.outcome === "none" });
        continue;
      }
      const room: Room = {
        id: "replay",
        name: "",
        goal: "",
        deadline: "",
        repo: "",
        invite: "",
        members: [caller, provider],
        events: [],
        orders: [order(caller.id), order(provider.id)],
      };
      if (uses.length) act(room, caller, { action: "intent", id: caller.id, componentContracts: uses }, 1);
      if (changes.length) act(room, provider, { action: "intent", id: provider.id, componentContracts: changes }, 1);
      const available = visibleComponentReviewCandidates(room, provider);
      if (!row.review || !row.reviewCandidate) {
        output.push({
          id: row.id,
          status: "missing-original-review",
          candidateCount: available.candidates.length,
          originalOutcome: row.outcome,
        });
        continue;
      }
      if (row.review.raw.candidate !== row.reviewCandidate.id) throw Error("Original review binding mismatch");
      const candidates = available.candidates.filter(
        (v) =>
          isDeepStrictEqual(v.use, row.reviewCandidate?.use) &&
          isDeepStrictEqual(v.providerContext, row.reviewCandidate?.providerContext) &&
          isDeepStrictEqual(v.change, row.reviewCandidate?.change),
      );
      if (candidates.length !== 1 || !candidates[0]) throw Error("Recorded semantic context unavailable or ambiguous");
      act(
        room,
        provider,
        { action: "component-assess", candidate: candidates[0].id, verdict: row.review.raw.verdict },
        2,
      );
      const outcome = preflight(room, caller.id, caller.id, 3).componentAdvisories[0]?.result ?? "none";
      output.push({
        id: row.id,
        status: "replayed",
        candidateCount: available.candidates.length,
        verdict: row.review.raw.verdict,
        outcome,
        originalOutcome: row.outcome,
        matchesOriginal: outcome === row.outcome,
      });
    } catch (error) {
      output.push({ id: row.id, status: "unreplayable", reason: String(error) });
    }
  }
}
console.log(JSON.stringify(output, null, 2));
