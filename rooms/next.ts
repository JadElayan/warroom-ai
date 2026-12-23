import type { Board } from "./types.ts";
import { workflow } from "./workflow.ts";

const same = (a: string, b?: string) => a.trim().toLowerCase() === b?.trim().toLowerCase();

/**
 * What one person's agent should do now. Own steps come first, then the first free step nobody else is
 * named for. "wait" means a step may open up later, "done" that nothing is left for this person.
 */
export function nextStep(room: Pick<Board, "orders" | "feed" | "members">, member: string, skip = new Set<string>()) {
  const name = room.members.find((m) => m.id === member)?.name ?? "";
  const items = workflow(room).filter(({ order: o }) => {
    if (o.done || o.preview || skip.has(o.id)) return false;
    return o.owner ? o.owner === member : !o.assignee || same(name, o.assignee);
  });
  const own = items.filter((i) => i.status === "Working now");
  const order = (own.find((i) => i.order.focus) ?? own[0] ?? items.find((i) => i.status === "Ready"))?.order;
  if (order) return { kind: "work" as const, order };
  const first = items[0];
  return first ? { kind: "wait" as const, reason: first.reason } : { kind: "done" as const };
}
