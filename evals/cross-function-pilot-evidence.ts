export function expectedEvidenceOutcome(
  finding: "none" | "inconclusive",
  missingExpected: boolean,
  evidence: { missing: number; nonmatch: number },
) {
  if (finding !== "none") return true;
  return missingExpected ? evidence.missing > 0 : evidence.nonmatch > 0;
}
