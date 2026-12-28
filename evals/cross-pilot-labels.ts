import { readFileSync } from "node:fs";
import * as z from "zod/v4";
const schema = z.object({
  dataset: z.string(),
  cases: z.record(
    z.string(),
    z.array(
      z.object({
        role: z.enum(["uses", "changes"]),
        evidenceFile: z.string(),
        declaration: z.string(),
        symbol: z.string(),
        revision: z.string(),
        mode: z.string().optional(),
        properties: z.array(z.string()).optional(),
        optional: z.boolean().optional(),
      }),
    ),
  ),
});
export function providerComponentScope(dataset: string, id: string) {
  if (dataset === "cross-heldout-draft.json" || dataset === "cross-heldout-frozen.json") {
    const data = z
      .object({
        cases: z.array(
          z.object({ id: z.string(), expectedProviderComponentScope: schema.shape.cases.valueType.optional() }),
        ),
      })
      .parse(JSON.parse(readFileSync(new URL(`./${dataset}`, import.meta.url), "utf8")) as unknown);
    return data.cases.find((item) => item.id === id)?.expectedProviderComponentScope ?? [];
  }
  if (dataset !== "cross-scope-development.json") return [];
  const labels = schema.parse(
    JSON.parse(
      readFileSync(new URL("./cross-scope-development-component-labels.json", import.meta.url), "utf8"),
    ) as unknown,
  );
  if (labels.dataset !== dataset) throw Error("Component scope labels do not match dataset");
  return labels.cases[id] ?? [];
}
