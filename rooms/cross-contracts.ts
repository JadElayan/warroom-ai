import { pathsOverlap, routeRelation, type ContractReference } from "./contracts.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { TypeReference } from "./type-contracts.ts";
import type { Order } from "./types.ts";

type Use = Extract<ComponentReference, { role: "uses" }>;
type Change = Extract<TypeReference, { role: "changes" }>;
type TypeUse = Extract<TypeReference, { role: "uses" }>;
type ResponseLink = NonNullable<TypeUse["responseLinks"]>[number];
export type CrossContractAdvisory = {
  order: string;
  result: "inconclusive";
  site: Use["site"];
  component: Use["identity"];
  propsType: Change["identity"];
  changes: Change["changes"];
  evidence: string[];
};
export type ApiTypeAdvisory = {
  kind: "api-type";
  order: string;
  result: "inconclusive";
  type: TypeUse["identity"];
  endpoint: Pick<ResponseLink, "method" | "route" | "service" | "responseStatus" | "revision">;
  mappings: ResponseLink["mappings"];
  impact: ContractReference["impact"];
  fields: string[];
  evidence: string[];
};
export type ApiTypeRelation = "inconclusive" | "nonmatch" | "missing";

export function apiTypeRelation(use: TypeUse, api: ContractReference, link?: ResponseLink): ApiTypeRelation {
  if (
    !link ||
    use.identity.resolution !== "resolved" ||
    !use.identity.revision ||
    !api.revision ||
    !api.service ||
    !api.responseStatus ||
    use.identity.revision !== link.revision ||
    api.revision !== link.revision
  )
    return "missing";
  if (link.method.toUpperCase() !== api.method.toUpperCase()) return "nonmatch";
  const route = routeRelation(link.route, api.route);
  if (route === "different") return "nonmatch";
  if (route === "unknown" || link.service !== api.service) return "missing";
  if (link.responseStatus !== api.responseStatus) return "nonmatch";
  if (api.impact === "unchanged") return "nonmatch";
  if (
    api.impact === "unknown" ||
    !use.complete ||
    !link.complete ||
    api.fieldsComplete !== true ||
    !api.fields.length ||
    !use.properties.length ||
    use.mode === "unknown" ||
    use.mode === "type-level" ||
    link.mappings.some((mapping) => mapping.relation !== "direct")
  )
    return "inconclusive";
  return link.mappings.some(
    (mapping) =>
      api.fields.some((field) => pathsOverlap(field, mapping.response)) &&
      use.properties.some((property) => pathsOverlap(property, mapping.property)),
  )
    ? "inconclusive"
    : "nonmatch";
}
const comparisonLimit = 20000;
const findingLimit = 20;

function linked(use: Use, changed: Change): boolean {
  const component = use.identity,
    props = use.propsType,
    type = changed.identity;
  return Boolean(
    use.equivalentTypeUse === true &&
    component.resolution === "resolved" &&
    component.revision &&
    props?.resolution === "resolved" &&
    props.revision &&
    type.resolution === "resolved" &&
    type.revision &&
    props.declaration === type.declaration &&
    props.symbol === type.symbol &&
    props.revision === type.revision &&
    component.revision === props.revision,
  );
}

function potential(use: Use, changed: Change): boolean {
  if (!use.complete || !changed.complete || use.spread === "unknown" || use.spread === "partial") return true;
  for (const change of changed.changes) {
    if (change.kind === "unknown" || change.kind === "add-required" || change.kind === "optional-to-required")
      return true;
    const properties = change.kind === "rename" ? [change.property, change.renamedTo] : [change.property];
    if (properties.some((property) => use.props.some((prop) => pathsOverlap(prop.name, property)))) return true;
    if (properties.some((property) => pathsOverlap("children", property) && use.children !== "absent")) return true;
    if (properties.some((property) => pathsOverlap("ref", property) && use.ref !== "absent")) return true;
  }
  return false;
}

export function crossContractAdvisories(
  orders: Order[],
  current: Order,
): {
  findings: (CrossContractAdvisory | ApiTypeAdvisory)[];
  truncated: boolean;
  apiEvidence: { missing: number; nonmatch: number };
} {
  if (current.done) return { findings: [], truncated: false, apiEvidence: { missing: 0, nonmatch: 0 } };
  const findings = new Map<string, CrossContractAdvisory | ApiTypeAdvisory>();
  const apiEvidence = { missing: 0, nonmatch: 0 };
  let comparisons = 0,
    truncated = false;
  const others = orders
    .filter((order) => !order.done && order.id !== current.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others) {
    for (const [caller, provider] of [
      [current, other],
      [other, current],
    ] as const) {
      for (const use of caller.intent?.componentContracts ?? []) {
        if (use.role !== "uses") continue;
        for (const change of provider.intent?.typeContracts ?? []) {
          if (change.role !== "changes") continue;
          if (++comparisons > comparisonLimit) {
            truncated = true;
            break outer;
          }
          if (!linked(use, change) || !potential(use, change)) continue;
          const entry: CrossContractAdvisory = {
            order: other.id,
            result: "inconclusive",
            site: use.site,
            component: use.identity,
            propsType: change.identity,
            changes: change.changes,
            evidence: [use.evidenceFile, change.evidenceFile],
          };
          const key = JSON.stringify([
            other.id,
            use.identity,
            use.site,
            use.evidenceFile,
            change.identity,
            change.changes,
            change.evidenceFile,
          ]);
          findings.set(key, entry);
        }
      }
      for (const use of caller.intent?.typeContracts ?? []) {
        if (use.role !== "uses") continue;
        for (const api of provider.intent?.contracts ?? []) {
          if (api.role !== "provider") continue;
          const links = use.responseLinks?.length ? use.responseLinks : [undefined];
          for (const link of links) {
            if (++comparisons > comparisonLimit) {
              truncated = true;
              break outer;
            }
            const relation = apiTypeRelation(use, api, link);
            if (relation !== "inconclusive" || !link) {
              if (relation !== "inconclusive") apiEvidence[relation]++;
              continue;
            }
            const entry: ApiTypeAdvisory = {
              kind: "api-type",
              order: other.id,
              result: "inconclusive",
              type: use.identity,
              endpoint: {
                method: link.method.toUpperCase(),
                route: link.route,
                service: link.service,
                responseStatus: link.responseStatus,
                revision: link.revision,
              },
              mappings: link.mappings,
              impact: api.impact,
              fields: api.fields,
              evidence: [use.evidenceFile, link.evidenceFile, api.evidenceFile],
            };
            findings.set(
              JSON.stringify([
                "api-type",
                other.id,
                use.identity,
                use.mode,
                use.properties,
                link,
                api.method.toUpperCase(),
                api.route,
                api.service,
                api.responseStatus,
                api.revision,
                api.impact,
                api.fields,
                api.evidenceFile,
                use.evidenceFile,
              ]),
              entry,
            );
          }
        }
      }
    }
  }
  const ordered = [...findings.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, entry]) => entry);
  return {
    findings: ordered.slice(0, findingLimit),
    truncated: truncated || ordered.length > findingLimit,
    apiEvidence,
  };
}
