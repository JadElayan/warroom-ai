import { observations } from "./project-map.ts";
import { watch } from "node:fs";
import { change, readRoom, type Connection } from "./connection.ts";
import { activity, sync, snapshot } from "./room.ts";
import { importsFor, sourcePath } from "./discovery.ts";

// Merge a burst of saves, cap the wait, and back off while the room is unreachable.
export function saveDelay(count: number, failures: number, waited: number) {
  const backoff = failures ? Math.min(60000, 2500 * 2 ** (failures - 1)) : 0;
  return Math.max(0, Math.min(backoff || 180 + count * 20, (backoff || 900) - waited));
}

export function observeCheckout(
  folder: string,
  b: Connection,
  agent: string,
  verify: () => Promise<void>,
  warn: () => void,
) {
  const pending = new Set<string>();
  let stopped = false,
    busy = false,
    failures = 0;
  const isStopped = () => stopped;
  async function drain() {
    if (isStopped() || busy || !pending.size) return;
    busy = true;
    const batch = [...pending].slice(0, 10);
    for (const f of batch) pending.delete(f);
    try {
      await verify();
      const files = batch.flatMap((f) => {
        try {
          return sourcePath(folder, f) ? [f] : [];
        } catch {
          return [];
        }
      });
      const current = readRoom(folder);
      if (isStopped() || !files.length || current?.token !== b.token || !current.share.files) return;
      const active = snapshot(folder)?.orders.filter((o) => o.owner === b.member && !o.done);
      const selected = active?.length === 1 ? active[0] : active?.find((o) => o.focus);
      const related = [...new Set([...files, ...(selected?.intent?.files ?? [])])];
      const result = await change(b, "act", {
        action: "precheck",
        files,
        imports: importsFor(folder, related),
        observed: current.share.integration ? observations(folder, files) : undefined,
        capture: true,
      });
      if (isStopped() || readRoom(folder)?.token !== b.token) return;
      if (typeof result === "object" && result && "mayStart" in result && result.mayStart === false) warn();
      activity(folder, "edit", { files }, agent);
      await sync(folder);
      failures = 0;
    } catch {
      // Keep the saves through a short outage, then give up instead of retrying a permanent error.
      if (++failures <= 6) for (const f of batch) pending.add(f);
      else failures = 0;
      warn();
    } finally {
      busy = false;
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let first = 0;
  function schedule() {
    if (isStopped() || busy) return;
    if (!timer) first = Date.now();
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = undefined;
        void drain().finally(() => {
          if (pending.size && !timer) schedule();
        });
      },
      saveDelay(pending.size, failures, Date.now() - first),
    );
  }
  const watcher = watch(folder, { recursive: true }, (_, file) => {
    if (!file || pending.size >= 80 || !/\.(?:[cm]?[jt]sx?|css|scss|sql)$/i.test(file)) return;
    try {
      const path = sourcePath(folder, file);
      if (path) {
        pending.add(path);
        schedule();
      }
    } catch {
      /* Transient editor files. */
    }
  });
  watcher.on("error", warn);
  // A short quiet period merges saves without waiting on an idle polling loop.
  return () => {
    stopped = true;
    watcher.close();
    clearTimeout(timer);
  };
}
