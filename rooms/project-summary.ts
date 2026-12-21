import type { Board } from "./types.ts";
import { presence, workflow } from "./workflow.ts";
import { replay } from "./replay.ts";

// Only return what the project list renders. Keep prompts, messages and private links inside the room.
export function projectProgress(room: Board, now: number) {
  const steps = workflow(room, now);
  const remaining = steps.filter((s) => !s.order.done);
  const left = new Set(remaining.map((s) => s.step)).size;
  const held = remaining.filter((s) => s.status === "On hold").length;
  const state = replay((room.feed ?? []).flatMap((e) => (e.type === "activity" ? [] : [e])));
  const alerts = state.openBlockers.length + state.openConflicts.length;
  const ready = steps.some(
    (s) =>
      s.order.done &&
      s.order.preview?.state === "Ready" &&
      s.order.preview.url &&
      s.order.artifact === s.order.preview.url,
  );
  const status = held
    ? `${held} ${held === 1 ? "order" : "orders"} on hold`
    : alerts
      ? `${alerts} open ${alerts === 1 ? "issue" : "issues"}`
      : left
        ? `${left} ${left === 1 ? "step" : "steps"} left`
        : ready
          ? "Preview ready"
          : steps.length
            ? "All steps complete"
            : "No orders yet";
  const last = Math.max(
    0,
    ...room.events.map((e) => Date.parse(e.at) || 0),
    ...(room.feed ?? []).map((e) => Date.parse(e.ts) || 0),
  );
  return {
    status,
    attention: Boolean(held || alerts),
    last,
    members: room.members.map((m) => ({ name: m.name, online: presence(room, m, now).online })),
  };
}
export type ProjectSummary = Pick<Board, "name" | "repo"> & { progress: ReturnType<typeof projectProgress> };
