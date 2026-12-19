import type { TypeReference } from "../rooms/type-contracts.ts";

export type CompletenessScore = "correct" | "false-complete" | "unnecessary-incomplete" | "missing";
export function completenessScore(expected: TypeReference, actual: TypeReference | undefined): CompletenessScore {
  if (!actual || actual.role !== expected.role || JSON.stringify(actual.identity) !== JSON.stringify(expected.identity))
    return "missing";
  if (actual.complete && !expected.complete) return "false-complete";
  if (!actual.complete && expected.complete) return "unnecessary-incomplete";
  if (actual.complete && expected.complete && actual.role === "uses" && expected.role === "uses") {
    if (expected.properties.some((property) => !actual.properties.includes(property))) return "false-complete";
  }
  if (actual.complete && expected.complete && actual.role === "changes" && expected.role === "changes") {
    if (
      expected.changes.some((change) => !actual.changes.some((item) => JSON.stringify(item) === JSON.stringify(change)))
    )
      return "false-complete";
  }
  return "correct";
}
