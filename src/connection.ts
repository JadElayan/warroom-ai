import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Session, Board } from "../rooms/types.ts";
export type Connection = Session & {
  origin: string;
  paired?: boolean;
  code: string;
  joined: string;
  cursor: number;
  seen: number;
  share: {
    prompts: boolean;
    replies: boolean;
    files: boolean;
    attachments?: boolean;
    codexImages?: boolean;
    steps?: boolean;
    integration?: boolean;
    react?: boolean;
  };
};
const base = (root: string) =>
  join(
    process.env.WARROOM_CONNECTIONS || join(homedir(), ".warroom-connections"),
    createHash("sha256").update(resolve(root)).digest("hex"),
  );
export const roomFile = (root: string) => join(base(root), "session.json");
export function readRoom(root: string): Connection | null {
  const file = roomFile(root);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as Connection;
}
function scope(root: string) {
  const b = readRoom(root);
  return b
    ? createHash("sha256")
        .update(b.origin + "/" + b.room + "/" + b.member)
        .digest("hex")
    : "offline";
}
export const localDir = (root: string) => join(base(root), scope(root));
export function writeRoom(root: string, c: Connection) {
  mkdirSync(base(root), { recursive: true, mode: 0o700 });
  const temp = roomFile(root) + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(c), { mode: 0o600 });
  renameSync(temp, roomFile(root));
}
export async function request<T>(origin: string, path: string, body?: unknown, b?: Connection): Promise<T> {
  const response = await fetch(origin + "/api/rooms" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      "X-Warroom-Client": b?.paired ? "paired" : "plugin",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(b ? { Authorization: "Bearer " + b.token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok)
    throw Error(
      ((await response.json().catch(() => ({}))) as { error?: string }).error ||
        "Room unavailable (" + String(response.status) + ")",
    );
  return response.json() as Promise<T>;
}
export function connected(root: string) {
  const b = readRoom(root);
  if (!b) throw Error("Create or join a room first.");
  return b;
}
export const board = (b: Connection) => request<Board>(b.origin, "/" + b.room, undefined, b);
export const change = (b: Connection, action: string, body: unknown) =>
  request(b.origin, "/" + b.room + "/" + action, body, b);
