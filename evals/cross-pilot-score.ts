import * as z from "zod/v4";
export type PilotScoreRow = {
  expectedLink: boolean;
  predictedLink: boolean | null;
  expectedOutcome: "inconclusive" | "none";
  outcome: "inconclusive" | "none" | null;
  scopeCorrect?: boolean | null;
  expectedEvidence?: "linked" | "nonmatch" | "missing";
  predictedEvidence?: "linked" | "nonmatch" | "missing" | "unsupported" | null;
};
export function scoreCrossPilot(rows: PilotScoreRow[]) {
  const result = {
    cases: rows.length,
    linkTP: 0,
    linkFP: 0,
    linkFN: 0,
    linkTN: 0,
    linkUnavailable: 0,
    expectedLinks: 0,
    nonmatchUnproven: 0,
    missingEvidenceExpected: 0,
    missingEvidenceCorrect: 0,
    evidenceErrors: 0,
    outcomeCorrect: 0,
    strictOutcomeCorrect: 0,
    scopeErrors: 0,
    outcomeFP: 0,
    outcomeFN: 0,
    outcomeUnavailable: 0,
  };
  for (const row of rows) {
    if (row.expectedLink) result.expectedLinks++;
    if (row.expectedEvidence === "missing") {
      result.missingEvidenceExpected++;
      if (row.predictedEvidence === "missing") result.missingEvidenceCorrect++;
      if (row.predictedLink === null) result.linkUnavailable++;
      else if (row.predictedLink) result.linkFP++;
    } else if (row.predictedLink === null) result.linkUnavailable++;
    else if (row.expectedEvidence === "nonmatch" && row.predictedEvidence !== "nonmatch" && !row.predictedLink)
      result.nonmatchUnproven++;
    else if (row.expectedLink && row.predictedLink) result.linkTP++;
    else if (row.expectedLink) result.linkFN++;
    else if (row.predictedLink) result.linkFP++;
    else result.linkTN++;
    if (row.expectedEvidence !== undefined && row.predictedEvidence !== row.expectedEvidence) result.evidenceErrors++;
    if (row.scopeCorrect === false) result.scopeErrors++;
    if (
      row.scopeCorrect === true &&
      row.predictedLink === row.expectedLink &&
      (row.expectedEvidence === undefined || row.predictedEvidence === row.expectedEvidence) &&
      row.outcome !== null &&
      row.outcome === row.expectedOutcome
    )
      result.strictOutcomeCorrect++;
    if (row.outcome === null) result.outcomeUnavailable++;
    else if (row.outcome === row.expectedOutcome) result.outcomeCorrect++;
    else if (row.outcome === "inconclusive") result.outcomeFP++;
    else result.outcomeFN++;
  }
  return result;
}

export type ScopeTarget = {
  role: "uses" | "changes";
  evidenceFile: string;
  declaration: string;
  symbol: string;
  revision: string;
  mode?: string;
  properties?: string[];
  optional?: boolean;
};
export function scoreReferenceScope(refs: unknown[], targets: ScopeTarget[]) {
  const remaining = [...refs];
  let matched = 0,
    optionalMatched = 0;
  const ordered = [...targets].sort((a, b) => Number(!!a.optional) - Number(!!b.optional));
  for (const target of ordered) {
    const index = remaining.findIndex((value) => {
      if (typeof value !== "object" || value === null || !("identity" in value)) return false;
      const ref = value as {
        role?: unknown;
        evidenceFile?: unknown;
        identity?: unknown;
        mode?: unknown;
        properties?: unknown;
      };
      if (typeof ref.identity !== "object" || ref.identity === null) return false;
      const identity = ref.identity as {
        resolution?: unknown;
        declaration?: unknown;
        symbol?: unknown;
        revision?: unknown;
      };
      return (
        ref.role === target.role &&
        ref.evidenceFile === target.evidenceFile &&
        identity.resolution === "resolved" &&
        identity.declaration === target.declaration &&
        identity.symbol === target.symbol &&
        identity.revision === target.revision &&
        (target.mode === undefined || ref.mode === target.mode) &&
        (target.properties === undefined ||
          (Array.isArray(ref.properties) &&
            ref.properties.every((property: unknown) => typeof property === "string") &&
            JSON.stringify(ref.properties.slice().sort()) === JSON.stringify([...target.properties].sort())))
      );
    });
    if (index >= 0) {
      remaining.splice(index, 1);
      if (target.optional) optionalMatched++;
      else matched++;
    }
  }
  return {
    matched,
    optionalMatched,
    extra: remaining.length,
    missing: targets.filter((target) => !target.optional).length - matched,
  };
}

const identitySchema = z.object({
  resolution: z.enum(["resolved", "unresolved"]),
  declaration: z.string().optional(),
  symbol: z.string().optional(),
  revision: z.string().optional(),
});
export function classifyRelationshipEvidence(
  use: unknown,
  change: unknown,
  expectedProps?: { declaration: string; symbol: string } | null,
): "linked" | "nonmatch" | "missing" | "unsupported" {
  const left = z
    .object({
      identity: identitySchema,
      propsType: identitySchema.optional(),
      equivalentTypeUse: z.boolean().optional(),
    })
    .safeParse(use);
  const right = z.object({ identity: identitySchema }).safeParse(change);
  if (!left.success || !right.success) return "missing";
  const component = left.data.identity,
    props = left.data.propsType,
    type = right.data.identity;
  if (
    !left.data.equivalentTypeUse ||
    component.resolution !== "resolved" ||
    !component.revision ||
    !props ||
    props.resolution !== "resolved" ||
    !props.revision ||
    !props.declaration ||
    !props.symbol ||
    type.resolution !== "resolved" ||
    !type.revision ||
    !type.declaration ||
    !type.symbol ||
    component.revision !== props.revision ||
    type.revision !== props.revision
  )
    return "missing";
  if (expectedProps && (props.declaration !== expectedProps.declaration || props.symbol !== expectedProps.symbol))
    return "unsupported";
  return props.declaration === type.declaration && props.symbol === type.symbol ? "linked" : "nonmatch";
}
