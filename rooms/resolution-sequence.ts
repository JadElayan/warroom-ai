import * as z from "zod/v4";

export const resolutionSequence = z
  .array(z.enum(["review-evidence", "coordinate-owners", "review-verification", "review-rollback"]))
  .min(1)
  .max(4)
  .refine((steps) => new Set(steps).size === steps.length);
