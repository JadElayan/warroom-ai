import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readEvents, replay, who, type WarEvent } from "./log.ts";

const links = () => join(process.env.WARROOM_DATA || join(homedir(), ".warroom-projects"), "repositories");
export function linkRepository(room: string, root: string) {
  if (!/^[a-f0-9]{16}$/.test(room)) throw new Error("Invalid room ID.");
  mkdirSync(links(), { recursive: true, mode: 0o700 });
  const file = join(links(), room + ".json");
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(root), { mode: 0o600 });
  renameSync(temp, file);
}
function describe(e: WarEvent) {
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
      return e.order_id + " · " + e.status;
    case "check":
      return "";
  }
}
export function repositoryView(room: string, directory: string) {
  const file = join(directory, "repositories", room + ".json");
  if (!existsSync(file)) return null;
  const root = JSON.parse(readFileSync(file, "utf8"));
  const events = readEvents(root);
  const state = replay(events);
  return {
    owners: [...state.owners.values()].map((o) => ({ name: o.person, area: o.area })),
    orders: [...state.orders.values()],
    events: events
      .filter((e) => e.type !== "check")
      .map((e) => ({
        id: e.id,
        at: e.ts,
        author: who(e),
        kind: e.type,
        message: describe(e),
      })),
  };
}
