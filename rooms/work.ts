import type { ActivityEvent } from "../src/room.ts";
import type { Room, Work } from "./types.ts";
import { requireValue } from "./model.ts";
export function recordWork(room: Room, member: string, event: Omit<ActivityEvent, "author">, sequence: number) {
  if (!["prompt", "edit", "status", "done", "commit"].includes(event.kind)) return;
  const open = room.orders.filter((o) => o.owner === member && !o.done);
  const order = event.orderId
    ? open.find((o) => o.id === event.orderId)
    : open.length === 1
      ? open[0]
      : open.find((o) => o.focus);
  if (event.orderId) requireValue(order, "Choose your own open order.", 403);
  if (!order) return;
  event.orderId = order.id;
  if (event.kind === "edit" || event.kind === "commit") delete order.releasedBy;
  const work: Work = order.work ?? { prompts: [], files: [], firstEdits: {}, commits: [], updatedAt: event.ts };
  work.updatedAt = event.ts;
  if (event.kind === "prompt" && event.text) work.prompts.push(event.text);
  if (event.kind !== "prompt" && event.text) work.changed = event.text;
  if (event.commit && !work.commits.includes(event.commit)) work.commits.push(event.commit);
  for (const file of event.files ?? []) {
    if (work.files.includes(file)) continue;
    work.files.push(file);
    Object.defineProperty(work.firstEdits, file, { value: sequence, enumerable: true, configurable: true });
  }
  order.work = work;
}
