// Who is in the room: one seat per member, with what their agent is doing now. Pure, so it is unit-tested.
import type { Stored } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";

export type Seat = {
  id: string;
  name: string;
  role: "host" | "member";
  /** Joined from the website to watch, with no coding agent. */
  viewer: boolean;
  agents: string[];
  working?: string;
  files: string[];
  last?: string;
  active: boolean;
};

// Red is reserved for conflicts, so no member ever gets it.
const PALETTE = [
  "#38BDF8",
  "#A3E635",
  "#C084FC",
  "#FBBF24",
  "#F472B6",
  "#2DD4BF",
  "#818CF8",
  "#FB923C",
  "#E879F9",
  "#4ADE80",
];

/** Distinct colors in join order (members come from the server in join order, so colors never shift). */
export function colorsFor(ids: readonly string[]): Map<string, string> {
  return new Map(ids.map((id, i) => [id, PALETTE[i % PALETTE.length] ?? "#FAFAFA"]));
}

const ACTIVE_MS = 30 * 60_000;
// Viewers send nothing while they watch, so they count as here for longer after joining.
const VIEWER_MS = 12 * 60 * 60_000;

/** The `agent` the website stamps on a viewer's events: it marks a member who joined to watch. */
export const VIEWER_AGENT = "website";

/** "12 min", "3 h", "2 days": how long ago `ts` was. */
export function since(ts: string, now = Date.now()): string {
  const min = Math.max(1, Math.round((now - Date.parse(ts)) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

export function seats(members: RoomInfo["members"], events: readonly Stored[], now = Date.now()): Seat[] {
  const byId = new Map<string, Seat>(
    members.map((m) => [
      m.id,
      {
        id: m.id,
        name: m.name,
        role: m.role,
        viewer: false,
        agents: [],
        files: [],
        active: false,
      },
    ]),
  );
  for (const e of events) {
    const seat = e.member ? byId.get(e.member) : undefined;
    if (!seat) continue;
    seat.last = e.ts;
    if (e.agent === VIEWER_AGENT) seat.viewer = true;
    else if (e.agent && !seat.agents.includes(e.agent)) seat.agents.push(e.agent);
    if (e.type !== "activity") continue;
    if (e.kind === "status" || e.kind === "prompt") seat.working = e.text;
    if (e.kind === "edit") seat.files = [...new Set([...(e.files ?? []), ...seat.files])].slice(0, 3);
    if (e.kind === "leave") {
      seat.working = undefined;
      seat.files = [];
    }
  }
  for (const seat of byId.values()) {
    if (seat.agents.length > 0) seat.viewer = false; // they connected an agent after all
    const left = events.findLast(
      (e) => e.member === seat.id && e.type === "activity" && (e.kind === "leave" || e.kind === "join"),
    );
    seat.active =
      Boolean(seat.last && now - Date.parse(seat.last) < (seat.viewer ? VIEWER_MS : ACTIVE_MS)) &&
      !(left?.type === "activity" && left.kind === "leave");
  }
  return [...byId.values()];
}
