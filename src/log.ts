import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { author, ensureGitattributes } from "./git.ts";

/** agent: which coding agent wrote it (Claude, Codex...), when known. Older lines have none. */
type Base = { id: string; author: string; agent?: string; ts: string };

/** "Jad (Codex)", or just "Jad" when the agent is unknown. */
export const who = (e: { author: string; agent?: string }) => (e.agent ? `${e.author} (${e.agent})` : e.author);

let currentAgent: string | undefined;
export const getAgent = () => currentAgent;

type Listener = (root: string, event: WarEvent) => void;
const listeners: Listener[] = [];
/** Called after every append; the live room uses it to queue events for teammates. */
export function onAppend(fn: Listener): void {
  listeners.push(fn);
}
/** The server sets this once it knows which agent it is talking to. */
export function setAgent(agent: string | undefined): void {
  currentAgent = agent;
}

export type DecisionEvent = Base & {
  type: "decision";
  text: string;
  area?: string;
  source: "decide" | "resolve" | "agent";
  supersedes: string[];
};
export type CheckEvent = Base & {
  type: "check";
  decision_id: string;
  against: string[];
  model: string;
  prompt_version: string;
  result: unknown;
};
export type ConflictEvent = Base & {
  type: "conflict";
  decision_a: string;
  decision_b: string;
  confidence: number;
  reason: string;
};
export type ResolutionEvent = Base & {
  type: "resolution";
  conflict_id: string;
  choice: "A" | "B" | "other";
  decision_id: string;
};
export type OwnerEvent = Base & { type: "owner"; area: string; person: string };
export type BlockerEvent = Base & { type: "blocker"; text: string; area?: string };
export type UnblockEvent = Base & { type: "unblock"; blocker_id: string };
export type GoalEvent = Base & { type: "goal"; text: string };
/** The same person changed their mind: the newer decision replaces the older one. */
export type SupersedeEvent = Base & { type: "supersede"; decision_id: string; replaces: string };

export type Order = { title: string; assignee: string; acceptance: string };
type Kickoff = Base & { type: "kickoff"; text: string; orders: Order[] };
type Progress = Base & { type: "progress"; order_id: string; status: "active" | "done" };

export type WarEvent =
  | Kickoff
  | Progress
  | DecisionEvent
  | CheckEvent
  | ConflictEvent
  | ResolutionEvent
  | OwnerEvent
  | BlockerEvent
  | UnblockEvent
  | GoalEvent
  | SupersedeEvent;

type Body<T> = T extends WarEvent ? Omit<T, "id" | "author" | "agent" | "ts"> : never;

const PREFIX: Record<WarEvent["type"], string> = {
  decision: "d",
  check: "k",
  conflict: "c",
  resolution: "r",
  owner: "o",
  blocker: "b",
  unblock: "u",
  kickoff: "w",
  progress: "p",
  goal: "g",
  supersede: "s",
};

export const logPath = (root: string) => join(root, ".warroom", "log.jsonl");

/** Append one event. Short random ids, so teammates on different branches never collide. */
export function append<E extends Body<WarEvent>>(root: string, body: E, now = new Date()): E & Base {
  mkdirSync(join(root, ".warroom"), { recursive: true });
  ensureGitattributes(root);
  const event = {
    id: `${PREFIX[body.type]}-${randomBytes(3).toString("hex")}`,
    author: author(root),
    ...(currentAgent ? { agent: currentAgent } : {}),
    ts: now.toISOString(),
    ...body,
  };
  appendFileSync(logPath(root), JSON.stringify(event) + "\n");
  for (const fn of listeners) {
    try {
      fn(root, event as unknown as WarEvent);
    } catch {
      // the room is best effort; the log line is already written
    }
  }
  return event;
}

/** Read every event: skip unparseable lines, drop duplicates a union merge can create, sort by time then id. */
export function readEvents(root: string): WarEvent[] {
  const path = logPath(root);
  if (!existsSync(path)) return [];
  const seen = new Map<string, WarEvent>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as WarEvent;
      if (event && typeof event.id === "string" && !seen.has(event.id)) seen.set(event.id, event);
    } catch {
      // A half-written or hand-mangled line: ignore it rather than lose the rest.
    }
  }
  return [...seen.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}

export type State = {
  orders: Map<string, Order & { status: "ready" | "active" | "done" }>;
  goal?: GoalEvent | Kickoff;
  decisions: Map<string, DecisionEvent>;
  active: DecisionEvent[];
  owners: Map<string, OwnerEvent>;
  openBlockers: BlockerEvent[];
  conflicts: Map<string, ConflictEvent>;
  openConflicts: ConflictEvent[];
  checkedPairs: Set<string>;
};

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Rebuild the current state from the log. */
export function replay(events: WarEvent[]): State {
  const decisions = new Map<string, DecisionEvent>();
  const superseded = new Set<string>();
  const owners = new Map<string, OwnerEvent>();
  const blockers = new Map<string, BlockerEvent>();
  const unblocked = new Set<string>();
  const conflicts = new Map<string, ConflictEvent>();
  const resolved = new Set<string>();
  const checkedPairs = new Set<string>();
  let goal: State["goal"];
  const orders: State["orders"] = new Map();
  const progress = new Map<string, Progress["status"]>();

  for (const e of events) {
    switch (e.type) {
      case "decision":
        decisions.set(e.id, e);
        e.supersedes.forEach((id) => superseded.add(id));
        break;
      case "check":
        e.against.forEach((id) => checkedPairs.add(pairKey(e.decision_id, id)));
        break;
      case "conflict":
        conflicts.set(e.id, e);
        break;
      case "resolution":
        resolved.add(e.conflict_id);
        break;
      case "owner":
        owners.set(e.area.toLowerCase(), e);
        break;
      case "blocker":
        blockers.set(e.id, e);
        break;
      case "unblock":
        unblocked.add(e.blocker_id);
        break;
      case "progress":
        if (progress.get(e.order_id) !== "done") progress.set(e.order_id, e.status);
        break;
      case "kickoff":
        e.orders.forEach((order, i) => orders.set(`${e.id}/${i + 1}`, { ...order, status: "ready" }));
        goal = e;
        break;
      case "goal":
        goal = e;
        break;
      case "supersede":
        superseded.add(e.replaces);
        break;
    }
  }

  const active = [...decisions.values()].filter((d) => !superseded.has(d.id));
  for (const [id, order] of orders) order.status = progress.get(id) ?? "ready";
  return {
    orders,
    goal,
    decisions,
    active,
    owners,
    openBlockers: [...blockers.values()].filter((b) => !unblocked.has(b.id)),
    conflicts,
    openConflicts: [...conflicts.values()].filter((c) => !resolved.has(c.id)),
    checkedPairs,
  };
}

export const loadState = (root: string) => replay(readEvents(root));
