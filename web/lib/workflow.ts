// The Workflow tab's model: the room's work as numbered steps down one line. Pure, so it is unit-tested.
// One work item is one piece of work, not one prompt: a person's prompts, edits and the commit they led to
// become one item, and a task claims the pieces its assignee did while it was open.
import type { ActivityEvent, State, Stored, Task } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";

export type WorkStatus = "merged" | "working" | "hold" | "next";

export type WorkItem = {
  id: string;
  member: string;
  agent?: string;
  /** What they asked for, in their words: their first prompt, else the task's title or the commit's subject. */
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
  /** Every prompt behind this piece of work, oldest first (already scrubbed of secrets). */
  prompts: string[];
  /** Short hashes, oldest first. */
  commits: string[];
  /** The task this work belongs to, when it differs from what was asked. */
  task?: string;
  updatedAt: string;
};

export type Step = { step: number; items: WorkItem[] };

/** One person's run of prompts and edits, closed by the commit(s) it led to. */
type Piece = {
  id: string;
  member: string;
  agent?: string;
  prompts: string[];
  files: string[];
  commits: { sha: string; subject: string }[];
  reply?: string;
  status?: string;
  start: string;
  updated: string;
};

const ACTIVE_MS = 30 * 60_000;
const union = (a: readonly string[], b: readonly string[] = []) => [...new Set([...a, ...b])];

/**
 * Each member's activity cut into pieces of work: a prompt after a commit starts a new piece, and so
 * does a task of theirs starting or finishing. `ids` maps member names (tasks name people) to ids.
 */
function pieces(events: readonly Stored[], ids: ReadonlyMap<string, string>): Piece[] {
  const out: Piece[] = [];
  const current = new Map<string, Piece>();
  const assignee = new Map<string, string>();
  for (const e of events) {
    if (e.type === "task" && e.assignee) assignee.set(e.id, e.assignee);
    if (e.type === "task_assign") assignee.set(e.task_id, e.assignee);
    if (e.type === "task_status") {
      const member = ids.get(assignee.get(e.task_id) ?? "");
      if (member) current.delete(member);
    }
    if (e.type !== "activity" || !e.member) continue;
    const a: ActivityEvent = e;
    if (a.kind === "join" || a.kind === "leave") continue;
    let piece = current.get(e.member);
    if (!piece || (a.kind === "prompt" && piece.commits.length > 0)) {
      piece = { id: `w-${e.id}`, member: e.member, prompts: [], files: [], commits: [], start: e.ts, updated: e.ts };
      current.set(e.member, piece);
      out.push(piece);
    }
    piece.updated = e.ts;
    if (e.agent) piece.agent = e.agent;
    if (a.kind === "prompt" && a.text) piece.prompts.push(a.text);
    if (a.kind === "edit") piece.files = union(piece.files, a.files);
    if ((a.kind === "commit" || a.kind === "edit") && a.commit) {
      piece.commits.push({ sha: a.commit, subject: a.text || "Committed changes" });
      piece.files = union(piece.files, a.files);
    }
    if (a.kind === "done") piece.reply = a.text;
    if (a.kind === "status") piece.status = a.text;
  }
  // A piece that is only status lines is not work yet.
  return out.filter((p) => p.prompts.length || p.files.length || p.commits.length);
}

/** When each task started and finished, by the room's event order. */
function taskTimes(events: readonly Stored[]) {
  const started = new Map<string, string>();
  const finished = new Map<string, string>();
  for (const e of events) {
    if (e.type === "task") started.set(e.id, e.ts);
    if (e.type !== "task_status" || finished.has(e.task_id)) continue;
    if (e.status === "active") started.set(e.task_id, e.ts);
    if (e.status === "done") finished.set(e.task_id, e.ts);
  }
  return { started, finished };
}

/** How many open tasks stand between `task` and work that is ready now (0 = ready now). */
function depth(task: Task, tasks: ReadonlyMap<string, Task>, seen = new Set<string>()): number {
  const first = task.after ? tasks.get(task.after) : undefined;
  if (!first || first.status === "done" || seen.has(first.id)) return 0; // a loop must not hang the page
  seen.add(task.id);
  return 1 + depth(first, tasks, seen);
}

/** Members' latest agent and status line, keyed by member id. */
function latest(events: readonly Stored[]) {
  const out = new Map<string, { agent?: string; status?: string; last: string }>();
  for (const e of events) {
    if (!e.member) continue;
    const now = out.get(e.member) ?? { last: e.ts };
    now.last = e.ts;
    if (e.agent) now.agent = e.agent;
    if (e.type === "activity" && e.kind === "status") now.status = e.text;
    out.set(e.member, now);
  }
  return out;
}

/** Several pieces as one: what was asked first, everything done since. */
function merge(list: readonly Piece[]) {
  return {
    prompts: list.flatMap((p) => p.prompts),
    files: list.reduce<string[]>((f, p) => union(f, p.files), []),
    commits: list.flatMap((p) => p.commits),
    reply: list.findLast((p) => p.reply)?.reply,
    status: list.findLast((p) => p.status)?.status,
    agent: list.findLast((p) => p.agent)?.agent,
    updated: list.reduce((u, p) => (p.updated > u ? p.updated : u), ""),
  };
}

type Draft = Omit<WorkItem, "step"> & { depth: number };

/**
 * The room's work as items in step order. Finished work keeps the order it finished in, one step each.
 * Open work follows: ready work shares the next step, and work that waits on other work sits one step
 * below what it waits for.
 */
export function workItems(
  state: State,
  members: RoomInfo["members"],
  events: readonly Stored[],
  now = Date.now(),
): WorkItem[] {
  const names = new Map(members.map((m) => [m.id, m.name]));
  const ids = new Map(members.map((m) => [m.name, m.id]));
  const people = latest(events);
  const times = taskTimes(events);
  const unclaimed = new Set(pieces(events, ids));
  const drafts: Draft[] = [];

  for (const t of state.tasks.values()) {
    const member = t.assignee ? ids.get(t.assignee) : undefined;
    const from = times.started.get(t.id) ?? t.ts;
    const until = times.finished.get(t.id);
    // The task claims the work its assignee did while it was open.
    const mine = [...unclaimed].filter(
      (p) => p.member === member && p.start >= from && (until === undefined || p.start <= until),
    );
    mine.forEach((p) => unclaimed.delete(p));
    const work = merge(mine);
    const first = t.after ? state.tasks.get(t.after) : undefined;
    const waiting = t.status !== "done" && first && first.status !== "done" ? first : undefined;
    const asked = work.prompts[0] ?? t.title;
    drafts.push({
      id: t.id,
      member: t.assignee ?? "Unassigned",
      agent: work.agent ?? (member ? people.get(member)?.agent : undefined),
      asked,
      changed:
        t.status === "done"
          ? (work.commits.at(-1)?.subject ?? t.proof ?? work.reply)
          : waiting
            ? `"${waiting.title}"${waiting.assignee ? ` (${waiting.assignee})` : ""}`
            : t.status === "active"
              ? (work.reply ?? work.status ?? (member ? people.get(member)?.status : undefined))
              : t.acceptance,
      files: work.files,
      status: t.status === "done" ? "merged" : t.status === "active" ? "working" : "next",
      after: t.after ? [t.after] : [],
      ...(waiting ? { waitingOn: waiting.id } : {}),
      prompts: work.prompts,
      commits: work.commits.map((c) => c.sha),
      ...(asked !== t.title ? { task: t.title } : {}),
      updatedAt: until ?? (work.updated || from),
      depth: t.status === "done" ? 0 : depth(t, state.tasks),
    });
  }

  for (const p of unclaimed) {
    const done = p.commits.length > 0;
    const person = people.get(p.member);
    // Talk with no edits from someone who has gone quiet is not work in progress.
    if (!done && !p.files.length && (!person || now - Date.parse(person.last) > ACTIVE_MS)) continue;
    drafts.push({
      id: p.id,
      member: names.get(p.member) ?? "Someone",
      agent: p.agent,
      asked: p.prompts[0] ?? p.commits[0]?.subject ?? "Untitled work",
      changed: done ? p.commits.at(-1)?.subject : (p.reply ?? p.status),
      files: p.files,
      status: done ? "merged" : "working",
      after: [],
      prompts: p.prompts,
      commits: p.commits.map((c) => c.sha),
      updatedAt: p.updated,
      depth: 0,
    });
  }

  const finished = drafts.filter((d) => d.status === "merged").sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const open = drafts.filter((d) => d.status !== "merged");
  /** Finished work has depth 0; open work goes `depth` steps below the first open step. */
  const place = ({ depth, ...d }: Draft, first: number): WorkItem => ({ ...d, step: first + depth });
  return [
    ...finished.map((d, i) => place(d, i + 1)),
    ...open
      .map((d) => place(d, finished.length + 1))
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
