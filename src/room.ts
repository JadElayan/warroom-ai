// Live rooms: one teammate creates a room and shares a short code, the others join it, and from then on
// every teammate's agent shares a distilled live feed through a small relay: what each person is working
// on, which files their agent is editing, and every War Room decision, owner, blocker and conflict.
//
// The relay is either the hosted one (a Supabase project, see supabase/) or one a teammate runs with
// `npx -y github:JadElayan/warroom-ai relay`. Both speak the same three calls (create, push, pull).
// Nothing is committed for you: the git log stays the durable, offline copy, and room events that are
// decisions, owners, blockers and conflicts are merged into .warroom/log.jsonl so the conflict checks and
// the brief work the same way they always have.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, isAbsolute } from "node:path";
import hosted from "../relay/hosted.json" with { type: "json" };
import { author } from "./git.ts";
import { logPath, onAppend, readEvents, who, type WarEvent } from "./log.ts";

/** The hosted relay (relay/hosted.json). WARROOM_RELAY_URL / WARROOM_RELAY_KEY override it (for a self-hosted relay). */
const HOSTED_RELAY: { url: string; key: string } = { url: hosted.url, key: hosted.key };

export type ActivityKind = "join" | "leave" | "status" | "prompt" | "edit" | "done";
export type ActivityEvent = {
  id: string;
  type: "activity";
  kind: ActivityKind;
  author: string;
  agent?: string;
  ts: string;
  text?: string;
  files?: string[];
};
/** What travels through the relay: any log event, or a live activity line, tagged with the sender's member id. */
export type RoomEvent = (WarEvent | ActivityEvent) & { member?: string; seq?: number };

export type Share = { prompts: boolean; replies: boolean; files: boolean };
export type RoomConfig = {
  code: string;
  relay: string;
  key?: string;
  member: string;
  joined: string;
  cursor: number;
  seen: number;
  share: Share;
};

const DEFAULT_SHARE: Share = { prompts: true, replies: true, files: true };

// ---------- local files (.warroom/local/ is git-ignored: room membership is per person) ----------

const localDir = (root: string) => join(root, ".warroom", "local");
const roomFile = (root: string) => join(localDir(root), "room.json");
const feedFile = (root: string) => join(localDir(root), "feed.jsonl");
const outboxFile = (root: string) => join(localDir(root), "outbox.jsonl");
const marksFile = (root: string) => join(localDir(root), "marks.json");

function ensureLocal(root: string): void {
  mkdirSync(localDir(root), { recursive: true });
  const ignore = join(localDir(root), ".gitignore");
  if (!existsSync(ignore))
    writeFileSync(ignore, "# War Room: your room membership and live feed cache. Not shared through git.\n*\n");
}

export function readRoom(root: string): RoomConfig | null {
  try {
    const c = JSON.parse(readFileSync(roomFile(root), "utf8")) as RoomConfig;
    return c && c.code ? { ...c, share: { ...DEFAULT_SHARE, ...(c.share || {}) } } : null;
  } catch {
    return null;
  }
}

export function writeRoom(root: string, c: RoomConfig): void {
  ensureLocal(root);
  writeFileSync(roomFile(root), JSON.stringify(c, null, 2) + "\n");
}

/** Update the room file from its current contents, so two processes don't clobber each other's cursor. */
function patchRoom(root: string, patch: (c: RoomConfig) => Partial<RoomConfig>): RoomConfig | null {
  const c = readRoom(root);
  if (!c) return null;
  const next = { ...c, ...patch(c) };
  writeRoom(root, next);
  return next;
}

type Marks = Record<string, number>;
const readMarks = (root: string): Marks => {
  try {
    return JSON.parse(readFileSync(marksFile(root), "utf8"));
  } catch {
    return {};
  }
};
/** True once per key per window: used to throttle edit pings and repeated warnings. */
export function once(root: string, key: string, windowMs: number, now = Date.now()): boolean {
  const marks = readMarks(root);
  const last = marks[key];
  if (last && now - last < windowMs) return false;
  marks[key] = now;
  for (const [k, t] of Object.entries(marks)) if (now - t > 6 * 3600_000) delete marks[k];
  ensureLocal(root);
  writeFileSync(marksFile(root), JSON.stringify(marks));
  return true;
}

// ---------- codes, privacy ----------

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export const newCode = (n = 6) => [...randomBytes(n)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(sk|pk|rk)[-_](live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{12,}/g,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bsb_(secret|publishable)_[A-Za-z0-9_-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/gi, // credentials in URLs
  /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|auth)\b(\s*[:=]\s*|\s+is\s+)("[^"]*"|'[^']*'|\S+)/gi,
  /\b[A-Fa-f0-9]{32,}\b/g,
  /\b[A-Za-z0-9+_-]{40,}={0,2}/g,
];

/** Strip anything that looks like a secret. Applied to every line before it leaves this machine. */
export function scrub(text: string): string {
  let out = text;
  for (const re of SECRETS) {
    out = out.replace(re, (m, ...groups) => {
      if (/^(password|passwd|pwd|secret|token|api|access|auth)/i.test(m) && typeof groups[1] === "string") {
        return `${groups[0]}${groups[1]}[redacted]`;
      }
      return "[redacted]";
    });
  }
  return out;
}

/** The short, shareable gist of a prompt or reply: code blocks dropped, first sentences only, secrets removed. */
export function gist(text: string, max = 180): string {
  const cleaned = text
    .replace(/```[\s\S]*?(```|$)/g, " [code] ")
    .replace(/<[^>\n]{1,40}>[\s\S]*?<\/[^>\n]{1,40}>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const safe = scrub(cleaned);
  if (safe.length <= max) return safe;
  const cut = safe.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "")) + (stop > max * 0.5 ? "" : "…");
}

/** A path inside the project, shown relative to it; outside paths are reduced to their file name. */
export function projectPath(root: string, file: string): string {
  const rel = isAbsolute(file) ? relative(root, file) : file;
  const clean = rel.replace(/\\/g, "/");
  return clean.startsWith("../") || isAbsolute(clean) ? clean.split("/").pop() || clean : clean;
}

// ---------- relay client ----------

type Relay = { url: string; key?: string };

function relayFor(root?: string): Relay | null {
  const room = root ? readRoom(root) : null;
  const url = process.env.WARROOM_RELAY_URL || room?.relay || HOSTED_RELAY.url;
  const key = process.env.WARROOM_RELAY_KEY || room?.key || (url === HOSTED_RELAY.url ? HOSTED_RELAY.key : undefined);
  return url ? { url: url.replace(/\/+$/, ""), key: key || undefined } : null;
}

class RelayError extends Error {}

async function rpc<T>(relay: Relay, fn: string, args: object, timeoutMs = 4000): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (relay.key) {
    headers.apikey = relay.key;
    if (relay.key.startsWith("eyJ")) headers.authorization = `Bearer ${relay.key}`;
  }
  let res: Response;
  try {
    res = await fetch(`${relay.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new RelayError(`Can't reach the War Room relay at ${relay.url} (${(err as Error).message}).`);
  }
  const body = await res.text();
  if (!res.ok) {
    let message = body;
    try {
      message = JSON.parse(body).message || body;
    } catch {
      // plain text error
    }
    throw new RelayError(message || `Relay answered ${res.status}.`);
  }
  return (body ? JSON.parse(body) : null) as T;
}

const relayCreate = (relay: Relay, name?: string) => rpc<string>(relay, "warroom_create", { p_name: name ?? null });
const relayPush = (relay: Relay, code: string, events: RoomEvent[]) =>
  rpc<number>(relay, "warroom_push", { p_code: code, p_events: events });
const relayPull = (relay: Relay, code: string, after: number, limit = 200) =>
  rpc<{ seq: number; event: RoomEvent }[]>(relay, "warroom_pull", { p_code: code, p_after: after, p_limit: limit });

// ---------- feed cache ----------

export function readFeed(root: string): RoomEvent[] {
  if (!existsSync(feedFile(root))) return [];
  const out: RoomEvent[] = [];
  for (const line of readFileSync(feedFile(root), "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // half-written line
    }
  }
  return out;
}

function addToFeed(root: string, events: RoomEvent[]): void {
  if (!events.length) return;
  ensureLocal(root);
  appendFileSync(feedFile(root), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const all = readFeed(root);
  if (all.length > 800)
    writeFileSync(
      feedFile(root),
      all
        .slice(-500)
        .map((e) => JSON.stringify(e))
        .join("\n") + "\n",
    );
}

// ---------- outbox: everything this person's agent adds while in a room ----------

/** Queue an event for the room. Called by log.append for every War Room event, and by the hooks. */
function enqueue(root: string, event: WarEvent | ActivityEvent): void {
  const room = readRoom(root);
  if (!room) return;
  ensureLocal(root);
  appendFileSync(outboxFile(root), JSON.stringify({ ...event, member: room.member }) + "\n");
}

export function activity(
  root: string,
  kind: ActivityKind,
  body: { text?: string; files?: string[] } = {},
  agent?: string,
  now = new Date(),
): ActivityEvent {
  const e: ActivityEvent = {
    id: `a-${randomBytes(4).toString("hex")}`,
    type: "activity",
    kind,
    author: author(root),
    ...(agent ? { agent } : {}),
    ts: now.toISOString(),
    ...(body.text ? { text: scrub(body.text) } : {}),
    ...(body.files?.length ? { files: body.files.slice(0, 10) } : {}),
  };
  enqueue(root, e);
  return e;
}

/** Send the outbox. Safe to call from several processes: each sends only the batch it claimed. */
export async function flush(root: string): Promise<number> {
  const room = readRoom(root);
  const relay = relayFor(root);
  if (!room || !relay || !existsSync(outboxFile(root))) return 0;
  const claimed = `${outboxFile(root)}.${process.pid}.${Date.now()}`;
  try {
    renameSync(outboxFile(root), claimed);
  } catch {
    return 0;
  }
  const events = readFileSync(claimed, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as RoomEvent];
      } catch {
        return [];
      }
    });
  try {
    for (let i = 0; i < events.length; i += 50) await relayPush(relay, room.code, events.slice(i, i + 50));
    rmSync(claimed, { force: true });
    return events.length;
  } catch (err) {
    // Put it back for next time; the git log still has every decision.
    appendFileSync(outboxFile(root), readFileSync(claimed, "utf8"));
    rmSync(claimed, { force: true });
    throw err;
  }
}

onAppend(enqueue);

const DURABLE = new Set([
  "kickoff",
  "progress",
  "decision",
  "check",
  "conflict",
  "resolution",
  "owner",
  "blocker",
  "unblock",
  "goal",
  "supersede",
]);

/**
 * Pull everything new from the room. Teammates' decisions, owners, blockers and conflicts are merged into
 * .warroom/log.jsonl (same ids, so git's union merge later dedupes them); everything lands in the feed cache.
 */
async function pull(root: string): Promise<RoomEvent[]> {
  const room = readRoom(root);
  const relay = relayFor(root);
  if (!room || !relay) return [];
  const fresh: RoomEvent[] = [];
  let cursor = room.cursor;
  for (let page = 0; page < 20; page++) {
    const rows = await relayPull(relay, room.code, cursor, 200);
    // Events mirrored in from other sources (such as the project-rooms host) may lack an id or author.
    for (const r of rows)
      fresh.push({
        ...r.event,
        id: r.event?.id || `a-r${r.seq}`,
        author: r.event?.author || "Project room",
        ts: r.event?.ts || new Date().toISOString(),
        seq: r.seq,
      } as RoomEvent);
    cursor = rows.at(-1)?.seq ?? cursor;
    if (rows.length < 200) break;
  }
  if (!fresh.length) return [];

  const known = new Set(readEvents(root).map((e) => e.id));
  const toLog = fresh.filter((e) => DURABLE.has(e.type) && !known.has(e.id) && e.member !== room.member);
  if (toLog.length) {
    mkdirSync(join(root, ".warroom"), { recursive: true });
    appendFileSync(logPath(root), toLog.map(({ member: _m, seq: _s, ...e }) => JSON.stringify(e)).join("\n") + "\n");
  }
  addToFeed(root, fresh);
  patchRoom(root, (c) => ({ cursor: Math.max(c.cursor, cursor) }));
  return fresh;
}

/** Flush then pull, never throwing: hooks must not break the agent when the network is down. */
export async function sync(root: string): Promise<{ fresh: RoomEvent[]; error?: string }> {
  if (!readRoom(root)) return { fresh: [] };
  let error: string | undefined;
  try {
    await flush(root);
  } catch (err) {
    error = (err as Error).message;
  }
  try {
    return { fresh: await pull(root), error };
  } catch (err) {
    return { fresh: [], error: (err as Error).message };
  }
}

// ---------- joining ----------

export async function create(root: string, agent?: string, relayUrl?: string): Promise<RoomConfig> {
  const relay = relayUrl ? { url: relayUrl.replace(/\/+$/, "") } : relayFor();
  if (!relay) throw new RelayError(NO_RELAY);
  const code = await relayCreate(relay, author(root));
  return join_(root, code, relay, agent);
}

export async function joinRoom(root: string, code: string, agent?: string, relayUrl?: string): Promise<RoomConfig> {
  const relay = relayUrl ? { url: relayUrl.replace(/\/+$/, "") } : relayFor();
  if (!relay) throw new RelayError(NO_RELAY);
  return join_(root, normalizeCode(code), relay, agent);
}

async function join_(root: string, code: string, relay: Relay, agent?: string): Promise<RoomConfig> {
  await relayPull(relay, code, 0, 1); // fails with "room not found" before we write anything
  const previous = readRoom(root);
  const config: RoomConfig = {
    code,
    relay: relay.url,
    ...(relay.key && relay.key !== HOSTED_RELAY.key ? { key: relay.key } : {}),
    member: previous?.code === code ? previous.member : `m-${randomBytes(4).toString("hex")}`,
    joined: new Date().toISOString(),
    cursor: 0,
    seen: 0,
    share: previous?.share ?? DEFAULT_SHARE,
  };
  writeRoom(root, config);
  rmSync(feedFile(root), { force: true });
  // Bring the room up to date with what this repo already knows, so late joiners see the history.
  for (const e of readEvents(root)) enqueue(root, e);
  activity(root, "join", { text: "joined the room" }, agent);
  await flush(root);
  await pull(root);
  patchRoom(root, (c) => ({ seen: c.cursor }));
  return readRoom(root)!;
}

export async function leave(root: string, agent?: string): Promise<string | null> {
  const room = readRoom(root);
  if (!room) return null;
  activity(root, "leave", { text: "left the room" }, agent);
  try {
    await flush(root);
  } catch {
    // leaving works offline too
  }
  for (const f of [roomFile(root), feedFile(root), outboxFile(root)]) rmSync(f, { force: true });
  return room.code;
}

const NO_RELAY =
  "No War Room relay is set up. Ask a teammate to run `npx -y github:JadElayan/warroom-ai relay` and set WARROOM_RELAY_URL to the address it prints, or pass it to create/join.";

// ---------- what agents and people see ----------

const ago = (ts: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(ts)) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
};

/** One line for a room event, as an agent or the room feed shows it. */
export function describe(e: RoomEvent, decisions?: Map<string, { text: string }>): string {
  const by = who(e);
  switch (e.type) {
    case "activity":
      switch (e.kind) {
        case "status":
          return `${by} is working on: ${e.text}`;
        case "prompt":
          return `${by} asked their agent: "${e.text}"`;
        case "edit":
          return `${by} edited ${(e.files || []).join(", ")}`;
        case "done":
          return `${by}'s agent finished: ${e.text}`;
        case "join":
          return `${by} joined the room`;
        case "leave":
          return `${by} left the room`;
      }
      return `${by}: ${e.text ?? ""}`;
    case "decision":
      return `${by} decided${e.area ? ` (${e.area})` : ""}: ${e.text} [${e.id}]`;
    case "conflict": {
      const a = decisions?.get(e.decision_a)?.text ?? e.decision_a;
      const b = decisions?.get(e.decision_b)?.text ?? e.decision_b;
      return `CONFLICT ${e.id}: ${e.reason} ("${a}" vs "${b}"). Settle with /warroom:resolve ${e.id} A|B|other`;
    }
    case "resolution":
      return `${by} resolved conflict ${e.conflict_id} (${e.choice})`;
    case "owner":
      return `${by} set owner: ${e.person} owns ${e.area}`;
    case "blocker":
      return `${by} is blocked: ${e.text} [${e.id}]`;
    case "unblock":
      return `${by} cleared blocker ${e.blocker_id}`;
    case "goal":
      return `${by} set the goal: ${e.text}`;
    case "supersede":
      return `${by} replaced decision ${e.replaces} with ${e.decision_id}`;
    default:
      return "";
  }
}

/** Latest status per teammate (not this member): what they're on, and when they were last active. */
export function teammatesNow(feed: RoomEvent[], member: string, now = Date.now()) {
  const people = new Map<string, { who: string; working?: string; last: string; files: string[] }>();
  for (const e of feed) {
    if (e.member === member || !e.member) continue;
    const key = who(e);
    const p = people.get(key) ?? { who: key, last: e.ts, files: [] };
    if (e.ts > p.last) p.last = e.ts;
    if (e.type === "activity") {
      if (e.kind === "status" || e.kind === "prompt") p.working = e.text;
      if (e.kind === "edit") p.files = [...new Set([...(e.files || []), ...p.files])].slice(0, 5);
      if (e.kind === "leave") people.delete(key);
      else people.set(key, p);
    } else people.set(key, p);
  }
  return [...people.values()]
    .filter((p) => now - Date.parse(p.last) < 3 * 3600_000)
    .sort((a, b) => b.last.localeCompare(a.last))
    .map((p) => ({ ...p, ago: ago(p.last, now) }));
}

/** Teammates who edited this file recently (default: last 30 minutes). */
export function overlaps(feed: RoomEvent[], member: string, file: string, now = Date.now(), windowMs = 30 * 60000) {
  const hits = new Map<string, { who: string; ts: string }>();
  for (const e of feed) {
    if (e.type !== "activity" || e.kind !== "edit" || e.member === member) continue;
    if (now - Date.parse(e.ts) > windowMs) continue;
    if ((e.files || []).includes(file)) hits.set(who(e), { who: who(e), ts: e.ts });
  }
  return [...hits.values()].map((h) => ({ ...h, ago: ago(h.ts, now) }));
}

/** The "right now" block: who is on what. */
export function renderNow(feed: RoomEvent[], member: string, now = Date.now()): string[] {
  const people = teammatesNow(feed, member, now);
  if (!people.length) return ["No teammates active in the last 3 hours."];
  return people.map(
    (p) =>
      `- ${p.who} (${p.ago}): ${p.working ? `working on "${p.working}"` : "active"}${p.files.length ? `; editing ${p.files.join(", ")}` : ""}`,
  );
}

/** Teammate events since this person's agent last saw the room, newest last, capped. */
export function unseen(root: string, limit = 15): { lines: string[]; latest: number } {
  const room = readRoom(root);
  if (!room) return { lines: [], latest: 0 };
  const decisions = new Map(readEvents(root).flatMap((e) => (e.type === "decision" ? [[e.id, e] as const] : [])));
  const events = readFeed(root).filter(
    (e) => (e.seq ?? 0) > room.seen && e.member !== room.member && e.type !== "check",
  );
  const latest = Math.max(room.seen, ...readFeed(root).map((e) => e.seq ?? 0));
  // Collapse a run of edit pings from the same person into one line.
  const lines: string[] = [];
  let lastEditBy = "";
  for (const e of events) {
    if (e.type === "activity" && e.kind === "edit") {
      if (lastEditBy === who(e)) {
        const prev = lines.pop()!;
        const files = new Set([...prev.replace(/^.* edited /, "").split(", "), ...(e.files || [])]);
        lines.push(`${who(e)} edited ${[...files].slice(0, 8).join(", ")}`);
        continue;
      }
      lastEditBy = who(e);
    } else lastEditBy = "";
    const line = describe(e, decisions);
    if (line) lines.push(line);
  }
  const shown = lines.slice(-limit);
  if (lines.length > shown.length) shown.unshift(`(${lines.length - shown.length} earlier updates not shown)`);
  return { lines: shown, latest };
}

export function markSeen(root: string, seq: number): void {
  patchRoom(root, (c) => ({ seen: Math.max(c.seen, seq) }));
}

export function sharingSummary(share: Share): string {
  const on = [
    "a one-line status when your agent sets one",
    share.prompts ? "a short gist of each prompt you send (first sentence or two, code and secrets stripped)" : null,
    share.files ? "the names of files your agent edits (paths only, never contents)" : null,
    share.replies ? "a one-line gist of what your agent finished" : null,
    "every War Room decision, owner, blocker, goal and conflict",
  ].filter(Boolean);
  const off = [
    !share.prompts ? "prompts" : null,
    !share.files ? "file names" : null,
    !share.replies ? "reply gists" : null,
  ].filter(Boolean);
  return [
    `Shared with the room: ${on.join("; ")}.`,
    "Never shared: full transcripts, code, file contents, tool output, or anything that looks like a key or password.",
    off.length
      ? `Turned off: ${off.join(", ")}.`
      : "Turn any of these off with /warroom:live share prompts off (Codex: $war-room live share prompts off).",
  ].join("\n");
}
