import { isDeepStrictEqual } from "node:util";

export type ReviewCandidate = {
  id: string;
  caller: string;
  provider: string;
  use: { site: { line: number; column: number } };
};
export type ReviewVerdict = "compatible" | "incompatible" | "unknown";

export function selectReviewCandidates<T extends ReviewCandidate>(
  result: { candidates: T[]; truncated: boolean },
  caller: string,
  provider: string,
  site: { line: number; column: number },
): T[] {
  if (result.truncated) throw Error("Review candidates truncated");
  const candidates = result.candidates.filter(
    (candidate) =>
      candidate.caller === caller && candidate.provider === provider && isDeepStrictEqual(candidate.use.site, site),
  );
  if (!candidates.length || new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length)
    throw Error("Review candidates missing or ambiguous");
  return candidates;
}

export function combineReviewVerdicts(verdicts: ReviewVerdict[]): ReviewVerdict {
  if (!verdicts.length) throw Error("No review verdicts");
  if (verdicts.includes("incompatible")) return "incompatible";
  if (verdicts.includes("unknown")) return "unknown";
  return "compatible";
}
