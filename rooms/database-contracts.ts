import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";
import { evidencePath } from "./contracts.ts";
import type { Order } from "./types.ts";

const identifier = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/)
  .refine((s) => scrub(s) === s);
const revision = z
  .string()
  .regex(/^[a-f0-9]{7,64}$/)
  .optional();
const identity = z.discriminatedUnion("resolution", [
  z.strictObject({
    resolution: z.literal("resolved"),
    database: identifier,
    schema: identifier,
    table: identifier,
    revision,
  }),
  z.strictObject({
    resolution: z.literal("unresolved"),
    database: identifier.optional(),
    schema: identifier.optional(),
    table: identifier.optional(),
    revision,
  }),
]);
const change = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["drop-table", "unknown"]) }),
  z.strictObject({ kind: z.literal("rename-table"), renamedTo: identifier }),
  z.strictObject({ kind: z.enum(["drop-column", "type-change", "set-not-null", "drop-not-null"]), column: identifier }),
  z.strictObject({ kind: z.literal("rename-column"), column: identifier, renamedTo: identifier }),
  z.strictObject({
    kind: z.literal("add-column"),
    column: identifier,
    nullability: z.enum(["nullable", "not-null", "unknown"]),
    supplied: z.enum(["compatible", "absent", "unknown"]),
  }),
  z.strictObject({
    kind: z.enum(["add-constraint", "drop-constraint", "change-constraint"]),
    column: identifier.optional(),
    constraint: z.enum(["check", "unique", "foreign-key", "primary-key", "unknown"]),
    related: identity.optional(),
  }),
]);
const ref = z.discriminatedUnion("role", [
  z
    .strictObject({
      role: z.literal("uses"),
      identity,
      operation: z.enum(["select", "insert", "update", "delete", "unknown"]),
      columns: z.array(identifier).max(10),
      coverage: z.enum(["complete", "partial", "wildcard"]),
      writes: z
        .array(z.strictObject({ column: identifier, behavior: z.enum(["null", "omits", "nonnull", "unknown"]) }))
        .max(10)
        .optional(),
      evidenceFile: evidencePath,
    })
    .refine((r) => {
      const writes = r.writes ?? [];
      return (
        new Set(writes.map((w) => w.column)).size === writes.length &&
        (!writes.length || r.operation === "insert" || r.operation === "update") &&
        writes.every((w) => w.behavior !== "omits" || !r.columns.includes(w.column))
      );
    }),
  z.strictObject({
    role: z.literal("changes"),
    identity,
    changes: z.array(change).min(1).max(10),
    complete: z.boolean(),
    evidenceFile: evidencePath,
  }),
]);
export const databaseReferences = z.array(ref).max(10).optional();
export type DatabaseReference = z.infer<typeof ref>;
type Use = Extract<DatabaseReference, { role: "uses" }>;
type Change = Extract<DatabaseReference, { role: "changes" }>;
export type DatabaseAdvisory = {
  order: string;
  result: "advisory" | "inconclusive";
  changes: Change["changes"];
  evidence: string[];
};
function relation(
  a: DatabaseReference["identity"],
  b: DatabaseReference["identity"],
  renamed?: string,
): "same" | "different" | "unknown" {
  if (a.resolution !== "resolved" || b.resolution !== "resolved") return "unknown";
  if ((a.revision || b.revision) && a.revision !== b.revision) return "unknown";
  if (a.database !== b.database) return "unknown";
  if (a.schema !== b.schema) return "different";
  if (a.table === b.table || a.table === renamed) return "same";
  return "different";
}
function impact(use: Use, changed: Change): "advisory" | "inconclusive" | "none" {
  let uncertain = !changed.complete || use.operation === "unknown";
  for (const c of changed.changes) {
    if (c.kind === "drop-table" || c.kind === "rename-table") return "advisory";
    if (
      c.kind === "unknown" ||
      c.kind === "add-constraint" ||
      c.kind === "drop-constraint" ||
      c.kind === "change-constraint"
    ) {
      uncertain = true;
      continue;
    }
    if (!("column" in c) || !c.column) {
      uncertain = true;
      continue;
    }
    const used = (column: string) =>
      use.columns.includes(column) ||
      Boolean(use.writes?.some((w) => w.column === column && (w.behavior === "null" || w.behavior === "nonnull")));
    const overlap = used(c.column) || (c.kind === "rename-column" && used(c.renamedTo));
    if (
      use.writes?.some(
        (w) =>
          w.behavior === "unknown" &&
          (w.column === c.column || (c.kind === "rename-column" && w.column === c.renamedTo)),
      )
    )
      uncertain = true;
    if (c.kind === "set-not-null") {
      const write = use.writes?.find((w) => w.column === c.column)?.behavior;
      if ((use.operation === "insert" || use.operation === "update") && write === "null") return "advisory";
      uncertain = true;
      continue;
    }
    if (c.kind === "drop-not-null") {
      uncertain = true;
      continue;
    }
    if (c.kind === "add-column") {
      if (overlap) return "advisory";
      if (use.operation === "insert" && c.nullability === "not-null") {
        const write = use.writes?.find((w) => w.column === c.column)?.behavior;
        if (write === "omits" && c.supplied === "absent") return "advisory";
        if (write !== "omits" || c.supplied !== "compatible") uncertain = true;
      } else if (c.nullability === "unknown" || (use.operation !== "select" && use.operation !== "insert"))
        uncertain = true;
    } else if (overlap) return "advisory";
    if (use.coverage !== "complete" || use.columns.length === 0) uncertain = true;
  }
  return uncertain ? "inconclusive" : "none";
}
export function databaseAdvisories(
  orders: Order[],
  current: Order,
): { findings: DatabaseAdvisory[]; truncated: boolean } {
  if (current.done) return { findings: [], truncated: false };
  const found = new Map<string, DatabaseAdvisory>();
  let comparisons = 0,
    truncated = false;
  const others = orders.filter((o) => !o.done && o.id !== current.id).sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others)
    for (const a of current.intent?.databaseContracts ?? [])
      for (const b of other.intent?.databaseContracts ?? []) {
        if (++comparisons > 20000) {
          truncated = true;
          break outer;
        }
        if (a.role === b.role) continue;
        const use = a.role === "uses" ? a : b,
          changed = a.role === "changes" ? a : b;
        if (use.role !== "uses" || changed.role !== "changes") continue;
        let match = relation(use.identity, changed.identity);
        if (
          match === "different" &&
          changed.changes.some(
            (c) => c.kind === "rename-table" && relation(use.identity, changed.identity, c.renamedTo) === "same",
          )
        )
          match = "same";
        if (match === "different") {
          const related = changed.changes.flatMap((c) =>
            "related" in c && c.related ? [relation(use.identity, c.related)] : [],
          );
          if (!related.some((r) => r !== "different")) continue;
          match = "unknown";
        }
        const result = match === "unknown" ? "inconclusive" : impact(use, changed);
        if (result === "none") continue;
        const entry: DatabaseAdvisory = {
          order: other.id,
          result,
          changes: changed.changes,
          evidence: [a.evidenceFile, b.evidenceFile],
        };
        const key = JSON.stringify([other.id, a.identity, b.identity, changed.changes]);
        const prior = found.get(key);
        if (!prior || (prior.result === "inconclusive" && result === "advisory")) found.set(key, entry);
      }
  const results = [...found.values()].sort(
    (a, b) => (a.result === b.result ? 0 : a.result === "advisory" ? -1 : 1) || a.order.localeCompare(b.order),
  );
  return { findings: results.slice(0, 20), truncated: truncated || results.length > 20 };
}
