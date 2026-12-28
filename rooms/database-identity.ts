import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";

export const databaseIdentifier = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/)
  .refine((s) => scrub(s) === s);
const revision = z
  .string()
  .regex(/^[a-f0-9]{7,64}$/)
  .optional();
export const databaseIdentity = z.discriminatedUnion("resolution", [
  z.strictObject({
    resolution: z.literal("resolved"),
    database: databaseIdentifier,
    schema: databaseIdentifier,
    table: databaseIdentifier,
    revision,
  }),
  z.strictObject({
    resolution: z.literal("unresolved"),
    database: databaseIdentifier.optional(),
    schema: databaseIdentifier.optional(),
    table: databaseIdentifier.optional(),
    revision,
  }),
]);
