import type { WarEvent, DecisionEvent, OwnerEvent, BlockerEvent, GoalEvent, ConflictEvent, Order } from "../src/log.ts";
type Kickoff = Extract<WarEvent, { type: "kickoff" }>;
type Progress = Extract<WarEvent, { type: "progress" }>;
export type State = {
  orders: Map<string, Order & { status: "ready" | "active" | "done" }>;
  goal?: GoalEvent | Kickoff;
  decisions: Map<string, DecisionEvent>;
  active: DecisionEvent[];
  owners: Map<string, OwnerEvent>;
  openBlockers: BlockerEvent[];
  conflicts: Map<string, ConflictEvent>;
  openConflicts: ConflictEvent[];
  checkedPairs: Set<string>;
};

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Rebuild the current state from the log. */
export function replay(events: WarEvent[]): State {
  const decisions = new Map<string, DecisionEvent>();
  const superseded = new Set<string>();
  const owners = new Map<string, OwnerEvent>();
  const blockers = new Map<string, BlockerEvent>();
  const unblocked = new Set<string>();
  const conflicts = new Map<string, ConflictEvent>();
  const resolved = new Set<string>();
  const checkedPairs = new Set<string>();
  let goal: State["goal"];
  const orders: State["orders"] = new Map();
  const progress = new Map<string, Progress["status"]>();

  for (const e of events) {
    switch (e.type) {
      case "decision":
        decisions.set(e.id, e);
        e.supersedes.forEach((id) => superseded.add(id));
        break;
      case "check":
        e.against.forEach((id) => checkedPairs.add(pairKey(e.decision_id, id)));
        break;
      case "conflict":
        conflicts.set(e.id, e);
        break;
      case "resolution":
        resolved.add(e.conflict_id);
        break;
      case "owner":
        owners.set(e.area.toLowerCase(), e);
        break;
      case "blocker":
        blockers.set(e.id, e);
        break;
      case "unblock":
        unblocked.add(e.blocker_id);
        break;
      case "progress":
        if (progress.get(e.order_id) !== "done") progress.set(e.order_id, e.status);
        break;
      case "kickoff":
        e.orders.forEach((order, i) => orders.set(`${e.id}/${i + 1}`, { ...order, status: "ready" }));
        goal = e;
        break;
      case "goal":
        goal = e;
        break;
      case "supersede":
        superseded.add(e.replaces);
        break;
    }
  }

  const active = [...decisions.values()].filter((d) => !superseded.has(d.id));
  for (const [id, order] of orders) order.status = progress.get(id) ?? "ready";
  return {
    orders,
    goal,
    decisions,
    active,
    owners,
    openBlockers: [...blockers.values()].filter((b) => !unblocked.has(b.id)),
    conflicts,
    openConflicts: [...conflicts.values()].filter((c) => !resolved.has(c.id)),
    checkedPairs,
  };
}
