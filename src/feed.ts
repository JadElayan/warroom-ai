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
      return by + " → " + e.to_name + " · " + e.text;
    case "check":
      return "";
  }
}
