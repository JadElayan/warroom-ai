import{createRequire}from'module';const require=createRequire(import.meta.url);

// src/room-repository.ts
import { existsSync as existsSync2, readFileSync as readFileSync2, mkdirSync as mkdirSync2, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join as join2 } from "node:path";
import { randomUUID } from "node:crypto";

// src/log.ts
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
var who = (e) => e.agent ? `${e.author} (${e.agent})` : e.author;
var logPath = (root) => join(root, ".warroom", "log.jsonl");
function readEvents(root) {
  const path = logPath(root);
  if (!existsSync(path)) return [];
  const seen = /* @__PURE__ */ new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (event && typeof event.id === "string" && !seen.has(event.id)) seen.set(event.id, event);
    } catch {
    }
  }
  return [...seen.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}
var pairKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;
function replay(events) {
  const decisions = /* @__PURE__ */ new Map();
  const superseded = /* @__PURE__ */ new Set();
  const owners = /* @__PURE__ */ new Map();
  const blockers = /* @__PURE__ */ new Map();
  const unblocked = /* @__PURE__ */ new Set();
  const conflicts = /* @__PURE__ */ new Map();
  const resolved = /* @__PURE__ */ new Set();
  const checkedPairs = /* @__PURE__ */ new Set();
  let goal;
  const orders = /* @__PURE__ */ new Map();
  const progress = /* @__PURE__ */ new Map();
  for (const e of events) {
    switch (e.type) {
      case "decision":
        decisions.set(e.id, e);
        e.supersedes.forEach((id) => superseded.add(id));
        break;
      case "check":
        e.against.forEach((id) => checkedPairs.add(pairKey(e.decision_id, id)));
        break;
      case "conflict":
        conflicts.set(e.id, e);
        break;
      case "resolution":
        resolved.add(e.conflict_id);
        break;
      case "owner":
        owners.set(e.area.toLowerCase(), e);
        break;
      case "blocker":
        blockers.set(e.id, e);
        break;
      case "unblock":
        unblocked.add(e.blocker_id);
        break;
      case "progress":
        if (progress.get(e.order_id) !== "done") progress.set(e.order_id, e.status);
        break;
      case "kickoff":
        e.orders.forEach((order, i) => orders.set(`${e.id}/${i + 1}`, { ...order, status: "ready" }));
        goal = e;
        break;
      case "goal":
        goal = e;
        break;
      case "supersede":
        superseded.add(e.replaces);
        break;
    }
  }
  const active = [...decisions.values()].filter((d) => !superseded.has(d.id));
  for (const [id, order] of orders) order.status = progress.get(id) ?? "ready";
  return {
    orders,
    goal,
    decisions,
    active,
    owners,
    openBlockers: [...blockers.values()].filter((b) => !unblocked.has(b.id)),
    conflicts,
    openConflicts: [...conflicts.values()].filter((c) => !resolved.has(c.id)),
    checkedPairs
  };
}

// src/room-repository.ts
var links = () => join2(process.env.WARROOM_DATA || join2(homedir(), ".warroom-projects"), "repositories");
function linkRepository(room, root) {
  if (!/^[a-f0-9]{16}$/.test(room)) throw new Error("Invalid room ID.");
  mkdirSync2(links(), { recursive: true, mode: 448 });
  const file = join2(links(), room + ".json");
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(root), { mode: 384 });
  renameSync(temp, file);
}
function describe(e) {
  switch (e.type) {
    case "owner":
      return e.person + " owns " + e.area;
    case "decision":
    case "goal":
    case "kickoff":
    case "blocker":
      return e.text;
    case "conflict":
      return e.reason;
    case "resolution":
      return "Resolved " + e.conflict_id + " with " + e.decision_id;
    case "supersede":
      return e.decision_id + " replaces " + e.replaces;
    case "unblock":
      return "Cleared " + e.blocker_id;
    case "progress":
      return e.order_id + " \xB7 " + e.status;
    case "check":
      return "";
  }
}
function repositoryView(room, directory) {
  const file = join2(directory, "repositories", room + ".json");
  if (!existsSync2(file)) return null;
  const root = JSON.parse(readFileSync2(file, "utf8"));
  const events = readEvents(root);
  const state = replay(events);
  return {
    owners: [...state.owners.values()].map((o) => ({ name: o.person, area: o.area })),
    orders: [...state.orders.values()],
    events: events.filter((e) => e.type !== "check").map((e) => ({
      id: e.id,
      at: e.ts,
      author: who(e),
      kind: e.type,
      message: describe(e)
    }))
  };
}
export {
  linkRepository,
  repositoryView
};
