import type { Room } from "./types.ts";
import { identify, requireValue } from "./model.ts";

// The pairing proves control of the browser seat. Also require the original
// standalone credential. Never infer identity from names or checkout paths.
export function consolidate(room: Room, target: string, proof: unknown) {
  requireValue(typeof proof === "string", "Missing checkout credential.", 403);
  const old = identify(room, proof),
    member = room.members.find((m) => m.id === target);
  requireValue(member, "Unknown membership.", 404);
  if (old === member) return;
  requireValue(!old.recovery && !old.agentKey && !old.chat?.length, "Only a standalone checkout can be combined.", 409);
  for (const o of room.orders) {
    if (o.owner === old.id) {
      o.owner = target;
      delete o.focus;
    }
    if (o.releasedBy === old.id) o.releasedBy = target;
  }
  for (const e of room.feed ?? [])
    if (e.member === old.id) {
      e.member = target;
      e.author = member.name;
    }
  for (const e of [...room.events, ...(room.files ?? [])]) if (e.member === old.id) e.member = target;
  for (const m of [...(room.messages ?? []), ...(room.probes ?? [])]) {
    if (m.from === old.id) m.from = target;
    if (m.to === old.id) m.to = target;
  }
  const host = room.members[0] === old;
  room.members = room.members.filter((m) => m !== old && (!host || m !== member));
  if (host) room.members.unshift(member);
}
