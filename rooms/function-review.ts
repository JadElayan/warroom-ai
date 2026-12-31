import { reviewCandidateId } from "./review-context.ts";
import type { FunctionReference } from "./function-contracts.ts";
import type { PrivateMember, Room } from "./types.ts";

type Call = Extract<FunctionReference, { role: "calls" }>;
type ChangeRef = Extract<FunctionReference, { role: "changes" }>;
type Change = ChangeRef["changes"][number];
type Assessable = Extract<
  Change,
  {
    kind:
      | "parameter-add"
      | "parameter-remove"
      | "parameter-type"
      | "default-change"
      | "rest-change"
      | "return-change"
      | "sync-to-async"
      | "overload-change";
  }
>;
function assessable(c: Change): c is Assessable {
  return c.kind !== "remove" && c.kind !== "rename" && c.kind !== "unknown" && c.kind !== "parameter-reorder";
}
function withoutAssessments(ref: ChangeRef) {
  return {
    ...ref,
    changes: ref.changes.map((c) => {
      if (!assessable(c)) return c;
      const { assessments: _assessments, compatibility: _compatibility, assessmentFor: _assessmentFor, ...change } = c;
      return change;
    }),
  };
}
function sameIdentity(a: Call, b: ChangeRef) {
  return (
    a.identity.resolution === "resolved" &&
    b.identity.resolution === "resolved" &&
    !!a.identity.revision &&
    a.identity.revision === b.identity.revision &&
    a.identity.declaration === b.identity.declaration &&
    a.identity.symbol === b.identity.symbol
  );
}
function proof(order: string, call: Call) {
  if (call.identity.resolution !== "resolved" || !call.identity.revision) throw Error("Unresolved caller.");
  const { language, argumentCount, spread, arguments: args, returnUse, overload, complete } = call;
  return {
    order,
    evidenceFile: call.evidenceFile,
    line: call.site.line,
    column: call.site.column,
    revision: call.identity.revision,
    call: { language, argumentCount, spread, arguments: args, returnUse, overload, complete },
  };
}
export function functionReviewCandidates(room: Room, member: PrivateMember) {
  const candidates: {
    id: string;
    caller: string;
    provider: string;
    call: Call;
    change: unknown;
    providerRef: ChangeRef;
    index: number;
    scopeKey: string;
  }[] = [];
  let work = 0,
    truncated = false;
  outer: for (const provider of room.orders) {
    if (provider.owner !== member.id || provider.done || provider.preview) continue;
    for (const ref of provider.intent?.functionContracts ?? []) {
      if (ref.role !== "changes") continue;
      for (const caller of room.orders) {
        if (caller.id === provider.id || caller.done) continue;
        for (const call of caller.intent?.functionContracts ?? []) {
          if (++work > 20000) {
            truncated = true;
            break outer;
          }
          if (call.role !== "calls" || !sameIdentity(call, ref)) continue;
          for (const [index, change] of ref.changes.entries()) {
            if (!assessable(change)) continue;
            const context = {
              room: room.id,
              member: member.id,
              caller: caller.id,
              provider: provider.id,
              callerRevision: caller.intent?.functionRevision ?? 0,
              providerRevision: provider.intent?.functionRevision ?? 0,
              call,
              providerRef: withoutAssessments(ref),
              index,
              previous: (change.assessments ?? []).filter(
                (entry) =>
                  entry.assessmentFor.order === caller.id &&
                  entry.assessmentFor.evidenceFile === call.evidenceFile &&
                  entry.assessmentFor.line === call.site.line &&
                  entry.assessmentFor.column === call.site.column,
              ),
            };
            const { previous: _previous, ...scope } = context;
            const scopeKey = JSON.stringify(scope);
            const id = reviewCandidateId(member, context);
            if (candidates.length >= 20) {
              truncated = true;
              break outer;
            }
            candidates.push({
              id,
              caller: caller.id,
              provider: provider.id,
              call,
              change: withoutAssessments(ref).changes[index],
              providerRef: ref,
              index,
              scopeKey,
            });
          }
        }
      }
    }
  }
  const counts = new Map<string, number>();
  for (const candidate of candidates) counts.set(candidate.scopeKey, (counts.get(candidate.scopeKey) ?? 0) + 1);
  return {
    candidates: truncated ? [] : candidates.filter((candidate) => counts.get(candidate.scopeKey) === 1),
    truncated,
  };
}
export function visibleFunctionReviewCandidates(room: Room, member: PrivateMember) {
  const result = functionReviewCandidates(room, member);
  return {
    ...result,
    candidates: result.candidates.map(({ providerRef, index: _index, scopeKey: _scopeKey, ...candidate }) => ({
      ...candidate,
      providerIdentity: providerRef.identity,
      providerContext: withoutAssessments(providerRef),
    })),
  };
}
export function recordFunctionAssessment(room: Room, member: PrivateMember, candidateId: unknown, verdict: unknown) {
  if (
    typeof candidateId !== "string" ||
    !/^[a-f0-9]{64}$/.test(candidateId) ||
    (verdict !== "compatible" && verdict !== "incompatible" && verdict !== "unknown")
  )
    throw Error("Invalid assessment.");
  const found = functionReviewCandidates(room, member).candidates.filter((c) => c.id === candidateId);
  if (found.length !== 1) throw Error("Review context is stale or unavailable.");
  const candidate = found[0];
  if (!candidate) throw Error("Review context is stale or unavailable.");
  const change = candidate.providerRef.changes[candidate.index];
  if (!change || !assessable(change)) throw Error("Review context is stale or unavailable.");
  const caller = room.orders.find((order) => order.id === candidate.caller);
  const provider = room.orders.find((order) => order.id === candidate.provider);
  if (!caller || !provider) throw Error("Review context is stale or unavailable.");
  const assessmentFor = {
    ...proof(candidate.caller, candidate.call),
    callerRevision: caller.intent?.functionRevision ?? 0,
    providerRevision: provider.intent?.functionRevision ?? 0,
  };
  const entries = change.assessments ?? [];
  const matches = entries.filter(
    (entry) =>
      entry.assessmentFor.order === assessmentFor.order &&
      entry.assessmentFor.evidenceFile === assessmentFor.evidenceFile &&
      entry.assessmentFor.line === assessmentFor.line &&
      entry.assessmentFor.column === assessmentFor.column,
  );
  if (!matches.length && entries.length >= 10) throw Error("Assessment capacity reached.");
  change.assessments = [
    ...entries.filter((entry) => !matches.includes(entry)),
    { assessmentFor, compatibility: verdict },
  ];
}
