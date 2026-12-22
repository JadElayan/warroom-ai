import * as z from "zod/v4";
export type SelectionCandidate = {
  id: string;
  tag: string;
  site: { line: number; column: number };
  enclosing?: string;
  occurrence: number;
};
export const selectionSchema = z.strictObject({
  choices: z.array(z.strictObject({ index: z.number().int().min(0), candidate: z.string() })).max(10),
  abstained: z.boolean(),
});
export function validateSelections(
  paths: string[],
  discoveries: { path: string; candidates: SelectionCandidate[] }[],
  answer: unknown,
): SelectionCandidate[] {
  const parsed = selectionSchema.safeParse(answer);
  if (!parsed.success || parsed.data.abstained || parsed.data.choices.length !== paths.length)
    throw Error("Selection unavailable");
  const result = paths.map((path, index) => {
    const choices = parsed.data.choices.filter((item) => item.index === index);
    if (choices.length !== 1 || !choices[0]) throw Error("Ambiguous selection");
    const candidate = discoveries
      .find((entry) => entry.path === path)
      ?.candidates.find((entry) => entry.id === choices[0]?.candidate);
    if (!candidate) throw Error("Invalid candidate");
    return candidate;
  });
  if (new Set(result.map((entry) => entry.id)).size !== result.length) throw Error("Duplicate selection");
  return result;
}
