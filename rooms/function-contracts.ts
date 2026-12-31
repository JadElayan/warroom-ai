import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";
import { evidencePath, propertyPath, httpMethod, route, serviceIdentity, responseStatus } from "./contracts.ts";
import type { Order } from "./types.ts";
const symbol = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/)
  .refine((s) => scrub(s) === s);
const revision = z.string().regex(/^[a-f0-9]{7,64}$/);
const location = { line: z.number().int().min(1).max(1000000), column: z.number().int().min(1).max(1000000) };
export const functionIdentity = z.discriminatedUnion("resolution", [
  z.strictObject({
    resolution: z.literal("resolved"),
    declaration: evidencePath,
    symbol,
    revision: revision.optional(),
  }),
  z.strictObject({ resolution: z.literal("unresolved"), symbol: symbol.optional() }),
]);
const overload = z.discriminatedUnion("resolution", [
  z.strictObject({ resolution: z.literal("single") }),
  z.strictObject({ resolution: z.literal("unknown") }),
  z.strictObject({ resolution: z.literal("resolved"), ...location }),
]);
const position = z.number().int().min(0).max(31);
const argument = z.strictObject({
  position,
  state: z.enum(["present", "omitted", "undefined", "unknown"]),
  typeClass: z.enum(["string", "number", "boolean", "unknown"]).optional(),
});
const callFacts = z.strictObject({
  language: z.enum(["typescript", "javascript", "unknown"]),
  argumentCount: z.number().int().min(0).max(32).optional(),
  spread: z.enum(["none", "known", "unknown"]),
  arguments: z.array(argument).max(10),
  returnUse: z.enum(["sync-value", "awaited", "ignored", "unknown"]),
  overload,
  complete: z.boolean(),
});
const assessment = z
  .strictObject({
    order: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/)
      .refine((s) => scrub(s) === s),
    evidenceFile: evidencePath,
    ...location,
    revision,
    callerRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    providerRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    call: callFacts.optional(),
  })
  .refine((value) => (value.callerRevision === undefined) === (value.providerRevision === undefined));
const compatibility = z.enum(["incompatible", "compatible", "unknown"]).optional();
const assessments = z
  .array(
    z.strictObject({ assessmentFor: assessment, compatibility: z.enum(["incompatible", "compatible", "unknown"]) }),
  )
  .max(10);
const common = { compatibility, assessmentFor: assessment.optional(), assessments: assessments.optional() };
const change = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("remove") }),
  z.strictObject({ kind: z.literal("unknown") }),
  z.strictObject({ kind: z.literal("rename"), renamedTo: symbol }),
  z.strictObject({
    kind: z.literal("parameter-add"),
    position,
    requirement: z.enum(["required", "optional", "defaulted", "unknown"]),
    ...common,
  }),
  z.strictObject({
    kind: z.literal("parameter-remove"),
    position,
    maxArguments: z.number().int().min(0).max(32).optional(),
    ...common,
  }),
  z.strictObject({
    kind: z.literal("parameter-reorder"),
    position,
    positionTo: position,
    semanticMapping: z.enum(["changed", "unknown"]),
    assessmentFor: assessment.optional(),
  }),
  z.strictObject({ kind: z.enum(["parameter-type", "default-change", "rest-change"]), position, ...common }),
  z.strictObject({ kind: z.enum(["return-change", "sync-to-async", "overload-change"]), ...common }),
]);
const returnLink = z
  .strictObject({
    method: httpMethod,
    route,
    service: serviceIdentity,
    responseStatus,
    revision,
    mappings: z
      .array(
        z.strictObject({
          returnPath: propertyPath.optional(),
          response: propertyPath,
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
  z
    .strictObject({
      role: z.literal("calls"),
      identity: functionIdentity,
      returnLinks: z.array(returnLink).max(10).optional(),
      site: z.strictObject(location),
      ...callFacts.shape,
      evidenceFile: evidencePath,
    })
    .refine((r) => {
      if (new Set(r.arguments.map((a) => a.position)).size !== r.arguments.length) return false;
      if (r.argumentCount === undefined || r.spread === "unknown") return true;
      return r.arguments.every(
        (a) =>
          a.state === "unknown" ||
          (a.state === "omitted" ? a.position >= (r.argumentCount ?? 0) : a.position < (r.argumentCount ?? 0)),
      );
    }),
  z.strictObject({
    role: z.literal("changes"),
    identity: functionIdentity,
    changes: z.array(change).min(1).max(10),
    overload,
    rest: z.enum(["none", "present", "unknown"]),
    complete: z.boolean(),
    evidenceFile: evidencePath,
  }),
]);
export const functionReferences = z.array(ref).max(10).optional();
export type FunctionReference = z.infer<typeof ref>;
type Call = Extract<FunctionReference, { role: "calls" }>;
type Changes = Extract<FunctionReference, { role: "changes" }>;
export type FunctionAdvisory = {
  order: string;
  identity: Call["identity"];
  result: "advisory" | "inconclusive";
  changes: Changes["changes"];
  evidence: string[];
  site: Call["site"];
};
function relation(
  a: FunctionReference["identity"],
  b: FunctionReference["identity"],
  renamed?: string,
): "same" | "different" | "unknown" {
  if (a.resolution !== "resolved" || b.resolution !== "resolved") return "unknown";
  if ((a.revision || b.revision) && a.revision !== b.revision) return "unknown";
  if (a.declaration !== b.declaration) return "different";
  return a.symbol === b.symbol || a.symbol === renamed ? "same" : "different";
}
// Supabase jsonb can return the same call facts in a different key order.
function facts({
  language,
  argumentCount,
  spread,
  arguments: args,
  returnUse,
  overload,
  complete,
}: z.infer<typeof callFacts>) {
  return JSON.stringify([
    language,
    argumentCount,
    spread,
    [...args].sort((a, b) => a.position - b.position).map((a) => [a.position, a.state, a.typeClass]),
    returnUse,
    overload.resolution,
    overload.resolution === "resolved" ? [overload.line, overload.column] : null,
    complete,
  ]);
}
export function functionAssessmentScoped(
  call: Call,
  changed: Changes,
  proof: z.infer<typeof assessment> | undefined,
  callerOrder: string,
) {
  return Boolean(
    proof &&
    proof.call &&
    facts(proof.call) === facts(call) &&
    proof.order === callerOrder &&
    call.identity.resolution === "resolved" &&
    changed.identity.resolution === "resolved" &&
    call.identity.revision &&
    call.identity.revision === changed.identity.revision &&
    proof.revision === call.identity.revision &&
    proof.evidenceFile === call.evidenceFile &&
    proof.line === call.site.line &&
    proof.column === call.site.column,
  );
}
function matchingOverload(call: Call, changed: Changes) {
  if (call.overload.resolution === "single" && changed.overload.resolution === "single") return true;
  if (call.overload.resolution !== "resolved" || changed.overload.resolution !== "resolved") return false;
  return (
    call.identity.resolution === "resolved" &&
    changed.identity.resolution === "resolved" &&
    Boolean(call.identity.revision && call.identity.revision === changed.identity.revision) &&
    call.overload.line === changed.overload.line &&
    call.overload.column === changed.overload.column
  );
}
function impact(
  call: Call,
  changed: Changes,
  callerOrder: string,
  callerRevision: number,
  providerRevision: number,
  ignoreLegacy: boolean,
): "advisory" | "inconclusive" | "none" {
  let uncertain = !call.complete || !changed.complete;
  const fresh = (proof: z.infer<typeof assessment> | undefined) =>
    Boolean(
      proof &&
      ((proof.callerRevision === undefined && !ignoreLegacy) ||
        (proof.callerRevision === callerRevision && proof.providerRevision === providerRevision)),
    );
  for (const c of changed.changes) {
    if (c.kind === "remove" || c.kind === "rename") return "advisory";
    if (c.kind === "unknown") {
      uncertain = true;
      continue;
    }
    if (!matchingOverload(call, changed)) {
      uncertain = true;
      continue;
    }
    if (c.kind === "sync-to-async") {
      if (call.returnUse === "sync-value") return "advisory";
    }
    const proof =
      "assessmentFor" in c &&
      functionAssessmentScoped(call, changed, c.assessmentFor, callerOrder) &&
      fresh(c.assessmentFor);
    const applicable =
      "assessments" in c
        ? (c.assessments ?? []).filter(
            (a) => functionAssessmentScoped(call, changed, a.assessmentFor, callerOrder) && fresh(a.assessmentFor),
          )
        : [];
    const verdicts = new Set(applicable.map((a) => a.compatibility));
    const verdict =
      verdicts.size === 1
        ? applicable[0]?.compatibility
        : verdicts.size > 1
          ? "unknown"
          : proof && "compatibility" in c
            ? c.compatibility
            : undefined;
    if (c.kind === "parameter-reorder") {
      if (proof && c.semanticMapping === "changed") return "advisory";
      uncertain = true;
      continue;
    }
    if (
      c.kind === "parameter-add" &&
      c.requirement === "required" &&
      call.language === "typescript" &&
      call.overload.resolution === "single" &&
      changed.overload.resolution === "single" &&
      call.complete &&
      call.spread !== "unknown" &&
      call.argumentCount !== undefined &&
      changed.rest === "none" &&
      call.argumentCount <= c.position
    )
      return "advisory";
    if (
      c.kind === "parameter-remove" &&
      call.language === "typescript" &&
      call.overload.resolution === "single" &&
      changed.overload.resolution === "single" &&
      call.complete &&
      call.spread !== "unknown" &&
      call.argumentCount !== undefined &&
      changed.rest === "none" &&
      c.maxArguments !== undefined &&
      call.argumentCount > c.maxArguments
    )
      return "advisory";
    if (verdict === "incompatible") {
      if (
        (c.kind === "parameter-type" || c.kind === "rest-change" || c.kind === "parameter-remove") &&
        call.language !== "typescript"
      ) {
        uncertain = true;
        continue;
      }
      return "advisory";
    }
    if (verdict === "compatible") continue;
    uncertain = true;
  }
  return uncertain ? "inconclusive" : "none";
}
export function functionAdvisories(
  orders: Order[],
  current: Order,
  options: { ignoreLegacy?: boolean } = {},
): { findings: FunctionAdvisory[]; truncated: boolean } {
  if (current.done) return { findings: [], truncated: false };
  const found = new Map<
    string,
    { entry: Omit<FunctionAdvisory, "result">; outcomes: Set<"advisory" | "inconclusive" | "none"> }
  >();
  let comparisons = 0,
    truncated = false;
  const others = orders.filter((o) => !o.done && o.id !== current.id).sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others)
    for (const a of current.intent?.functionContracts ?? [])
      for (const b of other.intent?.functionContracts ?? []) {
        if (++comparisons > 20000) {
          truncated = true;
          break outer;
        }
        if (a.role === b.role) continue;
        const call = a.role === "calls" ? a : b,
          changed = a.role === "changes" ? a : b;
        if (call.role !== "calls" || changed.role !== "changes") continue;
        let match = relation(call.identity, changed.identity);
        if (
          match === "different" &&
          changed.changes.some(
            (c) => c.kind === "rename" && relation(call.identity, changed.identity, c.renamedTo) === "same",
          )
        )
          match = "same";
        if (match === "different") continue;
        const callerOrder = a.role === "calls" ? current : other;
        const providerOrder = a.role === "changes" ? current : other;
        const result =
          match === "unknown"
            ? "inconclusive"
            : impact(
                call,
                changed,
                callerOrder.id,
                callerOrder.intent?.functionRevision ?? 0,
                providerOrder.intent?.functionRevision ?? 0,
                options.ignoreLegacy === true,
              );
        const entry = {
          order: other.id,
          identity: call.identity,
          changes: changed.changes,
          evidence: [a.evidenceFile, b.evidenceFile],
          site: call.site,
        };
        const key = JSON.stringify([
          other.id,
          call.identity,
          call.evidenceFile,
          call.site,
          changed.identity,
          changed.changes.map((change) => {
            if (!("compatibility" in change) && !("assessments" in change) && !("assessmentFor" in change))
              return change;
            const {
              compatibility: _compatibility,
              assessments: _assessments,
              assessmentFor: _assessmentFor,
              ...semantic
            } = change as typeof change & { compatibility?: unknown; assessments?: unknown; assessmentFor?: unknown };
            return semantic;
          }),
        ]);
        const prior = found.get(key);
        if (prior) prior.outcomes.add(result);
        else found.set(key, { entry, outcomes: new Set([result]) });
      }
  const results: FunctionAdvisory[] = [...found.values()].flatMap<FunctionAdvisory>(({ entry, outcomes }) => {
    if (outcomes.has("none") && outcomes.has("advisory")) return [{ ...entry, result: "inconclusive" as const }];
    if (outcomes.has("advisory")) return [{ ...entry, result: "advisory" as const }];
    if (outcomes.has("inconclusive")) return [{ ...entry, result: "inconclusive" as const }];
    return [];
  });
  results.sort(
    (a, b) => (a.result === b.result ? 0 : a.result === "advisory" ? -1 : 1) || a.order.localeCompare(b.order),
  );
  return { findings: results.slice(0, 20), truncated: truncated || results.length > 20 };
}
