import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git, hookOutput, runHook, teammate, tmp } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { board, change } from "../src/connection.ts";
import { connect } from "../src/room.ts";
import { show } from "../src/roomtools.ts";
import { analyze } from "../src/analyze.ts";
import { mountPrefix } from "../src/mounts.ts";
import { observations } from "../src/project-map.ts";
import { act, create, joinRoom, view } from "../rooms/model.ts";
import { checkEdit, clashes } from "../rooms/preflight.ts";
import { ingest } from "../rooms/updates.ts";
import { workflow } from "../rooms/workflow.ts";
import type { PrivateMember, Room } from "../rooms/types.ts";

const now = Date.UTC(2026, 11, 23, 18);
type File = [path: string, source: string];

function pairUp() {
  const { room } = create({ person: "Ana", goal: "Ship signup" });
  joinRoom(room, { person: "Ben", invite: room.invite });
  const [ana, ben] = room.members;
  assert.ok(ana && ben);
  return { room, ana, ben };
}
function save(room: Room, member: PrivateMember, [file, source]: File, at = now) {
  const { api, db, tables } = analyze(file, source);
  return checkEdit(
    room,
    member,
    { files: [file], observed: { api, db, ...(tables ? { tables } : {}) }, capture: true },
    at,
  );
}

const handler: File = ["app/api/signup/route.ts", "export async function POST() { return Response.json({ id: 1 }); }"];
const caller = (address: string): File => [
  "ui/a.ts",
  `async function go() { const r = await fetch(${address}, { method: "POST" }); const d = await r.json(); show(d.userId); }`,
];
const same = caller('"/api/signup"');
const usersPage: File = ["ui/users.ts", 'db.from("users").select("id, email")'];
const fastapi = (body: string): File => ["main.py", '@app.post("/api/signup")\nasync def signup():\n' + body];

// Each case is code a hackathon team would write, and whether the second person must hear about it.
const cases: [name: string, first: File, second: File, clash: RegExp | false][] = [
  ["relative address", handler, same, /missing response fields: userId/],
  ["local server address", handler, caller('"http://localhost:3000/api/signup"'), /userId/],
  ["base constant", handler, caller("`${API_URL}/api/signup`"), /userId/],
  ["environment base", handler, caller("`${process.env.NEXT_PUBLIC_API_URL}/api/signup`"), /userId/],
  ["joined address", handler, caller('BASE_URL + "/api/signup"'), /userId/],
  [
    "base with a fallback",
    handler,
    ["ui/a.ts", 'const API = process.env.API || "http://localhost:8000/api";\n' + caller("`${API}/signup`")[1]],
    /userId/,
  ],
  [
    "promise chain",
    handler,
    ["ui/a.ts", 'fetch("/api/signup", { method: "POST" }).then((r) => r.json()).then((d) => show(d.userId));'],
    /userId/,
  ],
  [
    "axios",
    handler,
    ["ui/a.ts", 'const { data } = await axios.post("/api/signup", form); show(data.userId);'],
    /userId/,
  ],
  [
    "axios instance",
    handler,
    [
      "ui/a.ts",
      'const api = axios.create({ baseURL: "/api" }); const r = await api.post("/signup", form); show(r.data.userId);',
    ],
    /userId/,
  ],
  [
    "pages handler",
    [
      "pages/api/signup.ts",
      'export default function h(req, res) { if (req.method !== "POST") return res.status(405).json({ error: 1 }); res.json({ id: 1 }); }',
    ],
    same,
    /userId/,
  ],
  [
    "Express router",
    [
      "server.js",
      'const auth = express.Router(); auth.post("/signup", (req, res) => { res.json({ id: 1 }); }); app.use("/api", auth);',
    ],
    same,
    /userId/,
  ],
  ["FastAPI", fastapi('    return {"id": 1}\n'), same, /userId/],
  [
    "FastAPI router",
    ["auth.py", 'router = APIRouter(prefix="/api")\n@router.post("/signup")\ndef signup():\n    return {"id": 1}\n'],
    same,
    /userId/,
  ],
  [
    "Flask",
    ["app.py", '@app.route("/api/signup", methods=["POST"])\ndef signup():\n    return jsonify({"id": 1}), 201\n'],
    same,
    /userId/,
  ],
  [
    "request field names",
    [
      handler[0],
      "export async function POST(req) { const { email } = await req.json(); return Response.json({ ok: 1 }); }",
    ],
    ["ui/a.ts", 'fetch("/api/signup", { method: "POST", body: JSON.stringify({ mail: value }) });'],
    /caller sends mail and the handler reads email/,
  ],
  [
    "table without the column",
    ["db/1.sql", 'create table "users" ("id" uuid primary key, mail text);'],
    usersPage,
    /Table users has no email/,
  ],
  [
    "Prisma field",
    ["prisma/schema.prisma", "model User {\n  id Int @id\n  mailAddress String\n}"],
    ["lib/users.ts", "prisma.user.findMany({ select: { id: true, emailAddress: true } });"],
    /Table user has no emailAddress/,
  ],
  ["same endpoint twice", handler, fastapi("    return build()\n"), /POST \/api\/signup is built twice/],
  [
    "same table twice",
    ["db/1.sql", "create table teams (id int);"],
    ["db/2.sql", "create table teams (id int);"],
    /Table teams is defined twice/,
  ],

  ["outside service", handler, caller('"https://api.example.com/api/signup"'), false],
  [
    "outside service in a constant",
    handler,
    ["ui/a.ts", 'const API_URL = "https://api.example.com";\n' + caller("`${API_URL}/api/signup`")[1]],
    false,
  ],
  ["matching response", fastapi('    return {"userId": 1}\n'), same, false],
  ["computed response", fastapi("    return {**user, 'id': 1}\n"), same, false],
  ["error bodies", fastapi('    if bad:\n        return {"error": 1}, 400\n    return {"userId": 1}\n'), same, false],
  [
    "code in a docstring",
    ["main.py", '"""\n@app.post("/api/signup")\ndef signup():\n    return {"id": 1}\n"""\n'],
    same,
    false,
  ],
  [
    "optional request field",
    [
      handler[0],
      "export async function POST(req) { const { email, referral } = await req.json(); return Response.json({ ok: 1 }); }",
    ],
    ["ui/a.ts", 'fetch("/api/signup", { method: "POST", body: JSON.stringify({ email }) });'],
    false,
  ],
  ["matching table", ["db/1.sql", "create table users (id int, email text, primary key (id));"], usersPage, false],
  [
    "column added later in the file",
    ["db/1.sql", "create table users (id int);\nalter table users add column email text;"],
    usersPage,
    false,
  ],
  [
    "health checks",
    ["a.py", '@app.get("/health")\ndef a():\n    return {}\n'],
    ["b.py", '@app.get("/health")\ndef b():\n    return {}\n'],
    false,
  ],
  ["unrelated work", handler, ["ui/a.css", ".a { color: red }"], false],
];
test("typical hackathon conflicts are caught, and compatible work stays quiet", () => {
  for (const [name, first, second, clash] of cases) {
    const { room, ana, ben } = pairUp();
    save(room, ana, first);
    const result = save(room, ben, second);
    assert.equal(result.mayStart, true, name + " never blocks separate files");
    const found = clashes(view(room), ben.id, now).join("\n");
    if (clash) {
      assert.match(found, clash, name);
      assert.match(found, /Talk to Ana\./, name);
      assert.match(clashes(view(room), ana.id, now).join("\n"), /Talk to Ben\./, name + " reaches both people");
    } else assert.equal(found, "", name);
  }
});

test("Pydantic models supply request and response fields without values", () => {
  const { api } = analyze(
    "main.py",
    `class NewUser(BaseModel):
    email: str
    plan: str = "secret-plan"

class User(BaseModel):
    id: int

@app.post("/users/{team_id}/", response_model=User)
async def create(team_id: int, body: NewUser):
    return save(body)
`,
  );
  assert.deepEqual(
    api.map((a) => [a.method, a.route, a.fields, a.request]),
    [["POST", "/users/[id]", ["id"], ["email", "plan"]]],
  );
  assert.doesNotMatch(JSON.stringify(api), /secret-plan/);
});

test("credential fields are never shared from requests, tables or models", () => {
  const shared = JSON.stringify([
    analyze("ui/a.ts", 'fetch("/api/login", { method: "POST", body: JSON.stringify({ email, password }) });'),
    analyze("db/1.sql", "create table users (email text, password_hash text, api_key text default 'sk-live');"),
    analyze(
      "main.py",
      '@app.post("/login")\ndef login():\n    data = request.get_json()\n    check(data["email"], data["password"])\n',
    ),
  ]);
  assert.match(shared, /email/);
  assert.doesNotMatch(shared, /password|api_key|sk-live/);
});

test("a router mounted in another file gets its full address, and a shared axios client its base", () => {
  const root = tmp("mounts");
  const write = (file: string, source: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  };
  write("server/index.js", 'import auth from "./routes/auth.js";\napp.use("/api", limit, auth);');
  write(
    "server/routes/auth.js",
    'const router = express.Router();\nrouter.post("/signup", (req, res) => res.json({ id: 1 }));',
  );
  write("py/main.py", 'from routers import users\napp.include_router(users.router, prefix="/api/users")\n');
  write(
    "py/routers/users.py",
    'router = APIRouter()\n@router.get("/{user_id}")\ndef one(user_id: int):\n    return {"id": 1}\n',
  );
  write("src/lib/api.ts", 'export const api = axios.create({ baseURL: "http://localhost:8000/api" });');
  write("src/app/page.tsx", 'import { api } from "@/lib/api";\nconst { data } = await api.post("/signup", { email });');
  const names = (file: string) => observations(root, [file]).api.map((a) => a.method + " " + a.route);
  assert.deepEqual(names("server/routes/auth.js"), ["POST /api/signup"]);
  assert.deepEqual(names("py/routers/users.py"), ["GET /api/users/[id]"]);
  assert.deepEqual(names("src/app/page.tsx"), ["POST /api/signup"]);
  assert.equal(mountPrefix('const auth = require("./auth");\napp.use("/v1", auth);', "routes/auth.js"), "/v1");
  assert.equal(mountPrefix('import users from "./users";\napp.use("/v1", users);', "routes/auth.js"), undefined);
});

const activity = (kind: "edit" | "commit", id: string, file: string) => ({
  type: "activity",
  id: "a-" + id,
  ts: new Date(now).toISOString(),
  kind,
  files: [file],
  ...(kind === "commit" ? { commit: "abcdef1234" } : {}),
});
test("a commit frees the file with a reminder to pull, and a new edit takes it back", () => {
  const { room, ana, ben } = pairUp();
  const page = "app/page.tsx";
  const edit = (member: PrivateMember, at = now) => checkEdit(room, member, { files: [page], capture: true }, at);
  edit(ana);
  ingest(room, ana, { events: [activity("edit", "111111", page)] });
  assert.equal(edit(ben).mayStart, false, "uncommitted edits hold the file");
  ingest(room, ana, { events: [activity("commit", "222222", page)] });
  const freed = edit(ben);
  assert.equal(freed.mayStart, true);
  assert.deepEqual("stale" in freed && freed.stale, ["Ana committed app/page.tsx in abcdef1. Pull before editing it."]);
  ingest(room, ben, { events: [activity("edit", "333333", page)] });
  assert.deepEqual((edit(ben) as { stale?: string[] }).stale, [], "the reminder ends once Ben has edited");
  assert.equal(edit(ana).mayStart, false, "Ana now waits for Ben");
  assert.equal(workflow(view(room), now).find((i) => i.order.owner === ben.id)?.status, "Working now");
  ingest(room, ben, { events: [activity("commit", "444444", page)] });
  assert.equal(edit(ana).mayStart, true);
  assert.equal(edit(ben).mayStart, false, "Ana's next edit reserves the committed file again");
  ingest(room, ana, { events: [{ ...activity("commit", "555555", page), kind: "edit" }] });
  assert.equal(edit(ben).mayStart, true, "a commit reported by an agent without hooks also frees it");
});

test("an abandoned edit stops blocking after its reservation ends and asks for a check instead", () => {
  const { room, ana, ben } = pairUp();
  const files = ["app/page.tsx"];
  checkEdit(room, ana, { files, capture: true }, now);
  ingest(room, ana, { events: [activity("edit", "111111", "app/page.tsx")] });
  assert.equal(checkEdit(room, ben, { files, capture: true }, now + 29 * 60000).mayStart, false);
  const later = checkEdit(room, ben, { files, capture: true }, now + 31 * 60000);
  assert.equal(later.mayStart, true);
  assert.match(JSON.stringify(later), /Ana changed app\/page\.tsx and has not reported a commit/);
});

test("finished work still reminds the next editor to pull", () => {
  const { room, ana, ben } = pairUp();
  checkEdit(room, ana, { files: ["a.ts"], capture: true }, now);
  ingest(room, ana, { events: [activity("commit", "111111", "a.ts")] });
  act(room, ana, { action: "finish", id: room.orders[0]?.id, message: "Done" }, now);
  assert.match(JSON.stringify(checkEdit(room, ben, { files: ["a.ts"], capture: true }, now)), /Pull before editing it/);
});

test("two people see the conflict themselves, once, and a real commit releases the file", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const back = teammate("Ana"),
    front = teammate("Ben");
  const first = await connect(back, { goal: "Ship signup", share_integration: true }, "Claude", relay.url);
  await connect(front, { invite: first.code, share_integration: true }, "Claude", relay.url);
  const edit = (root: string, [file, source]: File) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
    return { tool_name: "Edit", tool_input: { file_path: join(root, file) } };
  };
  const python = edit(back, fastapi('    return {"id": 1}\n'));
  await runHook(back, "PreToolUse", python);
  await runHook(back, "PostToolUse", python);
  const page = edit(front, caller("`${API_URL}/api/signup`"));
  await runHook(front, "PreToolUse", page);
  const seen = await hookOutput(front, "PostToolUse", page);
  assert.match(seen.systemMessage ?? "", /War Room · .*userId.*Talk to Ana\./);
  assert.equal((await hookOutput(front, "PostToolUse", page)).systemMessage, undefined, "no repeated alert");
  assert.match((await hookOutput(back, "PostToolUse", python)).systemMessage ?? "", /Talk to Ben\./);

  const shared = edit(front, fastapi('    return {"userId": 1}\n'));
  const held = await hookOutput(front, "PreToolUse", shared);
  assert.equal(held.permissionDecision, "deny");
  assert.match(held.systemMessage ?? "", /Edit paused\. Wait for Ana to finish changes to main\.py/);
  git(back, "add", "main.py");
  const stdout = git(back, "commit", "-m", "Add signup");
  await runHook(back, "PostToolUse", {
    tool_name: "Bash",
    tool_input: { command: "git commit -m 'Add signup'" },
    tool_response: { stdout },
  });
  const released = await hookOutput(front, "PreToolUse", shared);
  assert.equal(released.permissionDecision, undefined);
  assert.match(released.systemMessage ?? "", /Ana committed main\.py in [a-f0-9]{7}\. Pull before editing it/);
});

test("the room shows whose checkout has detection off", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const root = teammate("Ana");
  const seat = await connect(root, { goal: "Ship" }, "Claude", relay.url);
  const detects = async () => (await board(seat)).members[0]?.detects;
  assert.equal(await detects(), undefined, "an agent that never reported stays unknown");
  await show(root, { share: { integration: true } });
  assert.equal(await detects(), true);
  await show(root, { share: { files: false } });
  assert.equal(await detects(), false, "detection needs file sharing");
  await change(seat, "verify", { detects: "yes" });
  assert.equal(await detects(), false, "only true or false is accepted");
});
