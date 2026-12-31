import { functionAssessmentScoped, type FunctionAdvisory, type FunctionReference } from "./function-contracts.ts";
import { componentAssessmentScoped, type ComponentAdvisory, type ComponentReference } from "./component-contracts.ts";
import type { Order } from "./types.ts";

type Verdict = "compatible" | "incompatible" | "unknown";
export type ScopedReview = {
  caller: string;
  provider: string;
  evidenceFile: string;
  site: { line: number; column: number };
  revision: string;
  changeIndex: number;
  verdict: Verdict;
  freshness: "snapshot-only" | "plan-bound" | "stale";
};
const same = (
  a: { resolution: string; declaration?: string; symbol?: string; revision?: string },
  b: { resolution: string; declaration?: string; symbol?: string; revision?: string },
) =>
  a.resolution === "resolved" &&
  b.resolution === "resolved" &&
  !!a.revision &&
  a.revision === b.revision &&
  a.declaration === b.declaration &&
  a.symbol === b.symbol;
const verdict = (values: Verdict[]): Verdict | undefined => {
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0] : distinct.length > 1 ? "unknown" : undefined;
};
const semantics = (changes: { kind: string }[]) =>
  JSON.stringify(
    changes.map((change) => {
      const {
        assessments: _assessments,
        assessmentFor: _assessmentFor,
        compatibility: _compatibility,
        ...rest
      } = change as typeof change & { assessments?: unknown; assessmentFor?: unknown; compatibility?: unknown };
      return rest;
    }),
  );

export function functionReviews(orders: Order[], current: Order, finding: FunctionAdvisory): ScopedReview[] {
  const other = orders.find((o) => o.id === finding.order);
  if (!other) return [];
  const pairs: {
    caller: Order;
    provider: Order;
    call: Extract<FunctionReference, { role: "calls" }>;
    changed: Extract<FunctionReference, { role: "changes" }>;
  }[] = [];
  for (const [caller, provider] of [
    [current, other],
    [other, current],
  ] as const)
    for (const call of caller.intent?.functionContracts ?? []) {
      if (
        call.role !== "calls" ||
        !same(call.identity, finding.identity) ||
        !finding.evidence.includes(call.evidenceFile) ||
        call.site.line !== finding.site.line ||
        call.site.column !== finding.site.column
      )
        continue;
      for (const changed of provider.intent?.functionContracts ?? [])
        if (
          changed.role === "changes" &&
          semantics(changed.changes) === semantics(finding.changes) &&
          finding.evidence.includes(changed.evidenceFile) &&
          same(call.identity, changed.identity)
        )
          pairs.push({ caller, provider, call, changed });
    }
  if (pairs.length !== 1) return [];
  const pair = pairs[0];
  if (!pair || pair.call.identity.resolution !== "resolved" || !pair.call.identity.revision) return [];
  const revision = pair.call.identity.revision;
  return pair.changed.changes.flatMap((change, changeIndex) => {
    if (!("assessmentFor" in change) && !("assessments" in change)) return [];
    const entries =
      "assessments" in change
        ? (change.assessments ?? []).filter((entry) =>
            functionAssessmentScoped(pair.call, pair.changed, entry.assessmentFor, pair.caller.id),
          )
        : [];
    const legacy =
      "assessmentFor" in change &&
      "compatibility" in change &&
      change.compatibility &&
      functionAssessmentScoped(pair.call, pair.changed, change.assessmentFor, pair.caller.id)
        ? change.compatibility
        : undefined;
    const proofs = entries.length
      ? entries.map((entry) => ({ proof: entry.assessmentFor, verdict: entry.compatibility }))
      : legacy && "assessmentFor" in change && change.assessmentFor
        ? [{ proof: change.assessmentFor, verdict: legacy }]
        : [];
    const freshness = proofs.some(({ proof }) => proof.callerRevision === undefined)
      ? "snapshot-only"
      : proofs.some(
            ({ proof }) =>
              proof.callerRevision !== (pair.caller.intent?.functionRevision ?? 0) ||
              proof.providerRevision !== (pair.provider.intent?.functionRevision ?? 0),
          )
        ? "stale"
        : "plan-bound";
    const result = proofs.length
      ? freshness === "plan-bound"
        ? verdict(proofs.map((item) => item.verdict))
        : "unknown"
      : undefined;
    return result
      ? [
          {
            caller: pair.caller.id,
            provider: pair.provider.id,
            evidenceFile: pair.call.evidenceFile,
            site: pair.call.site,
            revision,
            changeIndex,
            verdict: result,
            freshness,
          },
        ]
      : [];
  });
}

export function componentReviews(orders: Order[], current: Order, finding: ComponentAdvisory): ScopedReview[] {
  const other = orders.find((o) => o.id === finding.order);
  if (!other) return [];
  const pairs: {
    caller: Order;
    provider: Order;
    use: Extract<ComponentReference, { role: "uses" }>;
    changed: Extract<ComponentReference, { role: "changes" }>;
  }[] = [];
  for (const [caller, provider] of [
    [current, other],
    [other, current],
  ] as const)
    for (const use of caller.intent?.componentContracts ?? []) {
      if (
        use.role !== "uses" ||
        !finding.evidence.includes(use.evidenceFile) ||
        use.site.line !== finding.site.line ||
        use.site.column !== finding.site.column
      )
        continue;
      for (const changed of provider.intent?.componentContracts ?? [])
        if (
          changed.role === "changes" &&
          semantics(changed.changes) === semantics(finding.changes) &&
          finding.evidence.includes(changed.evidenceFile) &&
          same(use.identity, changed.identity)
        )
          pairs.push({ caller, provider, use, changed });
    }
  if (pairs.length !== 1) return [];
  const pair = pairs[0];
  if (!pair || pair.use.identity.resolution !== "resolved" || !pair.use.identity.revision) return [];
  const revision = pair.use.identity.revision;
  return pair.changed.changes.flatMap((change, changeIndex) => {
    const entries = (change.assessments ?? [])
      .filter((entry) =>
        componentAssessmentScoped(
          pair.use,
          pair.changed,
          entry.assessmentFor,
          pair.caller.id,
          pair.caller.intent?.componentRevision ?? 0,
          pair.provider.intent?.componentRevision ?? 0,
        ),
      )
      .map((entry) => entry.compatibility);
    const result = verdict(entries);
    return result
      ? [
          {
            caller: pair.caller.id,
            provider: pair.provider.id,
            evidenceFile: pair.use.evidenceFile,
            site: pair.use.site,
            revision,
            changeIndex,
            verdict: result,
            freshness: "plan-bound" as const,
          },
        ]
      : [];
  });
}
