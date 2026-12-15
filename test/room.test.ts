import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { replay } from "../src/events.ts";
import { gist, scrub } from "../src/privacy.ts";
import * as room from "../src/room.ts";
import { normalizeCode } from "../src/supabase.ts";
import * as tools from "../src/tools.ts";
import { startFakeSupabase, type FakeSupabase } from "./fake-supabase.ts";
import { git, hook, runHook, teammate } from "./helpers.ts";

let supabase: FakeSupabase;

before(async () => {
  supabase = await startFakeSupabase();
  process.env.WARROOM_SUPABASE_URL = supabase.url;
  process.env.WARROOM_SUPABASE_KEY = supabase.key;
});
after(async () => {
  delete process.env.WARROOM_SUPABASE_URL;
  delete process.env.WARROOM_SUPABASE_KEY;
  await supabase.close();
});

const codeOf = (text: string) => {
  const code = /War Room ([A-Z0-9]{6})/.exec(text)?.[1];
  assert.ok(code, text);
  return code;
};

test("scrub removes secrets and gist keeps prompts short", () => {
  const s = scrub(
    "use key sk-ant-api03-abcdefghijklmnopqrstuv and ghp_abcdefghijklmnopqrstuvwxyz123456, password: hunter2, postgres://me:pw@db.example.com/x",
  );
  assert.doesNotMatch(s, /sk-ant|ghp_|hunter2|me:pw/);
  assert.match(s, /\[redacted\]/);
  assert.match(scrub("edit src/components/dashboard/widgets/RevenueChartPanel.tsx"), /RevenueChartPanel/);
  const g = gist("Make the signup button blue. Then also refactor every form on the site, " + "and more ".repeat(40));
  assert.ok(g.length <= 181, g);
  assert.equal(gist("fix this:\n```js\nconst apiKey = 'x'\n```\nplease"), "fix this: [code] please");
  assert.equal(normalizeCode(" k7q-2xm "), "K7Q2XM");
});

test("tools refuse to write outside a room", () => {
  const dir = teammate("Ana");
  assert.throws(() => tools.goal(dir, "Ship it"), room.NotInRoom);
  assert.equal(room.readRoom(dir), null);
});

test("joining a code that doesn't exist says so", async () => {
  assert.match(await tools.joinRoom(teammate("Ben"), "nope99"), /No room NP99|6-character/);
  assert.match(await tools.joinRoom(teammate("Ben"), "ZZZZZZ"), /No room ZZZZZZ/);
});

test("joining with a name uses it instead of the git name", async () => {
  const code = codeOf(await tools.createRoom(teammate("Ana"), "Named"));
  const carl = teammate("Carl");
  assert.match(await tools.joinRoom(carl, code, "  Sam  "), /Joined War Room/);
  const stored = supabase.rooms.get(code);
  assert.ok(stored);
  assert.deepEqual(
    stored.members.map((m) => m.name),
    ["Ana", "Sam"],
  );
  assert.ok(stored.events.some((e) => e.event.author === "Sam" && e.event.kind === "join"));
});

test(
  "two teammates share one room: state, live activity and hooks",
  { skip: !existsSync(hook) && "run npm run build first" },
  async () => {
    const ana = teammate("Ana");
    const ben = teammate("Ben");

    const created = await tools.createRoom(ana, "Signup app");
    const code = codeOf(created);
    assert.match(created, /You are its host/);
    assert.match(created, /\/warroom:join/);
    assert.match(created, /Never shared/);
    assert.equal(
      readFileSync(join(ana, ".warroom", ".gitignore"), "utf8")
        .trim()
        .split("\n")
        .at(-1),
      "*",
    );

    const joined = await tools.joinRoom(ben, code.toLowerCase());
    assert.match(joined, new RegExp(`Joined War Room ${code} \\("Signup app"\\)`));

    // Ana works: a status, a prompt through the hook, a decision and a task through the tools, an edit through the hook.
    room.setAgent("Claude");
    tools.status(ana, "Building the login form");
    await tools.decide(ana, "Sessions are httpOnly cookies", "auth");
    tools.task(ana, "Login form", "Ana", "Signing in with a test account works");
    room.setAgent(undefined);
    await room.sync(ana);
    await runHook(ana, "UserPromptSubmit", { prompt: "Add session cookies to the login flow, token=abc123secret" });
    await runHook(ana, "PostToolUse", { tool_input: { file_path: join(ana, "src", "auth.ts") } });
    await room.sync(ana);

    // Ben's next prompt carries Ana's news, and her decision and task are in his room state.
    const ctx = await runHook(ben, "UserPromptSubmit", { prompt: "Store sessions in localStorage as a JWT" });
    assert.match(ctx, /War Room updates from teammates/);
    assert.match(ctx, /Ana \(Claude\) is working on: Building the login form/);
    assert.match(ctx, /Ana \(Claude\) asked their agent: "Add session cookies to the login flow/);
    assert.doesNotMatch(ctx, /abc123secret/);
    assert.match(ctx, /Ana \(Claude\) decided \(auth\): Sessions are httpOnly cookies/);
    assert.match(ctx, /Ana \(Claude\) edited src\/auth\.ts/);
    const benState = room.loadState(ben);
    assert.ok(benState.active.some((d) => d.text === "Sessions are httpOnly cookies"));
    assert.deepEqual(
      [...benState.tasks.values()].map((t) => [t.title, t.status]),
      [["Login form", "todo"]],
    );

    // Nothing new: no context added.
    assert.equal(await runHook(ben, "UserPromptSubmit", { prompt: "and keep going with that please" }), "");

    // Ben's agent edits the same file: it's warned once.
    const edit = { tool_input: { file_path: join(ben, "src", "auth.ts") } };
    assert.match(await runHook(ben, "PostToolUse", edit), /Ana \(Claude\) also edited src\/auth\.ts/);
    assert.equal(await runHook(ben, "PostToolUse", edit), "");

    // The server stamps the author from the member token, whatever the local git name says.
    const ids = room.readEvents(ana).map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, "no duplicates after the round trip");
    assert.ok(
      room.readEvents(ana).every((e) => e.seq !== undefined),
      "everything reached the room",
    );

    // Ben's decision and task progress reach Ana.
    const taskId = [...benState.tasks.keys()][0]!;
    await tools.decide(ben, "Store sessions as a JWT in localStorage", "auth");
    assert.match(tools.taskStatus(ben, taskId, "active"), /now active/);
    assert.match(tools.taskStatus(ben, "t-nope", "done"), /No task t-nope/);
    await room.sync(ben);
    await room.sync(ana);
    const show = tools.showRoom(ana, room.readRoom(ana)!);
    assert.match(show, new RegExp(`# War Room ${code}`));
    assert.match(show, /Ben/);
    assert.match(show, /JWT in localStorage/);
    assert.equal(room.loadState(ana).tasks.get(taskId)?.status, "active");
    assert.match(tools.brief(ana), /## Tasks\n- \[t-[0-9a-f]+\] active · Ana · Login form/);

    // The Stop hook shares what the agent finished.
    await runHook(ana, "Stop", {
      last_assistant_message: "Added the login form with httpOnly session cookies and tests.",
    });
    const stored = supabase.rooms.get(code)!.events.map((e) => e.event);
    assert.ok(stored.some((e) => e.kind === "done" && /login form/.test(String(e.text))));
    assert.ok(stored.filter((e) => e.type === "decision").every((e) => e.author === "Ana" || e.author === "Ben"));

    // Sharing can be turned off.
    room.setShare(ben, { prompts: false });
    assert.match(tools.showRoom(ben, room.readRoom(ben)!), /Turned off: prompts/);
    await runHook(ben, "UserPromptSubmit", { prompt: "Secret plan that should stay on this machine" });
    assert.ok(!supabase.rooms.get(code)!.events.some((e) => /Secret plan/.test(String(e.event.text))));

    // Leaving forgets the membership here; the room keeps its history.
    assert.match(await tools.leaveRoom(ben), new RegExp(`Left War Room ${code}`));
    assert.equal(room.readRoom(ben), null);
    assert.equal(await runHook(ben, "UserPromptSubmit", { prompt: "anything at all here" }), "");
    assert.ok(supabase.rooms.get(code)!.events.some((e) => e.event.kind === "leave"));
  },
);

test(
  "a commit made by the agent is shared once, with its files",
  { skip: !existsSync(hook) && "run npm run build first" },
  async () => {
    const ana = teammate("Ana");
    await tools.createRoom(ana, "Commits");
    writeFileSync(join(ana, "card.tsx"), "export {};\n");
    git(ana, "add", "card.tsx");
    git(ana, "commit", "-q", "-m", "Add RSVP count, token=abc123secret");
    const commits = () => room.readEvents(ana).filter((e) => e.type === "activity" && e.kind === "commit");

    await runHook(ana, "PostToolUse", { tool_input: { command: "npm test" } });
    assert.equal(commits().length, 0, "not a commit command");
    await runHook(ana, "PostToolUse", { tool_input: { command: 'git add -A && git commit -m "Add RSVP count"' } });
    await runHook(ana, "PostToolUse", { tool_input: { command: "git commit --amend --no-edit" } });
    const [commit, ...rest] = commits();
    assert.equal(rest.length, 0, "the same commit is shared once");
    assert.ok(commit?.type === "activity");
    assert.equal(commit.commit, git(ana, "rev-parse", "--short", "HEAD"));
    assert.deepEqual(commit.files, ["card.tsx"]);
    assert.match(commit.text ?? "", /^Add RSVP count/);
    assert.doesNotMatch(commit.text ?? "", /abc123secret/);
  },
);

test("writes made while Supabase is unreachable are kept and sent later", async () => {
  const ana = teammate("Ana");
  const code = codeOf(await tools.createRoom(ana, "Offline test"));
  supabase.down = true;
  try {
    tools.goal(ana, "Work offline");
    const { error } = await room.sync(ana);
    assert.ok(error);
    assert.equal(room.loadState(ana).goal?.text, "Work offline", "readable here at once");
    assert.ok(readFileSync(join(ana, ".warroom", "outbox.jsonl"), "utf8").includes("Work offline"));
  } finally {
    supabase.down = false;
  }
  const { error } = await room.sync(ana);
  assert.equal(error, undefined);
  assert.ok(supabase.rooms.get(code)!.events.some((e) => e.event.text === "Work offline"));
  assert.equal(readFileSync(join(ana, ".warroom", "outbox.jsonl"), { encoding: "utf8", flag: "a+" }), "");
});

test("replay folds tasks, supersedes and resolved conflicts", () => {
  const base = { author: "Ana", ts: "2026-12-14T10:00:00Z" };
  const state = replay([
    { ...base, id: "d-1", type: "decision", text: "REST", source: "decide", supersedes: [] },
    { ...base, id: "d-2", type: "decision", text: "tRPC", source: "decide", supersedes: [] },
    { ...base, id: "s-1", type: "supersede", decision_id: "d-2", replaces: "d-1" },
    { ...base, id: "c-1", type: "conflict", decision_a: "d-1", decision_b: "d-2", reason: "x", confidence: 0.9 },
    { ...base, id: "r-1", type: "resolution", conflict_id: "c-1", choice: "B", decision_id: "d-2" },
    { ...base, id: "t-1", type: "task", title: "Ship" },
    { ...base, id: "p-1", type: "task_status", task_id: "t-1", status: "done" },
    { ...base, id: "p-2", type: "task_status", task_id: "t-1", status: "active" },
    { ...base, id: "p-3", type: "task_status", task_id: "t-missing", status: "done" },
  ]);
  assert.deepEqual(
    state.active.map((d) => d.id),
    ["d-2"],
  );
  assert.equal(state.openConflicts.length, 0);
  assert.equal(state.tasks.get("t-1")?.status, "done", "done is final");
  assert.equal(state.tasks.size, 1);
});
