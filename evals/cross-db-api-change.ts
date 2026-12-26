import * as z from "zod/v4";
import type { DatabaseReference } from "../rooms/database-contracts.ts";

export const expectedDatabaseChange = z.object({
  kind: z.string(),
  column: z.string().optional(),
  renamedTo: z.string().optional(),
  constraint: z.enum(["check", "unique", "foreign-key", "primary-key", "unknown"]).optional(),
  nullability: z.enum(["nullable", "not-null", "unknown"]).optional(),
  supplied: z.enum(["compatible", "absent", "unknown"]).optional(),
  related: z
    .object({
      resolution: z.enum(["resolved", "unresolved"]),
      database: z.string().optional(),
      schema: z.string().optional(),
      table: z.string().optional(),
      revision: z.string().optional(),
    })
    .optional(),
});
export function matchesDatabaseChange(
  actual: Extract<DatabaseReference, { role: "changes" }>["changes"][number],
  expected: z.infer<typeof expectedDatabaseChange>,
) {
  const value = z.record(z.string(), z.unknown()).parse(actual);
  for (const [key, required] of Object.entries(expected)) {
    if (key === "related") {
      const related = z.record(z.string(), z.unknown()).safeParse(value.related);
      if (!related.success || !Object.entries(required).every(([k, v]) => related.data[k] === v)) return false;
    } else if (value[key] !== required) return false;
  }
  return true;
}
