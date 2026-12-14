import { subscribe } from "../rooms/realtime.ts";
import type { Message, Board } from "../rooms/types.ts";
export type Adapter = { member: string; trusted: Set<string>; wake: (message: Message) => Promise<void> };
export function router(adapters: Adapter[], now = Date.now, seen = new Set<string>(), save = () => {}) {
  const recent = new Map<string, number[]>();
  return async (messages: Message[]) => {
    for (const m of messages) {
      const target = adapters.find((a) => a.member === m.to && a.trusted.has(m.from));
      if (
        !target ||
        seen.has(m.id) ||
        (m.from === m.to && m.kind !== "coordinate") ||
        m.depth > 4 ||
        now() - m.at > 300000 ||
        m.at > now() + 30000
      )
        continue;
      const times = (recent.get(m.to) ?? []).filter((t) => now() - t < 3600000);
      if (times.length >= 12 || times.filter((t) => now() - t < 60000).length >= 3) continue;
      recent.set(m.to, [...times, now()]);
      seen.add(m.id);
      if (seen.size > 400) seen.delete(seen.values().next().value ?? "");
      save();
      // A failed native delivery is still available at the next manual checkpoint.
      try {
        await target.wake(m);
      } catch (error) {
        console.error("Native delivery failed", error instanceof Error ? error.message : "offline");
      }
    }
  };
}
// One serial drain per room. Re-read after reconnect and on a slow timer for missed events.
export function watch(
  read: () => Promise<Board>,
  deliver: (messages: Message[]) => Promise<void>,
  listen = subscribe,
  interval = 30000,
) {
  let stopped = false,
    dirty = false,
    running = false,
    off: (() => void) | undefined;
  const active = () => !stopped;
  const pending = () => dirty && active();
  const drain = async () => {
    if (!active()) return;
    if (running) {
      dirty = true;
      return;
    }
    running = true;
    try {
      do {
        dirty = false;
        const b = await read();
        if (!active()) return;
        if (b.realtime && !off) off = listen(b.realtime, () => void drain());
        await deliver(b.messages ?? []);
      } while (pending());
    } catch (e) {
      console.error("Room refresh failed", e instanceof Error ? e.message : "offline");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void drain(), interval);
  void drain();
  return () => {
    stopped = true;
    clearInterval(timer);
    off?.();
  };
}
