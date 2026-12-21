import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startRelay } from "./host.ts";
import { teammate, runHook, hookOutput, tmp } from "./helpers.ts";
import { connect, readRoom } from "../src/room.ts";
import { show } from "../src/roomtools.ts";
import { board, change, type Connection } from "../src/connection.ts";
import { promptSteps, postSteps, finishSteps } from "../rooms/steps.ts";
import { coordination, designDecision, planTitles } from "../src/coordination.ts";
import { shareImages } from "../src/attachments.ts";
import { act, create, joinRoom, view, pair } from "../rooms/model.ts";
import { roomApi } from "../rooms/api.ts";
import { recall } from "../rooms/memory.ts";
import { ingest } from "../rooms/updates.ts";
import { workflow } from "../rooms/workflow.ts";
import type { Room, Store } from "../rooms/types.ts";
import type { storage } from "../rooms/files.ts";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
test("Claude and Codex coordinate without the dashboard from the first request to release", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const a = teammate("Marcus"),
    b = teammate("Jad");
  const prefs = { share_prompts: true, share_steps: true };
  const owner = await connect(a, { goal: "Campus events", ...prefs }, "Claude", relay.url);
  const guest = await connect(b, { invite: owner.code, ...prefs }, "Codex", relay.url);
  const ask = (root: string, prompt: string) =>
    runHook(root, "UserPromptSubmit", { prompt }, root === a ? "Claude" : "Codex");
  await ask(a, "Use purple and pink for our color scheme");
  await ask(a, "Design the signup form then record the demo");
  const result = await board(owner);
  assert.deepEqual(
    result.orders.map((o) => o.title),
    ["Design the signup form", "record the demo"],
  );
  assert.equal(result.orders[1]?.after, result.orders[0]?.id);
  assert.deepEqual(
    workflow(result).map((i) => i.status),
    ["Working now", "Up next"],
  );
  await runHook(a, "PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(a, "Signup.tsx") } });
  const ctx = await ask(b, "Redesign the signup page");
  assert.match(ctx, /Possible related work/);
  assert.match(ctx, /Marcus/);
  assert.match(ctx, /purple and pink/);
  const patch = {
    tool_name: "apply_patch",
    tool_input: {
      command: "*** Begin Patch\n*** Update File: theme.css\n+private CSS\n*** Update File: Signup.tsx\n*** End Patch",
    },
  };
  const denied = await hookOutput(b, "PreToolUse", patch, "Codex");
  assert.equal(denied.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason ?? "", /Signup\.tsx/);
  assert.doesNotMatch(JSON.stringify(await board(guest)), /private CSS/);
  await runHook(a, "Stop", { last_assistant_message: "unverified" });
  assert.equal((await board(owner)).orders[0]?.done, false);
  await runHook(a, "PostToolUse", {
    tool_name: "TodoWrite",
    tool_input: {
      todos: [
        { content: "Design the signup form", status: "completed" },
        { content: "record the demo", status: "in_progress" },
      ],
    },
  });
  const latest = await board(guest);
  assert.equal(latest.orders.length, 3);
  assert.equal(latest.orders[0]?.done, true);
  assert.equal(latest.orders[1]?.focus, true);
  assert.equal((await hookOutput(b, "PreToolUse", patch, "Codex")).permissionDecision, undefined);
  assert.equal(readRoom(b)?.share.steps, true);
  await show(b, { share: { steps: false, prompts: false } });
  await ask(b, "Build a private screen");
  await runHook(
    b,
    "PostToolUse",
    { tool_name: "update_plan", tool_input: { plan: [{ step: "private plan", status: "pending" }] } },
    "Codex",
  );
  assert.doesNotMatch(JSON.stringify(await board(owner)), /private (plan|screen)/);
  const newRoom = await connect(a, { goal: "Other project", switch_room: true }, "Claude", relay.url);
  assert.ok(!newRoom.share.steps && !newRoom.share.prompts && !newRoom.share.attachments && !newRoom.share.codexImages);
});

test("clear tasks and decisions are separated from questions, code and sensitive data", () => {
  assert.deepEqual(promptSteps("Okay, could you please design signup and then record the demo?"), [
    "design signup",
    "record the demo",
  ]);
  assert.deepEqual(promptSteps("I'd like you to fix the navbar. Next, test the mobile layout"), [
    "fix the navbar",
    "test the mobile layout",
  ]);
  assert.deepEqual(promptSteps("Steps: - Connect the API - test checkout - deploy the site"), [
    "Connect the API",
    "test checkout",
    "deploy the site",
  ]);
  assert.deepEqual(promptSteps("Build signup then record a really…"), ["Build signup"]);
  for (const text of [
    "Could you explain how to deploy?",
    "Would you build X or use Y?",
    "Can you fix signup? Why is it slow?",
    "Please don't deploy yet",
    "Maybe build a new homepage",
    "Can you build this if approved?",
  ])
    assert.deepEqual(promptSteps(text), []);
  assert.deepEqual(promptSteps("I want a campus website"), ["Build a campus website"]);
  assert.deepEqual(promptSteps("We're building a signup form"), ["Build a signup form"]);
  assert.deepEqual(promptSteps("1. Build signup 2. Test signup"), ["Build signup", "Test signup"]);
  for (const text of ["Build this?", "Why is the UI blue?", "Fix [code]", "Make sure that works", "Update the…"])
    assert.deepEqual(promptSteps(text), []);
  assert.equal(designDecision("Should we use a green theme?"), undefined);
  assert.equal(designDecision("Style: use coral")?.text, "use coral");
  assert.deepEqual(
    planTitles("update_plan", {
      plan: [
        { step: "Design signup", status: "pending" },
        { step: "Review", status: "completed" },
      ],
    }),
    ["Design signup"],
  );
  assert.deepEqual(planTitles("TodoWrite", { todos: [{ content: "token=secret-value", status: "pending" }] }), []);
  assert.deepEqual(planTitles("update_plan", { plan: "bad" }), []);
});

test("a detailed plan refines the initial request once, retaining its prompt, identity and dependencies", () => {
  const { room } = create({ person: "Sam", template: "empty" });
  const member = room.members[0];
  assert.ok(member);
  const prompt = "Build a website";
  ingest(room, member, {
    events: [
      { type: "activity", id: "a-123456", ts: "2026-01-01T00:00:00Z", kind: "prompt", text: prompt, steps: [prompt] },
    ],
  });
  const id = room.orders[0]?.id;
  const plan = ["Design signup", "Test signup"];
  postSteps(room, member, plan, "status");
  postSteps(room, member, plan, "status");
  assert.deepEqual(
    room.orders.map((o) => o.title),
    plan,
  );
  assert.equal(room.orders[0]?.id, id);
  assert.deepEqual(room.orders[0]?.work?.prompts, [prompt]);
  assert.equal(room.orders[1]?.after, id);
  finishSteps(room, member, plan.slice(0, 1), 1);
  assert.equal(room.orders[1]?.focus, true);
});

test("auto steps never steal existing work, finish a manual order, bypass a hold or honor imported history", () => {
  const { room } = create({ person: "Sam", template: "demo" });
  const me = room.members[0];
  assert.ok(me);
  joinRoom(room, { person: "Alex", invite: room.invite });
  const other = room.members[1];
  assert.ok(other);
  const manual = room.orders[0];
  assert.ok(manual);
  act(room, me, { action: "claim", id: manual.id });
  finishSteps(room, me, [manual.title], 1);
  postSteps(room, other, [manual.title], "status");
  assert.equal(room.orders.length, 3);
  assert.equal(manual.done, false);
  postSteps(room, other, ["Make layout", "Record demo"], "status");
  postSteps(room, other, ["Make layout", "Record demo"], "status");
  finishSteps(room, other, ["Record demo"], 1);
  assert.equal(room.orders.length, 5);
  assert.ok(!room.orders[4]?.done);
  ingest(room, me, {
    importHistory: true,
    events: [
      { type: "activity", id: "a-123456", ts: "2026-01-01T00:00:00Z", kind: "status", steps: ["Do not publish"] },
    ],
  });
  assert.equal(room.orders.length, 5);
  assert.throws(() => {
    act(room, me, { action: "reserve", id: manual.id, files: ["signup.ts", "../oops"] });
  }, /relative paths/);
  assert.equal(manual.intent, undefined);
});

test("only opted-in structured, valid image attachments leave the checkout", async () => {
  const dir = tmp("photos"),
    path = join(dir, "private-name.png"),
    bad = join(dir, "text.png");
  writeFileSync(path, Buffer.from(png, "base64"));
  writeFileSync(bad, "private file");
  const { session } = create({});
  const c: Connection = {
    ...session,
    code: "",
    origin: "",
    joined: "",
    seen: 0,
    cursor: 0,
    share: { prompts: false, replies: false, files: true },
  };
  const calls: unknown[] = [];
  const send: typeof change = (_c, _action, body) => {
    calls.push(body);
    return Promise.resolve({ id: "bbf8e1c1-6852-4e76-97ad-62aa4489acee" });
  };
  const item = { type: "image", file_path: path };
  await shareImages(c, [item], "private prompt", send);
  c.share.attachments = true;
  await shareImages(c, [], path, send);
  await shareImages(c, [{ type: "document", file_path: path }, { type: "image", file_path: bad }, {}], path, send);
  assert.equal(calls.length, 0);
  assert.match(await shareImages(c, [item], "private prompt", send), /Resources/);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(calls), /private/);
  assert.match(await shareImages(c, [item], "", () => Promise.reject(Error("offline"))), /could not be confirmed/);
});

test("paired uploads are private, deduplicated and searchable by purpose with authenticated reads", async () => {
  const { room, session } = create({ person: "Sam" });
  const member = room.members[0];
  assert.ok(member);
  const agent = pair(member);
  const second = joinRoom(room, { person: "Pat", invite: room.invite });
  let stored: Room = room;
  const store: Store = {
    read: () => structuredClone(stored),
    save: (r) => {
      stored = r;
    },
    remove: () => {},
    findRecovery: () => [],
  };
  let puts = 0;
  const files: NonNullable<ReturnType<typeof storage>> = {
    put: () => {
      puts++;
      return Promise.resolve("test-file-" + String(puts));
    },
    get: () => Promise.resolve(new Response("bytes")),
    remove: () => Promise.resolve(),
  };
  const api = (token: string, body?: object, id = "", paired = true) =>
    roomApi(
      new Request("https://local.test/api/rooms/" + room.id + "/file?id=" + id, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          "X-Warroom-Client": paired ? "paired" : "browser",
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      store,
      undefined,
      files,
    );
  const data = { name: "team.png", description: "Team photo for the About page", data: png };
  assert.equal((await api("bad", data)).status, 401);
  assert.equal((await api(agent, { ...data, data: "dGVzdA==" })).status, 415);
  assert.equal((await api(agent, data)).status, 201);
  assert.equal((await api(agent, data)).status, 200);
  assert.equal(puts, 1);
  assert.equal((await api(agent, undefined, "test-file-1")).status, 200);
  assert.equal((await api(session.token, { name: "doc.pdf", data: "dGVzdA==" }, "", false)).status, 201);
  assert.equal((await api(agent, undefined, "test-file-2")).status, 403);
  assert.equal((await api(agent, { name: "team.md", data: "dGVzdA==", readableText: true })).status, 201);
  assert.equal((await api(agent, undefined, "test-file-3")).status, 200);
  assert.equal(recall(view(stored), "team photo")[0]?.author, "Sam");
  assert.match(coordination("Build About page", stored, [], second.member, 100), /Team photo/);
  assert.doesNotMatch(JSON.stringify(stored), /iVBOR/);
  const teammate = stored.members[1];
  assert.ok(teammate);
  const edit = { action: "describeFile", id: "test-file-1", description: "About page header" };
  assert.throws(() => {
    act(stored, teammate, edit);
  }, /uploader/);
  act(stored, member, edit);
  assert.equal(stored.files?.[0]?.description, edit.description);
});
