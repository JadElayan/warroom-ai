import { localDir } from "./connection.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const validThread = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const location = (root: string, agent: string) =>
  join(localDir(root), agent === "codex" ? "codex-thread" : "claude-thread");
// Only a local pointer. Pinning it in the desktop is a separate, explicit choice.
export function noteSession(root: string, agent: string, id: unknown) {
  if (!validThread(id)) return;
  mkdirSync(localDir(root), { recursive: true, mode: 0o700 });
  writeFileSync(location(root, agent), id, { mode: 0o600 });
}
export function latestSession(root: string, agent: string) {
  try {
    const id = readFileSync(location(root, agent), "utf8");
    return validThread(id) ? id : "";
  } catch {
    return "";
  }
}
