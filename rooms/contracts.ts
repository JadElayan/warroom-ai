import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";
import type { Order } from "./types.ts";
import { databaseIdentifier, databaseIdentity } from "./database-identity.ts";

const safe = (s: string) =>
  scrub(s) === s && !Array.from(s).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const identifier = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const segment = /^(?:[A-Za-z0-9_.~-]+|:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\}|\[[A-Za-z_][A-Za-z0-9_]*\])$/;
// Framework folders such as [id], [...path] and (group) are ordinary path parts.
const pathPart = /^(?:[A-Za-z0-9_.@-]+|\([A-Za-z0-9_-]+\)|\[(?:\.\.\.)?\w+\]|\[\[\.\.\.\w+\]\])$/;
export const evidencePath = z
  .string()
  .min(1)
  .max(100)
  .refine(
    (s) =>
      safe(s) &&
      !s.startsWith("/") &&
      !s.includes(":") &&
      !s.includes("\\") &&
      s.split("/").every((part) => pathPart.test(part) && part !== "." && part !== "..") &&
      !/(^|\/)(?:\.env(?:\.|$)|id_rsa(?:\.|$)|[^/]*(?:credential|secret|password|token)[^/]*|[^/]*\.(?:pem|key|p12|pfx)$)/i.test(
        s,
      ),
  );
export const route = z
  .string()
  .min(1)
  .max(100)
  .refine(
    (s) =>
      safe(s) &&
      !/(?:secret|password|token|credential)/i.test(s) &&
      s.startsWith("/") &&
      (s === "/" ||
        s
          .slice(1)
          .split("/")
          .every((part) => segment.test(part) && part !== "." && part !== "..")),
  );
export const propertyPath = z
  .string()
  .min(1)
  .max(100)
  .refine((s) => safe(s) && s.split(".").every((part) => identifier.test(part)));
export const httpMethod = z.string().regex(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i);
export const revision = z.string().regex(/^[a-f0-9]{7,64}$/);
export const responseStatus = z.number().int().min(100).max(599);
export const serviceIdentity = z
  .string()
  .min(1)
  .max(64)
  .refine((s) => safe(s) && identifier.test(s));
const databaseDependency = z.discriminatedUnion("use", [
  z.strictObject({
    use: z.literal("output"),
    column: databaseIdentifier,
    response: propertyPath,
    relation: z.enum(["direct", "transformed", "unknown"]),
  }),
  z.strictObject({
    use: z.enum(["filter", "join", "unknown"]),
    column: databaseIdentifier,
    relation: z.enum(["direct", "transformed", "unknown"]),
  }),
]);
const databaseLink = z
  .strictObject({
    identity: databaseIdentity,
    operation: z.enum(["select", "unknown"]),
    coverage: z.enum(["complete", "partial", "wildcard"]),
    complete: z.boolean(),
    dependencies: z.array(databaseDependency).max(10),
    queryEvidenceFile: evidencePath,
    mappingEvidenceFile: evidencePath,
  })
  .refine((link) => link.dependencies.length > 0 || (!link.complete && link.coverage !== "complete"));
const contractReference = z
  .strictObject({
    method: httpMethod,
    route,
    service: serviceIdentity.optional(),
    revision: revision.optional(),
    responseStatus: responseStatus.optional(),
    databaseLinks: z.array(databaseLink).max(10).optional(),
    role: z.enum(["consumer", "provider"]),
    impact: z.enum(["breaking", "additive", "unchanged", "unknown"]),
    fields: z.array(propertyPath).max(10),
    fieldsComplete: z.boolean().optional(),
    request: z.array(propertyPath).max(10).optional(),
    evidenceFile: evidencePath,
  })
  .refine((ref) => ref.role !== "consumer" || (ref.impact === "unknown" && !ref.databaseLinks?.length))
  .refine(
    (ref) =>
      !ref.databaseLinks?.length ||
      (ref.method.toUpperCase() !== "HEAD" &&
        (ref.responseStatus === undefined ||
          (ref.responseStatus >= 200 && ![204, 205, 304].includes(ref.responseStatus)))),
  );
export const contractReferences = z.array(contractReference).max(10).optional();
export type ContractReference = z.infer<typeof contractReference>;

function routeKey(route: string) {
  return route
    .split("/")
    .map((part) => (/^(:|\{|\[)/.test(part) ? "{}" : part))
    .join("/");
}
export function pathsOverlap(a: string, b: string) {
  return a === b || a.startsWith(b + ".") || b.startsWith(a + ".");
}
export type ContractAdvisory = {
  order: string;
  method: string;
  route: string;
  service?: string;
  result: "advisory" | "inconclusive";
  impact: ContractReference["impact"];
  evidence: string[];
};
export function routeRelation(a: string, b: string): "same" | "different" | "unknown" {
  const left = a.split("/"),
    right = b.split("/");
  if (left.length !== right.length) return "different";
  let uncertain = false;
  for (let i = 0; i < left.length; i++) {
    const x = left[i] ?? "",
      y = right[i] ?? "";
    if (x === y) continue;
    const style = (v: string) => (v.startsWith(":") ? ":" : v.startsWith("{") ? "{" : v.startsWith("[") ? "[" : "");
    const xs = style(x),
      ys = style(y);
    if (!xs && !ys) return "different";
    if (!xs || !ys || xs !== ys) uncertain = true;
  }
  return uncertain ? "unknown" : "same";
}
export function contractAdvisories(
  orders: Order[],
  current: Order,
): { findings: ContractAdvisory[]; truncated: boolean } {
  if (current.done) return { findings: [], truncated: false };
  const found = new Map<string, ContractAdvisory>();
  let comparisons = 0,
    truncated = false;
  const others = orders.filter((o) => !o.done && o.id !== current.id).sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others) {
    for (const a of current.intent?.contracts ?? [])
      for (const b of other.intent?.contracts ?? []) {
        if (++comparisons > 20000) {
          truncated = true;
          break outer;
        }
        if (a.role === b.role || a.method.toUpperCase() !== b.method.toUpperCase()) continue;
        const route = routeRelation(a.route, b.route);
        if (route === "different") continue;
        const consumer = a.role === "consumer" ? a : b;
        const provider = a.role === "provider" ? a : b;
        if (provider.impact === "unchanged") continue;
        const sameService = Boolean(a.service && b.service && a.service === b.service);
        let result: ContractAdvisory["result"] = "inconclusive";
        if (
          sameService &&
          route === "same" &&
          provider.impact !== "unknown" &&
          consumer.fields.length &&
          provider.fields.length
        ) {
          const overlap = consumer.fields.some((left) => provider.fields.some((right) => pathsOverlap(left, right)));
          if (overlap) result = "advisory";
          else if (provider.fieldsComplete === true && consumer.fieldsComplete === true) continue;
        }
        const entry: ContractAdvisory = {
          order: other.id,
          method: a.method.toUpperCase(),
          route: routeKey(a.route),
          ...(sameService ? { service: a.service } : {}),
          result,
          impact: provider.impact,
          evidence: [a.evidenceFile, b.evidenceFile],
        };
        const key = JSON.stringify([other.id, entry.method, entry.route, a.service ?? null, b.service ?? null]);
        const previous = found.get(key);
        if (!previous || (previous.result === "inconclusive" && result === "advisory")) found.set(key, entry);
      }
  }
  const all = [...found.values()].sort(
    (a, b) =>
      (a.result === b.result ? 0 : a.result === "advisory" ? -1 : 1) ||
      a.order.localeCompare(b.order) ||
      a.route.localeCompare(b.route),
  );
  return { findings: all.slice(0, 20), truncated: truncated || all.length > 20 };
}
