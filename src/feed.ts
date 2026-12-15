// How room events read to people and agents: one-line descriptions, who is on what right now,
// and teammate updates this agent hasn't seen. Pure functions over events, shared with the web app.
import { who, type DecisionEvent, type Stored } from "./events.ts";
import { describeMessage } from "./messages.ts";

const ago = (ts: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(ts)) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
};

/** One line for a room event. */
export function describe(e: Stored, decisions?: ReadonlyMap<string, DecisionEvent>): string {
  const by = who(e);
  switch (e.type) {
    case "activity":
      switch (e.kind) {
        case "status":
          return `${by} is working on: ${e.text ?? ""}`;
        case "prompt":
          return `${by} asked their agent: "${e.text ?? ""}"`;
        case "edit":
          return `${by} edited ${(e.files ?? []).join(", ")}`;
        case "done":
          return `${by}'s agent finished: ${e.text ?? ""}`;
        case "join":
          return `${by} ${e.text ?? "joined the room"}`;
        case "leave":
          return `${by} left the room`;
        case "commit":
          return `${by} committed ${e.commit ?? ""}: ${e.text ?? ""}`;
      }
      break;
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
    case "task":
      return `${by} added task ${e.id}: ${e.title}${e.assignee ? ` (for ${e.assignee})` : ""}${e.after ? ` after ${e.after}` : ""}`;
    case "task_status":
      return `${by} marked task ${e.task_id} ${e.status}${e.preview ? ` (preview: ${e.preview})` : e.proof ? ` (proof: ${e.proof})` : ""}`;
    case "task_assign":
      return `${by} assigned task ${e.task_id} to ${e.assignee}`;
    case "message":
      return describeMessage(e);
    case "check":
      return "";
  }
}

export type Teammate = { who: string; working?: string; last: string; ago: string; files: string[] };

/** Latest status per teammate other than `member`, active in the last 3 hours, newest first. */
export function teammatesNow(events: readonly Stored[], member: string, now = Date.now()): Teammate[] {
  const people = new Map<string, Omit<Teammate, "ago">>();
  for (const e of events) {
    if (!e.member || e.member === member) continue;
    const key = who(e);
    if (e.type === "activity" && e.kind === "leave") {
      people.delete(key);
      continue;
    }
    const p = people.get(key) ?? { who: key, last: e.ts, files: [] };
    if (e.ts > p.last) p.last = e.ts;
    if (e.type === "activity" && (e.kind === "status" || e.kind === "prompt")) p.working = e.text;
    if (e.type === "activity" && e.kind === "edit")
      p.files = [...new Set([...(e.files ?? []), ...p.files])].slice(0, 5);
    people.set(key, p);
  }
  return [...people.values()]
    .filter((p) => now - Date.parse(p.last) < 3 * 3600_000)
    .sort((a, b) => b.last.localeCompare(a.last))
    .map((p) => ({ ...p, ago: ago(p.last, now) }));
}

/** Teammates who edited `file` in the last `windowMs` (default 30 minutes). */
export function overlaps(
  events: readonly Stored[],
  member: string,
  file: string,
  now = Date.now(),
  windowMs = 30 * 60000,
) {
  const hits = new Map<string, string>();
  for (const e of events) {
    if (e.type !== "activity" || e.kind !== "edit" || e.member === member) continue;
    if (now - Date.parse(e.ts) > windowMs) continue;
    if ((e.files ?? []).includes(file)) hits.set(who(e), e.ts);
  }
  return [...hits].map(([name, ts]) => ({ who: name, ts, ago: ago(ts, now) }));
}

/** The "right now" block: who is on what. */
export function renderNow(events: readonly Stored[], member: string, now = Date.now()): string[] {
  const people = teammatesNow(events, member, now);
  if (!people.length) return ["No teammates active in the last 3 hours."];
  return people.map(
    (p) =>
      `- ${p.who} (${p.ago}): ${p.working ? `working on "${p.working}"` : "active"}${p.files.length ? `; editing ${p.files.join(", ")}` : ""}`,
  );
}

/**
 * Teammates' events after seq `seen`, as lines, newest last, capped; runs of edits by one person collapse.
 * Messages addressed to someone else are left out, and so are ids in `skip` (already shown).
 */
export function unseen(
  events: readonly Stored[],
  member: string,
  seen: number,
  limit = 15,
  skip: ReadonlySet<string> = new Set(),
): string[] {
  const decisions = new Map(events.flatMap((e) => (e.type === "decision" ? [[e.id, e] as const] : [])));
  const lines: string[] = [];
  let lastEdit: { by: string; files: Set<string> } | null = null;
  for (const e of events) {
    if ((e.seq ?? 0) <= seen || e.member === member || skip.has(e.id)) continue;
    if (e.type === "message" && e.to_member !== null && e.to_member !== member) continue;
    if (e.type === "activity" && e.kind === "edit") {
      if (lastEdit?.by === who(e)) {
        (e.files ?? []).forEach((f) => lastEdit?.files.add(f));
        lines[lines.length - 1] = `${who(e)} edited ${[...lastEdit.files].slice(0, 8).join(", ")}`;
        continue;
      }
      lastEdit = { by: who(e), files: new Set(e.files) };
    } else lastEdit = null;
    const line = describe(e, decisions);
    if (line) lines.push(line);
  }
  const shown = lines.slice(-limit);
  if (lines.length > shown.length) shown.unshift(`(${lines.length - shown.length} earlier updates not shown)`);
  return shown;
}

export function sharingSummary(share: { prompts: boolean; replies: boolean; files: boolean }): string {
  const on = [
    "a one-line status when your agent sets one",
    share.prompts ? "a short gist of each prompt you send (first sentence or two, code and secrets stripped)" : null,
    share.files
      ? "the names of files your agent edits, and the hash and subject of each commit it makes (never contents)"
      : null,
    share.replies ? "a one-line gist of what your agent finished" : null,
    "every decision, owner, blocker, task, goal and conflict",
  ].filter(Boolean);
  const off = [!share.prompts && "prompts", !share.files && "file names", !share.replies && "reply gists"].filter(
    Boolean,
  );
  return [
    `Shared with the room: ${on.join("; ")}.`,
    "Never shared: full transcripts, code, file contents, tool output, or anything that looks like a key or password.",
    off.length
      ? `Turned off: ${off.join(", ")}.`
      : "Turn any of these off with /warroom:room share prompts off (Codex: $war-room room share prompts off).",
  ].join("\n");
}
