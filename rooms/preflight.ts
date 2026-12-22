import { functionAdvisories } from "./function-contracts.ts";
import { componentAdvisories, uniqueComponentAdvisories } from "./component-contracts.ts";
import { databaseAdvisories } from "./database-contracts.ts";
import { typeAdvisories } from "./type-contracts.ts";
import { contractAdvisories } from "./contracts.ts";
import { workflow } from "./workflow.ts";
import { recall } from "./memory.ts";
import { schedule } from "./schedule.ts";
import type { Board } from "./types.ts";

export function preflight(room: Board, member: string, id: unknown, now = Date.now()) {
  const steps = workflow(room, now),
    item = steps.find((i) => i.order.id === id && i.order.owner === member);
  if (!item) throw Error("Choose your own order.");
  const o = item.order;
  const graph = schedule(room.orders, now);
  const warnings = graph.warnings.get(o.id) ?? [];
  const available = steps
    .filter((i) => i.order !== o && (i.status === "Ready" || (i.status === "Working now" && i.order.owner === member)))
    .slice(0, 3);
  const contracts = contractAdvisories(room.orders, o);
  const types = typeAdvisories(room.orders, o);
  const databases = databaseAdvisories(room.orders, o);
  const functions = functionAdvisories(room.orders, o);
  const components = componentAdvisories(room.orders, o);
  return {
    order: o.id,
    mayStart: item.status === "Working now",
    reason: item.reason,
    waitsFor: graph.pending(o),
    warnings,
    contractAdvisories: contracts.findings,
    contractAdvisoriesTruncated: contracts.truncated,
    typeAdvisories: types.findings,
    typeAdvisoriesTruncated: types.truncated,
    databaseAdvisories: databases.findings,
    databaseAdvisoriesTruncated: databases.truncated,
    functionAdvisories: functions.findings,
    functionAdvisoriesTruncated: functions.truncated,
    componentAdvisories: uniqueComponentAdvisories(components.findings, o, room.orders, types.findings),
    componentAdvisoriesTruncated: components.truncated,
    alternatives: available.map((i) => ({ id: i.order.id, title: i.order.title })),
    context: recall(room, [
      ...(o.intent?.topics ?? []),
      ...(o.intent?.needs ?? []),
      ...(o.intent?.files ?? []),
      o.title,
    ]),
    until: o.intent?.until,
  };
}
