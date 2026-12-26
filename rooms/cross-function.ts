import { routeRelation } from "./contracts.ts";
import type { ContractReference } from "./contracts.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { FunctionReference } from "./function-contracts.ts";
import type { Order } from "./types.ts";

type Call = Extract<FunctionReference, { role: "calls" }>;
type Changed = Extract<FunctionReference, { role: "changes" }>;
type ComponentUse = Extract<ComponentReference, { role: "uses" }>;
type ReturnLink = NonNullable<Call["returnLinks"]>[number];
type CallbackLink = NonNullable<ComponentUse["callbackLinks"]>[number];
type Relation = "inconclusive" | "nonmatch" | "missing";
export type FunctionCrossAdvisory = {
  kind: "function-api" | "function-react";
  order: string;
  result: "inconclusive";
  function: Changed["identity"];
  site: { line: number; column: number };
  target: unknown;
  changes: {
    kind: string;
    position?: number;
    positionTo?: number;
    maxArguments?: number;
    requirement?: string;
    renamedTo?: string;
    semanticMapping?: string;
  }[];
  evidence: string[];
};

function describeChange(change: Changed["changes"][number]) {
  return {
    kind: change.kind,
    ...("position" in change ? { position: change.position } : {}),
    ...("positionTo" in change ? { positionTo: change.positionTo } : {}),
    ...("maxArguments" in change && change.maxArguments !== undefined ? { maxArguments: change.maxArguments } : {}),
    ...("requirement" in change ? { requirement: change.requirement } : {}),
    ...("renamedTo" in change ? { renamedTo: change.renamedTo } : {}),
    ...("semanticMapping" in change ? { semanticMapping: change.semanticMapping } : {}),
  };
}
function apiMatchesLink(api: ContractReference, link: ReturnLink) {
  return (
    api.role === "provider" &&
    api.service === link.service &&
    api.method.toUpperCase() === link.method.toUpperCase() &&
    api.revision === link.revision &&
    routeRelation(api.route, link.route) === "same"
  );
}
function functionRelation(identity: Call["identity"], changed: Changed): Relation | "same" {
  const other = changed.identity;
  if (
    identity.resolution !== "resolved" ||
    other.resolution !== "resolved" ||
    !identity.revision ||
    !other.revision ||
    identity.revision !== other.revision
  )
    return "missing";
  if (identity.declaration !== other.declaration) return "nonmatch";
  if (
    identity.symbol === other.symbol ||
    changed.changes.some((c) => c.kind === "rename" && c.renamedTo === identity.symbol)
  )
    return "same";
  return "nonmatch";
}
function functionApiRelation(
  call: Call,
  changed: Changed,
  link: ReturnLink | undefined,
  apis: ContractReference[],
): Relation {
  if (!link || call.returnUse === "ignored") return "missing";
  if (call.identity.resolution !== "resolved" || call.identity.revision !== link.revision) return "missing";
  const possible = apis.filter((api) => apiMatchesLink(api, link));
  if (possible.length === 0 || possible.some((api) => api.responseStatus === undefined)) return "missing";
  const matching = possible.filter((api) => api.responseStatus === link.responseStatus);
  if (matching.length > 1) return "missing";
  const identity = functionRelation(call.identity, changed);
  if (identity !== "same") return identity;
  return matching.length === 1 ? "inconclusive" : "nonmatch";
}
function functionReactRelation(use: ComponentUse, changed: Changed, link: CallbackLink | undefined): Relation {
  if (!link || use.identity.resolution !== "resolved" || !use.identity.revision) return "missing";
  if (link.identity.resolution !== "resolved" || link.identity.revision !== use.identity.revision) return "missing";
  const identity = functionRelation(link.identity, changed);
  if (identity !== "same") return identity;
  return "inconclusive";
}
export function functionCrossAdvisories(orders: Order[], current: Order, budget: number) {
  let comparisons = 0,
    truncated = false;
  const evidence = { missing: 0, nonmatch: 0 };
  const found = new Map<string, FunctionCrossAdvisory>();
  const others = orders
    .filter((order) => !order.done && order.id !== current.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  outer: for (const other of others)
    for (const [caller, provider] of [
      [current, other],
      [other, current],
    ] as const) {
      for (const changed of provider.intent?.functionContracts ?? []) {
        if (changed.role !== "changes") continue;
        const changes = changed.changes.map(describeChange);
        for (const call of caller.intent?.functionContracts ?? []) {
          if (call.role !== "calls") continue;
          for (const link of call.returnLinks?.length ? call.returnLinks : [undefined]) {
            if (comparisons >= budget) {
              truncated = true;
              break outer;
            }
            comparisons++;
            const result = functionApiRelation(call, changed, link, caller.intent?.contracts ?? []);
            if (result !== "inconclusive" || !link) {
              if (result !== "inconclusive") evidence[result]++;
              continue;
            }
            const api = (caller.intent?.contracts ?? []).find(
              (candidate) => apiMatchesLink(candidate, link) && candidate.responseStatus === link.responseStatus,
            );
            if (!api) continue;
            const entry: FunctionCrossAdvisory = {
              kind: "function-api",
              order: other.id,
              result: "inconclusive",
              function: changed.identity,
              site: call.site,
              target: {
                method: link.method.toUpperCase(),
                route: link.route,
                service: link.service,
                responseStatus: link.responseStatus,
                revision: link.revision,
                mappings: link.mappings,
                complete: link.complete,
              },
              changes,
              evidence: [call.evidenceFile, link.evidenceFile, api.evidenceFile, changed.evidenceFile],
            };
            found.set(JSON.stringify([entry, caller.id, provider.id]), entry);
          }
        }
        for (const use of caller.intent?.componentContracts ?? []) {
          if (use.role !== "uses") continue;
          for (const link of use.callbackLinks?.length ? use.callbackLinks : [undefined]) {
            if (comparisons >= budget) {
              truncated = true;
              break outer;
            }
            comparisons++;
            const result = functionReactRelation(use, changed, link);
            if (result !== "inconclusive" || !link) {
              if (result !== "inconclusive") evidence[result]++;
              continue;
            }
            const entry: FunctionCrossAdvisory = {
              kind: "function-react",
              order: other.id,
              result: "inconclusive",
              function: changed.identity,
              site: use.site,
              target: { component: use.identity, property: link.property, binding: link.binding },
              changes,
              evidence: [use.evidenceFile, link.evidenceFile, changed.evidenceFile],
            };
            found.set(JSON.stringify([entry, caller.id, provider.id]), entry);
          }
        }
      }
    }
  return {
    findings: [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value),
    comparisons,
    truncated,
    evidence,
  };
}
