import { evidencePath } from "../rooms/contracts.ts";

export type EvidenceClaim = { role: "provider" | "consumer" | "mapping"; path: string };
export function validateSnapshotEvidence(files: { path: string }[], claims: EvidenceClaim[]) {
  if (files.length > 100 || claims.length > 200) throw Error("Evidence snapshot exceeds its bounds");
  const counts = new Map<string, number>();
  for (const file of files) counts.set(file.path, (counts.get(file.path) ?? 0) + 1);
  return claims.map((claim) => ({
    ...claim,
    result: !evidencePath.safeParse(claim.path).success
      ? ("invalid" as const)
      : counts.get(claim.path) === 1
        ? ("present" as const)
        : counts.has(claim.path)
          ? ("ambiguous" as const)
          : ("missing" as const),
  }));
}

export function assessReviewedEvidence(
  claims: EvidenceClaim[],
  reviewedPaths: Record<EvidenceClaim["role"], string[]>,
) {
  return claims.map((claim) => ({ ...claim, supported: reviewedPaths[claim.role].includes(claim.path) }));
}
