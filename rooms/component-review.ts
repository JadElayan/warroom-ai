import { reviewCandidateId } from "./review-context.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { PrivateMember, Room } from "./types.ts";
type Use = Extract<ComponentReference, { role: "uses" }>;
type Changed = Extract<ComponentReference, { role: "changes" }>;
function sameIdentity(a: Use, b: Changed) {
  return (
    a.identity.resolution === "resolved" &&
    b.identity.resolution === "resolved" &&
    !!a.identity.revision &&
    a.identity.revision === b.identity.revision &&
    a.identity.declaration === b.identity.declaration &&
    a.identity.symbol === b.identity.symbol
  );
}
function withoutAssessments(ref: Changed) {
  return { ...ref, changes: ref.changes.map(({ assessments: _assessments, ...change }) => change) };
}
function proof(order: string, use: Use, callerRevision: number, providerRevision: number) {
  if (use.identity.resolution !== "resolved" || !use.identity.revision) throw Error("Unresolved component.");
  const { language, props, spread, children, ref, complete } = use;
  return {
    order,
    evidenceFile: use.evidenceFile,
    line: use.site.line,
    column: use.site.column,
    revision: use.identity.revision,
    callerRevision,
    providerRevision,
    props: { language, props, spread, children, ref, complete },
  };
}
export function componentReviewCandidates(room: Room, member: PrivateMember) {
  const candidates: {
    id: string;
    caller: string;
    provider: string;
    callerRevision: number;
    providerRevision: number;
    use: Use;
    change: unknown;
    providerRef: Changed;
    index: number;
    scopeKey: string;
  }[] = [];
  let work = 0,
    truncated = false;
  outer: for (const provider of room.orders) {
    if (provider.owner !== member.id || provider.done || provider.preview) continue;
    for (const ref of provider.intent?.componentContracts ?? []) {
      if (ref.role !== "changes") continue;
      for (const caller of room.orders) {
        if (caller.id === provider.id || caller.done) continue;
        for (const use of caller.intent?.componentContracts ?? []) {
          if (++work > 20000) {
            truncated = true;
            break outer;
          }
          if (use.role !== "uses" || !sameIdentity(use, ref)) continue;
          for (const [index, change] of ref.changes.entries()) {
            if (change.kind === "unknown") continue;
            const context = {
              room: room.id,
              member: member.id,
              caller: caller.id,
              provider: provider.id,
              callerRevision: caller.intent?.componentRevision ?? 0,
              providerRevision: provider.intent?.componentRevision ?? 0,
              use,
              providerRef: withoutAssessments(ref),
              index,
              previous: (change.assessments ?? []).filter(
                (entry) =>
                  entry.assessmentFor.order === caller.id &&
                  entry.assessmentFor.evidenceFile === use.evidenceFile &&
                  entry.assessmentFor.line === use.site.line &&
                  entry.assessmentFor.column === use.site.column,
              ),
            };
            const { previous: _previous, use: _use, ...scope } = context;
            if (candidates.length >= 20) {
              truncated = true;
              break outer;
            }
            candidates.push({
              id: reviewCandidateId(member, context),
              caller: caller.id,
              provider: provider.id,
              callerRevision: context.callerRevision,
              providerRevision: context.providerRevision,
              use,
              change: withoutAssessments(ref).changes[index],
              providerRef: ref,
              index,
              scopeKey: JSON.stringify({
                ...scope,
                identity: use.identity,
                evidenceFile: use.evidenceFile,
                site: use.site,
              }),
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
export function visibleComponentReviewCandidates(room: Room, member: PrivateMember) {
  const result = componentReviewCandidates(room, member);
  return {
    ...result,
    candidates: result.candidates.map(({ providerRef, index: _index, scopeKey: _scopeKey, ...candidate }) => ({
      ...candidate,
      providerIdentity: providerRef.identity,
      providerContext: withoutAssessments(providerRef),
    })),
  };
}
export function recordComponentAssessment(room: Room, member: PrivateMember, candidateId: unknown, verdict: unknown) {
  if (
    typeof candidateId !== "string" ||
    !/^[a-f0-9]{64}$/.test(candidateId) ||
    (verdict !== "compatible" && verdict !== "incompatible" && verdict !== "unknown")
  )
    throw Error("Invalid assessment.");
  const found = componentReviewCandidates(room, member).candidates.filter((c) => c.id === candidateId);
  if (found.length !== 1) throw Error("Review context is stale or unavailable.");
  const candidate = found[0];
  if (!candidate) throw Error("Review context is stale or unavailable.");
  const change = candidate.providerRef.changes[candidate.index];
  if (!change || change.kind === "unknown") throw Error("Review context is stale or unavailable.");
  const assessmentFor = proof(candidate.caller, candidate.use, candidate.callerRevision, candidate.providerRevision);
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
