import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { localDir } from "./connection.ts";
import { author } from "./git.ts";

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
type CheckEvent = Base & {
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
type ResolutionEvent = Base & {
  type: "resolution";
  conflict_id: string;
  choice: "A" | "B" | "other";
  decision_id: string;
};
export type OwnerEvent = Base & { type: "owner"; area: string; person: string };
export type BlockerEvent = Base & { type: "blocker"; text: string; area?: string };
type UnblockEvent = Base & { type: "unblock"; blocker_id: string };
export type GoalEvent = Base & { type: "goal"; text: string };
/** The same person changed their mind: the newer decision replaces the older one. */
type SupersedeEvent = Base & { type: "supersede"; decision_id: string; replaces: string };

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

export const logPath = (root: string) => join(localDir(root), "decisions.cache");

/** Append one event. Conflicts for the same pair share an id across concurrent reviewers. */
export function append<E extends Body<WarEvent>>(root: string, body: E, now = new Date()): E & Base {
  mkdirSync(localDir(root), { recursive: true, mode: 0o700 });
  const suffix =
    body.type === "conflict"
      ? createHash("sha256").update(pairKey(body.decision_a, body.decision_b)).digest("hex").slice(0, 32)
      : randomBytes(3).toString("hex");
  const event = {
    id: `${PREFIX[body.type]}-${suffix}`,
    author: author(root),
    ...(currentAgent ? { agent: currentAgent } : {}),
    ts: now.toISOString(),
    ...body,
  };
  appendFileSync(logPath(root), JSON.stringify(event) + "\n");
  for (const fn of listeners) {
    try {
      fn(root, event);
    } catch {
      // the room is best effort; the log line is already written
    }
  }
  return event;
}

/** Read every event: skip unparseable lines, deduplicate retries, sort by time then id. */
export function readEvents(root: string): WarEvent[] {
  const path = logPath(root);
  if (!existsSync(path)) return [];
  const seen = new Map<string, WarEvent>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as WarEvent | null;
      if (event?.id && typeof event.id === "string" && !seen.has(event.id)) seen.set(event.id, event);
    } catch {
      // A half-written or hand-mangled line: ignore it rather than lose the rest.
    }
  }
  return [...seen.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}

import { pairKey, replay } from "../rooms/replay.ts";
export { replay, pairKey, type State } from "../rooms/replay.ts";
export const loadState = (root: string) => replay(readEvents(root));
