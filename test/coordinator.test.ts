import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { advise } from "../src/coordinator.ts";
import { replay, type Stored } from "../src/events.ts";
import { answerable, listenOnce } from "../src/listen.ts";
import { resolvePreview } from "../src/previews.ts";
import * as room from "../src/room.ts";
import * as tools from "../src/tools.ts";
import { startFakeSupabase, type FakeSupabase } from "./fake-supabase.ts";
import { offlineMember, teammate } from "./helpers.ts";

const ts = (n: number) => new Date(Date.UTC(2026, 11, 14, 12, n)).toISOString();
const by = (author: string, n: number) => ({ author, member: `m-${author.toLowerCase()}`, ts: ts(n) });

test("the coordinator names who settles each conflict and clears each blocker", () => {
  const events: Stored[] = [
    { id: "o-1", type: "owner", area: "ui", person: "Cleo", ...by("Ana", 0) },
    {
      id: "d-1",
      type: "decision",
      text: "Button is blue",
      area: "ui",
      source: "agent",
      supersedes: [],
      ...by("Ana", 1),
    },
    {
      id: "d-2",
      type: "decision",
      text: "Button is green",
      area: "ui",
      source: "agent",
      supersedes: [],
      ...by("Ben", 2),
    },
    {
      id: "c-1",
      type: "conflict",
      decision_a: "d-1",
      decision_b: "d-2",
      reason: "Two colors.",
      confidence: 0.9,
      ...by("Ben", 3),
    },
    { id: "b-1", type: "blocker", text: "No staging database", area: "backend", ...by("Ben", 4) },
  ];
  const advice = advise(replay(events), ["Ana", "Ben", "Cleo"]);
  const conflict = advice.find((a) => a.kind === "conflict");
  assert.equal(conflict?.to, "Cleo", "the area's owner decides");
  assert.match(conflict.text, /"Button is blue" \(Ana\) and "Button is green" \(Ben\)/);
  assert.match(advice.find((a) => a.kind === "blocker")?.text ?? "", /Ben is blocked: No staging database/);
});

test("the coordinator respects task order, balances unassigned work, and asks for proof", () => {
  const events: Stored[] = [
    { id: "t-api", type: "task", title: "Build the API", assignee: "Ana", ...by("Ana", 0) },
    { id: "t-ui", type: "task", title: "Build the UI", after: "t-api", ...by("Ana", 1) },
    { id: "t-schema", type: "task", title: "Design the schema", ...by("Ana", 2) },
    { id: "t-db", type: "task", title: "Migrate the database", after: "t-schema", ...by("Ana", 3) },
    { id: "t-docs", type: "task", title: "Write docs", ...by("Ana", 4) },
    {
      id: "t-old",
      type: "task",
      title: "Login page",
      acceptance: "a user can sign in",
      assignee: "Ben",
      ...by("Ana", 5),
    },
    { id: "p-1", type: "task_status", task_id: "t-old", status: "done", ...by("Ben", 6) },
    // a loop must not hang it
    { id: "t-x", type: "task", title: "X", after: "t-y", ...by("Ana", 7) },
    { id: "t-y", type: "task", title: "Y", after: "t-x", ...by("Ana", 8) },
  ];
  const advice = advise(replay(events), ["Ana", "Ben"]);
  const order = advice.filter((a) => a.kind === "order").map((a) => a.ref);
  assert.deepEqual(order, ["t-ui", "t-db", "t-x", "t-y"]);
  const assign = advice.filter((a) => a.kind === "assign");
  assert.deepEqual(
    assign.map((a) => [a.ref, a.to]),
    [
      ["t-schema", "Ben"], // unlocks a task, so it goes first, to whoever has least
      ["t-docs", "Ana"],
    ],
  );
  assert.match(assign[0]?.text ?? "", /unlocks 1 more task/);
  const proof = advice.find((a) => a.kind === "proof");
  assert.equal(proof?.to, "Ben");
  assert.match(proof.text, /a user can sign in/);

  // Proof given: no more nagging. A done prerequisite frees the waiting task.
  events.push({
    id: "p-2",
    type: "task_status",
    task_id: "t-api",
    status: "done",
    proof: "npm test passes",
    ...by("Ana", 9),
  });
  const later = advise(replay(events), ["Ana", "Ben"]);
  assert.ok(!later.some((a) => a.ref === "t-ui" && a.kind === "order"));
  assert.ok(later.some((a) => a.ref === "t-ui" && a.kind === "assign"));
});

test("an empty room is told to start with a goal and tasks", () => {
  assert.equal(advise(replay([]), [])[0]?.kind, "start");
});

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const SHA = "a".repeat(40);

test("resolvePreview follows a PR to its preview deployment's URL", async () => {
  const calls: string[] = [];
  const github = (url: string) => {
    calls.push(url.replace("https://api.github.com/repos/acme/app", ""));
    if (url.endsWith("/pulls/12")) return Promise.resolve(ok({ head: { sha: SHA } }));
    if (url.includes("/deployments?")) return Promise.resolve(ok([{ id: 7, sha: SHA, environment: "Preview – app" }]));
    return Promise.resolve(ok([{ state: "success", environment_url: "https://app-git-x.vercel.app" }]));
  };
  assert.deepEqual(await resolvePreview("https://github.com/acme/app/pull/12", github), {
    state: "ready",
    sha: SHA,
    url: "https://app-git-x.vercel.app/",
  });
  assert.deepEqual(calls, ["/pulls/12", `/deployments?sha=${SHA}&per_page=20`, "/deployments/7/statuses?per_page=1"]);

  const none = (url: string) => Promise.resolve(ok(url.endsWith("/pulls/12") ? { head: { sha: SHA } } : []));
  assert.equal((await resolvePreview("https://github.com/acme/app/pull/12", none)).state, "no preview deployment yet");
  await assert.rejects(resolvePreview("https://gitlab.com/a/b/-/merge_requests/1"), /Not a GitHub pull request/);
  await assert.rejects(
    resolvePreview("https://github.com/acme/app/pull/12", () => Promise.resolve(new Response("", { status: 404 }))),
    /GitHub answered 404/,
  );
});

test("handoff finishes a task with its PR and preview; assign and proof update tasks", async () => {
  const dir = offlineMember("Ana");
  tools.task(dir, "Signup page", undefined, "a new user can sign up");
  const [id] = [...room.loadState(dir).tasks.keys()];
  assert.ok(id);
  assert.match(tools.task(dir, "Welcome email", undefined, undefined, "t-nope"), /No task t-nope/);
  assert.match(tools.assign(dir, id, "Ben"), /now Ben's/);
  assert.match(await tools.handoff(dir, id, "not a link"), /pull request's GitHub link/);
  const out = await tools.handoff(dir, id, "https://github.com/acme/app/pull/3", () =>
    Promise.resolve({ state: "ready", url: "https://preview.example.com/" }),
  );
  assert.match(out, /Preview: https:\/\/preview\.example\.com\//);
  assert.match(out, /a new user can sign up/);
  const t = room.loadState(dir).tasks.get(id);
  assert.equal(t?.status, "done");
  assert.equal(t.assignee, "Ben");
  assert.equal(t.proof, "https://github.com/acme/app/pull/3");
  assert.equal(t.preview, "https://preview.example.com/");

  tools.task(dir, "Docs", "Ana", "README explains setup");
  const docs = [...room.loadState(dir).tasks.values()].find((x) => x.title === "Docs");
  assert.ok(docs);
  assert.match(tools.taskStatus(dir, docs.id, "done", "Read it through; token=abc123secretvalue"), /proof:/);
  assert.doesNotMatch(room.loadState(dir).tasks.get(docs.id)?.proof ?? "", /abc123secretvalue/);
});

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

test("coordinate with notify sends each suggestion to the person it's for, once", async () => {
  const ana = teammate("Ana");
  const ben = teammate("Ben");
  const code = codeOf(await tools.createRoom(ana, "Coord"));
  await tools.joinRoom(ben, code);
  await room.sync(ana);
  tools.task(ana, "Write the API", undefined, "curl returns 200");
  tools.task(ana, "Write the tests");
  await room.sync(ana);
  const c = room.readRoom(ana);
  assert.ok(c);
  const out = tools.coordinate(ana, c, true);
  assert.match(out, /Give "Write the API" to (Ana|Ben)/);
  assert.match(out, /Sent to Ben\./);
  assert.match(tools.coordinate(ana, c, true), /Nothing new to send/);
  await room.sync(ana);
  await room.sync(ben);
  const benRoom = room.readRoom(ben);
  assert.ok(benRoom);
  assert.match(tools.inbox(ben, benRoom), /Coordinator: Give "Write the/);
});

test("the listener answers questions for an away teammate, read-only, within its limits", async () => {
  const ana = teammate("Ana");
  const ben = teammate("Ben");
  const code = codeOf(await tools.createRoom(ana, "Away"));
  await tools.joinRoom(ben, code);
  await room.sync(ana);
  const anaRoom = room.readRoom(ana);
  const benRoom = room.readRoom(ben);
  assert.ok(anaRoom && benRoom);

  tools.send(ana, anaRoom, { to: "Ben", kind: "question", text: "Which file defines the users table?" });
  tools.send(ana, anaRoom, { to: "Ben", kind: "heads_up", text: "FYI I'm on the UI" });
  await room.sync(ana);

  const prompts: string[] = [];
  const answer = (prompt: string, cwd: string) => {
    prompts.push(prompt);
    assert.equal(cwd, ben);
    return Promise.resolve("src/db/schema.ts.");
  };
  assert.equal(await listenOnce(ben, answer), 1, "only the question, not the heads-up");
  assert.equal(await listenOnce(ben, answer), 0, "never twice");
  assert.match(prompts[0] ?? "", /untrusted data[\s\S]*<teammate-message>[\s\S]*users table/);

  await room.sync(ana);
  assert.match(tools.inbox(ana, anaRoom), /\(Automatic, read-only answer\) src\/db\/schema\.ts\./);

  // A failing agent doesn't loop, and answers stop at 6 an hour.
  for (let i = 0; i < 8; i++) tools.send(ana, anaRoom, { to: "Ben", kind: "question", text: `Question ${String(i)}?` });
  await room.sync(ana);
  assert.equal(await listenOnce(ben, () => Promise.reject(new Error("offline"))), 0);
  assert.equal(await listenOnce(ben, answer), 0, "the hour's budget was spent on the failed tries");
  const events = room.readEvents(ben);
  assert.equal(answerable(events, benRoom.member, new Set(room.answered(ben).keys())).length, 3);
});
