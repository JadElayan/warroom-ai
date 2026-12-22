import * as z from "zod/v4";
import { evidencePath } from "./contracts.ts";
import { scrub } from "../src/privacy.ts";

const name = z
  .string()
  .regex(/^[A-Za-z_$][\w$]{0,63}$/)
  .refine(
    (s) => !/(password|secret|credential|token|api_?key|^__|^prototype$|^constructor$)/i.test(s) && scrub(s) === s,
  );
const file = evidencePath.refine(
  (s) =>
    /\.tsx$/.test(s) &&
    !s
      .split("/")
      .some((p) => p.startsWith(".") || ["node_modules", "vendor", "dist", "build", "coverage", "out"].includes(p)),
);
const kind = z.enum(["string", "boolean", "number", "unknown"]);
const prop = z.strictObject({ name, kind });
const common = { evidenceFile: file, symbol: name };
export const reactObservation = z
  .discriminatedUnion("role", [
    z.strictObject({
      ...common,
      role: z.literal("exports"),
      open: z.boolean(),
      props: z.array(prop.extend({ optional: z.boolean() })).max(12),
    }),
    z.strictObject({
      ...common,
      role: z.literal("uses"),
      declaration: file,
      line: z.number().int().positive().max(100000),
      column: z.number().int().positive().max(100000),
      props: z.array(prop).max(12),
    }),
  ])
  .refine((r) => new Set(r.props.map((p) => p.name)).size === r.props.length);
export type ReactObservation = z.infer<typeof reactObservation>;

// Compare projected or saved shapes only. These hints cannot reserve files,
// supersede an assessed intent or turn an unknown value into a type failure.
export function reactHints(reads: ReactObservation[] | undefined, writes: ReactObservation[] | undefined) {
  const notes: string[] = [];
  if (!reads?.length || !writes?.length) return notes;
  for (const use of reads) {
    if (use.role !== "uses") continue;
    for (const component of writes) {
      if (component.role !== "exports" || component.symbol !== use.symbol || component.evidenceFile !== use.declaration)
        continue;
      const problems: string[] = [];
      for (const expected of component.props) {
        const actual = use.props.find((p) => p.name === expected.name);
        if (!actual && !expected.optional) problems.push("missing required " + expected.name);
        if (actual && actual.kind !== "unknown" && expected.kind !== "unknown" && actual.kind !== expected.kind)
          problems.push(expected.name + " expects " + expected.kind + ", received " + actual.kind);
      }
      if (!component.open)
        for (const given of use.props)
          if (!component.props.some((p) => p.name === given.name) && given.name !== "ref")
            problems.push(given.name + " is not declared");
      if (problems.length)
        notes.push(
          "React · " +
            use.symbol +
            " · " +
            use.evidenceFile +
            ":" +
            String(use.line) +
            ":" +
            String(use.column) +
            " → " +
            component.evidenceFile +
            " · " +
            problems.slice(0, 4).join(", ") +
            ".",
        );
      if (notes.length === 3) return notes;
    }
  }
  return notes;
}
