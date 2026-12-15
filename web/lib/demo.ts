// A made-up room for /demo, so anyone can see the Workflow without a room of their own. Times are relative
// to `now`, so the people on it always look live.
import type { Stored } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";
import { VIEWER_AGENT } from "./seats";

type Person = { id: string; name: string; agent: string };
const ANA: Person = { id: "demo-ana", name: "Ana", agent: "Claude" };
const BEN: Person = { id: "demo-ben", name: "Ben", agent: "Codex" };
const CARA: Person = { id: "demo-cara", name: "Cara", agent: "Claude" };
const DEV: Person = { id: "demo-dev", name: "Dev", agent: VIEWER_AGENT };

export function demoRoom(now: number): { room: RoomInfo; events: Stored[] } {
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  let n = 0;
  const by = (p: Person, minAgo: number) => ({
    id: `demo-${++n}`,
    author: p.name,
    agent: p.agent,
    member: p.id,
    ts: at(minAgo),
  });
  const events: Stored[] = [
    { ...by(ANA, 95), type: "goal", text: "Ship sign-up with email login by Friday" },
    {
      ...by(ANA, 94),
      id: "t-schema",
      type: "task",
      title: "Add the users table",
      assignee: "Ana",
      acceptance: "Migration runs on a fresh database",
    },
    {
      ...by(ANA, 93),
      id: "t-api",
      type: "task",
      title: "Sign-up API with email codes",
      assignee: "Ben",
      after: "t-schema",
      acceptance: "POST /signup sends a code",
    },
    {
      ...by(ANA, 93),
      id: "t-form",
      type: "task",
      title: "Sign-up form",
      assignee: "Cara",
      acceptance: "Form validates email on blur",
    },
    {
      ...by(ANA, 92),
      id: "t-wire",
      type: "task",
      title: "Wire the form to the API",
      assignee: "Cara",
      after: "t-api",
      acceptance: "A new account can sign in end to end",
    },
    {
      ...by(ANA, 92),
      id: "t-mail",
      type: "task",
      title: "Welcome email",
      assignee: "Ben",
      after: "t-api",
      acceptance: "Sent once per new account",
    },
    { ...by(ANA, 70), type: "task_status", task_id: "t-schema", status: "active" },
    {
      ...by(ANA, 48),
      type: "task_status",
      task_id: "t-schema",
      status: "done",
      proof: "users table with unique email, migration tested",
    },
    { ...by(BEN, 40), type: "task_status", task_id: "t-api", status: "active" },
    { ...by(CARA, 30), type: "task_status", task_id: "t-form", status: "active" },
    { ...by(BEN, 6), type: "activity", kind: "status", text: "Sending one-time codes through Resend" },
    { ...by(BEN, 4), type: "activity", kind: "edit", files: ["api/signup.ts", "lib/codes.ts"] },
    {
      ...by(CARA, 5),
      type: "activity",
      kind: "prompt",
      text: "Make the sign-up form check the email as soon as you leave the field",
    },
    { ...by(CARA, 3), type: "activity", kind: "edit", files: ["app/signup/Form.tsx"] },
    { ...by(ANA, 8), type: "activity", kind: "status", text: "Reviewing Ben's API" },
    { ...by(DEV, 12), type: "activity", kind: "join", text: "is watching the room" },
  ];
  const member = (p: Person, role: "host" | "member", minAgo: number) => ({
    id: p.id,
    name: p.name,
    role,
    joined_at: at(minAgo),
  });
  return {
    room: {
      code: "DEMO22",
      name: "Sign-up sprint (demo)",
      created_at: at(100),
      last_active: at(3),
      members: [
        member(ANA, "host", 100),
        member(BEN, "member", 99),
        member(CARA, "member", 98),
        member(DEV, "member", 20),
      ],
    },
    events,
  };
}
