export type Outcome = "tp" | "fp" | "fn" | "tn" | "inconclusive" | "error";

export function score(want: string | null, hit: string | null, inconclusive: boolean, error: boolean): Outcome {
  if (error) return "error";
  if (inconclusive) return "inconclusive";
  if (want && hit === want) return "tp";
  if (want) return "fn";
  if (hit) return "fp";
  return "tn";
}
