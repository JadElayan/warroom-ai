import type { FunctionReference } from "../rooms/function-contracts.ts";
type Changes = Extract<FunctionReference, { role: "changes" }>;
export function functionAssessments(ref: Changes | undefined) {
  return ref ? ref.changes.map((c) => ("assessmentFor" in c ? (c.assessmentFor ?? null) : null)) : null;
}
export function functionSnapshots(ref: Changes | undefined) {
  return ref ? ref.changes.map((c) => ("assessmentFor" in c ? (c.assessmentFor?.call ?? null) : null)) : null;
}
export function functionCompatibility(ref: Changes | undefined) {
  return ref
    ? ref.changes.map((c) =>
        "compatibility" in c ? (c.compatibility ?? null) : "semanticMapping" in c ? c.semanticMapping : null,
      )
    : null;
}
