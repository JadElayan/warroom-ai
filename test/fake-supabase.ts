// An in-memory stand-in for the five War Room functions in supabase/schema.sql, served over HTTP on
// 127.0.0.1 like PostgREST, so tests exercise the real client code (and the built server and hooks).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Member = { id: string; name: string; role: "host" | "member"; tokenHash: string; joined_at: string };
type Room = {
  code: string;
  name: string;
  created_at: string;
  members: Member[];
  events: { seq: number; event: Record<string, unknown> }[];
};

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type FakeSupabase = {
  url: string;
  key: string;
  rooms: Map<string, Room>;
  down: boolean;
  close: () => Promise<void>;
};

export async function startFakeSupabase(): Promise<FakeSupabase> {
  const rooms = new Map<string, Room>();
  let seq = 0;
  const state: FakeSupabase = { url: "", key: "test-key", rooms, down: false, close: () => Promise.resolve() };

  const find = (code: unknown) => {
    const room = rooms.get(String(code).toUpperCase());
    if (!room) throw Object.assign(new Error("room not found"), { status: 404 });
    return room;
  };
  const addMember = (room: Room, person: unknown, role: Member["role"]) => {
    const token = randomBytes(24).toString("hex");
    const member: Member = {
      id: randomUUID(),
      name: (typeof person === "string" && person ? person : "Teammate").slice(0, 60),
      role,
      tokenHash: hash(token),
      joined_at: new Date().toISOString(),
    };
    room.members.push(member);
    return { code: room.code, name: room.name, member: member.id, token };
  };

  const rpc: Record<string, (a: Record<string, unknown>) => unknown> = {
    warroom_room_create: (a) => {
      const newCode = () => [...randomBytes(6)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
      let code = newCode();
      while (rooms.has(code)) code = newCode();
      const room: Room = {
        code,
        name: typeof a.p_name === "string" && a.p_name ? a.p_name : "War Room",
        created_at: new Date().toISOString(),
        members: [],
        events: [],
      };
      rooms.set(code, room);
      return addMember(room, a.p_person, "host");
    },
    warroom_room_join: (a) => addMember(find(a.p_code), a.p_person, "member"),
    warroom_room_get: (a) => {
      const r = find(a.p_code);
      return {
        code: r.code,
        name: r.name,
        created_at: r.created_at,
        last_active: r.created_at,
        members: r.members.map(({ id, name, role, joined_at }) => ({ id, name, role, joined_at })),
      };
    },
    warroom_events_push: (a) => {
      const room = find(a.p_code);
      const member = room.members.find((m) => m.tokenHash === hash(String(a.p_token)));
      if (!member) throw Object.assign(new Error("not a member of this room"), { status: 403 });
      const batch = a.p_events as Record<string, unknown>[];
      const messages = batch.filter((e) => e.type === "message");
      if (
        messages.some(
          (e) => typeof e.text !== "string" || e.text.length > 1500 || typeof e.depth !== "number" || e.depth > 4,
        )
      )
        throw new Error("a message needs text of at most 1500 characters and a depth of at most 4");
      const sent = room.events.filter((x) => x.event.member === member.id && x.event.type === "message").length;
      if (messages.length && sent + messages.length > 40)
        throw new Error("too many messages from this member; wait a few minutes");
      for (const e of batch) {
        if (room.events.some((x) => x.event.id === e.id)) continue;
        room.events.push({ seq: ++seq, event: { ...e, member: member.id, author: member.name } });
      }
      return seq;
    },
    warroom_events_pull: (a) => {
      const after = Number(a.p_after ?? 0);
      return find(a.p_code)
        .events.filter((e) => e.seq > after)
        .slice(0, Number(a.p_limit ?? 200));
    },
  };

  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      const fn = req.url?.split("/rpc/")[1] ?? "";
      // CORS like PostgREST, so the web app can use the fake from a browser.
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "apikey, content-type" };
      const reply = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json", ...cors });
        res.end(JSON.stringify(value));
      };
      if (req.method === "OPTIONS") {
        res.writeHead(204, cors);
        res.end();
        return;
      }
      const handler = rpc[fn];
      if (state.down) reply(503, { message: "service unavailable" });
      else if (req.headers.apikey !== state.key) reply(401, { message: "bad key" });
      else if (!handler) reply(404, { message: `no function ${fn}` });
      else
        try {
          reply(200, handler(JSON.parse(body || "{}") as Record<string, unknown>));
        } catch (err) {
          const e = err as Error & { status?: number };
          reply(e.status ?? 400, { message: e.message });
        }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  state.close = () =>
    new Promise((r) =>
      server.close(() => {
        r();
      }),
    );
  return state;
}
