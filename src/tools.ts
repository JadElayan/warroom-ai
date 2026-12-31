import { schedule } from "../rooms/schedule.ts";
import { snapshot } from "./room.ts";
import { renderBrief } from "./brief.ts";
import { check, hasApiKey, pendingDecisions, recordReview, reviewRequest, type ModelCall } from "./check.ts";
import { append, loadState, who } from "./log.ts";

// Each function is one MCP tool. They take the project root and return text for the agent to show.

/** Log a decision, then check it against earlier ones. */
export async function decide(
  root: string,
  text: string,
  area?: string,
  source: "decide" | "agent" = "decide",
  call?: ModelCall,
): Promise<string> {
  const d = append(root, { type: "decision", text, area: area || undefined, source, supersedes: [] });
  const logged = `Logged decision ${d.id} by ${who(d)}${d.area ? ` (${d.area})` : ""}: ${d.text}`;
  return `${logged}\n\n${await check(root, d.id, call)}`;
}

/** The teammate's own agent reports its verdict on a decision (the no-API-key path). */
export function recordCheck(root: string, decisionId: string, verdict: unknown, reviewToken?: string): string {
  return recordReview(root, decisionId, verdict, reviewToken);
}

/** Check anything not yet compared (such as decisions pulled from teammates), then list open conflicts. */
export async function conflicts(root: string, call?: ModelCall, maxChecks = 10): Promise<string> {
  const notes: string[] = [];
  let stalled = "";
  const useApi = hasApiKey() || Boolean(call);
  for (let i = 0; i < maxChecks; i++) {
    const next = pendingDecisions(loadState(root))[0];
    if (!next) break;
    if (!useApi) {
      const remaining = pendingDecisions(loadState(root)).length;
      return [
        reviewRequest(root, next.id),
        "",
        `After record_check, call the War Room \`conflicts\` tool again (${remaining} decision${remaining === 1 ? "" : "s"} waiting for a check, this one included).`,
      ].join("\n");
    }
    const before = loadState(root);
    const note = await check(root, next.id, call);
    notes.push(note);
    const after = loadState(root);
    if (
      after.checkedPairs.size === before.checkedPairs.size &&
      after.conflicts.size === before.conflicts.size &&
      after.active.length === before.active.length
    ) {
      stalled = note;
      break;
    }
  }

  const state = loadState(root);
  const lines: string[] = [];
  if (state.openConflicts.length === 0) lines.push("No open conflicts.");
  for (const c of state.openConflicts) {
    const a = state.decisions.get(c.decision_a);
    const b = state.decisions.get(c.decision_b);
    lines.push(
      `${c.id} (confidence ${c.confidence}): ${c.reason}`,
      `  A (${a ? who(a) : "?"}): ${a?.text}`,
      `  B (${b ? who(b) : "?"}): ${b?.text}`,
      "  Recommendation: Compare the recorded decisions and their evidence with the authors before choosing an outcome.",
      `  Resolve with /warroom:resolve ${c.id} A|B|other`,
    );
  }
  const waiting = pendingDecisions(state).length;
  if (waiting)
    lines.push(`${waiting} decision${waiting === 1 ? "" : "s"} still waiting for a check; run conflicts again.`);
  const checked = notes.filter((n) => n.startsWith("CONFLICT"));
  return [...checked, ...(checked.length ? [""] : []), ...(stalled ? [stalled] : []), ...lines].join("\n");
}

/** Settle a conflict: keep A, keep B, or replace both with new text. The outcome is saved as a decision. */
export function resolve(root: string, conflictId: string, choice: string, text?: string): string {
  const state = loadState(root);
  const c = state.conflicts.get(conflictId);
  if (!c) return `No conflict ${conflictId}.`;
  if (!state.openConflicts.some((o) => o.id === conflictId)) return `Conflict ${conflictId} is already resolved.`;
  const pick = choice.trim().toUpperCase();
  const a = state.decisions.get(c.decision_a);
  const b = state.decisions.get(c.decision_b);
  if (!a || !b) return "Conflict references a missing decision.";
  let outcome: string;
  if (pick === "A") outcome = a.text;
  else if (pick === "B") outcome = b.text;
  else if (pick === "OTHER" && text?.trim()) outcome = text.trim();
  else return "Choose A, B, or other with the text of the new decision.";

  const d = append(root, {
    type: "decision",
    text: outcome,
    area: a.area ?? b.area,
    source: "resolve",
    supersedes: [a.id, b.id],
  });
  const choiceLabel = pick === "OTHER" ? "other" : pick;
  append(root, { type: "resolution", conflict_id: conflictId, choice: choiceLabel, decision_id: d.id });
  return `Resolved ${conflictId} (${choiceLabel}). The team decision is now ${d.id}: ${outcome}`;
}

export function owner(root: string, area?: string, person?: string): string {
  if (area && person) {
    const o = append(root, { type: "owner", area, person });
    return `${o.person} now owns ${o.area} (set by ${who(o)}).`;
  }
  const owners = [...loadState(root).owners.values()].sort((a, b) => a.area.localeCompare(b.area));
  const shown = area ? owners.filter((o) => o.area.toLowerCase() === area.toLowerCase()) : owners;
  if (shown.length === 0) return area ? `Nobody owns ${area} yet.` : "No owners assigned yet.";
  return shown.map((o) => `${o.area}: ${o.person}`).join("\n");
}

export function blocked(root: string, text: string, area?: string): string {
  const b = append(root, { type: "blocker", text, area: area || undefined });
  return `Blocker ${b.id} logged by ${who(b)}: ${b.text}`;
}

export function unblock(root: string, blockerId: string): string {
  const state = loadState(root);
  const open = state.openBlockers.find((b) => b.id === blockerId);
  if (!open) {
    const ids = state.openBlockers.map((b) => b.id).join(", ") || "none";
    return `No open blocker ${blockerId}. Open blockers: ${ids}.`;
  }
  append(root, { type: "unblock", blocker_id: blockerId });
  return `Cleared blocker ${blockerId}: ${open.text}`;
}

export function goal(root: string, text?: string): string {
  if (!text) return snapshot(root)?.goal ?? loadState(root).goal?.text ?? "No goal set yet.";
  const g = append(root, { type: "goal", text });
  return `Goal set by ${who(g)}: ${g.text}`;
}

export function brief(root: string): string {
  const state = loadState(root),
    project = snapshot(root);
  if (project) {
    state.orders.clear();
    const graph = schedule(project.orders, Date.now());
    for (const o of project.orders) {
      const missing = graph
        .pending(o)
        .map((id) => project.orders.find((p) => p.id === id)?.title)
        .join(", ");
      state.orders.set(o.id, {
        title: o.title,
        assignee: project.members.find((m) => m.id === o.owner)?.name ?? o.assignee ?? "Unassigned",
        acceptance: o.acceptance + (missing ? " · Wait for " + missing : "") + (o.artifact ? " · " + o.artifact : ""),
        status: o.done ? "done" : o.owner ? "active" : "ready",
      });
    }
  }
  return renderBrief(state, 10, project?.goal);
}
