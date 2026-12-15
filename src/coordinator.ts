// The room's coordinator: reads the whole room and says what should happen next, for whom. It never
// changes code or the plan by itself; people (or their agents, when asked) act on its advice. Pure and
// free to run: no model calls, so the web dashboard computes the same advice in the browser.
import { who, type State, type Task } from "./events.ts";

type AdviceKind = "conflict" | "blocker" | "order" | "assign" | "proof" | "start";
/** One piece of advice. `to` names the person it is for, when there is one. */
export type Advice = { kind: AdviceKind; text: string; to?: string; ref?: string };

/** How many open tasks wait, directly or not, on task `id`. */
function unlocks(id: string, open: readonly Task[], seen = new Set<string>()): number {
  if (seen.has(id)) return 0; // a dependency loop must not hang the coordinator
  seen.add(id);
  return open.filter((t) => t.after === id).reduce((n, t) => n + 1 + unlocks(t.id, open, seen), 0);
}

/**
 * What the team should do next: settle conflicts, clear blockers, respect task order, give unassigned
 * tasks to whoever has the least on their plate (the tasks that unlock the most first), and ask for
 * proof on tasks marked done without any. `people` are the room's members' names.
 */
export function advise(state: State, people: readonly string[]): Advice[] {
  const out: Advice[] = [];

  for (const c of state.openConflicts) {
    const a = state.decisions.get(c.decision_a);
    const b = state.decisions.get(c.decision_b);
    const area = (a?.area ?? b?.area ?? "").toLowerCase();
    const decider = state.owners.get(area)?.person ?? a?.author;
    out.push({
      kind: "conflict",
      to: decider,
      ref: c.id,
      text: `${decider ?? "The team"} should choose between "${a?.text ?? c.decision_a}" (${a ? who(a) : "?"}) and "${b?.text ?? c.decision_b}" (${b ? who(b) : "?"}): ${c.reason} Pause edits on both sides until ${c.id} is resolved.`,
    });
  }

  for (const b of state.openBlockers)
    out.push({
      kind: "blocker",
      to: b.author,
      ref: b.id,
      text: `${b.author} is blocked: ${b.text}. Clear it before new work in ${b.area ?? "that area"}.`,
    });

  const tasks = [...state.tasks.values()];
  const open = tasks.filter((t) => t.status !== "done");
  const isDone = (id: string) => state.tasks.get(id)?.status === "done";
  const ready = open.filter((t) => !t.after || isDone(t.after) || !state.tasks.has(t.after));

  for (const t of open.filter((t) => !ready.includes(t))) {
    const first = t.after ? state.tasks.get(t.after) : undefined;
    out.push({
      kind: "order",
      to: t.assignee,
      ref: t.id,
      text: `"${t.title}" waits for "${first?.title ?? t.after ?? "?"}"${first?.assignee ? ` (${first.assignee})` : ""}; don't start it yet.`,
    });
  }

  const load = new Map(people.map((p) => [p, open.filter((t) => t.assignee === p).length]));
  const unassigned = ready
    .filter((t) => !t.assignee)
    .sort((a, b) => unlocks(b.id, open) - unlocks(a.id, open) || a.ts.localeCompare(b.ts));
  for (const t of unassigned) {
    const [person] = [...load].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    if (!person) break;
    load.set(person[0], person[1] + 1);
    const n = unlocks(t.id, open);
    out.push({
      kind: "assign",
      to: person[0],
      ref: t.id,
      text: `Give "${t.title}" to ${person[0]} (least on their plate${n ? `; it unlocks ${n} more task${n === 1 ? "" : "s"}` : ""}).${t.acceptance ? ` Done when ${t.acceptance}.` : ""}`,
    });
  }

  for (const t of tasks.filter((t) => t.status === "done" && !t.proof && t.acceptance))
    out.push({
      kind: "proof",
      to: t.assignee,
      ref: t.id,
      text: `"${t.title}" is marked done without proof. Ask ${t.assignee ?? "whoever finished it"} how they checked: ${t.acceptance}.`,
    });

  if (!tasks.length)
    out.push({
      kind: "start",
      text: state.goal
        ? `No tasks yet. Split "${state.goal.text}" into a few tasks, each with an owner and a check anyone can run.`
        : "No goal or tasks yet. Set a one-line goal, then split it into tasks with owners.",
    });

  return out;
}

export function renderAdvice(advice: readonly Advice[]): string {
  if (!advice.length) return "Nothing to coordinate: no conflicts, blockers, unassigned or unproven tasks.";
  return ["Coordinator's advice (suggestions; people decide):", ...advice.map((a) => `- ${a.text}`)].join("\n");
}
