// The Workflow tab's model: the room's work as numbered steps down one line. Pure, so it is unit-tested.
// Stage 1 builds one work item per task; the same step number means the items can run at the same time.
import type { State, Stored, Task } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";

export type WorkStatus = "merged" | "working" | "hold" | "next";

export type WorkItem = {
  id: string;
  member: string;
  agent?: string;
  /** What they asked for, in their words (stage 1: the task's title). */
  asked: string;
  /** One sentence on the result; for work not started, what it waits for or when it is done. */
  changed?: string;
  files: string[];
  status: WorkStatus;
  /** Same number = can happen at the same time. Numbers increase down the line. */
  step: number;
  /** Ids of work that must finish first. */
  after: string[];
  holdReason?: string;
  waitingOn?: string;
  commits: string[];
  updatedAt: string;
};

export type Step = { step: number; items: WorkItem[] };

const STATUS: Record<Task["status"], WorkStatus> = { done: "merged", active: "working", todo: "next" };

/** When each task reached its current status, by the room's event order. */
function statusTimes(events: readonly Stored[]): Map<string, string> {
  const times = new Map<string, string>();
  for (const e of events) {
    if (e.type === "task") times.set(e.id, e.ts);
    if (e.type === "task_status" && !times.has(`done:${e.task_id}`)) {
      times.set(e.task_id, e.ts);
      if (e.status === "done") times.set(`done:${e.task_id}`, e.ts);
    }
  }
  return times;
}

/** How many open tasks stand between `task` and work that is ready now (0 = ready now). */
function depth(task: Task, tasks: ReadonlyMap<string, Task>, seen = new Set<string>()): number {
  const first = task.after ? tasks.get(task.after) : undefined;
  if (!first || first.status === "done" || seen.has(first.id)) return 0; // a loop must not hang the page
  seen.add(task.id);
  return 1 + depth(first, tasks, seen);
}

/** The latest of each member's agent names and live files, keyed by member name (tasks name people). */
function byName(members: RoomInfo["members"], events: readonly Stored[]) {
  const names = new Map(members.map((m) => [m.id, m.name]));
  const out = new Map<string, { agent?: string; files: string[]; status?: string }>();
  for (const e of events) {
    const name = e.member ? names.get(e.member) : undefined;
    if (!name) continue;
    const now = out.get(name) ?? { files: [] };
    if (e.agent) now.agent = e.agent;
    if (e.type === "activity" && (e.kind === "status" || e.kind === "prompt")) now.status = e.text;
    if (e.type === "activity" && e.kind === "edit") now.files = [...new Set([...(e.files ?? []), ...now.files])];
    out.set(name, now);
  }
  return out;
}

/**
 * The room's tasks as work items in step order. Finished work keeps the order it finished in, one step
 * each. Open work follows: ready work shares the next step, and work that waits on other work sits one
 * step below what it waits for.
 */
export function workItems(state: State, members: RoomInfo["members"], events: readonly Stored[]): WorkItem[] {
  const times = statusTimes(events);
  const people = byName(members, events);
  const tasks = [...state.tasks.values()];
  const done = tasks
    .filter((t) => t.status === "done")
    .sort((a, b) => (times.get(`done:${a.id}`) ?? a.ts).localeCompare(times.get(`done:${b.id}`) ?? b.ts));
  const open = tasks.filter((t) => t.status !== "done");

  const item = (t: Task, step: number): WorkItem => {
    const person = t.assignee ? people.get(t.assignee) : undefined;
    const first = t.after ? state.tasks.get(t.after) : undefined;
    const waiting = t.status !== "done" && first && first.status !== "done" ? first : undefined;
    return {
      id: t.id,
      member: t.assignee ?? "Unassigned",
      agent: person?.agent,
      asked: t.title,
      changed:
        t.status === "done"
          ? t.proof
          : waiting
            ? `"${waiting.title}"${waiting.assignee ? ` (${waiting.assignee})` : ""}`
            : t.status === "active"
              ? person?.status
              : t.acceptance,
      files: t.status === "active" ? (person?.files.slice(0, 3) ?? []) : [],
      status: STATUS[t.status],
      step,
      after: t.after ? [t.after] : [],
      ...(waiting ? { waitingOn: waiting.id } : {}),
      commits: [],
      updatedAt: times.get(`done:${t.id}`) ?? times.get(t.id) ?? t.ts,
    };
  };

  return [
    ...done.map((t, i) => item(t, i + 1)),
    ...open
      .map((t) => item(t, done.length + 1 + depth(t, state.tasks)))
      .sort((a, b) => a.step - b.step || a.updatedAt.localeCompare(b.updatedAt)),
  ];
}

/** Work items grouped by step, in order. */
export function steps(items: readonly WorkItem[]): Step[] {
  const out = new Map<number, Step>();
  for (const it of items) {
    const step = out.get(it.step);
    if (step) step.items.push(it);
    else out.set(it.step, { step: it.step, items: [it] });
  }
  return [...out.values()].sort((a, b) => a.step - b.step);
}
