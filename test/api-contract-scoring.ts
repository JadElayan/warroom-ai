export type Outcome = "advisory" | "none" | "inconclusive" | "missing" | "error";
export type Counts = {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  inconclusive: number;
  missing: number;
  errors: number;
  mismatches: number;
};
export function scorePairs(expected: Map<string, Outcome>, actual: Map<string, Outcome>): Counts {
  const counts: Counts = { tp: 0, fp: 0, fn: 0, tn: 0, inconclusive: 0, missing: 0, errors: 0, mismatches: 0 };
  for (const id of new Set([...expected.keys(), ...actual.keys()])) {
    const want = expected.get(id) ?? "none",
      got = actual.get(id) ?? "none";
    if (want !== got) counts.mismatches++;
    if (got === "error") counts.errors++;
    else if (got === "missing") counts.missing++;
    else if (got === "inconclusive") counts.inconclusive++;
    else if (want === "advisory" && got === "advisory") counts.tp++;
    else if (want === "advisory") counts.fn++;
    else if (got === "advisory") counts.fp++;
    else counts.tn++;
  }
  return counts;
}
