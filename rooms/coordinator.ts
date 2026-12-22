import { workflow } from "./workflow.ts";
import { schedule } from "./schedule.ts";
import { replay } from "./replay.ts";
import type { Board } from "./types.ts";
export function plan(room: Board, now = Date.now()) {
  const state = replay((room.feed ?? []).flatMap((e) => (e.type === "activity" ? [] : [e])));
  const pending = room.orders.filter((o) => !o.done);
  const graph = schedule(room.orders, now);
  const steps = workflow(room, now);
  const queue = steps.filter((i) => i.status === "Ready" || i.status === "Working now").map((i) => i.order);
  const waiting = pending.filter((o) => !queue.includes(o));
  const assigned = new Map(room.members.map((m) => [m.id, pending.filter((o) => o.owner === m.id).length]));
  const unlocks = (id: string) => waiting.filter((o) => graph.ancestors(o).has(id)).length;
  const split = queue.map((o) => {
    const owner =
      room.members.find((m) => m.id === o.owner) ??
      [...room.members].sort((a, b) => (assigned.get(a.id) ?? 0) - (assigned.get(b.id) ?? 0))[0];
    if (!owner) throw Error("Room has no members");
    if (!o.owner) assigned.set(owner.id, (assigned.get(owner.id) ?? 0) + 1);
    return { owner, order: o, count: unlocks(o.id) };
  });
  return { state, split, waiting, steps, graph };
}
export function advise(room: Board, question: string, now = Date.now()) {
  const { state, split, waiting, steps, graph } = plan(room, now);
  const q = question.toLowerCase();
  const notes: string[] = [];
  const deadline = Date.parse(room.deadline);
  if (graph.minutes && Number.isFinite(deadline) && now + graph.minutes * 60000 > deadline) {
    const next = split.find(({ order }) => graph.duration(order) === graph.minutes);
    const late = Math.ceil((now + graph.minutes * 60000 - deadline) / 60000);
    notes.push(
      "Deadline at risk by at least " +
        String(late) +
        " min. " +
        (next
          ? "Prioritize " + next.order.title + " with " + next.owner.name + "."
          : "Resolve the blocked steps first.") +
        (graph.missing ? " Some tasks still need estimates." : ""),
    );
  }
  for (const group of graph.integration.values())
    for (const warning of group) if (notes.length < 4 && !notes.includes(warning)) notes.push(warning);
  for (const c of state.openConflicts) {
    const a = state.decisions.get(c.decision_a),
      b = state.decisions.get(c.decision_b);
    const owner =
      state.owners.get((a?.area || b?.area || "").toLowerCase())?.person || a?.author || "the project owner";
    notes.push(
      "Ask " +
        owner +
        " to choose between “" +
        (a?.text ?? c.decision_a) +
        "” and “" +
        (b?.text ?? c.decision_b) +
        "”. " +
        c.reason +
        " Pause overlapping edits until the team resolves " +
        c.id +
        ".",
    );
  }
  for (const b of state.openBlockers) notes.push("Unblock " + b.author + " first. " + b.text);
  if (/conflict|block|fix/.test(q) && !notes.length && !waiting.length)
    notes.push("No unresolved conflicts or explicit blockers are recorded.");
  for (const o of waiting) {
    const waits = graph
      .pending(o)
      .map((id) => room.orders.find((p) => p.id === id)?.title)
      .filter(Boolean);
    if (waits.length) notes.push("Finish “" + waits.join("” and “") + "” before starting “" + o.title + "”.");
    else notes.push(o.title + " · " + (steps.find((i) => i.order === o)?.reason ?? "Review prerequisites."));
  }
  if (/deploy|preview|demo|slide|pitch|prd/.test(q)) {
    for (const o of room.orders)
      if (o.preview || o.artifact) notes.push(o.title + " · " + (o.artifact || o.preview?.state || "Waiting"));
    for (const [kind, url] of Object.entries(room.resources ?? {})) notes.push(kind + " · " + url);
  }
  if (/decision|agreed/.test(q)) notes.push(...state.active.slice(-5).map((d) => d.author + " · " + d.text));
  if (/goal|deadline/.test(q))
    notes.unshift([room.goal || "No goal set yet.", room.deadline].filter(Boolean).join(" "));
  for (const { owner, order, count } of split)
    notes.push(
      (order.owner ? "Keep " : "Suggest ") +
        owner.name +
        " on " +
        order.title +
        (count ? " to unlock " + String(count) + (count === 1 ? " more order" : " more orders") : "") +
        ". Verify that " +
        order.acceptance,
    );
  return (
    notes.join("\n\n") ||
    (room.orders.length
      ? "All orders complete. Check the final handoff."
      : "Start with one testable order" +
        (room.goal ? " for “" + room.goal + "”" : "") +
        ". Assign a reviewer and define what they can open or run.")
  );
}
