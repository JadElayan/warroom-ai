import type { DatabaseReference } from "../rooms/database-contracts.ts";
export type Completeness = "correct" | "false-complete" | "unnecessary-incomplete" | "missing";
export function databaseCompleteness(expected: DatabaseReference, actual: DatabaseReference | undefined): Completeness {
  if (!actual || actual.role !== expected.role) return "missing";
  if (expected.role === "uses" && actual.role === "uses") {
    if (
      actual.coverage === "complete" &&
      (expected.coverage !== "complete" || expected.columns.some((c) => !actual.columns.includes(c)))
    )
      return "false-complete";
    if (actual.coverage !== "complete" && expected.coverage === "complete") return "unnecessary-incomplete";
    return "correct";
  }
  if (expected.role === "changes" && actual.role === "changes") {
    const key = (c: (typeof expected.changes)[number]) =>
      JSON.stringify([c.kind, "column" in c ? c.column : null, "renamedTo" in c ? c.renamedTo : null]);
    if (
      actual.complete &&
      (!expected.complete || expected.changes.some((c) => !actual.changes.some((a) => key(a) === key(c))))
    )
      return "false-complete";
    if (!actual.complete && expected.complete) return "unnecessary-incomplete";
  }
  return "correct";
}

export function selectDatabaseReference(
  expected: DatabaseReference,
  refs: DatabaseReference[],
  taken: Set<number>,
): { index: number; exact: boolean } {
  const exact = refs.findIndex(
    (ref, i) =>
      !taken.has(i) && ref.role === expected.role && JSON.stringify(ref.identity) === JSON.stringify(expected.identity),
  );
  if (exact >= 0) return { index: exact, exact: true };
  return { index: refs.findIndex((ref, i) => !taken.has(i) && ref.role === expected.role), exact: false };
}

export function databaseWrites(actual: Extract<DatabaseReference, { role: "uses" }> | undefined) {
  return actual ? (actual.writes ?? []) : null;
}
