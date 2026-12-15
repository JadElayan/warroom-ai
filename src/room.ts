// This checkout's membership of a room, and the local copy of the room's events.
//
// Supabase holds the room. Each checkout keeps, in .warroom/ (git-ignored):
//   room.json     which room, this member's id and token, read cursors, sharing settings
//   events.jsonl  a cache of the room's events, so hooks and tools can read state without a round trip
//   outbox.jsonl  events written here that haven't reached Supabase yet (offline, or a failed push)
// `sync` sends the outbox and pulls anything new. Every tool and hook calls it before reading state.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import {
  ID_PREFIX,
  replay,
  type ActivityEvent,
  type ActivityKind,
  type EventBody,
  type RoomEvent,
  type Stored,
} from "./events.ts";
import { author } from "./git.ts";
import { scrub } from "./privacy.ts";
import * as supabase from "./supabase.ts";

export type Share = { prompts: boolean; replies: boolean; files: boolean };
const DEFAULT_SHARE: Share = { prompts: true, replies: true, files: true };

export type RoomConfig = {
  code: string;
  name: string;
  member: string;
  token: string;
  /** Highest seq pulled into the cache. */
  cursor: number;
  /** Highest seq this person's agent has been shown. */
  seen: number;
  share: Share;
};

export class NotInRoom extends Error {
  constructor() {
    super("This project isn't in a War Room yet. Create one with /warroom:create, or join with /warroom:join CODE.");
  }
}

// ---------- local files ----------

const dir = (root: string) => path.join(root, ".warroom");
const roomFile = (root: string) => path.join(dir(root), "room.json");
const cacheFile = (root: string) => path.join(dir(root), "events.jsonl");
const outboxFile = (root: string) => path.join(dir(root), "outbox.jsonl");
const marksFile = (root: string) => path.join(dir(root), "marks.json");

function ensureDir(root: string): void {
  mkdirSync(dir(root), { recursive: true });
  const ignore = path.join(dir(root), ".gitignore");
  if (!existsSync(ignore))
    writeFileSync(ignore, "# War Room: room membership and a local cache. Never committed.\n*\n");
}

function readJsonLines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      if (!line.trim()) return [];
      try {
        return [JSON.parse(line) as T];
      } catch {
        return []; // a half-written line
      }
    });
}

const toLines = (items: readonly object[]) => items.map((e) => JSON.stringify(e) + "\n").join("");

/** The Supabase project to use: WARROOM_SUPABASE_URL/KEY when set (self-hosting, tests), else the hosted one. */
function backend(): supabase.Backend {
  const url = process.env.WARROOM_SUPABASE_URL;
  const key = process.env.WARROOM_SUPABASE_KEY;
  return url && key ? { url, key } : supabase.HOSTED;
}

export function readRoom(root: string): RoomConfig | null {
  try {
    const c = JSON.parse(readFileSync(roomFile(root), "utf8")) as Partial<RoomConfig>;
    if (!c.code || !c.member || !c.token) return null;
    return {
      code: c.code,
      name: c.name ?? c.code,
      member: c.member,
      token: c.token,
      cursor: c.cursor ?? 0,
      seen: c.seen ?? 0,
      share: { ...DEFAULT_SHARE, ...c.share },
    };
  } catch {
    return null;
  }
}

function writeRoom(root: string, c: RoomConfig): void {
  ensureDir(root);
  writeFileSync(roomFile(root), JSON.stringify(c, null, 2) + "\n");
}

/** Re-read the room file before changing it, so two processes don't clobber each other's cursor. */
function patchRoom(root: string, patch: (c: RoomConfig) => Partial<RoomConfig>): RoomConfig | null {
  const c = readRoom(root);
  if (!c) return null;
  const next = { ...c, ...patch(c) };
  writeRoom(root, next);
  return next;
}

export function setShare(root: string, share: Partial<Share>): RoomConfig | null {
  return patchRoom(root, (c) => ({ share: { ...c.share, ...share } }));
}

export function markSeen(root: string, seq: number): void {
  patchRoom(root, (c) => ({ seen: Math.max(c.seen, seq) }));
}

function readMarks(root: string): Record<string, number> {
  try {
    return JSON.parse(readFileSync(marksFile(root), "utf8")) as Record<string, number>;
  } catch {
    return {}; // first use
  }
}

/** Save marks, dropping any older than 6 hours. */
function writeMarks(root: string, marks: Record<string, number>, now: number): void {
  ensureDir(root);
  const kept = Object.entries(marks).filter(([, t]) => now - t <= 6 * 3600_000);
  writeFileSync(marksFile(root), JSON.stringify(Object.fromEntries(kept)));
}

/** True once per key per window: used to throttle edit pings and repeated warnings. */
export function once(root: string, key: string, windowMs: number, now = Date.now()): boolean {
  const marks = readMarks(root);
  const last = marks[key];
  if (last && now - last < windowMs) return false;
  writeMarks(root, { ...marks, [key]: now }, now);
  return true;
}

/** Ids of messages this checkout's agent was already shown mid-task, so later checkpoints skip them. */
export function delivered(root: string): Set<string> {
  return new Set(Object.keys(readMarks(root)).flatMap((k) => (k.startsWith("msg:") ? [k.slice(4)] : [])));
}

/** Message ids the listener answered (or tried to), with when: at most 6 hours back. */
export function answered(root: string): Map<string, number> {
  return new Map(
    Object.entries(readMarks(root)).flatMap(([k, t]) => (k.startsWith("answered:") ? [[k.slice(9), t] as const] : [])),
  );
}

export function markAnswered(root: string, id: string, now = Date.now()): void {
  writeMarks(root, { ...readMarks(root), [`answered:${id}`]: now }, now);
}

export function markDelivered(root: string, ids: readonly string[], now = Date.now()): void {
  if (!ids.length) return;
  writeMarks(root, { ...readMarks(root), ...Object.fromEntries(ids.map((id) => [`msg:${id}`, now])) }, now);
}

// ---------- reading ----------

/** Every event this checkout knows, deduplicated, in room order (pending local events last). */
export function readEvents(root: string): Stored[] {
  const byId = new Map<string, Stored>();
  for (const e of readJsonLines<Stored>(cacheFile(root))) {
    const known = byId.get(e.id);
    // The server's copy (with a seq and the server-stamped author) wins over the local one.
    if (!known || (known.seq === undefined && e.seq !== undefined)) byId.set(e.id, e);
  }
  const order = (e: Stored) => e.seq ?? Number.MAX_SAFE_INTEGER;
  return [...byId.values()].sort((a, b) => order(a) - order(b) || a.ts.localeCompare(b.ts));
}

export const loadState = (root: string) => replay(readEvents(root));

// ---------- writing ----------

let currentAgent: string | undefined;
/** The coding agent this process writes for (Claude, Codex...), stamped on every event. */
export function setAgent(agent: string | undefined): void {
  currentAgent = agent;
}

/** Add an event to the room: it is readable here at once, and reaches Supabase on the next sync. */
export function append<B extends EventBody>(root: string, body: B, now = new Date()): B & Stored {
  if (!readRoom(root)) throw new NotInRoom();
  const event = {
    id: `${ID_PREFIX[body.type]}-${randomBytes(4).toString("hex")}`,
    author: author(root),
    ...(currentAgent ? { agent: currentAgent } : {}),
    ts: now.toISOString(),
    ...body,
  } as B & Stored;
  ensureDir(root);
  appendFileSync(cacheFile(root), toLines([event]));
  appendFileSync(outboxFile(root), toLines([event]));
  return event;
}

/** A live activity line (status, prompt gist, edited files...). Text is scrubbed of secrets. */
export function activity(
  root: string,
  kind: ActivityKind,
  body: { text?: string; files?: string[]; commit?: string } = {},
): ActivityEvent | null {
  if (!readRoom(root)) return null;
  return append(root, {
    type: "activity",
    kind,
    ...(body.text ? { text: scrub(body.text) } : {}),
    ...(body.files?.length ? { files: body.files.slice(0, 10) } : {}),
    ...(body.commit ? { commit: body.commit } : {}),
  });
}

// ---------- sync ----------

/** Send the outbox. Safe with several processes: each sends only the batch it claimed. */
async function flush(root: string, c: RoomConfig): Promise<void> {
  if (!existsSync(outboxFile(root))) return;
  const claimed = `${outboxFile(root)}.${process.pid}.${Date.now()}`;
  try {
    renameSync(outboxFile(root), claimed);
  } catch {
    return; // another process took it
  }
  const events = readJsonLines<RoomEvent>(claimed);
  try {
    for (let i = 0; i < events.length; i += 50)
      await supabase.pushEvents(backend(), c.code, c.token, events.slice(i, i + 50));
  } catch (err) {
    appendFileSync(outboxFile(root), readFileSync(claimed, "utf8")); // keep it for next time
    throw err;
  } finally {
    rmSync(claimed, { force: true });
  }
}

/** Pull everything after the cursor into the cache. */
async function pull(root: string, c: RoomConfig): Promise<Stored[]> {
  const fresh: Stored[] = [];
  let cursor = c.cursor;
  for (let page = 0; page < 50; page++) {
    const rows = await supabase.pullEvents(backend(), c.code, cursor, 500);
    for (const r of rows) fresh.push({ ...r.event, seq: r.seq });
    cursor = rows.at(-1)?.seq ?? cursor;
    if (rows.length < 500) break;
  }
  if (fresh.length) {
    ensureDir(root);
    appendFileSync(cacheFile(root), toLines(fresh));
    compact(root);
    patchRoom(root, (now) => ({ cursor: Math.max(now.cursor, cursor) }));
  }
  return fresh;
}

/** Keep the cache small: every durable event, and only the latest 500 activity lines. */
function compact(root: string): void {
  const all = readEvents(root);
  if (all.length < 3000) return;
  const activityIds = all.filter((e) => e.type === "activity").map((e) => e.id);
  const dropped = new Set(activityIds.slice(0, -500));
  writeFileSync(cacheFile(root), toLines(all.filter((e) => !dropped.has(e.id))));
}

/** Send then pull, never throwing: hooks must not break the agent when the network is down. */
export async function sync(root: string): Promise<{ fresh: Stored[]; error?: string }> {
  const c = readRoom(root);
  if (!c) return { fresh: [] };
  let error: string | undefined;
  try {
    await flush(root, c);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  try {
    return { fresh: await pull(root, c), error };
  } catch (err) {
    return { fresh: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ---------- joining and leaving ----------

function current(root: string): RoomConfig {
  const c = readRoom(root);
  if (!c) throw new NotInRoom();
  return c;
}

function startLocal(root: string, m: supabase.Membership, share = DEFAULT_SHARE): RoomConfig {
  const config: RoomConfig = { ...m, cursor: 0, seen: 0, share };
  writeRoom(root, config);
  for (const f of [cacheFile(root), outboxFile(root)]) rmSync(f, { force: true });
  return config;
}

/** Create a room as its host. */
export async function create(root: string, name: string): Promise<RoomConfig> {
  const m = await supabase.createRoom(backend(), name, author(root));
  startLocal(root, m, readRoom(root)?.share);
  activity(root, "join", { text: "created the room" });
  await sync(root);
  return current(root);
}

/** Join a room by code, under `name` if given (else the git name). Late joiners get the room's whole history. */
export async function join(root: string, code: string, name?: string): Promise<RoomConfig> {
  const m = await supabase.joinRoom(backend(), supabase.normalizeCode(code), name?.trim() || author(root));
  startLocal(root, m, readRoom(root)?.share);
  activity(root, "join", { text: "joined the room" });
  await sync(root);
  markSeen(root, current(root).cursor);
  return current(root);
}

/** Leave: tell the room, then forget the membership on this checkout. The room keeps everything. */
export async function leave(root: string): Promise<string | null> {
  const c = readRoom(root);
  if (!c) return null;
  activity(root, "leave", { text: "left the room" });
  await sync(root);
  for (const f of [roomFile(root), cacheFile(root), outboxFile(root), marksFile(root)]) rmSync(f, { force: true });
  return c.code;
}
