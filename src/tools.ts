import { renderBrief } from "./brief.ts";
import { check, hasApiKey, pendingDecisions, recordVerdict, reviewRequest, type ModelCall } from "./check.ts";
import { replay, who, type TaskStatus } from "./events.ts";
import { describe, renderNow, sharingSummary, unseen } from "./feed.ts";
import { advise, renderAdvice } from "./coordinator.ts";
import { inbox as inboxFor, MAX_TEXT, prepare, renderInbox, roster, type Draft } from "./messages.ts";
import { isPullRequest, resolvePreview, type Preview } from "./previews.ts";
import { gist, scrub } from "./privacy.ts";
import * as room from "./room.ts";
import { append, loadState } from "./room.ts";
import { normalizeCode, RoomError } from "./supabase.ts";

// Each function backs one MCP tool. They take the project root and return text for the agent to show.

/** Log a decision, then check it against earlier ones. */
export async function decide(
  root: string,
  text: string,
  area?: string,
  source: "decide" | "agent" = "decide",
  call?: ModelCall,
): Promise<string> {
  const d = append(root, { type: "decision", text, area: area || undefined, source, supersedes: [] });
  const logged = `Logged decision ${d.id} by ${who(d)}${d.area ? ` (${d.area})` : ""}: ${d.text}`;
  return `${logged}\n\n${await check(root, d.id, call)}`;
}

/** The teammate's own agent reports its verdict on a decision (the no-API-key path). */
export function recordCheck(root: string, decisionId: string, verdict: unknown): string {
  return recordVerdict(root, decisionId, verdict, "agent");
}

/** Check anything not yet compared (such as teammates' decisions), then list open conflicts. */
export async function conflicts(root: string, call?: ModelCall, maxChecks = 10): Promise<string> {
  const notes: string[] = [];
  const useApi = hasApiKey() || Boolean(call);
  for (let i = 0; i < maxChecks; i++) {
    const next = pendingDecisions(loadState(root))[0];
    if (!next) break;
    if (!useApi) {
      const remaining = pendingDecisions(loadState(root)).length;
      return [
        reviewRequest(root, next.id),
        "",
        `After record_check, call the War Room \`conflicts\` tool again (${remaining} decision${remaining === 1 ? "" : "s"} waiting for a check, this one included).`,
      ].join("\n");
    }
    notes.push(await check(root, next.id, call));
  }

  const state = loadState(root);
  const lines: string[] = [];
  if (state.openConflicts.length === 0) lines.push("No open conflicts.");
  for (const c of state.openConflicts) {
    const a = state.decisions.get(c.decision_a);
    const b = state.decisions.get(c.decision_b);
    lines.push(
      `${c.id} (confidence ${c.confidence}): ${c.reason}`,
      `  A (${a ? who(a) : "?"}): ${a?.text}`,
      `  B (${b ? who(b) : "?"}): ${b?.text}`,
      `  Resolve with /warroom:resolve ${c.id} A|B|other`,
    );
  }
  const waiting = pendingDecisions(state).length;
  if (waiting)
    lines.push(`${waiting} decision${waiting === 1 ? "" : "s"} still waiting for a check; run conflicts again.`);
  const checked = notes.filter((n) => n.startsWith("CONFLICT"));
  return [...checked, ...(checked.length ? [""] : []), ...lines].join("\n");
}

/** Settle a conflict: keep A, keep B, or replace both with new text. The outcome is saved as a decision. */
export function resolve(root: string, conflictId: string, choice: string, text?: string): string {
  const state = loadState(root);
  const c = state.conflicts.get(conflictId);
  if (!c) return `No conflict ${conflictId}.`;
  if (!state.openConflicts.some((o) => o.id === conflictId)) return `Conflict ${conflictId} is already resolved.`;
  const pick = choice.trim().toUpperCase();
  const a = state.decisions.get(c.decision_a);
  const b = state.decisions.get(c.decision_b);
  if (!a || !b) return `Conflict ${conflictId} points at a decision that is not in the log.`;
  let outcome: string;
  if (pick === "A") outcome = a.text;
  else if (pick === "B") outcome = b.text;
  else if (pick === "OTHER" && text?.trim()) outcome = text.trim();
  else return "Choose A, B, or other with the text of the new decision.";

  const d = append(root, {
    type: "decision",
    text: outcome,
    area: a.area ?? b.area,
    source: "resolve",
    supersedes: [a.id, b.id],
  });
  const choiceLabel = pick === "OTHER" ? "other" : pick;
  append(root, { type: "resolution", conflict_id: conflictId, choice: choiceLabel, decision_id: d.id });
  return `Resolved ${conflictId} (${choiceLabel}). The team decision is now ${d.id}: ${outcome}`;
}

export function owner(root: string, area?: string, person?: string): string {
  if (area && person) {
    const o = append(root, { type: "owner", area, person });
    return `${o.person} now owns ${o.area} (set by ${who(o)}).`;
  }
  const owners = [...loadState(root).owners.values()].sort((a, b) => a.area.localeCompare(b.area));
  const shown = area ? owners.filter((o) => o.area.toLowerCase() === area.toLowerCase()) : owners;
  if (shown.length === 0) return area ? `Nobody owns ${area} yet.` : "No owners assigned yet.";
  return shown.map((o) => `${o.area}: ${o.person}`).join("\n");
}

export function blocked(root: string, text: string, area?: string): string {
  const b = append(root, { type: "blocker", text, area: area || undefined });
  return `Blocker ${b.id} logged by ${who(b)}: ${b.text}`;
}

export function unblock(root: string, blockerId: string): string {
  const state = loadState(root);
  const open = state.openBlockers.find((b) => b.id === blockerId);
  if (!open) {
    const ids = state.openBlockers.map((b) => b.id).join(", ") || "none";
    return `No open blocker ${blockerId}. Open blockers: ${ids}.`;
  }
  append(root, { type: "unblock", blocker_id: blockerId });
  return `Cleared blocker ${blockerId}: ${open.text}`;
}

export function goal(root: string, text?: string): string {
  if (!text) return loadState(root).goal?.text ?? "No goal set yet.";
  const g = append(root, { type: "goal", text });
  return `Goal set by ${who(g)}: ${g.text}`;
}

export function brief(root: string): string {
  const events = room.readEvents(root);
  const state = replay(events);
  const advice = advise(state, [...new Set(roster(events).values())]);
  return [
    renderBrief(state),
    ...(advice.length ? ["", "## Next (coordinator)", ...advice.map((a) => `- ${a.text}`)] : []),
  ].join("\n");
}

export function task(root: string, title: string, assignee?: string, acceptance?: string, after?: string): string {
  if (after && !loadState(root).tasks.has(after)) return `No task ${after} to wait for. The brief lists task ids.`;
  const t = append(root, {
    type: "task",
    title,
    ...(assignee ? { assignee } : {}),
    ...(acceptance ? { acceptance } : {}),
    ...(after ? { after } : {}),
  });
  return `Task ${t.id} added by ${who(t)}: ${t.title}${t.assignee ? ` (for ${t.assignee})` : ""}${t.after ? `, after ${t.after}` : ""}`;
}

export function taskStatus(root: string, taskId: string, status: TaskStatus, proof?: string): string {
  const t = loadState(root).tasks.get(taskId);
  if (!t) return `No task ${taskId}. The brief lists task ids.`;
  if (t.status === "done") return `Task ${taskId} is already done.`;
  if (t.status === status) return `Task ${taskId} is already ${status}.`;
  const clean = proof?.trim() ? scrub(proof.trim()).slice(0, 300) : undefined;
  append(root, { type: "task_status", task_id: taskId, status, ...(clean ? { proof: clean } : {}) });
  return `Task ${taskId} is now ${status}: ${t.title}${clean ? ` (proof: ${clean})` : ""}`;
}

export function assign(root: string, taskId: string, person: string): string {
  const t = loadState(root).tasks.get(taskId);
  if (!t) return `No task ${taskId}. The brief lists task ids.`;
  if (t.status === "done") return `Task ${taskId} is already done.`;
  append(root, { type: "task_assign", task_id: taskId, assignee: person.trim() });
  return `Task ${taskId} is now ${person.trim()}'s: ${t.title}`;
}

/** Finish a task with its pull request; when the PR has a preview deployment, the room gets its link. */
export async function handoff(root: string, taskId: string, pr: string, find = resolvePreview): Promise<string> {
  const t = loadState(root).tasks.get(taskId);
  if (!t) return `No task ${taskId}. The brief lists task ids.`;
  if (t.status === "done") return `Task ${taskId} is already done.`;
  if (!isPullRequest(pr)) return "Give the pull request's GitHub link, such as https://github.com/owner/repo/pull/12.";
  let preview: Preview;
  try {
    preview = await find(pr.trim());
  } catch (err) {
    preview = { state: `couldn't check the preview (${errorText(err)})` };
  }
  append(root, {
    type: "task_status",
    task_id: taskId,
    status: "done",
    proof: pr.trim(),
    ...(preview.url ? { preview: preview.url } : {}),
  });
  return [
    `Task ${taskId} is done: ${t.title}`,
    `Pull request: ${pr.trim()}`,
    preview.url ? `Preview: ${preview.url}` : `Preview: ${preview.state}.`,
    t.acceptance ? `Teammates can check it against: ${t.acceptance}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What the team should do next. With notify, each piece of advice goes to the person it's for. */
export function coordinate(root: string, c: room.RoomConfig, notify = false): string {
  const events = room.readEvents(root);
  const advice = advise(replay(events), [...new Set(roster(events).values())]);
  const out = [renderAdvice(advice)];
  if (notify) {
    const sent: string[] = [];
    for (const a of advice) {
      if (!a.to) continue;
      const kind = a.kind === "conflict" ? "conflict" : a.kind === "assign" ? "proposal" : "heads_up";
      const body = prepare(room.readEvents(root), c.member, { to: a.to, kind, text: `Coordinator: ${a.text}` });
      if ("error" in body) continue; // yourself, someone not in the room, or already told
      append(root, body);
      sent.push(body.to_name);
    }
    out.push(
      "",
      sent.length
        ? `Sent to ${[...new Set(sent)].join(", ")}.`
        : "Nothing new to send (already sent, or it's all for you).",
    );
  }
  return out.join("\n");
}

// ---------- the room itself ----------

const joinLine = (code: string) => `Teammates join with:  /warroom:join ${code}   (Codex: $war-room join ${code})`;
const watchLine = (code: string) => `Watch the room live: https://warroom-ai-flax.vercel.app/r/${code}`;
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function createRoom(root: string, name: string): Promise<string> {
  try {
    const c = await room.create(root, name);
    return [
      `Created War Room ${c.code} ("${c.name}"). You are its host.`,
      joinLine(c.code),
      watchLine(c.code),
      "",
      sharingSummary(c.share),
    ].join("\n");
  } catch (err) {
    return `Could not create a room: ${errorText(err)}`;
  }
}

export async function joinRoom(root: string, code: string, name?: string): Promise<string> {
  const clean = normalizeCode(code);
  if (clean.length !== 6) return "Give the 6-character room code, such as /warroom:join K7Q2XM.";
  try {
    const c = await room.join(root, clean, name);
    return [
      `Joined War Room ${c.code} ("${c.name}"). Teammates' updates now reach this agent as they happen.`,
      watchLine(c.code),
      "",
      "Right now:",
      ...renderNow(room.readEvents(root), c.member),
      "",
      sharingSummary(c.share),
    ].join("\n");
  } catch (err) {
    return err instanceof RoomError && err.notFound
      ? `No room ${clean}. Check the code with whoever created it.`
      : `Could not join: ${errorText(err)}`;
  }
}

export async function leaveRoom(root: string): Promise<string> {
  const code = await room.leave(root);
  return code
    ? `Left War Room ${code}. The room keeps its history; rejoin with /warroom:join ${code}.`
    : "You're not in a room.";
}

export function status(root: string, text: string): string {
  const e = room.activity(root, "status", { text: gist(text, 200) });
  return `Shared with the room: ${e?.text ?? text}`;
}

/** The room view: who is on what, the recent feed, and what this person shares. */
export function showRoom(root: string, c: room.RoomConfig, limit = 20, error?: string): string {
  const events = room.readEvents(root);
  const decisions = new Map(events.flatMap((e) => (e.type === "decision" ? [[e.id, e] as const] : [])));
  const recent = events
    .slice(-limit * 3)
    .map((e) => (describe(e, decisions) ? `- ${e.ts.slice(11, 16)} ${describe(e, decisions)}` : ""))
    .filter(Boolean)
    .slice(-limit);
  room.markSeen(root, Math.max(c.seen, ...events.map((e) => e.seq ?? 0)));
  return [
    `# War Room ${c.code} ("${c.name}")`,
    joinLine(c.code),
    ...(error ? [`(Can't reach War Room right now: ${error} Showing what this checkout last saw.)`] : []),
    "",
    "## Right now",
    ...renderNow(events, c.member),
    "",
    "## Recent",
    ...(recent.length ? recent : ["Nothing yet."]),
    "",
    "## Privacy",
    sharingSummary(c.share),
  ].join("\n");
}

/** The live part of the brief. */
export function briefLive(root: string, c: room.RoomConfig, error?: string): string {
  const events = room.readEvents(root);
  const lines = unseen(events, c.member, c.seen, 10);
  room.markSeen(root, Math.max(c.seen, ...events.map((e) => e.seq ?? 0)));
  return [
    "",
    `## Room ${c.code}`,
    ...(error ? [`Can't reach War Room: ${error}`] : []),
    ...renderNow(events, c.member),
    ...(lines.length ? ["", "New since last look:", ...lines.map((l) => `- ${l}`)] : []),
  ].join("\n");
}

// ---------- messages between agents ----------

/** Send a message to a teammate's agent, an area's owner, or the room. */
export function send(root: string, c: room.RoomConfig, draft: Draft): string {
  const body = prepare(room.readEvents(root), c.member, { ...draft, text: scrub(draft.text).slice(0, MAX_TEXT) });
  if ("error" in body) return body.error;
  const m = append(root, body);
  const when =
    m.priority === "now"
      ? "It reaches their agent mid-task if it's running, or at its next step"
      : m.to_member
        ? "Their agent sees it at its next step"
        : "Every teammate's agent sees it at its next step";
  return `Sent ${m.id} to ${m.to_name}. ${when}. Answers arrive with your War Room updates, or check with the \`inbox\` tool.`;
}

/** Messages for this person's agent from the last day, newest last. */
export function inbox(root: string, c: room.RoomConfig, now = Date.now()): string {
  const events = room.readEvents(root);
  const messages = inboxFor(events, c.member)
    .filter((m) => now - Date.parse(m.ts) < 24 * 3600_000)
    .slice(-15);
  room.markDelivered(
    root,
    messages.map((m) => m.id),
  );
  return renderInbox(messages) || "No messages from teammates' agents in the last day.";
}
