import { pathsOverlap, routeRelation, type ContractReference } from "./contracts.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { TypeReference } from "./type-contracts.ts";
import type { DatabaseReference } from "./database-contracts.ts";
import type { Order } from "./types.ts";
import { functionCrossAdvisories, type FunctionCrossAdvisory } from "./cross-function.ts";
import { propagationAdvisories, type PropagationAdvisory } from "./cross-propagation.ts";

type Use = Extract<ComponentReference, { role: "uses" }>;
type Change = Extract<TypeReference, { role: "changes" }>;
type TypeUse = Extract<TypeReference, { role: "uses" }>;
type ResponseLink = NonNullable<TypeUse["responseLinks"]>[number];
type DatabaseLink = NonNullable<ContractReference["databaseLinks"]>[number];
type DatabaseChange = Extract<DatabaseReference, { role: "changes" }>;
export type DatabaseApiAdvisory = {
  kind: "database-api";
  order: string;
  result: "inconclusive";
  endpoint: Pick<ContractReference, "method" | "route" | "service" | "responseStatus" | "revision">;
  database: DatabaseLink["identity"];
  dependencies: DatabaseLink["dependencies"];
  changes: DatabaseChange["changes"];
  evidence: string[];
};
export type DatabaseApiRelation = "inconclusive" | "nonmatch" | "missing";

export function databaseApiRelation(
  api: ContractReference,
  change: DatabaseChange,
  link?: DatabaseLink,
): DatabaseApiRelation {
  if (
    !link ||
    api.role !== "provider" ||
    !api.service ||
    !api.responseStatus ||
    !api.revision ||
    link.identity.resolution !== "resolved" ||
    !link.identity.revision ||
    change.identity.resolution !== "resolved" ||
    !change.identity.revision ||
    api.revision !== link.identity.revision ||
    change.identity.revision !== link.identity.revision ||
    change.identity.database !== link.identity.database
  )
    return "missing";
  if (change.identity.schema !== link.identity.schema || change.identity.table !== link.identity.table) {
    let uncertain = !change.complete || !link.complete || link.coverage !== "complete" || link.operation === "unknown";
    for (const item of change.changes) {
      if (
        item.kind === "rename-table" &&
        change.identity.schema === link.identity.schema &&
        item.renamedTo === link.identity.table
      )
        uncertain = true;
      if (item.kind === "unknown") uncertain = true;
      if (
        (item.kind === "add-constraint" || item.kind === "drop-constraint" || item.kind === "change-constraint") &&
        (item.constraint === "foreign-key" || item.constraint === "unknown")
      ) {
        if (
          !item.related ||
          item.related.resolution !== "resolved" ||
          !item.related.revision ||
          item.related.database !== link.identity.database ||
          item.related.revision !== link.identity.revision
        ) {
          uncertain = true;
          continue;
        }
        if (item.related.schema === link.identity.schema && item.related.table === link.identity.table)
          return "inconclusive";
      }
    }
    return uncertain ? "missing" : "nonmatch";
  }
  if (
    !change.complete ||
    !link.complete ||
    link.coverage !== "complete" ||
    link.operation !== "select" ||
    link.dependencies.some((dependency) => dependency.use === "unknown" || dependency.relation !== "direct")
  )
    return "inconclusive";
  for (const item of change.changes) {
    if (
      item.kind === "drop-table" ||
      item.kind === "rename-table" ||
      item.kind === "unknown" ||
      item.kind === "add-constraint" ||
      item.kind === "drop-constraint" ||
      item.kind === "change-constraint" ||
      item.kind === "set-not-null" ||
      item.kind === "drop-not-null"
    )
      return "inconclusive";
    if (!("column" in item) || !item.column) return "inconclusive";
    if (
      item.kind === "add-column" &&
      (item.nullability === "unknown" ||
        item.supplied === "unknown" ||
        (item.nullability === "not-null" && item.supplied !== "compatible"))
    )
      return "inconclusive";
    if (
      link.dependencies.some(
        (dependency) =>
          dependency.column === item.column || (item.kind === "rename-column" && dependency.column === item.renamedTo),
      )
    )
      return "inconclusive";
  }
  return "nonmatch";
}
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
  findings: (CrossContractAdvisory | ApiTypeAdvisory | DatabaseApiAdvisory | FunctionCrossAdvisory)[];
  propagationFindings: PropagationAdvisory[];
  truncated: boolean;
  apiEvidence: { missing: number; nonmatch: number };
  databaseEvidence: { missing: number; nonmatch: number };
  functionEvidence: { missing: number; nonmatch: number };
  propagationEvidence: { missing: number; nonmatch: number };
} {
  if (current.done)
    return {
      findings: [],
      propagationFindings: [],
      truncated: false,
      apiEvidence: { missing: 0, nonmatch: 0 },
      databaseEvidence: { missing: 0, nonmatch: 0 },
      functionEvidence: { missing: 0, nonmatch: 0 },
      propagationEvidence: { missing: 0, nonmatch: 0 },
    };
  const findings = new Map<string, CrossContractAdvisory | ApiTypeAdvisory>();
  const apiEvidence = { missing: 0, nonmatch: 0 };
  const databaseEvidence = { missing: 0, nonmatch: 0 };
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
  const databaseFindings = new Map<string, DatabaseApiAdvisory>();
  if (!truncated) {
    databaseLoop: for (const other of others) {
      for (const [apiOrder, dbOrder] of [
        [current, other],
        [other, current],
      ] as const) {
        for (const api of apiOrder.intent?.contracts ?? []) {
          if (api.role !== "provider") continue;
          for (const changed of dbOrder.intent?.databaseContracts ?? []) {
            if (changed.role !== "changes") continue;
            const links = api.databaseLinks?.length ? api.databaseLinks : [undefined];
            for (const link of links) {
              if (++comparisons > comparisonLimit) {
                truncated = true;
                break databaseLoop;
              }
              const relation = databaseApiRelation(api, changed, link);
              if (relation !== "inconclusive" || !link) {
                if (relation !== "inconclusive") databaseEvidence[relation]++;
                continue;
              }
              const entry: DatabaseApiAdvisory = {
                kind: "database-api",
                order: other.id,
                result: "inconclusive",
                endpoint: {
                  method: api.method.toUpperCase(),
                  route: api.route,
                  service: api.service,
                  responseStatus: api.responseStatus,
                  revision: api.revision,
                },
                database: link.identity,
                dependencies: link.dependencies,
                changes: changed.changes,
                evidence: [api.evidenceFile, link.queryEvidenceFile, link.mappingEvidenceFile, changed.evidenceFile],
              };
              databaseFindings.set(
                JSON.stringify([
                  other.id,
                  entry.endpoint,
                  link,
                  changed.identity,
                  changed.changes,
                  changed.evidenceFile,
                  api.evidenceFile,
                ]),
                entry,
              );
            }
          }
        }
      }
    }
  }
  const databaseOrdered = [...databaseFindings.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, entry]) => entry);
  const functionResult = truncated
    ? { findings: [], comparisons: 0, truncated: false, evidence: { missing: 0, nonmatch: 0 } }
    : functionCrossAdvisories(orders, current, comparisonLimit - comparisons);
  truncated ||= functionResult.truncated;
  comparisons += functionResult.comparisons;
  const propagation = truncated
    ? { findings: [], truncated: false, evidence: { missing: 0, nonmatch: 0 } }
    : propagationAdvisories(
        orders,
        current,
        comparisonLimit - comparisons,
        databaseApiRelation,
        Math.max(0, findingLimit - ordered.length - databaseOrdered.length - functionResult.findings.length),
      );
  truncated ||= propagation.truncated;
  const all = [...ordered, ...databaseOrdered, ...functionResult.findings];
  return {
    findings: all.slice(0, findingLimit),
    propagationFindings: propagation.findings.slice(0, Math.max(0, findingLimit - all.length)),
    truncated: truncated || all.length + propagation.findings.length > findingLimit,
    apiEvidence,
    databaseEvidence,
    functionEvidence: functionResult.evidence,
    propagationEvidence: propagation.evidence,
  };
}
