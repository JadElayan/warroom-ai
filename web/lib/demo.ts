// A made-up team for the demo room at /demo: enough events to fill the Workflow tab, and a few more
// that arrive while you watch. Times are relative to when the page opens.
import type { Stored } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";

type Agent = "Claude Code" | "Codex" | "Gemini CLI";
const TEAM: [id: string, name: string, agent: Agent][] = [
  ["m-maya", "Maya", "Claude Code"],
  ["m-leo", "Leo", "Codex"],
  ["m-priya", "Priya", "Gemini CLI"],
  ["m-sam", "Sam", "Codex"],
  ["m-you", "You", "Claude Code"],
];

type Body = {
  [K in Stored["type"]]: Omit<Extract<Stored, { type: K }>, "author" | "agent" | "member" | "ts">;
}[Stored["type"]];
type Line = [member: string, minutesAgo: number, body: Body];

const TASKS: Line[] = [
  ["m-maya", 180, { id: "g-1", type: "goal", text: "Campus events app, demo-ready by Friday 5 PM" }],
  ["m-maya", 170, { id: "t-1", type: "task", title: "Store events and RSVPs", assignee: "Maya" }],
  ["m-maya", 169, { id: "t-2", type: "task", title: "Load upcoming events", assignee: "Leo", after: "t-1" }],
  ["m-maya", 168, { id: "t-3", type: "task", title: "Calmer visual style", assignee: "Priya" }],
  ["m-maya", 167, { id: "t-4", type: "task", title: "RSVP count on cards", assignee: "Sam", after: "t-2" }],
  ["m-maya", 166, { id: "t-5", type: "task", title: "Bigger cards with photos", assignee: "You" }],
  ["m-maya", 165, { id: "t-6", type: "task", title: "RSVP button", assignee: "Leo", after: "t-5" }],
];

const act = (id: string, kind: "prompt" | "edit" | "commit" | "status" | "leave", extra = {}) =>
  ({ id, type: "activity", kind, ...extra }) as Body;
const status = (id: string, task_id: string, s: "active" | "done", proof?: string) =>
  ({ id, type: "task_status", task_id, status: s, ...(proof ? { proof } : {}) }) as Body;

const HISTORY: Line[] = [
  ["m-maya", 150, status("p-1", "t-1", "active")],
  ["m-maya", 149, act("a-1", "prompt", { text: "Add a place to store events so people can RSVP." })],
  ["m-maya", 140, act("a-2", "edit", { files: ["db/schema.sql"] })],
  ["m-maya", 130, act("a-3", "prompt", { text: "Add an index on the event date too." })],
  [
    "m-maya",
    121,
    act("a-4", "commit", { commit: "9f2c1ab", text: "Add events and rsvps tables", files: ["db/schema.sql"] }),
  ],
  ["m-maya", 120, status("p-2", "t-1", "done")],
  ["m-leo", 110, status("p-3", "t-2", "active")],
  ["m-leo", 109, act("a-5", "prompt", { text: "Let the app load upcoming events." })],
  [
    "m-leo",
    96,
    act("a-6", "commit", { commit: "41be07d", text: "New endpoint, sorted by date", files: ["api/events.ts"] }),
  ],
  ["m-leo", 95, status("p-4", "t-2", "done")],
  ["m-priya", 100, status("p-5", "t-3", "active")],
  ["m-priya", 99, act("a-7", "prompt", { text: "Make the whole site feel calmer." })],
  [
    "m-priya",
    81,
    act("a-8", "commit", { commit: "c03d9e2", text: "New spacing and color tokens", files: ["styles/tokens.css"] }),
  ],
  ["m-priya", 80, status("p-6", "t-3", "done")],
  ["m-sam", 30, status("p-7", "t-4", "active")],
  ["m-sam", 29, act("a-9", "prompt", { text: "Show how many people are going on each card." })],
  ["m-you", 25, status("p-8", "t-5", "active")],
  ["m-you", 24, act("a-10", "prompt", { text: "Make the event cards bigger with a photo on top." })],
  ["m-priya", 12, act("a-11", "leave")],
  ["m-sam", 5, act("a-12", "status", { text: "Adding an RSVP count to the event card" })],
  ["m-sam", 4, act("a-13", "edit", { files: ["ui/EventCard.tsx"] })],
  ["m-you", 3, act("a-14", "edit", { files: ["ui/EventCard.tsx", "ui/Photo.tsx"] })],
  ["m-maya", 2, act("a-15", "status", { text: "Writing seed data" })],
  ["m-leo", 1, act("a-16", "status", { text: "Ready for the next task" })],
];

/** What happens while you watch: seconds after the page opens, and the events that arrive then. */
const LIVE: [seconds: number, lines: Line[]][] = [
  [6, [["m-you", 0, act("a-17", "prompt", { text: "Use a 16:9 crop and lazy-load the photo." })]]],
  [
    10,
    [
      [
        "m-sam",
        0,
        act("a-18", "commit", {
          commit: "7d1f3a0",
          text: "Add RSVP count to the event card",
          files: ["ui/EventCard.tsx"],
        }),
      ],
      ["m-sam", 0, status("p-9", "t-4", "done")],
    ],
  ],
  [14, [["m-maya", 0, act("a-19", "prompt", { text: "Seed 20 sample events for the demo." })]]],
];

const stamp = (now: number, [member, minutesAgo, body]: Line): Stored => {
  const [, name, agent] = TEAM.find(([id]) => id === member) ?? ["", "Someone", "Claude Code"];
  return { ...body, author: name, agent, member, ts: new Date(now - minutesAgo * 60_000).toISOString() };
};

export function demoRoom(now: number): { room: RoomInfo; events: Stored[]; live: [number, Stored[]][] } {
  const created = new Date(now - 200 * 60_000).toISOString();
  return {
    room: {
      code: "DEMO00",
      name: "Campus events (demo)",
      created_at: created,
      last_active: created,
      members: TEAM.map(([id, name], i) => ({ id, name, role: i === 0 ? "host" : "member", joined_at: created })),
    },
    events: [...TASKS, ...HISTORY].map((l) => stamp(now, l)).sort((a, b) => a.ts.localeCompare(b.ts)),
    live: LIVE.map(([s, lines]) => [s * 1000, lines.map((l) => stamp(now + s * 1000, l))]),
  };
}
