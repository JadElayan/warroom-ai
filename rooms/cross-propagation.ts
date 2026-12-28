import { pathsOverlap, routeRelation, type ContractReference } from "./contracts.ts";
import type { DatabaseReference } from "./database-contracts.ts";
import type { Order } from "./types.ts";

type DatabaseChange = Extract<DatabaseReference, { role: "changes" }>;
type DatabaseLink = NonNullable<ContractReference["databaseLinks"]>[number];
type DatabaseRelation = (
  api: ContractReference,
  change: DatabaseChange,
  link?: DatabaseLink,
) => "inconclusive" | "nonmatch" | "missing";
export type PropagationAdvisory = {
  kind: "multi-hop";
  order: string;
  result: "inconclusive";
  destination: "type" | "react";
  fieldScope: "mapped" | "unknown";
  chain: { layer: string; order: string; identity: unknown; mapping?: unknown; evidence: string[] }[];
};

export function propagationAdvisories(
  orders: Order[],
  current: Order,
  budget: number,
  dbRelation: DatabaseRelation,
  findingBudget = 20,
) {
  const active = orders.filter((order) => !order.done).sort((a, b) => a.id.localeCompare(b.id));
  const sources = active.filter(
    (order) =>
      order.intent?.databaseContracts?.some((ref) => ref.role === "changes") ||
      order.intent?.functionContracts?.some((ref) => ref.role === "changes"),
  );
  const apiOrders = active.filter((order) => order.intent?.contracts?.some((ref) => ref.role === "provider"));
  const findings = new Map<string, PropagationAdvisory>();
  const evidence = { missing: 0, nonmatch: 0 };
  let comparisons = 0;
  let truncated = false;
  const take = () => {
    if (comparisons >= budget) {
      truncated = true;
      return false;
    }
    comparisons++;
    return true;
  };
  const add = (value: PropagationAdvisory) => {
    if (truncated && findings.size >= findingBudget) return;
    const key = JSON.stringify(value);
    if (findings.has(key)) return;
    if (findings.size >= findingBudget) {
      truncated = true;
      return;
    }
    findings.set(key, value);
  };
  if (current.intent?.typeContracts?.some((ref) => ref.role === "uses") && apiOrders.length === 0 && sources.length > 0)
    evidence.missing++;
  outer: for (const source of sources) {
    if (!take()) break;
    for (const apiOrder of apiOrders) {
      if (!take()) break outer;
      for (const api of apiOrder.intent?.contracts ?? []) {
        if (!take()) break outer;
        if (api.role !== "provider") continue;
        type Origin = {
          identity: unknown;
          mapping: unknown;
          evidence: string[];
          response?: string;
          layer: string;
          unknown: boolean;
        };
        const origins: Origin[] = [];
        for (const change of source.intent?.databaseContracts ?? []) {
          if (change.role !== "changes") continue;
          for (const link of api.databaseLinks?.length ? api.databaseLinks : [undefined]) {
            if (!take()) break outer;
            const relation = dbRelation(api, change, link);
            if (relation !== "inconclusive" || !link) {
              evidence[relation === "inconclusive" ? "missing" : relation]++;
              continue;
            }
            const matchingResponses = (apiOrder.intent?.contracts ?? []).filter(
              (candidate) =>
                candidate.role === "provider" &&
                candidate.service === api.service &&
                candidate.method.toUpperCase() === api.method.toUpperCase() &&
                routeRelation(candidate.route, api.route) === "same" &&
                candidate.responseStatus === api.responseStatus &&
                candidate.revision === api.revision,
            );
            if (matchingResponses.length !== 1) {
              evidence.missing++;
              continue;
            }
            for (const dependency of link.dependencies) {
              if (!take()) break outer;
              const overlap = change.changes.some(
                (c) =>
                  !("column" in c) ||
                  !c.column ||
                  c.column === dependency.column ||
                  (c.kind === "rename-column" && c.renamedTo === dependency.column),
              );
              const sameTable =
                change.identity.resolution === "resolved" &&
                link.identity.resolution === "resolved" &&
                change.identity.schema === link.identity.schema &&
                change.identity.table === link.identity.table;
              const broad = change.changes.some((c) =>
                [
                  "drop-table",
                  "rename-table",
                  "unknown",
                  "add-constraint",
                  "drop-constraint",
                  "change-constraint",
                  "set-not-null",
                  "drop-not-null",
                  "add-column",
                ].includes(c.kind),
              );
              if (!overlap && !broad && sameTable && change.complete && link.complete && link.coverage === "complete")
                continue;
              origins.push({
                layer: "database",
                identity: change.identity,
                mapping: { dependency, changes: change.changes },
                evidence: [change.evidenceFile, link.queryEvidenceFile, link.mappingEvidenceFile],
                ...(dependency.use === "output" ? { response: dependency.response } : {}),
                unknown:
                  dependency.use !== "output" ||
                  dependency.relation !== "direct" ||
                  broad ||
                  change.identity.resolution !== "resolved" ||
                  link.identity.resolution !== "resolved" ||
                  change.identity.schema !== link.identity.schema ||
                  change.identity.table !== link.identity.table ||
                  !change.complete ||
                  !link.complete ||
                  link.coverage !== "complete",
              });
            }
            if (!link.dependencies.length) evidence.missing++;
          }
        }
        for (const change of source.intent?.functionContracts ?? []) {
          if (change.role !== "changes") continue;
          for (const call of apiOrder.intent?.functionContracts ?? []) {
            if (call.role !== "calls") continue;
            for (const link of call.returnLinks?.length ? call.returnLinks : [undefined]) {
              if (!take()) break outer;
              if (
                !link ||
                call.returnUse === "ignored" ||
                call.identity.resolution !== "resolved" ||
                change.identity.resolution !== "resolved" ||
                !call.identity.revision ||
                call.identity.revision !== change.identity.revision ||
                call.identity.revision !== link.revision ||
                !api.service ||
                !api.revision ||
                !api.responseStatus
              ) {
                evidence.missing++;
                continue;
              }
              if (
                call.identity.declaration !== change.identity.declaration ||
                (call.identity.symbol !== change.identity.symbol &&
                  !change.changes.some((c) => c.kind === "rename" && c.renamedTo === call.identity.symbol))
              ) {
                evidence.nonmatch++;
                continue;
              }
              const route = routeRelation(link.route, api.route);
              if (
                link.method.toUpperCase() !== api.method.toUpperCase() ||
                route === "different" ||
                link.responseStatus !== api.responseStatus
              ) {
                evidence.nonmatch++;
                continue;
              }
              if (route !== "same" || link.service !== api.service || link.revision !== api.revision) {
                evidence.missing++;
                continue;
              }
              const matches = (apiOrder.intent?.contracts ?? []).filter(
                (candidate) =>
                  candidate.role === "provider" &&
                  candidate.service === link.service &&
                  candidate.method.toUpperCase() === link.method.toUpperCase() &&
                  routeRelation(candidate.route, link.route) === "same" &&
                  candidate.responseStatus === link.responseStatus &&
                  candidate.revision === link.revision,
              );
              if (matches.length !== 1) {
                evidence.missing++;
                continue;
              }
              for (const mapping of link.mappings) {
                if (!take()) break outer;
                origins.push({
                  layer: "function",
                  identity: change.identity,
                  mapping: { returnMapping: mapping, site: call.site, changes: change.changes.map((c) => c.kind) },
                  evidence: [change.evidenceFile, call.evidenceFile, link.evidenceFile],
                  response: mapping.response,
                  unknown: true,
                });
              }
            }
          }
        }
        for (const origin of origins) {
          for (const typeOrder of active) {
            if (!take()) break outer;
            for (const use of typeOrder.intent?.typeContracts ?? []) {
              if (use.role !== "uses") continue;
              for (const link of use.responseLinks?.length ? use.responseLinks : [undefined]) {
                if (!take()) break outer;
                if (
                  !link ||
                  use.identity.resolution !== "resolved" ||
                  !use.identity.revision ||
                  !api.revision ||
                  !api.service ||
                  !api.responseStatus ||
                  use.identity.revision !== api.revision ||
                  link.revision !== api.revision
                ) {
                  evidence.missing++;
                  continue;
                }
                const route = routeRelation(link.route, api.route);
                if (
                  link.method.toUpperCase() !== api.method.toUpperCase() ||
                  route === "different" ||
                  link.responseStatus !== api.responseStatus
                ) {
                  evidence.nonmatch++;
                  continue;
                }
                if (route !== "same" || link.service !== api.service) {
                  evidence.missing++;
                  continue;
                }
                for (const mapping of link.mappings) {
                  if (!take()) break outer;
                  if (origin.response && !pathsOverlap(origin.response, mapping.response)) {
                    evidence[
                      origin.unknown ||
                      !link.complete ||
                      !use.complete ||
                      !use.properties.length ||
                      use.mode === "unknown" ||
                      use.mode === "type-level"
                        ? "missing"
                        : "nonmatch"
                    ]++;
                    continue;
                  }
                  if (
                    use.complete &&
                    link.complete &&
                    use.properties.length &&
                    !use.properties.some((p) => pathsOverlap(p, mapping.property))
                  ) {
                    evidence[
                      origin.unknown ||
                      mapping.relation !== "direct" ||
                      use.mode === "unknown" ||
                      use.mode === "type-level"
                        ? "missing"
                        : "nonmatch"
                    ]++;
                    continue;
                  }
                  const chain = [
                    {
                      layer: origin.layer,
                      order: source.id,
                      identity: origin.identity,
                      mapping: origin.mapping,
                      evidence: origin.evidence,
                    },
                    {
                      layer: "api",
                      order: apiOrder.id,
                      identity: {
                        method: api.method,
                        route: api.route,
                        service: api.service,
                        responseStatus: api.responseStatus,
                        revision: api.revision,
                      },
                      mapping,
                      evidence: [api.evidenceFile, link.evidenceFile],
                    },
                    { layer: "type", order: typeOrder.id, identity: use.identity, evidence: [use.evidenceFile] },
                  ];
                  const fieldScope =
                    origin.unknown ||
                    mapping.relation !== "direct" ||
                    !link.complete ||
                    !use.complete ||
                    !use.properties.length ||
                    use.mode === "unknown" ||
                    use.mode === "type-level"
                      ? "unknown"
                      : "mapped";
                  if (
                    new Set([source.id, apiOrder.id, typeOrder.id]).size > 1 &&
                    [source.id, apiOrder.id, typeOrder.id].includes(current.id)
                  )
                    add({
                      kind: "multi-hop",
                      order: [source.id, apiOrder.id, typeOrder.id].find((id) => id !== current.id) ?? current.id,
                      result: "inconclusive",
                      destination: "type",
                      fieldScope,
                      chain,
                    });
                  for (const viewOrder of active) {
                    if (!take()) break outer;
                    for (const view of viewOrder.intent?.componentContracts ?? []) {
                      if (view.role !== "uses") continue;
                      for (const value of view.typeValueLinks?.length ? view.typeValueLinks : [undefined]) {
                        if (!take()) break outer;
                        if (
                          !value ||
                          view.identity.resolution !== "resolved" ||
                          !view.identity.revision ||
                          value.type.resolution !== "resolved" ||
                          !value.type.revision ||
                          value.type.revision !== use.identity.revision ||
                          view.identity.revision !== use.identity.revision
                        ) {
                          evidence.missing++;
                          continue;
                        }
                        if (
                          value.type.declaration !== use.identity.declaration ||
                          value.type.symbol !== use.identity.symbol
                        ) {
                          evidence.nonmatch++;
                          continue;
                        }
                        if (!pathsOverlap(value.property, mapping.property)) {
                          evidence[
                            !link.complete || !use.complete || value.relation !== "direct" ? "missing" : "nonmatch"
                          ]++;
                          continue;
                        }
                        if (
                          new Set([source.id, apiOrder.id, typeOrder.id, viewOrder.id]).size < 2 ||
                          ![source.id, apiOrder.id, typeOrder.id, viewOrder.id].includes(current.id)
                        )
                          continue;
                        add({
                          kind: "multi-hop",
                          order:
                            [source.id, apiOrder.id, typeOrder.id, viewOrder.id].find((id) => id !== current.id) ??
                            current.id,
                          result: "inconclusive",
                          destination: "react",
                          fieldScope:
                            fieldScope === "unknown" ||
                            value.relation !== "direct" ||
                            !view.complete ||
                            view.spread === "unknown" ||
                            view.spread === "partial" ||
                            view.props.some(
                              (prop) => pathsOverlap(prop.name, value.prop) && prop.state === "unknown",
                            ) ||
                            (value.prop === "children" && view.children === "unknown") ||
                            (value.prop === "ref" && view.ref === "unknown")
                              ? "unknown"
                              : "mapped",
                          chain: [
                            ...chain,
                            {
                              layer: "react",
                              order: viewOrder.id,
                              identity: { component: view.identity, site: view.site },
                              mapping: value,
                              evidence: [view.evidenceFile, value.evidenceFile],
                            },
                          ],
                        });
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return {
    findings: [...findings.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, finding]) => finding),
    comparisons,
    truncated,
    evidence,
  };
}
