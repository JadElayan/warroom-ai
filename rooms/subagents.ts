import type { RoomEvent } from "../src/room.ts";

// Lifecycle notices use the existing status feed. No transcript or raw agent ID is shared.
export function subagentNotice(e: RoomEvent) {
  if (e.type !== "activity" || e.kind !== "status") return;
  const match = /^Subagent (started|finished) · ([a-zA-Z0-9_:-]{1,36}) · ([a-f0-9]{16})$/.exec(e.text ?? "");
  if (!match?.[2] || !match[3]) return;
  return { started: match[1] === "started", role: match[2], key: match[3] };
}

export function activeSubagents(feed: RoomEvent[], member: string, now: number) {
  const seen = new Set<string>();
  const active: string[] = [];
  for (let i = feed.length - 1; i >= 0; i--) {
    const e = feed[i];
    if (!e || e.member !== member) continue;
    if (e.type === "activity" && e.kind === "leave") break;
    const note = subagentNotice(e);
    if (!note || seen.has(note.key)) continue;
    seen.add(note.key);
    if (note.started && now - Date.parse(e.ts) < 30 * 60_000 && Date.parse(e.ts) <= now + 60_000)
      active.push(note.role);
  }
  return active;
}
