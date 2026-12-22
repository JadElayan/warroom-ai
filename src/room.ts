import { subagentNotice } from "../rooms/subagents.ts";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  readRoom,
  writeRoom,
  localDir,
  roomFile,
  board,
  change,
  request,
  type Connection as RoomConfig,
} from "./connection.ts";
import type { Session, Board } from "../rooms/types.ts";
export { readRoom, writeRoom, type RoomConfig };
import { author } from "./git.ts";
import { logPath, onAppend, readEvents, who, type WarEvent } from "./log.ts";

export type ActivityKind = "join" | "leave" | "status" | "prompt" | "edit" | "done" | "commit";
export type ActivityEvent = {
  id: string;
  type: "activity";
  kind: ActivityKind;
  author: string;
  agent?: string;
  ts: string;
  text?: string;
  files?: string[];
  commit?: string;
  orderId?: string;
  steps?: string[];
  completedSteps?: string[];
};
/** What travels through the relay: any log event, or a live activity line, tagged with the sender's member id. */
export type RoomEvent = (WarEvent | ActivityEvent) & { member?: string; seq?: number };

export type Share = RoomConfig["share"];
const DEFAULT_SHARE: Share = { prompts: false, replies: false, files: true };
const snapshotPath = (root: string) => join(localDir(root), "project.cache");
function saveSnapshot(root: string, state: Board) {
  const { goal, members, orders, messages, files } = state;
  ensureLocal(root);
  const file = snapshotPath(root),
    tmp = file + "." + randomBytes(8).toString("hex");
  writeFileSync(tmp, JSON.stringify({ goal, members, orders, messages, files }), { mode: 0o600 });
  renameSync(tmp, file);
}
export function snapshot(root: string): Pick<Board, "goal" | "members" | "orders" | "messages" | "files"> | undefined {
  if (readRoom(root) && existsSync(snapshotPath(root)))
    return JSON.parse(readFileSync(snapshotPath(root), "utf8")) as Board;
}
const feedFile = (root: string) => join(localDir(root), "feed.jsonl");
const outboxFile = (root: string) => join(localDir(root), "outbox.jsonl");
const marksFile = (root: string) => join(localDir(root), "marks.json");

function ensureLocal(root: string): void {
  mkdirSync(localDir(root), { recursive: true });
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
    return JSON.parse(readFileSync(marksFile(root), "utf8")) as Marks;
  } catch {
    return {};
  }
};
/** True once per key per window: used to throttle edit pings and repeated warnings. */
export function once(root: string, key: string, windowMs: number, now = Date.now()): boolean {
  const marks = readMarks(root);
  if (marks[key] && now - marks[key] < windowMs) return false;
  marks[key] = now;
  for (const k of Object.keys(marks)) if (now - (marks[k] ?? 0) > 6 * 3600_000) Reflect.deleteProperty(marks, k);
  ensureLocal(root);
  writeFileSync(marksFile(root), JSON.stringify(marks));
  return true;
}

// ---------- codes, privacy ----------

export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

import { scrub } from "./privacy.ts";
export { gist, projectPath, scrub } from "./privacy.ts";

// ---------- feed cache ----------

export function readFeed(root: string): RoomEvent[] {
  if (!existsSync(feedFile(root))) return [];
  const out: RoomEvent[] = [];
  for (const line of readFileSync(feedFile(root), "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as RoomEvent);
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
  body: Pick<ActivityEvent, "text" | "files" | "commit" | "orderId" | "steps" | "completedSteps"> = {},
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
    ...(body.commit ? { commit: body.commit } : {}),
    ...(body.orderId ? { orderId: body.orderId } : {}),
    ...(body.steps?.length ? { steps: body.steps } : {}),
    ...(body.completedSteps?.length ? { completedSteps: body.completedSteps } : {}),
    ...(body.text ? { text: scrub(body.text) } : {}),
    ...(body.files?.length ? { files: body.files.slice(0, 100) } : {}),
  };
  enqueue(root, e);
  return e;
}

/** Send the outbox. Safe to call from several processes: each sends only the batch it claimed. */
export async function flush(root: string): Promise<number> {
  const room = readRoom(root);
  if (!room || !existsSync(outboxFile(root))) return 0;
  const outbox = outboxFile(root);
  const claimed = outbox + "." + randomBytes(8).toString("hex");
  try {
    renameSync(outbox, claimed);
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
    let batch: RoomEvent[] = [];
    for (const event of events) {
      if (
        batch.length &&
        (batch.length === 50 || Buffer.byteLength(JSON.stringify({ events: [...batch, event] })) > 32000)
      ) {
        await change(room, "sync", { events: batch });
        batch = [];
      }
      batch.push(event);
    }
    if (batch.length) await change(room, "sync", { events: batch });
    rmSync(claimed, { force: true });
    return events.length;
  } catch (err) {
    // Put it back for next time.
    appendFileSync(outbox, readFileSync(claimed, "utf8"));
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

async function pull(root: string): Promise<RoomEvent[]> {
  const room = readRoom(root);
  if (!room) return [];
  const state = await board(room);
  if (readRoom(root)?.room !== room.room) return [];
  saveSnapshot(root, state);
  const fresh = (state.feed ?? []).filter((e) => (e.seq ?? 0) > room.cursor);
  const cursor = fresh.at(-1)?.seq ?? room.cursor;
  if (!fresh.length) return [];

  const known = new Set(readEvents(root).map((e) => e.id));
  const toLog = fresh.filter((e) => DURABLE.has(e.type) && !known.has(e.id));
  if (toLog.length) {
    mkdirSync(localDir(root), { recursive: true });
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

export async function connect(
  root: string,
  opts: {
    invite?: string;
    goal?: string;
    person?: string;
    name?: string;
    repo?: string;
    deadline?: string;
    template?: string;
    switch_room?: boolean;
    combine_checkout?: boolean;
    share_prompts?: boolean;
    share_steps?: boolean;
    share_integration?: boolean;
    share_react?: boolean;
    share_attachments?: boolean;
    share_codex_images?: boolean;
  },
  agent?: string,
  origin = process.env.WARROOM_ORIGIN || "https://warroom-ai-flax.vercel.app",
) {
  const link = opts.invite?.includes("://") ? new URL(opts.invite) : new URL(origin);
  if (
    link.protocol !== "https:" &&
    !(link.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(link.hostname))
  )
    throw Error("Use HTTPS or a local development URL");
  const params = new URLSearchParams(link.hash.slice(1));
  const pairing = params.get("pair");
  const id = params.get("room");
  if (pairing && (!id || !/^[a-f0-9]{16}$/.test(id))) throw Error("Invalid pairing link");
  const raw =
    params.get("invite") ||
    params.get("join") ||
    /^\/r\/([A-Z0-9]{6})(?:\/join)?\/?$/i.exec(link.pathname)?.[1] ||
    opts.invite ||
    "";
  if (!pairing && (params.has("invite") || params.has("join")))
    throw Error("Open this invitation in the browser, then use Connect agent to pair your existing seat.");
  const code = raw.length === 48 ? raw : normalizeCode(raw);
  const previous = readRoom(root);
  if (
    opts.combine_checkout &&
    (!previous || previous.paired || !pairing || previous.origin !== link.origin || previous.room !== id)
  )
    throw Error("Combine only a standalone checkout with your browser membership in the same room.");
  if (previous && !opts.switch_room) {
    if ((code === previous.code || (!opts.invite && !opts.goal)) && previous.origin === link.origin) return previous;
    throw Error("This checkout is already connected. Confirm a switch before setting switch_room.");
  }
  const person = opts.person || author(root);
  let session: Session;
  if (pairing && id && /^[a-f0-9]{16}$/.test(id))
    session = await request(link.origin, "/" + id + "/redeem", {
      code: pairing,
      combine: opts.combine_checkout ? previous?.token : undefined,
    });
  else if (code) session = await request(link.origin, "/join", { person, invite: code });
  else if (opts.goal)
    session = await request(link.origin, "", {
      person,
      name: opts.name || opts.goal.slice(0, 64),
      goal: opts.goal,
      repo: opts.repo,
      deadline: opts.deadline,
      template: opts.template,
    });
  else throw Error("Enter a goal or invite code.");
  if (!/^[a-f0-9]{16}$/.test(session.room) || !/^[a-f0-9]{48}$/.test(session.token))
    throw Error("Invalid room response");
  const c: RoomConfig = {
    room: session.room,
    member: session.member,
    token: session.token,
    origin: link.origin,
    code: pairing ? session.room : code,
    paired: !!pairing,
    joined: new Date().toISOString(),
    cursor: 0,
    seen: 0,
    share:
      previous?.room === session.room && previous.origin === link.origin && previous.member === session.member
        ? previous.share
        : DEFAULT_SHARE,
  };
  c.share = { ...c.share };
  if (opts.share_prompts !== undefined) c.share.prompts = opts.share_prompts;
  if (opts.share_integration !== undefined) c.share.integration = opts.share_integration;
  if (opts.share_react !== undefined) c.share.react = opts.share_react;
  if (opts.share_steps !== undefined) c.share.steps = opts.share_steps;
  if (opts.share_attachments !== undefined) c.share.attachments = opts.share_attachments;
  if (opts.share_codex_images !== undefined) c.share.codexImages = opts.share_codex_images;
  if (!c.share.attachments) c.share.codexImages = false;
  const state = await board(c);
  c.code = state.invite || c.code;
  writeRoom(root, c);
  rmSync(feedFile(root), { force: true });
  activity(root, "join", { text: "joined the room" }, agent);
  await sync(root);
  patchRoom(root, (x) => ({ seen: x.cursor }));
  return readRoom(root) ?? c;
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
  rmSync(roomFile(root), { force: true });
  return room.code;
}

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
        case "commit":
          return by + " committed " + (e.commit ?? "");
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
    if (e.member === member || !e.member || subagentNotice(e)) continue;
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
    (e) => (e.seq ?? 0) > room.seen && e.member !== room.member && e.type !== "check" && !subagentNotice(e),
  );
  const latest = Math.max(room.seen, ...readFeed(root).map((e) => e.seq ?? 0));
  // Collapse a run of edit pings from the same person into one line.
  const lines: string[] = [];
  let lastEditBy = "";
  for (const e of events) {
    if (e.type === "activity" && e.kind === "edit") {
      if (lastEditBy === who(e)) {
        const prev = lines.pop() ?? "";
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
    share.files
      ? "the names of files your agent edits (paths, commit IDs and filtered subjects, never contents)"
      : null,
    share.replies ? "a one-line gist of what your agent finished" : null,
    share.steps ? "short work plan titles as workflow steps" : null,
    share.attachments ? "supported images attached to future prompts, including image contents" : null,
    share.files && share.integration ? "API and database summaries" : null,
    share.files && share.react ? "React component and prop summaries" : null,
    share.attachments && share.codexImages ? "Codex images from the current local turn" : null,
    "every War Room decision, owner, blocker, goal and conflict",
  ].filter(Boolean);
  const off = [
    !share.prompts ? "prompts" : null,
    !share.files ? "file names" : null,
    !share.replies ? "reply gists" : null,
    !share.steps ? "plan titles" : null,
    !share.attachments ? "attached images" : null,
    !share.attachments || !share.codexImages ? "Codex session image access" : null,
  ].filter(Boolean);
  return [
    `Shared with the room: ${on.join("; ")}.`,
    "Never shared automatically: full transcripts or the contents of edited source files. Redaction is best effort. Keep secrets out of updates.",
    off.length
      ? `Turned off: ${off.join(", ")}.`
      : "Turn any of these off with /warroom:live share prompts off (Codex: $war-room live share prompts off).",
  ].join("\n");
}
