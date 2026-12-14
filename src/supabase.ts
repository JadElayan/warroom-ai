// The only code that talks to Supabase: the room functions in supabase/schema.sql, over PostgREST.
// No Node imports, so the web app uses it too.
import hosted from "../supabase/hosted.json" with { type: "json" };
import type { RoomEvent } from "./events.ts";

/** Where the room data lives. The hosted project by default; set your own with WARROOM_SUPABASE_URL/KEY. */
export type Backend = { url: string; key: string };
export const HOSTED: Backend = hosted;

export type Membership = { code: string; name: string; member: string; token: string };
export type RoomInfo = {
  code: string;
  name: string;
  created_at: string;
  last_active: string;
  members: { id: string; name: string; role: "host" | "member"; joined_at: string }[];
};
export type PulledEvent = { seq: number; event: RoomEvent };

export class RoomError extends Error {
  readonly notFound: boolean;
  constructor(message: string, notFound = false) {
    super(message);
    this.notFound = notFound;
  }
}

async function rpc<T>(backend: Backend, fn: string, args: object, timeoutMs = 5000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${backend.url.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: backend.key },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new RoomError(`Can't reach War Room (${err instanceof Error ? err.message : String(err)}).`);
  }
  const body = await res.text();
  if (!res.ok) {
    let message = body;
    try {
      message = (JSON.parse(body) as { message?: string }).message ?? body;
    } catch {
      // plain-text error
    }
    throw new RoomError(message || `War Room answered ${res.status}.`, /room not found/i.test(message));
  }
  return (body ? JSON.parse(body) : null) as T;
}

export const createRoom = (b: Backend, name: string, person: string) =>
  rpc<Membership>(b, "warroom_room_create", { p_name: name, p_person: person });

export const joinRoom = (b: Backend, code: string, person: string) =>
  rpc<Membership>(b, "warroom_room_join", { p_code: code, p_person: person });

export const getRoom = (b: Backend, code: string) => rpc<RoomInfo>(b, "warroom_room_get", { p_code: code });

export const pushEvents = (b: Backend, code: string, token: string, events: RoomEvent[]) =>
  rpc<number>(b, "warroom_events_push", { p_code: code, p_token: token, p_events: events });

export const pullEvents = (b: Backend, code: string, after: number, limit = 200) =>
  rpc<PulledEvent[]>(b, "warroom_events_pull", { p_code: code, p_after: after, p_limit: limit });

const ALPHABET = /[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g;
/** "k7q-2xm" -> "K7Q2XM". */
export const normalizeCode = (code: string) => code.toUpperCase().replace(ALPHABET, "");
