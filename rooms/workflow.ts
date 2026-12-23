import { schedule, prerequisites } from "./schedule.ts";
import { holdsFile } from "./work.ts";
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
      ["prompt", "edit", "status", "done", "leave", "join"].includes(e.kind),
  );
  const mine = room.orders.filter((o) => o.owner === member.id && !o.done);
  let status = (mine.find((o) => o.focus) ?? mine[0])?.title ?? "Ready for the next task";
  if (recent?.type === "activity") {
    if (recent.kind === "edit" && !recent.commit && !room.orders.some((o) => o.id === recent.orderId && o.done))
      status = "Editing " + (recent.files?.[0]?.split("/").pop() ?? "a file");
    if ((recent.kind === "status" || recent.kind === "prompt") && recent.text) status = recent.text;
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
  predictive?: boolean;
  decision?: string;
};
function shared(a: Order, b: Order, now: number) {
  return a.work?.files.find(
    (file) => b.work?.files.includes(file) && holdsFile(a, file, now) && holdsFile(b, file, now),
  );
}
function independent(a: Order, b: Order, now?: number) {
  const paths = (o: Order) => [
    ...(o.work?.files ?? []),
    ...(now && o.intent && o.intent.until > now ? o.intent.files : []),
  ];
  const left = paths(a),
    right = paths(b);
  return left.length && right.length && !left.some((f) => right.includes(f));
}
function recording(order: Order) {
  return /\b(?:record|film|capture)\b.*\b(?:demo|video|walkthrough|screen|signup)\b/i.test(order.title);
}
function visual(order: Order) {
  return (
    /\b(?:ui|demo flow|sign[ -]?up|preview|site|page|app|form|layout|website|deploy|screen|frontend|interface)\b/i.test(
      order.title + " " + order.acceptance,
    ) && !/\b(?:script|shot list|storyboard|narration)\b/i.test(order.title)
  );
}
export function needsResult(orders: Order[], order: Order) {
  return visual(order) && orders.some((o) => !o.done && recording(o) && prerequisites(o).includes(order.id));
}

export function workflow(room: Pick<Board, "orders" | "feed" | "members">, now = Date.now()) {
  const graph = schedule(room.orders, now);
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
    const parallel =
      previous &&
      previous.after &&
      JSON.stringify(prerequisites(previous)) === JSON.stringify(prerequisites(order)) &&
      independent(previous, order);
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
  const ancestors = new Map(pending.map((o) => [o.id, graph.ancestors(o)]));
  for (const chain of ancestors.values()) for (const parent of chain) rank.set(parent, (rank.get(parent) ?? 0) + 1);
  const overlaps = new Map<string, { waitingOn: Order; file: string }[]>();
  for (const order of pending) {
    const blockers = [];
    for (const other of pending) {
      if (order === other || order.owner === other.owner) continue;
      const reserved = graph.reservations.get(order.id)?.get(other.id);
      const file = reserved ?? shared(order, other, now);
      if (!file || order.override?.some((x) => x.file === file && x.id === other.id && x.until > now)) continue;
      if (ancestors.get(other.id)?.has(order.id)) continue;
      const a = order.work?.firstEdits[file],
        b = other.work?.firstEdits[file];
      if (reserved || ancestors.get(order.id)?.has(other.id) || (a !== undefined && b !== undefined && b < a))
        blockers.push({ waitingOn: other, file });
    }
    overlaps.set(order.id, blockers);
  }
  const remaining = new Set(pending);
  const blocked = new Set<string>();
  while (remaining.size) {
    const ids = new Set([...remaining].map((o) => o.id));
    const ready = [...remaining].filter((o) => !graph.pending(o).some((id) => ids.has(id)));
    const eligible = ready.filter((o) => !overlaps.get(o.id)?.some((b) => remaining.has(b.waitingOn)));
    const pool = eligible.length ? eligible : ready.length ? ready : [...remaining];
    const held = (o: Order) =>
      decisions.has(o.id) || graph.pending(o).some((id) => blocked.has(id)) || !!overlaps.get(o.id)?.length;
    pool.sort(
      (a, b) =>
        Number(held(a)) - Number(held(b)) ||
        (graph.missing ? 0 : graph.duration(b) - graph.duration(a)) ||
        (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0),
    );
    const first = pool[0];
    if (!first) break;
    const peer =
      !held(first) && eligible.length
        ? pool.find((o) => o !== first && !held(o) && independent(first, o, now))
        : undefined;
    step++;
    for (const order of peer ? [first, peer] : [first]) {
      const needs = graph.pending(order);
      const prerequisite = pending.find((p) => needs.includes(p.id));
      const overlap = overlaps.get(order.id)?.reduce<{ waitingOn: Order; file: string } | undefined>((latest, b) => {
        if (!latest) return b;
        return result.findIndex((i) => i.order === latest.waitingOn) > result.findIndex((i) => i.order === b.waitingOn)
          ? latest
          : b;
      }, undefined);
      const decision = decisions.get(order.id);
      const count = rank.get(order.id) ?? 0;
      const ambiguous = !eligible.length || needs.some((id) => !orders.some((o) => o.id === id));
      const missingResult =
        recording(order) &&
        orders.find((p) => p.done && !p.artifact && visual(p) && prerequisites(order).includes(p.id));
      const onHold = !!(decision || overlap || ambiguous || missingResult);
      if (onHold || needs.some((id) => blocked.has(id))) blocked.add(order.id);
      const predictive = !!overlap && !!graph.reservations.get(order.id)?.has(overlap.waitingOn.id);
      const reason = missingResult
        ? "Waiting for a preview link from " + missingResult.title + "."
        : decision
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
                ? "Waiting for " + needs.map((id) => orders.find((p) => p.id === id)?.title).join(", ") + "."
                : !order.work?.files.length && !(order.intent && order.intent.until > now && order.intent.files.length)
                  ? "File overlap is unknown until the agent shares paths."
                  : count
                    ? "This unlocks " + String(count) + " more " + (count === 1 ? "order." : "orders.")
                    : peer
                      ? "These orders can run together because they change different files."
                      : "All known prerequisites are clear.";
      result.push({
        order,
        step,
        predictive,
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
  if (item.predictive) return "Hold before editing. " + item.reason;
  if (item.status === "Up next") return item.reason;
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
