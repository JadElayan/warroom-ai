// War Room live dashboard: a local web page that shows every decision, owner, blocker and conflict
// your teammates and their agents push to the repo's .warroom/log.jsonl, as it happens.
//
//   npx -y github:JadElayan/warroom-ai dashboard          (in your project folder)
//   node dashboard/server.js --dir path/to/repo --port 7420 --no-open --no-fetch --demo
//
// Plain JavaScript, no dependencies. It never changes your working tree: to see what teammates pushed
// but you have not pulled yet, it runs `git fetch` and reads the log straight from the remote branch.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, watch } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const LOG = ".warroom/log.jsonl";

function gitOut(cwd, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, encoding: "utf8", timeout, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout),
    );
  });
}

/** Parse log lines into events keyed by id; bad lines are skipped, like the server does. */
export function parseLog(text, into = new Map()) {
  for (const line of (text || "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.id === "string" && typeof e.type === "string" && !into.has(e.id)) into.set(e.id, e);
    } catch {
      // half-written line
    }
  }
  return into;
}

export const sortEvents = (events) =>
  [...events].sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || a.id.localeCompare(b.id));

export function parseArgs(argv) {
  const opts = { dir: undefined, port: 7420, open: true, fetch: true, demo: false, interval: 10 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dir") opts.dir = argv[++i];
    else if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--interval") opts.interval = Math.max(2, Number(argv[++i]) || 10);
    else if (a === "--no-open") opts.open = false;
    else if (a === "--no-fetch") opts.fetch = false;
    else if (a === "--demo") opts.demo = true;
  }
  return opts;
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  execFile(cmd, args, { windowsHide: true }, () => {});
}

export async function startDashboard(options = {}) {
  const opts = { ...parseArgs([]), ...options };
  const cwd = opts.dir || process.env.WARROOM_DIR || process.cwd();
  const root = ((await gitOut(cwd, ["rev-parse", "--show-toplevel"])) || "").trim() || cwd;
  const logFile = join(root, LOG);
  const project = root.split(/[\\/]/).filter(Boolean).pop() || "project";

  let local = "";
  let remote = "";
  let remoteRef = null;
  let lastSync = null;
  let events = [];
  const clients = new Set();

  const send = (res, name, data) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  const status = () => ({ project, root, remoteRef, lastSync, fetching: opts.fetch, demo: opts.demo });

  function rebuild() {
    const merged = parseLog(remote, parseLog(local));
    const next = sortEvents(merged.values());
    const known = new Set(events.map((e) => e.id));
    const fresh = next.filter((e) => !known.has(e.id));
    events = next;
    for (const res of clients) {
      if (fresh.length) send(res, "events", fresh);
      send(res, "status", status());
    }
  }

  function readLocal() {
    try {
      local = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
    } catch {
      return;
    }
    rebuild();
  }

  async function syncRemote() {
    if (!opts.fetch) return;
    const upstream = (await gitOut(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]))?.trim();
    const ref = upstream || "origin/main";
    const remoteName = ref.split("/")[0];
    await gitOut(root, ["fetch", "--quiet", remoteName], 30000);
    const text = await gitOut(root, ["show", `${ref}:${LOG}`]);
    remoteRef = text === null ? null : ref;
    remote = text || "";
    lastSync = new Date().toISOString();
    rebuild();
  }

  readLocal();
  let debounce;
  const onChange = () => {
    clearTimeout(debounce);
    debounce = setTimeout(readLocal, 120);
  };
  const watchers = [];
  const tryWatch = (dir, filter) => {
    try {
      watchers.push(watch(dir, (_t, name) => (!filter || name === filter) && onChange()));
    } catch {
      // folder missing or not watchable: the poll below covers it
    }
  };
  tryWatch(root, ".warroom");
  tryWatch(join(root, ".warroom"));
  const poll = setInterval(readLocal, 1500); // fs.watch misses edits on some filesystems; a cheap re-read is the backstop
  syncRemote();
  const fetcher = setInterval(syncRemote, opts.interval * 1000);

  const page = () => readFileSync(join(here, "index.html"), "utf8");
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname === "/stream") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      send(res, "status", status());
      send(res, "events", events);
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 15000);
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    if (url.pathname === "/api/events") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...status(), events }));
      return;
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(page());
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve, reject) => {
    let port = opts.port;
    server.on("error", (err) => {
      if (err.code === "EADDRINUSE" && port < opts.port + 20) server.listen(++port, "127.0.0.1");
      else reject(err);
    });
    server.listen(port, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  const url = `http://localhost:${port}/${opts.demo ? "?demo" : ""}`;

  const close = () => {
    clearInterval(poll);
    clearInterval(fetcher);
    clearTimeout(debounce);
    watchers.forEach((w) => w.close());
    for (const res of clients) res.end();
    server.close();
    server.closeAllConnections?.();
  };
  return { url, port, root, close, server };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) await runCli(process.argv.slice(2));

export async function runCli(argv) {
  const opts = parseArgs(argv);
  const d = await startDashboard(opts);
  console.log(`War Room dashboard is live: ${d.url}
  Watching: ${join(d.root, LOG)}${opts.fetch ? `\n  Also fetching teammates' pushes every ${opts.interval}s (read-only, your files are not changed)` : ""}
  Press Ctrl+C to stop.`);
  if (opts.open) openBrowser(d.url);
}
