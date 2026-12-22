import { pathsOverlap } from "./contracts.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { TypeReference } from "./type-contracts.ts";
import type { Order } from "./types.ts";

type Use = Extract<ComponentReference, { role: "uses" }>;
type Change = Extract<TypeReference, { role: "changes" }>;
export type CrossContractAdvisory = {
  order: string;
  result: "inconclusive";
  site: Use["site"];
  component: Use["identity"];
  propsType: Change["identity"];
  changes: Change["changes"];
  evidence: string[];
};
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
): { findings: CrossContractAdvisory[]; truncated: boolean } {
  if (current.done) return { findings: [], truncated: false };
  const findings = new Map<string, CrossContractAdvisory>();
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
    }
  }
  const ordered = [...findings.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, entry]) => entry);
  return { findings: ordered.slice(0, findingLimit), truncated: truncated || ordered.length > findingLimit };
}
