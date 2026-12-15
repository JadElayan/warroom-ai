import { describeMessage } from "./messages.ts";
// How room events read to people and agents: one-line descriptions, who is on what right now,
// and teammate updates this agent hasn't seen. Pure functions over events, shared with the web app.
import { who, type DecisionEvent, type Stored } from "./events.ts";

/** One line for a room event. */
export function describe(e: Stored, decisions?: ReadonlyMap<string, DecisionEvent>): string {
  const by = who(e);
  switch (e.type) {
    case "activity":
      switch (e.kind) {
        case "status":
          return `${by} is working on: ${e.text ?? ""}`;
        case "prompt":
          return `${by} asked their agent: "${e.text ?? ""}"`;
        case "edit":
          return `${by} edited ${(e.files ?? []).join(", ")}`;
        case "commit":
          return by + " committed " + (e.commit ?? "");
        case "done":
          return `${by}'s agent finished: ${e.text ?? ""}`;
        case "join":
          return `${by} ${e.text ?? "joined the room"}`;
        case "leave":
          return `${by} left the room`;
      }
      break;
    case "decision":
      return `${by} decided${e.area ? ` (${e.area})` : ""}: ${e.text} [${e.id}]`;
    case "conflict": {
      const a = decisions?.get(e.decision_a)?.text ?? e.decision_a;
      const b = decisions?.get(e.decision_b)?.text ?? e.decision_b;
      return `CONFLICT ${e.id}: ${e.reason} ("${a}" vs "${b}"). Settle with /warroom:resolve ${e.id} A|B|other`;
    }
    case "resolution":
      return `${by} resolved conflict ${e.conflict_id} (${e.choice})`;
    case "owner":
      return `${by} set owner: ${e.person} owns ${e.area}`;
    case "blocker":
      return `${by} is blocked: ${e.text} [${e.id}]`;
    case "unblock":
      return `${by} cleared blocker ${e.blocker_id}`;
    case "goal":
      return `${by} set the goal: ${e.text}`;
    case "supersede":
      return `${by} replaced decision ${e.replaces} with ${e.decision_id}`;
    case "task":
      return `${by} added task ${e.id}: ${e.title}${e.assignee ? ` (for ${e.assignee})` : ""}`;
    case "task_status":
      return `${by} marked task ${e.task_id} ${e.status}`;
    case "kickoff":
      return by + " planned " + String(e.orders.length) + " orders";
    case "progress":
      return by + " marked " + e.order_id + " " + e.status;
    case "task_assign":
      return by + " assigned " + e.task_id + " to " + e.assignee;
    case "message":
      return describeMessage(e);
    case "check":
      return "";
  }
}

export function unseen(
  events: readonly Stored[],
  member: string,
  seen: number,
  limit = 15,
  skip: ReadonlySet<string> = new Set(),
): string[] {
  const decisions = new Map(events.flatMap((e) => (e.type === "decision" ? [[e.id, e] as const] : [])));
  const lines: string[] = [];
  let lastEdit: { by: string; files: Set<string> } | null = null;
  for (const e of events) {
    if ((e.seq ?? 0) <= seen || e.member === member || skip.has(e.id)) continue;
    if (e.type === "message" && e.to_member !== null && e.to_member !== member) continue;
    if (e.type === "activity" && e.kind === "edit") {
      if (lastEdit?.by === who(e)) {
        (e.files ?? []).forEach((f) => lastEdit?.files.add(f));
        lines[lines.length - 1] = `${who(e)} edited ${[...lastEdit.files].slice(0, 8).join(", ")}`;
        continue;
      }
      lastEdit = { by: who(e), files: new Set(e.files) };
    } else lastEdit = null;
    const line = describe(e, decisions);
    if (line) lines.push(line);
  }
  const shown = lines.slice(-limit);
  if (lines.length > shown.length) shown.unshift(`(${lines.length - shown.length} earlier updates not shown)`);
  return shown;
}
