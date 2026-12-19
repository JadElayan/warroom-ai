// Joining a room from the website to watch it, without a coding agent. The membership (its token) is kept
// in this browser only, so the same person stays one member across visits.
import type { ActivityEvent } from "../../src/events.ts";
import { guestName } from "../../rooms/guest.ts";
import { joinRoom, pushEvents, type Backend } from "../../src/supabase.ts";
import { VIEWER_AGENT } from "./seats";

export type Viewer = { code: string; name: string; member: string; token: string };

const storageKey = (code: string) => `warroom:viewer:${code}`;
const NAME_KEY = "warroom:name";

export function savedViewer(code: string): Viewer | undefined {
  try {
    const raw = localStorage.getItem(storageKey(code));
    const v = raw ? (JSON.parse(raw) as Partial<Viewer>) : undefined;
    return v?.member && v.token && v.name ? { code, name: v.name, member: v.member, token: v.token } : undefined;
  } catch {
    return undefined; // storage blocked or a bad value: treat as not joined
  }
}

/** The name this browser last joined with, to fill in the join form. */
export function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // nothing to do without storage
  }
}

function activity(kind: "join" | "leave", text: string, now: Date): ActivityEvent {
  const id = `a-${crypto.getRandomValues(new Uint32Array(1))[0]?.toString(16).padStart(8, "0") ?? "0"}`;
  return { id, type: "activity", kind, text, author: "", agent: VIEWER_AGENT, ts: now.toISOString() };
}

/** Join `code` as `name` to watch. The room sees a viewer arrive. */
export async function joinAsViewer(
  backend: Backend,
  code: string,
  displayName: string,
  members: readonly { name: string }[],
  now = new Date(),
): Promise<Viewer> {
  const name = displayName.trim() || guestName(members);
  const m = await joinRoom(backend, code, name);
  const viewer = { code: m.code, name, member: m.member, token: m.token };
  await pushEvents(backend, m.code, m.token, [activity("join", "is watching the room", now)]);
  rememberName(displayName.trim());
  localStorage.setItem(storageKey(m.code), JSON.stringify(viewer));
  return viewer;
}

/** Say hello again on a later visit, so the viewer shows as here. */
export async function rejoinViewer(backend: Backend, viewer: Viewer, now = new Date()): Promise<void> {
  await pushEvents(backend, viewer.code, viewer.token, [activity("join", "is back watching", now)]);
}

/** Stop watching: the room sees them leave, and this browser forgets the membership. */
export async function leaveViewer(backend: Backend, viewer: Viewer, now = new Date()): Promise<void> {
  localStorage.removeItem(storageKey(viewer.code));
  await pushEvents(backend, viewer.code, viewer.token, [activity("leave", "stopped watching", now)]);
}
