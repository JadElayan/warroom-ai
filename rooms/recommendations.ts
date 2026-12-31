import type { contractAdvisories } from "./contracts.ts";
import type { typeAdvisories } from "./type-contracts.ts";
import type { databaseAdvisories } from "./database-contracts.ts";
import { functionAdvisories } from "./function-contracts.ts";
import type { componentAdvisories } from "./component-contracts.ts";
import type { crossContractAdvisories } from "./cross-contracts.ts";
import type { Order } from "./types.ts";
import { componentReviews, functionReviews, type ScopedReview } from "./recommendation-reviews.ts";

type Findings<T> = { findings: T[]; truncated: boolean };
type Checks = {
  contracts: ReturnType<typeof contractAdvisories>;
  types: ReturnType<typeof typeAdvisories>;
  databases: ReturnType<typeof databaseAdvisories>;
  functions: ReturnType<typeof functionAdvisories>;
  components: ReturnType<typeof componentAdvisories>;
  crossContracts: ReturnType<typeof crossContractAdvisories>;
};
type Finding =
  | Checks["contracts"]["findings"][number]
  | Checks["types"]["findings"][number]
  | Checks["databases"]["findings"][number]
  | Checks["functions"]["findings"][number]
  | Checks["components"]["findings"][number]
  | Checks["crossContracts"]["findings"][number]
  | Checks["crossContracts"]["propagationFindings"][number];
type Source = {
  kind: "api" | "type" | "database" | "function" | "component" | "cross-contract" | "multi-hop";
  finding: Finding;
};
type Option = {
  kind: "coordinate-updates" | "preserve-compatibility" | "consider-adapter" | "investigate";
  precondition: string;
  verification: string;
};
type ResolutionRecommendation = {
  confidence: "potential-dependency" | "insufficient-evidence";
  sources: Source[];
  participants: { orderId: string; memberId?: string; role: "unknown" }[];
  evidence: string[];
  reviews?: ScopedReview[];
  options: Option[];
};

/** Derived from this preflight snapshot only. Never changes plans or scheduling. */
export function resolutionRecommendations(orders: Order[], current: Order, checks: Checks) {
  const recommendations: ResolutionRecommendation[] = [];
  const seen = new Set<string>();
  let truncated = false;
  const limit = 20;
  const legacyCompatible =
    Boolean(current.intent?.functionContracts?.length) &&
    orders.some(
      (order) =>
        !order.done &&
        order.intent?.functionContracts?.some(
          (ref) =>
            ref.role === "changes" &&
            ref.changes.some((change) => {
              const legacy =
                "assessmentFor" in change &&
                "compatibility" in change &&
                change.compatibility === "compatible" &&
                change.assessmentFor &&
                change.assessmentFor.callerRevision === undefined;
              const entries =
                "assessments" in change &&
                change.assessments?.some(
                  (entry) => entry.compatibility === "compatible" && entry.assessmentFor.callerRevision === undefined,
                );
              return Boolean(legacy || entries);
            }),
        ),
    );
  const shadow = legacyCompatible
    ? functionAdvisories(orders, current, { ignoreLegacy: true })
    : { findings: [], truncated: false };
  const functionKey = (finding: Checks["functions"]["findings"][number]) =>
    JSON.stringify([
      finding.order,
      finding.identity,
      finding.site,
      finding.evidence,
      finding.changes.map((change) => {
        const {
          assessments: _assessments,
          assessmentFor: _assessmentFor,
          compatibility: _compatibility,
          ...rest
        } = change as typeof change & { assessments?: unknown; assessmentFor?: unknown; compatibility?: unknown };
        return rest;
      }),
    ]);
  const primaryFunctions = new Map<string, number>();
  for (const finding of checks.functions.findings) {
    const key = functionKey(finding);
    primaryFunctions.set(key, (primaryFunctions.get(key) ?? 0) + 1);
  }
  const add = (kind: Source["kind"], finding: Finding) => {
    const key = JSON.stringify([kind, finding]);
    if (seen.has(key)) return;
    seen.add(key);
    if (recommendations.length >= limit) {
      truncated = true;
      return;
    }
    const reviews =
      kind === "function"
        ? functionReviews(orders, current, finding as Checks["functions"]["findings"][number])
        : kind === "component"
          ? componentReviews(orders, current, finding as Checks["components"]["findings"][number])
          : [];
    const hasReview =
      (kind === "function" || kind === "component") &&
      "changes" in finding &&
      finding.changes.some(
        (change) =>
          ("assessments" in change && Boolean(change.assessments?.length)) ||
          ("assessmentFor" in change && Boolean(change.assessmentFor)),
      );
    const isCertain =
      finding.result === "advisory" &&
      (!hasReview ||
        (reviews.length > 0 &&
          reviews.every((review) => review.freshness === "plan-bound" && review.verdict !== "unknown")));
    const orderIds =
      "chain" in finding ? [current.id, ...finding.chain.map((step) => step.order)] : [current.id, finding.order];
    const participants = [...new Set(orderIds)].map((orderId) => {
      const owner = orders.find((o) => o.id === orderId)?.owner;
      return { orderId, ...(owner ? { memberId: owner } : {}), role: "unknown" as const };
    });
    const evidence = "chain" in finding ? finding.chain.flatMap((step) => step.evidence) : finding.evidence;
    const options: Option[] = isCertain
      ? [
          {
            kind: "coordinate-updates",
            precondition: "Confirm the reported change and affected use in the cited evidence.",
            verification: "Check compatibility for each affected use before release.",
          },
        ]
      : [
          {
            kind: "investigate",
            precondition: "The reported relationship or its impact is incomplete or uncertain.",
            verification: "Trace the cited evidence and establish the affected contract and behavior.",
          },
        ];
    if (
      isCertain &&
      kind !== "function" &&
      "changes" in finding &&
      finding.changes.some(
        (c) => c.kind === "rename" || c.kind === "remove" || c.kind === "drop-column" || c.kind === "rename-column",
      )
    )
      options.push({
        kind: "preserve-compatibility",
        precondition: "Only if retaining the old behavior is feasible and semantically equivalent.",
        verification: "Verify the compatibility path and its removal plan with affected consumers.",
      });
    if (isCertain && kind === "function")
      options.push({
        kind: "consider-adapter",
        precondition: "Only if an adapter can preserve the specific caller's required behavior.",
        verification: "Check the adapter against the exact caller and revised function contract.",
      });
    const visibleFinding =
      (kind === "function" || kind === "component") && "changes" in finding
        ? {
            ...finding,
            changes: finding.changes.map((change) => {
              if (!("assessments" in change) && !("assessmentFor" in change) && !("compatibility" in change))
                return change;
              const {
                assessments: _assessments,
                assessmentFor: _assessmentFor,
                compatibility: _compatibility,
                ...visible
              } = change as typeof change & { assessments?: unknown; assessmentFor?: unknown; compatibility?: unknown };
              return visible;
            }),
          }
        : finding;
    recommendations.push({
      confidence: isCertain ? "potential-dependency" : "insufficient-evidence",
      sources: [{ kind, finding: visibleFinding as Finding }],
      participants,
      evidence: [...new Set(evidence)],
      ...(reviews.length ? { reviews } : {}),
      options,
    });
  };
  const addFindings = <T extends Finding>(kind: Source["kind"], result: Findings<T>) => {
    for (const finding of result.findings) add(kind, finding);
  };
  addFindings("api", checks.contracts);
  addFindings("type", checks.types);
  addFindings("database", checks.databases);
  addFindings("function", checks.functions);
  addFindings("function", {
    findings: shadow.findings
      .filter((finding) => {
        const key = functionKey(finding);
        const remaining = primaryFunctions.get(key) ?? 0;
        if (!remaining) return true;
        primaryFunctions.set(key, remaining - 1);
        return false;
      })
      .map((finding) => ({ ...finding, result: "inconclusive" as const })),
    truncated: shadow.truncated,
  });
  addFindings("component", checks.components);
  addFindings("cross-contract", checks.crossContracts);
  for (const finding of checks.crossContracts.propagationFindings) add("multi-hop", finding);
  return {
    recommendations,
    truncated,
    sourceTruncated:
      checks.contracts.truncated ||
      checks.types.truncated ||
      checks.databases.truncated ||
      checks.functions.truncated ||
      shadow.truncated ||
      checks.components.truncated ||
      checks.crossContracts.truncated,
  };
}
