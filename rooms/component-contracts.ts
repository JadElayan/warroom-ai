import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";
import { evidencePath, propertyPath, pathsOverlap } from "./contracts.ts";
import type { Order } from "./types.ts";
import { functionIdentity } from "./function-contracts.ts";

const symbol = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/)
  .refine((s) => scrub(s) === s);
const revision = z.string().regex(/^[a-f0-9]{7,64}$/);
const identity = z.discriminatedUnion("resolution", [
  z.strictObject({
    resolution: z.literal("resolved"),
    declaration: evidencePath,
    symbol,
    revision: revision.optional(),
  }),
  z.strictObject({ resolution: z.literal("unresolved"), symbol: symbol.optional() }),
]);
const location = { line: z.number().int().min(1).max(1000000), column: z.number().int().min(1).max(1000000) };
const facts = z
  .strictObject({
    language: z.enum(["typescript", "javascript", "unknown"]),
    props: z.array(z.strictObject({ name: propertyPath, state: z.enum(["present", "undefined", "unknown"]) })).max(10),
    spread: z.enum(["none", "resolved", "partial", "unknown"]),
    children: z.enum(["present", "undefined", "absent", "unknown"]),
    ref: z.enum(["present", "undefined", "absent", "unknown"]),
    complete: z.boolean(),
  })
  .refine(
    (v) =>
      new Set(v.props.map((p) => p.name)).size === v.props.length &&
      v.props.every((p) => !["children", "ref", "key"].includes(p.name)),
  );
const assessment = z.strictObject({
  order: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/)
    .refine((s) => scrub(s) === s),
  evidenceFile: evidencePath,
  ...location,
  revision,
  callerRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  providerRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  props: facts,
});
const verdict = z.enum(["compatible", "incompatible", "unknown"]);
const entry = z.strictObject({ assessmentFor: assessment, compatibility: verdict });
const propertyChange = z
  .strictObject({
    kind: z.enum([
      "remove",
      "rename",
      "type-change",
      "add-required",
      "add-optional",
      "optional-to-required",
      "required-to-optional",
      "default-change",
      "callback-change",
      "ref-change",
      "unknown",
    ]),
    property: propertyPath,
    renamedTo: propertyPath.optional(),
    externallyRequired: z.enum(["yes", "no", "unknown"]).optional(),
    assessments: z.array(entry).max(10).optional(),
  })
  .refine((v) => (v.kind === "rename" ? !!v.renamedTo && v.renamedTo !== v.property : v.renamedTo === undefined));
const ref = z.discriminatedUnion("role", [
  z
    .strictObject({
      role: z.literal("uses"),
      identity,
      propsType: identity.optional(),
      typeValueLinks: z
        .array(
          z.strictObject({
            type: identity,
            property: propertyPath,
            prop: propertyPath,
            relation: z.enum(["direct", "transformed", "unknown"]),
            evidenceFile: evidencePath,
          }),
        )
        .max(10)
        .optional(),
      callbackLinks: z
        .array(
          z.strictObject({
            identity: functionIdentity,
            property: propertyPath,
            binding: z.enum(["direct", "wrapper", "unknown"]),
            evidenceFile: evidencePath,
          }),
        )
        .max(10)
        .optional(),
      equivalentTypeUse: z.boolean().optional(),
      site: z.strictObject(location),
      ...facts.shape,
      evidenceFile: evidencePath,
    })
    .refine(
      (v) =>
        facts.safeParse({
          language: v.language,
          props: v.props,
          spread: v.spread,
          children: v.children,
          ref: v.ref,
          complete: v.complete,
        }).success &&
        (v.typeValueLinks ?? []).every((link) => {
          if (link.prop === "children" || link.prop === "ref") {
            const presence = link.prop === "children" ? v.children : v.ref;
            return presence !== "absent" && presence !== "undefined";
          }
          const prop = v.props.find((item) => pathsOverlap(item.name, link.prop));
          if (prop?.state === "undefined") return false;
          return Boolean(prop) || !v.complete || v.spread === "unknown" || v.spread === "partial";
        }) &&
        (v.callbackLinks ?? []).every((link) => {
          if (link.property === "children" || link.property === "ref") {
            const presence = link.property === "children" ? v.children : v.ref;
            return presence !== "absent" && presence !== "undefined";
          }
          const prop = v.props.find((item) => item.name === link.property);
          if (prop?.state === "undefined") return false;
          return Boolean(prop) || !v.complete || v.spread === "unknown" || v.spread === "partial";
        }),
    ),
  z.strictObject({
    role: z.literal("changes"),
    identity,
    propsType: identity.optional(),
    changes: z.array(propertyChange).min(1).max(10),
    acceptsExtra: z.enum(["yes", "no", "unknown"]),
    complete: z.boolean(),
    evidenceFile: evidencePath,
  }),
]);
export const componentReferences = z.array(ref).max(10).optional();
export type ComponentReference = z.infer<typeof ref>;
type Use = Extract<ComponentReference, { role: "uses" }>;
type Change = Extract<ComponentReference, { role: "changes" }>;
export type ComponentAdvisory = {
  order: string;
  site: Use["site"];
  result: "advisory" | "inconclusive";
  changes: Change["changes"];
  evidence: string[];
};
function relation(a: ComponentReference["identity"], b: ComponentReference["identity"]) {
  if (a.resolution !== "resolved" || b.resolution !== "resolved") return "unknown";
  if (!a.revision || !b.revision || a.revision !== b.revision) return "unknown";
  return a.declaration === b.declaration && a.symbol === b.symbol ? "same" : "different";
}
function snapshot(use: Use) {
  const { language, props, spread, children, ref, complete } = use;
  return { language, props: [...props].sort((a, b) => a.name.localeCompare(b.name)), spread, children, ref, complete };
}
export function componentAssessmentScoped(
  use: Use,
  changed: Change,
  proof: z.infer<typeof assessment>,
  caller: string,
  callerRevision: number,
  providerRevision: number,
) {
  return (
    use.identity.resolution === "resolved" &&
    changed.identity.resolution === "resolved" &&
    !!use.identity.revision &&
    use.identity.revision === changed.identity.revision &&
    proof.revision === use.identity.revision &&
    proof.callerRevision === callerRevision &&
    proof.providerRevision === providerRevision &&
    proof.order === caller &&
    proof.evidenceFile === use.evidenceFile &&
    proof.line === use.site.line &&
    proof.column === use.site.column &&
    JSON.stringify(snapshot(use)) ===
      JSON.stringify({ ...proof.props, props: [...proof.props.props].sort((a, b) => a.name.localeCompare(b.name)) })
  );
}
function impact(
  use: Use,
  changed: Change,
  caller: string,
  callerRevision: number,
  providerRevision: number,
): "advisory" | "inconclusive" | "none" {
  let uncertain = !use.complete || !changed.complete || use.spread === "unknown" || use.spread === "partial";
  for (const c of changed.changes) {
    const present =
      c.property === "children"
        ? use.children
        : c.property === "ref"
          ? use.ref
          : use.props.some((p) => pathsOverlap(p.name, c.property) && p.state !== "unknown")
            ? "present"
            : "absent";
    const destination =
      c.renamedTo && use.props.some((p) => pathsOverlap(p.name, c.renamedTo ?? "") && p.state !== "unknown");
    const unknownProp = use.props.some((p) => pathsOverlap(p.name, c.property) && p.state === "unknown");
    const matches = (c.assessments ?? []).filter((a) =>
      componentAssessmentScoped(use, changed, a.assessmentFor, caller, callerRevision, providerRevision),
    );
    const verdicts = new Set(matches.map((a) => a.compatibility));
    const assessed = verdicts.size === 1 ? matches[0]?.compatibility : "unknown";
    if (assessed === "incompatible") return "advisory";
    if (assessed === "compatible") continue;
    if (c.property === "ref") {
      if (present !== "absent" || c.kind === "add-required" || c.kind === "optional-to-required") uncertain = true;
      continue;
    }
    if (c.kind === "remove" || c.kind === "rename") {
      if (
        (present === "present" || present === "undefined") &&
        use.spread === "none" &&
        use.language === "typescript" &&
        changed.acceptsExtra === "no"
      )
        return "advisory";
      if (present !== "absent" || destination || unknownProp) uncertain = true;
    } else if (c.kind === "add-required" || c.kind === "optional-to-required") {
      if (
        present === "absent" &&
        use.complete &&
        (use.spread === "none" || use.spread === "resolved") &&
        use.language === "typescript" &&
        c.externallyRequired === "yes" &&
        !unknownProp
      )
        return "advisory";
      uncertain = true;
    } else if (c.kind === "add-optional") {
      if (present !== "absent" || unknownProp) uncertain = true;
    } else if (c.kind !== "required-to-optional") uncertain = true;
  }
  return uncertain ? "inconclusive" : "none";
}
export function componentAdvisories(
  orders: Order[],
  current: Order,
): { findings: ComponentAdvisory[]; truncated: boolean } {
  if (current.done) return { findings: [], truncated: false };
  const found = new Map<
    string,
    { entry: Omit<ComponentAdvisory, "result">; outcomes: Set<"advisory" | "inconclusive" | "none"> }
  >();
  let comparisons = 0,
    truncated = false;
  const others = orders.filter((o) => !o.done && o.id !== current.id).sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others)
    for (const a of current.intent?.componentContracts ?? [])
      for (const b of other.intent?.componentContracts ?? []) {
        if (++comparisons > 20000) {
          truncated = true;
          break outer;
        }
        if (a.role === b.role) continue;
        const use = a.role === "uses" ? a : b,
          changed = a.role === "changes" ? a : b;
        if (use.role !== "uses" || changed.role !== "changes") continue;
        const match = relation(use.identity, changed.identity);
        if (match === "different") continue;
        const callerOrder = a.role === "uses" ? current : other;
        const providerOrder = a.role === "changes" ? current : other;
        const result =
          match === "unknown"
            ? "inconclusive"
            : impact(
                use,
                changed,
                callerOrder.id,
                callerOrder.intent?.componentRevision ?? 0,
                providerOrder.intent?.componentRevision ?? 0,
              );
        const key = JSON.stringify([
          other.id,
          use.identity,
          use.evidenceFile,
          use.site,
          changed.identity,
          changed.changes.map(({ assessments: _assessments, ...semantic }) => semantic),
        ]);
        const prior = found.get(key);
        if (prior) prior.outcomes.add(result);
        else
          found.set(key, {
            entry: {
              order: other.id,
              site: use.site,
              changes: changed.changes,
              evidence: [use.evidenceFile, changed.evidenceFile],
            },
            outcomes: new Set([result]),
          });
      }
  const findings = [...found.values()]
    .flatMap<ComponentAdvisory>(({ entry, outcomes }) => {
      if (outcomes.has("none") && outcomes.has("advisory")) return [{ ...entry, result: "inconclusive" }];
      if (outcomes.has("advisory")) return [{ ...entry, result: "advisory" }];
      if (outcomes.has("inconclusive")) return [{ ...entry, result: "inconclusive" }];
      return [];
    })
    .sort((a, b) => (a.result === b.result ? 0 : a.result === "advisory" ? -1 : 1) || a.order.localeCompare(b.order));
  return { findings: findings.slice(0, 20), truncated: truncated || findings.length > 20 };
}

/** Suppress only a new component finding explicitly linked to an equivalent existing type finding. */
export function uniqueComponentAdvisories(
  findings: ComponentAdvisory[],
  current: Order,
  orders: Order[],
  typeFindings: import("./type-contracts.ts").TypeAdvisory[],
) {
  return findings.filter((finding) => {
    const other = orders.find((order) => order.id === finding.order);
    if (!other) return true;
    for (const [consumer, provider] of [
      [current, other],
      [other, current],
    ] as const) {
      const uses = (consumer.intent?.componentContracts ?? []).filter(
        (r): r is Use =>
          r.role === "uses" &&
          r.evidenceFile === finding.evidence[0] &&
          r.site.line === finding.site.line &&
          r.site.column === finding.site.column,
      );
      const changes = (provider.intent?.componentContracts ?? []).filter(
        (r): r is Change => r.role === "changes" && r.evidenceFile === finding.evidence[1],
      );
      if (uses.length !== 1 || changes.length !== 1) continue;
      const use = uses[0],
        changed = changes[0];
      if (
        !use ||
        !changed ||
        !use.equivalentTypeUse ||
        !use.propsType ||
        !changed.propsType ||
        use.propsType.resolution !== "resolved" ||
        changed.propsType.resolution !== "resolved" ||
        !use.propsType.revision ||
        JSON.stringify(use.propsType) !== JSON.stringify(changed.propsType)
      )
        continue;
      if (
        !use.complete ||
        use.language !== "typescript" ||
        use.spread !== "none" ||
        use.children !== "absent" ||
        use.ref !== "absent" ||
        use.props.length !== 1 ||
        changed.changes.length !== 1 ||
        !changed.complete
      )
        continue;
      const usesInFile = (consumer.intent?.componentContracts ?? []).filter(
        (candidate) =>
          candidate.role === "uses" &&
          candidate.evidenceFile === use.evidenceFile &&
          JSON.stringify(candidate.propsType) === JSON.stringify(use.propsType),
      );
      if (usesInFile.length !== 1) continue;
      const componentChange = changed.changes[0],
        prop = use.props[0];
      if (
        !componentChange ||
        !prop ||
        prop.state !== "present" ||
        prop.name !== componentChange.property ||
        !["remove", "rename", "type-change"].includes(componentChange.kind) ||
        componentChange.assessments?.length
      )
        continue;
      const typeUses = (consumer.intent?.typeContracts ?? []).filter(
        (r) =>
          r.role === "uses" &&
          r.mode === "construct" &&
          r.complete &&
          r.evidenceFile === use.evidenceFile &&
          JSON.stringify(r.identity) === JSON.stringify(use.propsType) &&
          r.properties.length === 1 &&
          r.properties[0] === prop.name,
      );
      const typeChanges = (provider.intent?.typeContracts ?? []).filter(
        (r) =>
          r.role === "changes" &&
          r.complete &&
          r.evidenceFile === changed.evidenceFile &&
          JSON.stringify(r.identity) === JSON.stringify(changed.propsType) &&
          r.changes.length === 1 &&
          r.changes[0]?.kind === componentChange.kind &&
          r.changes[0].property === componentChange.property &&
          (componentChange.kind !== "rename" ||
            ("renamedTo" in r.changes[0] && r.changes[0].renamedTo === componentChange.renamedTo)),
      );
      if (typeUses.length !== 1 || typeChanges.length !== 1) continue;
      if (
        typeFindings.some(
          (type) =>
            type.order === finding.order &&
            type.result === finding.result &&
            type.symbol === use.propsType?.symbol &&
            type.declaration === (use.propsType?.resolution === "resolved" ? use.propsType.declaration : undefined) &&
            type.evidence.includes(use.evidenceFile) &&
            type.evidence.includes(changed.evidenceFile),
        )
      )
        return false;
    }
    return true;
  });
}
