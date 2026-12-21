import { watch } from "node:fs";
import { change, readRoom, type Connection } from "./connection.ts";
import { activity, sync, snapshot } from "./room.ts";
import { importsFor, sourcePath } from "./discovery.ts";

export function observeCheckout(
  folder: string,
  b: Connection,
  agent: string,
  verify: () => Promise<void>,
  warn: () => void,
) {
  const pending = new Set<string>();
  let stopped = false,
    busy = false;
  const isStopped = () => stopped;
  async function drain() {
    if (isStopped() || busy || !pending.size) return;
    busy = true;
    try {
      await verify();
      const files = [...pending].map((f) => sourcePath(folder, f)).filter(Boolean);
      pending.clear();
      const current = readRoom(folder);
      if (isStopped() || !files.length || current?.token !== b.token || !current.share.files) return;
      const active = snapshot(folder)?.orders.filter((o) => o.owner === b.member && !o.done);
      const selected = active?.length === 1 ? active[0] : active?.find((o) => o.focus);
      const related = [...new Set([...files, ...(selected?.intent?.files ?? [])])];
      const result = await change(b, "act", {
        action: "precheck",
        files,
        imports: importsFor(folder, related),
        capture: true,
      });
      if (isStopped() || readRoom(folder)?.token !== b.token) return;
      if (typeof result === "object" && result && "mayStart" in result && result.mayStart === false) warn();
      activity(folder, "edit", { files }, agent);
      await sync(folder);
    } catch {
      warn();
    } finally {
      busy = false;
    }
  }
  const watcher = watch(folder, { recursive: true }, (_, file) => {
    if (!file || pending.size >= 10 || !/\.(?:[cm]?[jt]sx?|css|scss)$/i.test(file)) return;
    try {
      const path = sourcePath(folder, file);
      if (path) pending.add(path);
    } catch {
      /* Transient editor files. */
    }
  });
  watcher.on("error", warn);
  const timer = setInterval(() => void drain(), 2500);
  return () => {
    stopped = true;
    watcher.close();
    clearInterval(timer);
  };
}
