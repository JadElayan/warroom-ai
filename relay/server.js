// A self-hosted War Room relay: the same three calls as the hosted one (create, push, pull), for teams
// that want rooms without any cloud account, such as everyone on one hackathon Wi-Fi.
//
//   npx -y github:JadElayan/warroom-ai relay              (port 7422, saves to ~/.warroom/relay.json)
//   node relay/server.js --port 7422 --file rooms.json --memory
//
// Teammates then create or join with this relay's address:  /warroom:create http://<your-ip>:7422
// Plain JavaScript, no dependencies.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_EVENT = 4000;
const MAX_BATCH = 50;
const MAX_EVENTS = 20000;
const IDLE_MS = 14 * 24 * 3600_000;

export function parseArgs(argv) {
  const opts = { port: 7422, host: "0.0.0.0", file: join(homedir(), ".warroom", "relay.json"), memory: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--host") opts.host = argv[++i];
    else if (a === "--file") opts.file = argv[++i];
    else if (a === "--memory") opts.memory = true;
  }
  return opts;
}

export async function startRelay(options = {}) {
  const opts = { ...parseArgs([]), ...options };
  /** code -> { name, created, active, events: [{seq, event}] } */
  let rooms = new Map();
  let seq = 0;
  if (!opts.memory && existsSync(opts.file)) {
    try {
      const saved = JSON.parse(readFileSync(opts.file, "utf8"));
      rooms = new Map(Object.entries(saved.rooms || {}));
      seq = saved.seq || 0;
    } catch {
      // unreadable save: start empty
    }
  }
  let saveTimer;
  const save = () => {
    if (opts.memory) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      mkdirSync(dirname(opts.file), { recursive: true });
      writeFileSync(opts.file, JSON.stringify({ seq, rooms: Object.fromEntries(rooms) }));
    }, 300);
  };

  const fail = (message, status = 400) => ({ status, body: { message } });
  const room = (code) => (typeof code === "string" ? rooms.get(code) : undefined);

  const rpc = {
    warroom_create({ p_name }) {
      const now = Date.now();
      for (const [code, r] of rooms) if (now - r.active > IDLE_MS) rooms.delete(code);
      let code;
      do code = [...randomBytes(6)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
      while (rooms.has(code));
      rooms.set(code, { name: typeof p_name === "string" ? p_name.slice(0, 80) : null, created: now, active: now, events: [] });
      save();
      return { status: 200, body: code };
    },
    warroom_push({ p_code, p_events }) {
      const r = room(p_code);
      if (!r) return fail("room not found");
      if (!Array.isArray(p_events) || p_events.length > MAX_BATCH) return fail(`send an array of at most ${MAX_BATCH} events`);
      if (p_events.some((e) => JSON.stringify(e).length > MAX_EVENT)) return fail("event too large (4 KB max)");
      if (r.events.length > MAX_EVENTS) return fail("room is full; create a new one");
      for (const event of p_events) r.events.push({ seq: ++seq, event });
      r.active = Date.now();
      save();
      return { status: 200, body: r.events.length ? r.events[r.events.length - 1].seq : 0 };
    },
    warroom_pull({ p_code, p_after = 0, p_limit = 200 }) {
      const r = room(p_code);
      if (!r) return fail("room not found");
      const limit = Math.min(Math.max(Number(p_limit) || 200, 1), 500);
      return { status: 200, body: r.events.filter((e) => e.seq > (Number(p_after) || 0)).slice(0, limit) };
    },
  };

  const server = createServer((req, res) => {
    const headers = {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, apikey, authorization",
    };
    if (req.method === "OPTIONS") return res.writeHead(204, headers).end();
    const m = /^\/rest\/v1\/rpc\/(warroom_[a-z]+)$/.exec(new URL(req.url || "/", "http://x").pathname);
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, headers).end(JSON.stringify({ warroom: "relay", rooms: rooms.size }));
      return;
    }
    if (req.method !== "POST" || !m || !rpc[m[1]]) return res.writeHead(404, headers).end(JSON.stringify({ message: "not found" }));
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > MAX_EVENT * MAX_BATCH + 10000) req.destroy();
    });
    req.on("end", () => {
      let args;
      try {
        args = JSON.parse(raw || "{}");
      } catch {
        return res.writeHead(400, headers).end(JSON.stringify({ message: "bad json" }));
      }
      const { status, body } = rpc[m[1]](args || {});
      res.writeHead(status, headers).end(JSON.stringify(body));
    });
  });

  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(opts.port, opts.host, resolve);
  });
  const { port } = server.address();
  const close = () => {
    clearTimeout(saveTimer);
    server.close();
    server.closeAllConnections?.();
  };
  return { port, url: `http://127.0.0.1:${port}`, close, server };
}

export function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
}

export async function runCli(argv) {
  const opts = parseArgs(argv);
  const r = await startRelay(opts);
  const urls = opts.host === "0.0.0.0" ? lanAddresses().map((a) => `http://${a}:${r.port}`) : [`http://${opts.host}:${r.port}`];
  console.log(`War Room relay is running on port ${r.port}${opts.memory ? " (in memory)" : `, saving to ${opts.file}`}.

Teammates on the same network create or join rooms through it:
${(urls.length ? urls : [r.url]).map((u) => `  /warroom:create ${u}        then  /warroom:join CODE ${u}`).join("\n")}

Anyone who can reach this address and knows a room code can read that room. Press Ctrl+C to stop.`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) await runCli(process.argv.slice(2));
