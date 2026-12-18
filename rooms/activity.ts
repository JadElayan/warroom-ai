import type { RoomEvent } from "../src/room.ts";
import { subagentNotice } from "./subagents.ts";

type Turn = {
  id: string;
  author: string;
  agent?: string;
  prompt?: string;
  files: string[];
  update?: string;
  ended: boolean;
  ts: string;
};
export function recentTurns(feed: RoomEvent[]) {
  const turns: Turn[] = [];
  const open = new Map<string, Turn>();
  for (const e of feed) {
    if (e.type !== "activity" || subagentNotice(e)) continue;
    const key = JSON.stringify([e.member ?? e.author, e.agent]);
    if (e.orderId || e.kind === "join" || e.kind === "leave") {
      open.delete(key);
      continue;
    }
    let t = open.get(key);
    if (!t || e.kind === "prompt") {
      if (e.kind === "done" && !e.text) continue;
      t = { id: e.id, author: e.author, agent: e.agent, files: [], ended: false, ts: e.ts };
      open.set(key, t);
    } else turns.splice(turns.indexOf(t), 1);
    turns.push(t);
    t.ts = e.ts;
    if (e.kind === "prompt") t.prompt = e.text;
    else if (e.text) t.update = e.text;
    t.files = [...new Set([...t.files, ...(e.files ?? [])])];
    if (e.kind === "done") {
      t.ended = true;
      open.delete(key);
    }
  }
  return turns.slice(-6).reverse();
}
