// The room's event types and the state they add up to. Pure code with no Node imports, so the web app
// can share it with the plugin.

/** agent: which coding agent wrote it (Claude, Codex...), when known. member: set by the server. */
type Base = { id: string; author: string; agent?: string; ts: string; member?: string };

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
type ConflictEvent = Base & {
  type: "conflict";
  decision_a: string;
  decision_b: string;
  reason: string;
  confidence: number;
};
type ResolutionEvent = Base & {
  type: "resolution";
  conflict_id: string;
  choice: "A" | "B" | "other";
  decision_id: string;
};
type OwnerEvent = Base & { type: "owner"; area: string; person: string };
type BlockerEvent = Base & { type: "blocker"; text: string; area?: string };
type UnblockEvent = Base & { type: "unblock"; blocker_id: string };
type GoalEvent = Base & { type: "goal"; text: string };
/** A teammate changed their own mind: decision_id replaces their earlier decision. */
type SupersedeEvent = Base & { type: "supersede"; decision_id: string; replaces: string };
export type TaskStatus = "todo" | "active" | "done";
/** after: the id of a task that has to be done before this one can start. */
type TaskEvent = Base & { type: "task"; title: string; assignee?: string; acceptance?: string; after?: string };
/** proof: how a done task was checked (a PR link, a URL, a test result). preview: a verified preview URL. */
type TaskStatusEvent = Base & {
  type: "task_status";
  task_id: string;
  status: TaskStatus;
  proof?: string;
  preview?: string;
};
type TaskAssignEvent = Base & { type: "task_assign"; task_id: string; assignee: string };

/** What a message asks of its reader. */
export type MessageKind =
  "question" | "answer" | "heads_up" | "conflict" | "dependency" | "review_request" | "proposal";
/** now: reaches the agent mid-task. next: at its next checkpoint (prompt, session start, inbox). */
export type MessagePriority = "next" | "now";
/**
 * A message from one teammate's agent to another's (to_member), or to the whole room (to_member null).
 * depth counts agent-to-agent replies in its thread, so a conversation can't run on without a person.
 */
export type MessageEvent = Base & {
  type: "message";
  to_member: string | null;
  to_name: string;
  kind: MessageKind;
  priority: MessagePriority;
  text: string;
  reply_to?: string;
  depth: number;
  files?: string[];
};

export type ActivityKind = "join" | "leave" | "status" | "prompt" | "edit" | "done" | "commit";
/** commit: the short hash, on a "commit" line (text is then the commit's subject). */
export type ActivityEvent = Base & {
  type: "activity";
  kind: ActivityKind;
  text?: string;
  files?: string[];
  commit?: string;
};

export type RoomEvent =
  | DecisionEvent
  | CheckEvent
  | ConflictEvent
  | ResolutionEvent
  | OwnerEvent
  | BlockerEvent
  | UnblockEvent
  | GoalEvent
  | SupersedeEvent
  | TaskEvent
  | TaskStatusEvent
  | TaskAssignEvent
  | ActivityEvent
  | MessageEvent;

/** A stored event: seq is the room's order, set by the server (absent until it is sent). */
export type Stored = RoomEvent & { seq?: number };

/** What a caller provides for a new event; id, author and time are filled in. */
export type EventBody<T = RoomEvent> = T extends RoomEvent
  ? Omit<T, "id" | "author" | "agent" | "ts" | "member">
  : never;

export const ID_PREFIX: Record<RoomEvent["type"], string> = {
  decision: "d",
  check: "k",
  conflict: "c",
  resolution: "r",
  owner: "o",
  blocker: "b",
  unblock: "u",
  goal: "g",
  supersede: "s",
  task: "t",
  task_status: "p",
  task_assign: "n",
  activity: "a",
  message: "m",
};

/** "Jad (Codex)", or just "Jad" when the agent is unknown. */
export const who = (e: { author: string; agent?: string }) => (e.agent ? `${e.author} (${e.agent})` : e.author);

export type Task = TaskEvent & { status: TaskStatus; proof?: string; preview?: string };

export type State = {
  goal?: GoalEvent;
  decisions: Map<string, DecisionEvent>;
  active: DecisionEvent[];
  owners: Map<string, OwnerEvent>;
  openBlockers: BlockerEvent[];
  conflicts: Map<string, ConflictEvent>;
  openConflicts: ConflictEvent[];
  checkedPairs: Set<string>;
  tasks: Map<string, Task>;
};

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Fold the room's events, oldest first, into its current state. */
export function replay(events: readonly RoomEvent[]): State {
  const decisions = new Map<string, DecisionEvent>();
  const superseded = new Set<string>();
  const owners = new Map<string, OwnerEvent>();
  const blockers = new Map<string, BlockerEvent>();
  const unblocked = new Set<string>();
  const conflicts = new Map<string, ConflictEvent>();
  const resolved = new Set<string>();
  const checkedPairs = new Set<string>();
  const tasks = new Map<string, Task>();
  let goal: GoalEvent | undefined;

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
      case "goal":
        goal = e;
        break;
      case "supersede":
        superseded.add(e.replaces);
        break;
      case "task":
        tasks.set(e.id, { ...e, status: "todo" });
        break;
      case "task_status": {
        const task = tasks.get(e.task_id);
        if (task && task.status !== "done") {
          task.status = e.status;
          if (e.proof) task.proof = e.proof;
          if (e.preview) task.preview = e.preview;
        }
        break;
      }
      case "task_assign": {
        const task = tasks.get(e.task_id);
        if (task) task.assignee = e.assignee;
        break;
      }
      case "activity":
      case "message":
        break;
    }
  }

  return {
    goal,
    decisions,
    active: [...decisions.values()].filter((d) => !superseded.has(d.id)),
    owners,
    openBlockers: [...blockers.values()].filter((b) => !unblocked.has(b.id)),
    conflicts,
    openConflicts: [...conflicts.values()].filter((c) => !resolved.has(c.id)),
    checkedPairs,
    tasks,
  };
}
