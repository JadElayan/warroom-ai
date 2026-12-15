import { subagentNotice } from "./subagents.ts";
import type { Board, Member, Order } from "./types.ts";

export function presence(room: Board, member: Member, now: number) {
  const last = Date.parse(member.synced ?? "");
  const elapsed = Math.floor((now - last) / 60000);
  const online = !!member.agent && elapsed < 5;
  const recent = room.feed?.findLast(
    (e) =>
      e.member === member.id &&
      !subagentNotice(e) &&
      e.type === "activity" &&
      ["edit", "status", "done", "leave", "join"].includes(e.kind),
  );
  let status = room.orders.find((o) => o.owner === member.id && !o.done)?.title ?? "Ready for the next task";
  if (recent?.type === "activity") {
    if (recent.kind === "edit" && !recent.commit && !room.orders.some((o) => o.id === recent.orderId && o.done))
      status = "Editing " + (recent.files?.[0]?.split("/").pop() ?? "a file");
    if (recent.kind === "status" && recent.text) status = recent.text;
    if (recent.kind === "leave") return { online: false, status: "Offline" };
  }
  return {
    online,
    status: online
      ? status
      : member.agent && Number.isFinite(elapsed)
        ? "Offline for " + String(elapsed) + " min"
        : "Agent not connected",
  };
}
import { replay } from "./replay.ts";
export type Item = {
  order: Order;
  step: number;
  status: "Working now" | "On hold" | "Ready" | "Up next" | "Complete";
  reason: string;
  waitingOn?: Order;
  file?: string;
  decision?: string;
};
export function dependsOn(orders: Order[], order: Order, id: string) {
  const seen = new Set<string>();
  let after = order.after;
  while (after && !seen.has(after)) {
    if (after === id) return true;
    seen.add(after);
    after = orders.find((o) => o.id === after)?.after ?? "";
  }
  return false;
}
function shared(a: Order, b: Order) {
  return a.work?.files.find((file) => b.work?.files.includes(file));
}
function independent(a: Order, b: Order) {
  return a.work?.files.length && b.work?.files.length && !shared(a, b);
}
export function workflow(room: Pick<Board, "orders" | "feed" | "members">) {
  const { orders } = room,
    feed = room.feed ?? [];
  const { openConflicts } = replay(feed.flatMap((e) => (e.type === "activity" ? [] : [e])));
  const decisions = new Map<string, string>();
  for (const conflict of openConflicts) {
    for (const id of [conflict.decision_a, conflict.decision_b]) {
      const event = feed.find((e) => e.id === id);
      if (event?.type !== "decision") continue;
      const member = event.member ?? room.members.find((m) => m.name === event.author)?.id;
      for (const o of orders) {
        if ((member && o.owner === member) || (event.area && o.work?.files.includes(event.area)))
          decisions.set(o.id, conflict.reason);
      }
    }
  }
  const result: Item[] = [];
  let step = 0;
  let previous: Order | undefined;
  for (const order of orders
    .filter((o) => o.done)
    .sort((a, b) => (a.finishedAt ?? "").localeCompare(b.finishedAt ?? ""))) {
    const parallel = previous && previous.after && previous.after === order.after && independent(previous, order);
    if (!parallel) step++;
    result.push({
      order,
      step,
      status: "Complete",
      reason: parallel
        ? "These handoffs followed the same prerequisite and changed different files."
        : order.finishedAt
          ? "Placed in the order the team completed its handoffs."
          : "The completion time is unknown, so the original order is shown.",
    });
    previous = parallel ? undefined : order;
  }
  const pending = orders.filter((o) => !o.done);
  const rank = new Map<string, number>();
  const parents = new Map(pending.map((o) => [o.id, o.after]));
  const ancestors = new Map<string, Set<string>>();
  for (const order of pending) {
    const chain = new Set<string>();
    let parent = order.after;
    while (parent && parents.has(parent) && !chain.has(parent)) {
      chain.add(parent);
      rank.set(parent, (rank.get(parent) ?? 0) + 1);
      parent = parents.get(parent) ?? "";
    }
    ancestors.set(order.id, chain);
  }
  const overlaps = new Map<string, { waitingOn: Order; file: string }[]>();
  for (const order of pending) {
    const blockers = [];
    for (const other of pending) {
      if (order === other || order.owner === other.owner) continue;
      const file = shared(order, other);
      if (!file) continue;
      if (ancestors.get(other.id)?.has(order.id)) continue;
      const a = order.work?.firstEdits[file],
        b = other.work?.firstEdits[file];
      if (ancestors.get(order.id)?.has(other.id) || (a !== undefined && b !== undefined && b < a))
        blockers.push({ waitingOn: other, file });
    }
    overlaps.set(order.id, blockers);
  }
  const remaining = new Set(pending);
  const blocked = new Set<string>();
  while (remaining.size) {
    const ids = new Set([...remaining].map((o) => o.id));
    const ready = [...remaining].filter((o) => !ids.has(o.after));
    const eligible = ready.filter((o) => !overlaps.get(o.id)?.some((b) => remaining.has(b.waitingOn)));
    const pool = eligible.length ? eligible : ready.length ? ready : [...remaining];
    const held = (o: Order) => decisions.has(o.id) || blocked.has(o.after) || !!overlaps.get(o.id)?.length;
    pool.sort((a, b) => Number(held(a)) - Number(held(b)) || (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0));
    const first = pool[0];
    if (!first) break;
    const peer =
      !held(first) && eligible.length ? pool.find((o) => o !== first && !held(o) && independent(first, o)) : undefined;
    step++;
    for (const order of peer ? [first, peer] : [first]) {
      const prerequisite = pending.find((p) => p.id === order.after);
      const overlap = overlaps.get(order.id)?.reduce<{ waitingOn: Order; file: string } | undefined>((latest, b) => {
        if (!latest) return b;
        return result.findIndex((i) => i.order === latest.waitingOn) > result.findIndex((i) => i.order === b.waitingOn)
          ? latest
          : b;
      }, undefined);
      const decision = decisions.get(order.id);
      const count = rank.get(order.id) ?? 0;
      const ambiguous = !eligible.length || !!(order.after && !orders.some((o) => o.id === order.after));
      const onHold = !!(decision || overlap || ambiguous);
      if (onHold || blocked.has(order.after)) blocked.add(order.id);
      const reason = decision
        ? "Resolve the conflicting decisions first. " + decision
        : ambiguous
          ? "The constraints conflict or a prerequisite is missing. Review the order together."
          : overlap
            ? "Wait for " +
              (room.members.find((m) => m.id === overlap.waitingOn.owner)?.name ?? "the first editor") +
              " to finish changes to " +
              overlap.file +
              "."
            : prerequisite
              ? "Waiting for step " + String(result.find((r) => r.order === prerequisite)?.step ?? "?") + " to finish."
              : !order.work?.files.length
                ? "File overlap is unknown until the agent shares paths."
                : count
                  ? "This unlocks " + String(count) + " more " + (count === 1 ? "order." : "orders.")
                  : peer
                    ? "These orders can run together because they change different files."
                    : "All known prerequisites are clear.";
      result.push({
        order,
        step,
        reason,
        status: onHold ? "On hold" : prerequisite ? "Up next" : order.owner ? "Working now" : "Ready",
        decision,
        ...(decision || ambiguous ? {} : overlap),
      });
      remaining.delete(order);
    }
  }
  return result;
}

export function turnNotice(item: Item, members: Member[]) {
  if (item.status === "On hold") return "Hold your commit. " + item.reason;
  if (item.status !== "Working now" || !item.order.releasedBy) return "";
  const who = members.find((m) => m.id === item.order.releasedBy)?.name ?? "Your teammate";
  return "Your turn. " + who + " finished. Review the latest changes before committing.";
}
export function agentNotices(room: Pick<Board, "orders" | "members" | "feed">, member: string) {
  return workflow(room)
    .filter((i) => i.order.owner === member)
    .flatMap((i) => {
      const text = turnNotice(i, room.members);
      return text ? [{ order: i.order.id, notice: text }] : [];
    });
}
