import type { DecisionEvent } from "./log.ts";
import type { RoomEvent } from "./room.ts";
import { replay as projectReplay } from "../rooms/replay.ts";
export type { DecisionEvent };
export type { ActivityEvent, ActivityKind } from "./room.ts";
type Base = Pick<RoomEvent, "id" | "author" | "agent" | "ts" | "member">;
type TaskStatus = "todo" | "active" | "done";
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

export type Stored = (RoomEvent | TaskEvent | TaskStatusEvent | TaskAssignEvent | MessageEvent) & { seq?: number };
/** "Jad (Codex)", or just "Jad" when the agent is unknown. */
export const who = (e: { author: string; agent?: string }) => (e.agent ? `${e.author} (${e.agent})` : e.author);

export type Task = TaskEvent & { status: TaskStatus; proof?: string; preview?: string };

export function replay(events: readonly Stored[]) {
  const tasks = new Map<string, Task>();
  for (const e of events) {
    switch (e.type) {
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
    }
  }
  return {
    ...projectReplay(
      events.filter(
        (e) =>
          e.type !== "task" &&
          e.type !== "task_status" &&
          e.type !== "task_assign" &&
          e.type !== "message" &&
          e.type !== "activity",
      ),
    ),
    tasks,
  };
}
export type State = ReturnType<typeof replay>;
