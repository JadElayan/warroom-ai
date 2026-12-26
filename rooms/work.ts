import type { ActivityEvent } from "../src/room.ts";
import type { Order, Room, Work } from "./types.ts";
import { requireValue } from "./model.ts";
/** An uncommitted edit or a live reservation keeps teammates out of a file. */
export function holdsFile(o: Order, file: string, now: number) {
  if (o.done || (o.work?.committed && Object.hasOwn(o.work.committed, file))) return false;
  const reserved = !!o.intent && o.intent.until > now;
  if (reserved && o.intent?.files.includes(file)) return true;
  // Reported edits from clients that never reserve have no expiry of their own.
  return !!o.work?.files.includes(file) && (!o.intent || reserved);
}
/** A new edit to a committed file takes its place in line again. */
export function reopenFiles(o: Order, files: string[], sequence: number) {
  if (!o.work?.committed) return;
  for (const file of files) {
    if (!Object.hasOwn(o.work.committed, file)) continue;
    Reflect.deleteProperty(o.work.committed, file);
    o.work.firstEdits[file] = sequence;
  }
}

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
  order.work = work;
  if (event.kind === "edit" && !event.commit) reopenFiles(order, event.files ?? [], sequence);
  for (const file of event.files ?? []) {
    if (event.commit)
      Object.defineProperty((work.committed ??= {}), file, {
        value: { commit: event.commit, seq: sequence },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    if (work.files.includes(file)) continue;
    work.files.push(file);
    Object.defineProperty(work.firstEdits, file, {
      value: sequence,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
}
