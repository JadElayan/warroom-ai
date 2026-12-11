import { renderBrief } from "./brief.ts";
import { append, loadState } from "./log.ts";

// Each function is one MCP tool. They take the project root and return text for the agent to show.

export function decide(root: string, text: string, area?: string, source: "decide" | "agent" = "decide"): string {
  const d = append(root, { type: "decision", text, area: area || undefined, source, supersedes: [] });
  return `Logged decision ${d.id} by ${d.author}${d.area ? ` (${d.area})` : ""}: ${d.text}`;
}

export function owner(root: string, area?: string, person?: string): string {
  if (area && person) {
    const o = append(root, { type: "owner", area, person });
    return `${o.person} now owns ${o.area} (set by ${o.author}).`;
  }
  const owners = [...loadState(root).owners.values()].sort((a, b) => a.area.localeCompare(b.area));
  const shown = area ? owners.filter((o) => o.area.toLowerCase() === area.toLowerCase()) : owners;
  if (shown.length === 0) return area ? `Nobody owns ${area} yet.` : "No owners assigned yet.";
  return shown.map((o) => `${o.area}: ${o.person}`).join("\n");
}

export function blocked(root: string, text: string, area?: string): string {
  const b = append(root, { type: "blocker", text, area: area || undefined });
  return `Blocker ${b.id} logged by ${b.author}: ${b.text}`;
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
  if (!text) return loadState(root).goal?.text ?? "No goal set yet.";
  const g = append(root, { type: "goal", text });
  return `Goal set by ${g.author}: ${g.text}`;
}

export function brief(root: string): string {
  return renderBrief(loadState(root));
}
