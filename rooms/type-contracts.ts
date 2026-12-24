import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";
import {
  evidencePath,
  propertyPath,
  pathsOverlap,
  httpMethod,
  route,
  serviceIdentity,
  revision,
  responseStatus,
} from "./contracts.ts";
import type { Order } from "./types.ts";

const symbol = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/)
  .refine((s) => scrub(s) === s);
const identity = z.discriminatedUnion("resolution", [
  z.strictObject({
    resolution: z.literal("resolved"),
    declaration: evidencePath,
    symbol,
    revision: z
      .string()
      .regex(/^[a-f0-9]{7,64}$/)
      .optional(),
  }),
  z.strictObject({ resolution: z.literal("unresolved"), symbol: symbol.optional() }),
]);
const change = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unknown"), property: propertyPath.optional() }),
  z.strictObject({ kind: z.literal("rename"), property: propertyPath, renamedTo: propertyPath }),
  z.strictObject({
    kind: z.enum(["remove", "type-change", "optional-to-required", "add-required", "add-optional"]),
    property: propertyPath,
  }),
]);
const responseLink = z
  .strictObject({
    method: httpMethod,
    route,
    service: serviceIdentity,
    responseStatus,
    revision,
    mappings: z
      .array(
        z.strictObject({
          response: propertyPath,
          property: propertyPath,
          relation: z.enum(["direct", "transformed", "unknown"]),
        }),
      )
      .min(1)
      .max(10),
    complete: z.boolean(),
    evidenceFile: evidencePath,
  })
  .refine(
    (link) =>
      link.method.toUpperCase() !== "HEAD" &&
      link.responseStatus >= 200 &&
      ![204, 205, 304].includes(link.responseStatus),
  );
const ref = z.discriminatedUnion("role", [
  z.strictObject({
    role: z.literal("uses"),
    identity,
    mode: z.enum(["read", "construct", "type-level", "unknown"]),
    properties: z.array(propertyPath).max(10),
    responseLinks: z.array(responseLink).max(10).optional(),
    complete: z.boolean(),
    evidenceFile: evidencePath,
  }),
  z.strictObject({
    role: z.literal("changes"),
    identity,
    changes: z.array(change).min(1).max(10),
    complete: z.boolean(),
    evidenceFile: evidencePath,
  }),
]);
export const typeReferences = z.array(ref).max(10).optional();
export type TypeReference = z.infer<typeof ref>;
type Use = Extract<TypeReference, { role: "uses" }>;
type Change = Extract<TypeReference, { role: "changes" }>;
export type TypeAdvisory = {
  order: string;
  symbol?: string;
  declaration?: string;
  result: "advisory" | "inconclusive";
  changes: Change["changes"];
  evidence: string[];
};
function identityRelation(
  a: TypeReference["identity"],
  b: TypeReference["identity"],
): "same" | "different" | "unknown" {
  if (a.resolution === "resolved" && b.resolution === "resolved") {
    if (a.revision !== b.revision && (a.revision || b.revision)) return "unknown";
    if (a.symbol !== b.symbol || a.declaration !== b.declaration) return "different";
    return "same";
  }
  return "unknown";
}
function impact(use: Use, changed: Change): "advisory" | "inconclusive" | "none" {
  if (use.mode === "type-level" || use.mode === "unknown") return "inconclusive";
  let uncertain = !changed.complete;
  for (const c of changed.changes) {
    if (c.kind === "unknown") {
      uncertain = true;
      continue;
    }
    if (c.kind === "add-required" || c.kind === "optional-to-required") {
      if (use.mode === "construct") return "advisory";
      uncertain = true;
      continue;
    }
    if (c.kind === "add-optional") {
      if (use.properties.some((p) => pathsOverlap(p, c.property))) return "advisory";
      if (!use.complete || !use.properties.length) uncertain = true;
      continue;
    }
    if (
      use.properties.some((p) => pathsOverlap(p, c.property) || (c.kind === "rename" && pathsOverlap(p, c.renamedTo)))
    )
      return "advisory";
    if (!use.complete || !use.properties.length) uncertain = true;
  }
  return uncertain ? "inconclusive" : "none";
}
export function typeAdvisories(orders: Order[], current: Order): { findings: TypeAdvisory[]; truncated: boolean } {
  if (current.done) return { findings: [], truncated: false };
  const found = new Map<string, TypeAdvisory>();
  let comparisons = 0,
    truncated = false;
  const others = orders.filter((o) => !o.done && o.id !== current.id).sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others)
    for (const a of current.intent?.typeContracts ?? [])
      for (const b of other.intent?.typeContracts ?? []) {
        if (++comparisons > 20000) {
          truncated = true;
          break outer;
        }
        if (a.role === b.role) continue;
        const relation = identityRelation(a.identity, b.identity);
        if (relation === "different") continue;
        const use = a.role === "uses" ? a : b;
        const changed = a.role === "changes" ? a : b;
        if (use.role !== "uses" || changed.role !== "changes") continue;
        const result = relation === "unknown" ? "inconclusive" : impact(use, changed);
        if (result === "none") continue;
        const id = a.identity;
        const entry: TypeAdvisory = {
          order: other.id,
          ...(id.symbol ? { symbol: id.symbol } : {}),
          ...(id.resolution === "resolved" ? { declaration: id.declaration } : {}),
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
