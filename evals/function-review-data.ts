import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { functionReferences } from "../rooms/function-contracts.ts";
import {
  functionReviewCandidates,
  recordFunctionAssessment,
  visibleFunctionReviewCandidates,
} from "../rooms/function-review.ts";
import { functionAdvisories } from "../rooms/function-contracts.ts";
import type { PrivateMember, Room, Order } from "../rooms/types.ts";

const reviewCase = z.object({
  id: z.string(),
  request: z.string(),
  files: z.array(z.object({ path: z.string(), content: z.string() })),
  call: functionReferences.unwrap().element,
  provider: functionReferences.unwrap().element,
  second: functionReferences.unwrap().element.optional(),
  verdict: z.enum(["compatible", "incompatible", "unknown"]),
  outcome: z.enum(["advisory", "inconclusive", "none"]),
});
export type ReviewCase = z.infer<typeof reviewCase>;
export function reviewDataset(name: "cases" | "pilot") {
  return z
    .object({ cases: z.array(reviewCase) })
    .parse(JSON.parse(readFileSync(new URL(`./function-review-${name}.json`, import.meta.url), "utf8")) as unknown)
    .cases;
}
const member: PrivateMember = {
  id: "provider-owner",
  name: "Provider",
  synced: null,
  credential: "synthetic-fixture-key",
  agentKey: null,
};
function order(id: string, owner: string, ref: NonNullable<Order["intent"]>["functionContracts"]): Order {
  return {
    id,
    title: id,
    owner,
    after: "",
    acceptance: "",
    done: false,
    artifact: "",
    intent: {
      files: [],
      topics: [],
      needs: [],
      provides: [],
      functionContracts: ref,
      functionRevision: 1,
      until: 1,
      priority: {},
    },
  };
}
export function reviewFixture(item: ReviewCase) {
  const caller = order("caller", "caller-owner", [item.call]),
    provider = order("provider", member.id, [item.provider]);
  const orders = [caller, provider];
  if (item.second) orders.push(order("other", "other-owner", [item.second]));
  const room: Room = {
    id: "synthetic",
    name: "",
    goal: "",
    deadline: "",
    repo: "",
    invite: "",
    members: [member],
    orders,
    events: [],
  };
  const visible = visibleFunctionReviewCandidates(room, member).candidates.find((c) => c.caller === "caller");
  if (!visible || functionReviewCandidates(room, member).candidates.filter((c) => c.caller === "caller").length !== 1)
    throw Error("Expected one review candidate.");
  return { room, caller, member, candidate: visible };
}
export const reviewOutput = z.strictObject({
  candidate: z.string(),
  verdict: z.enum(["compatible", "incompatible", "unknown"]),
});
export function reviewPrompt(item: ReviewCase, candidate: ReturnType<typeof reviewFixture>["candidate"]) {
  return JSON.stringify({
    request: item.request,
    repositorySnapshot: item.files,
    reviewCandidate: candidate,
    task: "Assess only this caller and planned change. If evidence does not establish compatibility or incompatibility, return unknown. Return only the exact candidate ID and verdict.",
    outputSchema: z.toJSONSchema(reviewOutput, { target: "draft-7" }),
  });
}
export function reviewOutcome(item: ReviewCase, result: unknown) {
  const { room, caller, member, candidate } = reviewFixture(item);
  const parsed = reviewOutput.safeParse(result);
  if (!parsed.success || parsed.data.candidate !== candidate.id)
    return { bound: false, verdict: null, outcome: "unavailable" } as const;
  recordFunctionAssessment(room, member, parsed.data.candidate, parsed.data.verdict);
  const findings = functionAdvisories(room.orders, caller);
  const outcome = findings.truncated ? "unavailable" : (findings.findings[0]?.result ?? "none");
  return { bound: true, verdict: parsed.data.verdict, outcome };
}
export function reviewScore(item: ReviewCase, result: unknown) {
  const parsed = reviewOutput.safeParse(result);
  const outcome = reviewOutcome(item, result);
  return {
    ...outcome,
    schemaValid: parsed.success,
    semanticCorrect: parsed.success && parsed.data.verdict === item.verdict,
    outcomeCorrect: outcome.outcome === item.outcome,
  };
}
