import { pendingDecisions } from "./check.ts";
import { who, type State } from "./events.ts";

const day = (ts: string) => ts.slice(0, 16).replace("T", " ");

/** A short project brief, blockers first, that can be pasted into any agent as context. */
export function renderBrief(state: State, recent = 10): string {
  const out: string[] = ["# War Room brief", ""];

  out.push("## Blockers");
  if (state.openBlockers.length === 0) out.push("None.");
  for (const b of state.openBlockers) out.push(`- [${b.id}] ${b.text} (${who(b)}${b.area ? `, ${b.area}` : ""})`);
  out.push("");

  out.push("## Goal", state.goal ? state.goal.text : "Not set. Use /warroom:goal to set one.", "");

  const open = [...state.tasks.values()].filter((t) => t.status !== "done");
  if (open.length) {
    out.push("## Tasks");
    for (const t of open)
      out.push(
        `- [${t.id}] ${t.status} · ${t.assignee ?? "unassigned"} · ${t.title}${t.acceptance ? ` (done when: ${t.acceptance})` : ""}${t.after ? ` (after ${t.after})` : ""}`,
      );
    out.push("");
  }

  out.push("## Owners");
  if (state.owners.size === 0) out.push("None assigned.");
  for (const o of [...state.owners.values()].sort((a, b) => a.area.localeCompare(b.area))) {
    out.push(`- ${o.area}: ${o.person}`);
  }
  out.push("");

  out.push("## Open questions");
  if (state.openConflicts.length === 0) out.push("None.");
  for (const c of state.openConflicts) {
    const a = state.decisions.get(c.decision_a);
    const b = state.decisions.get(c.decision_b);
    out.push(
      `- [${c.id}] ${a ? who(a) : "?"}: "${a?.text ?? c.decision_a}" vs ${b ? who(b) : "?"}: "${b?.text ?? c.decision_b}"`,
    );
  }
  const waiting = pendingDecisions(state).length;
  if (waiting)
    out.push(`${waiting} decision${waiting === 1 ? "" : "s"} not checked for conflicts yet. Run /warroom:conflicts.`);
  out.push("");

  out.push("## Recent decisions");
  const latest = state.active.slice(-recent).reverse();
  if (latest.length === 0) out.push("None yet.");
  for (const d of latest) out.push(`- [${d.id}] ${d.text} (${who(d)}${d.area ? `, ${d.area}` : ""}, ${day(d.ts)})`);

  return out.join("\n");
}
