import{createRequire}from'module';const require=createRequire(import.meta.url);

// src/hook.ts
import { readFileSync as readFileSync3 } from "node:fs";

// src/git.ts
import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";
function git(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}
function repoRoot(cwd = process.cwd()) {
  const explicit = process.env.WARROOM_DIR || process.env.CLAUDE_PROJECT_DIR;
  if (explicit) return explicit;
  return git(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
}
function author(root) {
  const name = git(root, ["config", "user.name"]);
  if (name) return name;
  const email = git(root, ["config", "user.email"]);
  if (email && email.includes("@")) return email.split("@")[0] ?? email;
  try {
    const os = userInfo().username;
    if (os) return os;
  } catch {
  }
  return process.env.USERNAME || process.env.USER || "unknown";
}

// src/log.ts
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
var who = (e) => e.agent ? `${e.author} (${e.agent})` : e.author;
var listeners = [];
function onAppend(fn) {
  listeners.push(fn);
}
var logPath = (root) => join(root, ".warroom", "log.jsonl");
function readEvents(root) {
  const path = logPath(root);
  if (!existsSync(path)) return [];
  const seen = /* @__PURE__ */ new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const event2 = JSON.parse(line);
      if (event2 && typeof event2.id === "string" && !seen.has(event2.id)) seen.set(event2.id, event2);
    } catch {
    }
  }
  return [...seen.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}

// src/room.ts
import { randomBytes } from "node:crypto";
import { appendFileSync as appendFileSync2, existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync2, renameSync, rmSync, writeFileSync } from "node:fs";
import { join as join2, relative, isAbsolute } from "node:path";

// relay/hosted.json
var hosted_default = {
  url: "https://jvcwnllfbtyxsegnxsef.supabase.co",
  key: "sb_publishable_0vOhyurQYFiJ4CJY3z3kiQ_4uh6rfUV",
  note: "The hosted War Room relay. The key is a Supabase publishable key: safe to ship, it can only call the three room functions in supabase/rooms.sql."
};

// src/room.ts
var HOSTED_RELAY = { url: hosted_default.url, key: hosted_default.key };
var DEFAULT_SHARE = { prompts: true, replies: true, files: true };
var localDir = (root) => join2(root, ".warroom", "local");
var roomFile = (root) => join2(localDir(root), "room.json");
var feedFile = (root) => join2(localDir(root), "feed.jsonl");
var outboxFile = (root) => join2(localDir(root), "outbox.jsonl");
var marksFile = (root) => join2(localDir(root), "marks.json");
function ensureLocal(root) {
  mkdirSync2(localDir(root), { recursive: true });
  const ignore = join2(localDir(root), ".gitignore");
  if (!existsSync2(ignore))
    writeFileSync(ignore, "# War Room: your room membership and live feed cache. Not shared through git.\n*\n");
}
function readRoom(root) {
  try {
    const c = JSON.parse(readFileSync2(roomFile(root), "utf8"));
    return c && c.code ? { ...c, share: { ...DEFAULT_SHARE, ...c.share || {} } } : null;
  } catch {
    return null;
  }
}
function writeRoom(root, c) {
  ensureLocal(root);
  writeFileSync(roomFile(root), JSON.stringify(c, null, 2) + "\n");
}
function patchRoom(root, patch) {
  const c = readRoom(root);
  if (!c) return null;
  const next = { ...c, ...patch(c) };
  writeRoom(root, next);
  return next;
}
var readMarks = (root) => {
  try {
    return JSON.parse(readFileSync2(marksFile(root), "utf8"));
  } catch {
    return {};
  }
};
function once(root, key, windowMs, now = Date.now()) {
  const marks = readMarks(root);
  const last = marks[key];
  if (last && now - last < windowMs) return false;
  marks[key] = now;
  for (const [k, t] of Object.entries(marks)) if (now - t > 6 * 36e5) delete marks[k];
  ensureLocal(root);
  writeFileSync(marksFile(root), JSON.stringify(marks));
  return true;
}
var SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(sk|pk|rk)[-_](live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{12,}/g,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bsb_(secret|publishable)_[A-Za-z0-9_-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/gi,
  // credentials in URLs
  /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|auth)\b(\s*[:=]\s*|\s+is\s+)("[^"]*"|'[^']*'|\S+)/gi,
  /\b[A-Fa-f0-9]{32,}\b/g,
  /\b[A-Za-z0-9+_-]{40,}={0,2}/g
];
function scrub(text) {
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
function gist(text, max = 180) {
  const cleaned = text.replace(/```[\s\S]*?(```|$)/g, " [code] ").replace(/<[^>\n]{1,40}>[\s\S]*?<\/[^>\n]{1,40}>/g, " ").replace(/\s+/g, " ").trim();
  const safe = scrub(cleaned);
  if (safe.length <= max) return safe;
  const cut = safe.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "")) + (stop > max * 0.5 ? "" : "\u2026");
}
function projectPath(root, file) {
  const rel = isAbsolute(file) ? relative(root, file) : file;
  const clean = rel.replace(/\\/g, "/");
  return clean.startsWith("../") || isAbsolute(clean) ? clean.split("/").pop() || clean : clean;
}
function relayFor(root) {
  const room = root ? readRoom(root) : null;
  const url = process.env.WARROOM_RELAY_URL || room?.relay || HOSTED_RELAY.url;
  const key = process.env.WARROOM_RELAY_KEY || room?.key || (url === HOSTED_RELAY.url ? HOSTED_RELAY.key : void 0);
  return url ? { url: url.replace(/\/+$/, ""), key: key || void 0 } : null;
}
var RelayError = class extends Error {
};
async function rpc(relay, fn, args, timeoutMs = 4e3) {
  const headers = { "content-type": "application/json" };
  if (relay.key) {
    headers.apikey = relay.key;
    if (relay.key.startsWith("eyJ")) headers.authorization = `Bearer ${relay.key}`;
  }
  let res;
  try {
    res = await fetch(`${relay.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    throw new RelayError(`Can't reach the War Room relay at ${relay.url} (${err.message}).`);
  }
  const body = await res.text();
  if (!res.ok) {
    let message = body;
    try {
      message = JSON.parse(body).message || body;
    } catch {
    }
    throw new RelayError(message || `Relay answered ${res.status}.`);
  }
  return body ? JSON.parse(body) : null;
}
var relayPush = (relay, code, events) => rpc(relay, "warroom_push", { p_code: code, p_events: events });
var relayPull = (relay, code, after, limit = 200) => rpc(relay, "warroom_pull", { p_code: code, p_after: after, p_limit: limit });
function readFeed(root) {
  if (!existsSync2(feedFile(root))) return [];
  const out = [];
  for (const line of readFileSync2(feedFile(root), "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
    }
  }
  return out;
}
function addToFeed(root, events) {
  if (!events.length) return;
  ensureLocal(root);
  appendFileSync2(feedFile(root), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const all = readFeed(root);
  if (all.length > 800)
    writeFileSync(
      feedFile(root),
      all.slice(-500).map((e) => JSON.stringify(e)).join("\n") + "\n"
    );
}
function enqueue(root, event2) {
  const room = readRoom(root);
  if (!room) return;
  ensureLocal(root);
  appendFileSync2(outboxFile(root), JSON.stringify({ ...event2, member: room.member }) + "\n");
}
function activity(root, kind, body = {}, agent, now = /* @__PURE__ */ new Date()) {
  const e = {
    id: `a-${randomBytes(4).toString("hex")}`,
    type: "activity",
    kind,
    author: author(root),
    ...agent ? { agent } : {},
    ts: now.toISOString(),
    ...body.text ? { text: scrub(body.text) } : {},
    ...body.files?.length ? { files: body.files.slice(0, 10) } : {}
  };
  enqueue(root, e);
  return e;
}
async function flush(root) {
  const room = readRoom(root);
  const relay = relayFor(root);
  if (!room || !relay || !existsSync2(outboxFile(root))) return 0;
  const claimed = `${outboxFile(root)}.${process.pid}.${Date.now()}`;
  try {
    renameSync(outboxFile(root), claimed);
  } catch {
    return 0;
  }
  const events = readFileSync2(claimed, "utf8").split("\n").filter((l) => l.trim()).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  try {
    for (let i = 0; i < events.length; i += 50) await relayPush(relay, room.code, events.slice(i, i + 50));
    rmSync(claimed, { force: true });
    return events.length;
  } catch (err) {
    appendFileSync2(outboxFile(root), readFileSync2(claimed, "utf8"));
    rmSync(claimed, { force: true });
    throw err;
  }
}
onAppend(enqueue);
var DURABLE = /* @__PURE__ */ new Set([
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
  "supersede"
]);
async function pull(root) {
  const room = readRoom(root);
  const relay = relayFor(root);
  if (!room || !relay) return [];
  const fresh = [];
  let cursor = room.cursor;
  for (let page = 0; page < 20; page++) {
    const rows = await relayPull(relay, room.code, cursor, 200);
    for (const r of rows)
      fresh.push({
        ...r.event,
        id: r.event?.id || `a-r${r.seq}`,
        author: r.event?.author || "Project room",
        ts: r.event?.ts || (/* @__PURE__ */ new Date()).toISOString(),
        seq: r.seq
      });
    cursor = rows.at(-1)?.seq ?? cursor;
    if (rows.length < 200) break;
  }
  if (!fresh.length) return [];
  const known = new Set(readEvents(root).map((e) => e.id));
  const toLog = fresh.filter((e) => DURABLE.has(e.type) && !known.has(e.id) && e.member !== room.member);
  if (toLog.length) {
    mkdirSync2(join2(root, ".warroom"), { recursive: true });
    appendFileSync2(logPath(root), toLog.map(({ member: _m, seq: _s, ...e }) => JSON.stringify(e)).join("\n") + "\n");
  }
  addToFeed(root, fresh);
  patchRoom(root, (c) => ({ cursor: Math.max(c.cursor, cursor) }));
  return fresh;
}
async function sync(root) {
  if (!readRoom(root)) return { fresh: [] };
  let error;
  try {
    await flush(root);
  } catch (err) {
    error = err.message;
  }
  try {
    return { fresh: await pull(root), error };
  } catch (err) {
    return { fresh: [], error: err.message };
  }
}
var ago = (ts, now) => {
  const m = Math.max(0, Math.round((now - Date.parse(ts)) / 6e4));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
};
function describe(e, decisions) {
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
function teammatesNow(feed, member, now = Date.now()) {
  const people = /* @__PURE__ */ new Map();
  for (const e of feed) {
    if (e.member === member || !e.member) continue;
    const key = who(e);
    const p = people.get(key) ?? { who: key, last: e.ts, files: [] };
    if (e.ts > p.last) p.last = e.ts;
    if (e.type === "activity") {
      if (e.kind === "status" || e.kind === "prompt") p.working = e.text;
      if (e.kind === "edit") p.files = [.../* @__PURE__ */ new Set([...e.files || [], ...p.files])].slice(0, 5);
      if (e.kind === "leave") people.delete(key);
      else people.set(key, p);
    } else people.set(key, p);
  }
  return [...people.values()].filter((p) => now - Date.parse(p.last) < 3 * 36e5).sort((a, b) => b.last.localeCompare(a.last)).map((p) => ({ ...p, ago: ago(p.last, now) }));
}
function overlaps(feed, member, file, now = Date.now(), windowMs = 30 * 6e4) {
  const hits = /* @__PURE__ */ new Map();
  for (const e of feed) {
    if (e.type !== "activity" || e.kind !== "edit" || e.member === member) continue;
    if (now - Date.parse(e.ts) > windowMs) continue;
    if ((e.files || []).includes(file)) hits.set(who(e), { who: who(e), ts: e.ts });
  }
  return [...hits.values()].map((h) => ({ ...h, ago: ago(h.ts, now) }));
}
function renderNow(feed, member, now = Date.now()) {
  const people = teammatesNow(feed, member, now);
  if (!people.length) return ["No teammates active in the last 3 hours."];
  return people.map(
    (p) => `- ${p.who} (${p.ago}): ${p.working ? `working on "${p.working}"` : "active"}${p.files.length ? `; editing ${p.files.join(", ")}` : ""}`
  );
}
function unseen(root, limit = 15) {
  const room = readRoom(root);
  if (!room) return { lines: [], latest: 0 };
  const decisions = new Map(readEvents(root).flatMap((e) => e.type === "decision" ? [[e.id, e]] : []));
  const events = readFeed(root).filter(
    (e) => (e.seq ?? 0) > room.seen && e.member !== room.member && e.type !== "check"
  );
  const latest = Math.max(room.seen, ...readFeed(root).map((e) => e.seq ?? 0));
  const lines = [];
  let lastEditBy = "";
  for (const e of events) {
    if (e.type === "activity" && e.kind === "edit") {
      if (lastEditBy === who(e)) {
        const prev = lines.pop();
        const files = /* @__PURE__ */ new Set([...prev.replace(/^.* edited /, "").split(", "), ...e.files || []]);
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
function markSeen(root, seq) {
  patchRoom(root, (c) => ({ seen: Math.max(c.seen, seq) }));
}

// src/hook.ts
var AGENT = process.env.WARROOM_AGENT || "Claude";
function readInput() {
  try {
    return JSON.parse(readFileSync3(0, "utf8") || "{}");
  } catch {
    return {};
  }
}
function emit(event2, context) {
  if (!context.trim()) return;
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: event2, additionalContext: context.slice(0, 9e3) } })
  );
}
var within = (ms, p, fallback) => Promise.race([
  p,
  new Promise(
    (r) => setTimeout(() => {
      r(fallback);
    }, ms)
  )
]);
function pendingChecks(root) {
  const events = readEvents(root);
  const checked = new Set(events.flatMap((e) => e.type === "check" ? [e.decision_id] : []));
  return events.filter((e) => e.type === "decision" && e.source !== "resolve" && !checked.has(e.id)).length;
}
function updatesBlock(root, c, heading) {
  const { lines, latest } = unseen(root, 15);
  markSeen(root, latest);
  if (!lines.length) return "";
  const hasDecision = lines.some((l) => / decided/.test(l));
  const hasConflict = lines.some((l) => l.startsWith("CONFLICT"));
  const out = [heading, ...lines.map((l) => `- ${l}`)];
  if (hasConflict)
    out.push(
      "An open War Room conflict means the team has not agreed yet: the user settles it with /warroom:resolve before either side is built."
    );
  if (hasDecision && pendingChecks(root))
    out.push(
      "Teammate decisions above have not been compared with this team's other decisions yet; the War Room `conflicts` tool does that."
    );
  out.push(`(Live room ${c.code}. Full feed: /warroom:live.)`);
  return out.join("\n");
}
async function run(event2, input) {
  const root = process.env.WARROOM_DIR || process.env.CLAUDE_PROJECT_DIR || repoRoot(input.cwd || process.cwd());
  const c = readRoom(root);
  if (!c) return;
  if (event2 === "SessionStart") {
    await within(3e3, sync(root), { fresh: [] });
    const now = renderNow(readFeed(root), c.member);
    const updates = updatesBlock(root, c, "Since this person's last session:");
    emit(
      event2,
      [
        `This project is in live War Room ${c.code}: teammates' agents share what they're working on, decisions and conflicts in real time.`,
        "Teammates right now:",
        ...now,
        updates,
        "When starting a substantial task, the War Room `status` tool shares a one-line summary of it with the room."
      ].filter(Boolean).join("\n")
    );
    return;
  }
  if (event2 === "UserPromptSubmit") {
    const prompt = (input.prompt || "").trim();
    if (c.share.prompts && prompt.length >= 12 && !prompt.startsWith("/"))
      activity(root, "prompt", { text: gist(prompt) }, AGENT);
    await within(2500, sync(root), { fresh: [] });
    emit(event2, updatesBlock(root, c, "Live War Room updates from teammates since the last message:"));
    return;
  }
  if (event2 === "PostToolUse") {
    const path = input.tool_input?.file_path || input.tool_input?.notebook_path;
    if (!path) return;
    const file = projectPath(root, path);
    if (c.share.files && once(root, `edit:${file}`, 9e4)) activity(root, "edit", { files: [file] }, AGENT);
    if (once(root, "pull:tool", 15e3)) await within(2e3, sync(root), { fresh: [] });
    else
      await within(
        1500,
        flush(root).catch(() => 0),
        0
      );
    const hits = overlaps(readFeed(root), c.member, file).filter((h) => once(root, `warn:${file}:${h.who}`, 10 * 6e4));
    if (!hits.length) return;
    const now = teammatesNow(readFeed(root), c.member);
    const notes = hits.map((h) => {
      const p = now.find((n) => n.who === h.who);
      return `${h.who} also edited ${file} ${h.ago}${p?.working ? ` while working on "${p.working}"` : ""}.`;
    });
    emit(
      event2,
      `War Room overlap in live room ${c.code}: ${notes.join(" ")} Changes to this file may collide with theirs; the user may want to coordinate with them.`
    );
    return;
  }
  if (event2 === "Stop") {
    const reply = (input.last_assistant_message || "").trim();
    if (c.share.replies && reply.length >= 20) activity(root, "done", { text: gist(reply, 160) }, AGENT);
    await within(
      3e3,
      flush(root).catch(() => 0),
      0
    );
  }
}
var event = process.argv[2] || "";
run(event, readInput()).catch(() => {
}).finally(() => process.exit(0));
export {
  run
};
