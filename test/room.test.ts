import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { git, runHook, teammate } from "./helpers.ts";
import { startRelay } from "./host.ts";
import type { Session, Question } from "../rooms/types.ts";
import { request, change, localDir, board, connected } from "../src/connection.ts";
import * as tools from "../src/tools.ts";
import * as roomTools from "../src/roomtools.ts";
import * as room from "../src/room.ts";
import { readEvents } from "../src/log.ts";

const hook = fileURLToPath(new URL("../dist/hook.js", import.meta.url));
let relay: { url: string; close: () => void };

before(async () => {
  relay = await startRelay();
});
after(() => {
  relay.close();
});

test("scrub removes secrets and gist keeps prompts short", () => {
  const s = room.scrub(
    "use key sk-ant-api03-abcdefghijklmnopqrstuv and ghp_abcdefghijklmnopqrstuvwxyz123456, password: hunter2, postgres://me:pw@db.example.com/x",
  );
  assert.doesNotMatch(s, /sk-ant|ghp_|hunter2|me:pw/);
  assert.match(s, /\[redacted\]/);
  assert.match(room.scrub("edit src/components/dashboard/widgets/RevenueChartPanel.tsx"), /RevenueChartPanel/);
  const g = room.gist(
    "Make the signup button blue. Then also refactor every form on the site, " + "and more ".repeat(40),
  );
  assert.ok(g.length <= 181, g);
  assert.equal(room.gist("fix this:\n```js\nconst apiKey = 'x'\n```\nplease"), "fix this: [code] please");
  assert.equal(room.normalizeCode(" k7q-2xm "), "K7Q2XM");
});

test(
  "two teammates in a live room see each other's work without git",
  { skip: !existsSync(hook) && "run npm run build first" },
  async () => {
    const ana = teammate("Ana");
    const ben = teammate("Ben");

    const { code } = await room.connect(ana, { goal: "Demo" }, "Claude", relay.url);
    assert.match(code, /^[0-9A-F]{14}$/);
    const created = await roomTools.show(ana);
    assert.match(created, /\/warroom:join/);
    assert.match(created, /Never shared/);
    assert.ok(!existsSync(join(ana, ".warroom", "local")), "room credentials are outside the repository");
    assert.equal(connected(ana).share.prompts, false);
    await roomTools.show(ana, { share: { prompts: true, replies: true } });

    await assert.rejects(room.connect(ben, { invite: "nope99" }, "Codex", relay.url), /not found/i);
    assert.equal((await room.connect(ben, { invite: code.toLowerCase() }, "Codex", relay.url)).code, code);
    await roomTools.show(ben, { share: { prompts: true, replies: true } });
    // Ana works: a status, a prompt through the hook, a decision through the tool, an edit through the hook.
    await roomTools.status(ana, "Building the login form", "Claude");
    await runHook(ana, "UserPromptSubmit", { prompt: "Add session cookies to the login flow, token=abc123secret" });
    await tools.decide(ana, "Sessions are httpOnly cookies", "auth");
    await runHook(ana, "PostToolUse", { tool_name: "Edit", tool_input: { file_path: join(ana, "src", "auth.ts") } });
    await room.flush(ana);

    // Ben's next prompt carries Ana's news, and her decision is in his log for conflict checks.
    const ctx = await runHook(ben, "UserPromptSubmit", { prompt: "Store sessions in localStorage as a JWT" });
    assert.match(ctx, /Live War Room updates/);
    assert.match(ctx, /Ana \(Claude\) is working on: Building the login form/);
    assert.match(ctx, /Ana \(Claude\) asked their agent: "Add session cookies to the login flow/);
    assert.doesNotMatch(ctx, /abc123secret/);
    assert.match(ctx, /Ana decided \(auth\): Sessions are httpOnly cookies/);
    assert.match(ctx, /Ana \(Claude\) edited src\/auth\.ts/);
    assert.ok(readEvents(ben).some((e) => e.type === "decision" && e.text === "Sessions are httpOnly cookies"));

    // A new session is told to put its work on the plan, under this person's name in the room.
    const start = await runHook(ben, "SessionStart", {});
    assert.match(start, /If no task covers it, add one with room_update action add/);
    assert.match(start, /Your room name .*"Ben"/);
    assert.match(start, /Claim the matching order with room_update action claim/);
    assert.match(start, /multiHopAdvisories/);

    // Nothing new: no context added.
    assert.equal(await runHook(ben, "UserPromptSubmit", { prompt: "and keep going with that please" }), "");

    // Ben's agent edits the same file: it's warned once.
    const warn = await runHook(ben, "PostToolUse", {
      tool_name: "Write",
      tool_input: { file_path: join(ben, "src", "auth.ts") },
    });
    assert.match(warn, /Ana \(Claude\) also edited src\/auth\.ts/);
    assert.equal(
      await runHook(ben, "PostToolUse", { tool_name: "Write", tool_input: { file_path: join(ben, "src", "auth.ts") } }),
      "",
    );

    // Ben's decision reaches Ana; it is not duplicated in Ben's own log.
    await tools.decide(ben, "Store sessions as a JWT in localStorage", "auth");
    await room.sync(ben);
    const show = await roomTools.show(ana);
    assert.match(show, new RegExp(`# Live room ${code}`));
    assert.match(show, /Ben \(Codex\)/);
    assert.match(show, /JWT in localStorage/);
    assert.equal(readEvents(ben).filter((e) => e.type === "decision" && e.text.includes("JWT")).length, 1);

    // The brief shows the room; the Stop hook shares what the agent finished.
    assert.match(tools.brief(ana) + (await roomTools.briefSection(ana)), /## Live room/);
    await runHook(ana, "Stop", {
      last_assistant_message: "Added the login form with httpOnly session cookies and tests.",
    });
    const feed = (await board(connected(ana))).feed!.map((event) => ({ event }));
    assert.ok(
      feed.some((r) => r.event.type === "activity" && r.event.kind === "done" && /login form/.test(r.event.text ?? "")),
    );

    // Sharing can be turned off.
    assert.match(await roomTools.show(ben, { share: { prompts: false } }), /Turned off: prompts/);
    await runHook(ben, "UserPromptSubmit", { prompt: "Secret plan that should stay on this machine" });
    await room.flush(ben);
    assert.ok(
      !(await board(connected(ana)))
        .feed!.map((event) => ({ event }))
        .some((r) => "text" in r.event && /Secret plan/.test(r.event.text ?? "")),
    );

    assert.match(await roomTools.leave(ben, "Codex"), new RegExp(`Left room ${code}`));
    assert.equal(room.readRoom(ben), null);
    assert.equal(await runHook(ben, "UserPromptSubmit", { prompt: "anything at all here" }), "");
  },
);

test("the relay queues while unreachable and sends later", async () => {
  const ana = teammate("Ana");
  const r2 = await startRelay();
  await room.connect(ana, { goal: "Demo" }, "Claude", r2.url);
  const code = room.readRoom(ana)!.code;
  r2.close();
  const msg = await roomTools.status(ana, "Offline for a bit");
  assert.match(msg, /queued/);
  assert.ok(readFileSync(join(localDir(ana), "outbox.jsonl"), "utf8").includes("Offline for a bit"));
  assert.equal(room.readRoom(ana)!.code, code);
});

test("the dashboard shows the room's live feed", async () => {
  const ana = teammate("Ana");
  await room.connect(ana, { goal: "Demo" }, "Claude", relay.url);
  await roomTools.status(ana, "Wiring the live feed", "Claude");
  const state = await board(connected(ana));
  assert.equal(state.invite, connected(ana).code);
  assert.ok(state.feed?.some((e) => e.type === "activity" && e.text === "Wiring the live feed"));
});

test("the second editor sees a pre-commit hold, then a turn notice after handoff", async () => {
  const first = teammate("Sam"),
    second = teammate("Jad");
  const owner = await room.connect(first, { goal: "Demo", template: "empty" }, "Claude", relay.url);
  const other = await room.connect(second, { invite: owner.code }, "Claude", relay.url);
  async function edit(dir: string, title: string) {
    const client = connected(dir);
    await change(client, "act", { action: "add", title, acceptance: "Renders" });
    const order = (await board(client)).orders.find((o) => o.title === title);
    assert.ok(order);
    await change(client, "act", { action: "claim", id: order.id });
    await runHook(dir, "PostToolUse", {
      tool_name: "Edit",
      tool_input: { file_path: join(dir, "ui", "EventCard.tsx") },
    });
    return order.id;
  }
  const id = await edit(first, "RSVP count");
  await edit(second, "Cover");
  const before = () =>
    runHook(second, "PreToolUse", { tool_name: "Bash", tool_input: { command: "git commit -m cover" } });
  assert.equal(await runHook(second, "PreToolUse", { tool_name: "Bash", tool_input: { command: "git status" } }), "");
  assert.match(await before(), /Hold your commit.*Sam.*EventCard/);
  await change(owner, "act", { action: "finish", id, message: "Verified count" });
  assert.match(await before(), /Your turn.*Sam finished/);
  const updated = await board(other);
  assert.ok(updated.messages?.some((m) => m.to === other.member && m.text.startsWith("Your turn.")));
  assert.equal(updated.orders.find((o) => o.title === "Cover")?.done, false);
});

test("an agent commit is shared once, with its files and filtered subject", async () => {
  const ana = teammate("Ana");
  await room.connect(ana, { goal: "Commits" }, "Claude", relay.url);
  writeFileSync(join(ana, "card.tsx"), "export {};\n");
  git(ana, "add", "card.tsx");
  const stdout = git(ana, "commit", "-m", "Add RSVP count, token=abc123secret");
  const commits = () => room.readFeed(ana).filter((e) => e.type === "activity" && e.kind === "commit");
  const post = (command: string, result: string) =>
    runHook(ana, "PostToolUse", { tool_name: "Bash", tool_input: { command }, tool_response: { stdout: result } });
  await post("npm test", stdout);
  await post("git commit", "nothing to commit");
  assert.equal(commits().length, 0);
  await post("git add -A && git commit -m example", stdout);
  await post("git commit --amend --no-edit", stdout);
  const [commit, ...rest] = commits();
  assert.equal(rest.length, 0);
  assert.ok(commit?.type === "activity");
  assert.equal(commit.commit, git(ana, "rev-parse", "--short", "HEAD"));
  assert.deepEqual(commit.files, ["card.tsx"]);
  assert.match(commit.text ?? "", /^Add RSVP count/);
  assert.doesNotMatch(commit.text ?? "", /abc123secret/);
});

test("Claude lifecycle hooks report a role and opaque ID only", async () => {
  const dir = teammate("Ana");
  const session = await room.connect(dir, { goal: "Demo" }, "Claude", relay.url);
  const input = {
    agent_id: "private-child-id",
    agent_type: "Explore",
    last_assistant_message: "private child result",
    agent_transcript_path: "private transcript",
  };
  await runHook(dir, "SubagentStart", input);
  await runHook(dir, "SubagentStop", input);
  await runHook(dir, "SubagentStart", { agent_type: "Explore" });
  const feed = (await board(session)).feed?.filter((e) => e.type === "activity" && e.kind === "status");
  assert.equal(feed?.length, 2);
  assert.match(JSON.stringify(feed), /Subagent started · Explore/);
  assert.match(JSON.stringify(feed), /Subagent finished · Explore/);
  assert.doesNotMatch(JSON.stringify(feed), /private/);
});

test("Codex submits short prompts and patch paths without relaying source or invitations", async () => {
  const dir = teammate("Kai");
  const c = await room.connect(dir, { goal: "Ship" }, "Codex", relay.url);
  await assert.rejects(room.connect(dir, { invite: relay.url + "/#join=" + c.code }, "Codex", relay.url), /browser/);
  await roomTools.show(dir, { share: { prompts: true } });
  await runHook(dir, "UserPromptSubmit", { prompt: "123 456" }, "Codex");
  await runHook(dir, "UserPromptSubmit", { prompt: "Fix UI" }, "Codex");
  await runHook(
    dir,
    "PostToolUse",
    {
      tool_name: "apply_patch",
      tool_input: {
        command: "*** Begin Patch\n*** Update File: app.ts\n+private content\n*** Add File: styles.css\n*** End Patch",
      },
    },
    "Codex",
  );
  await runHook(dir, "Stop", { last_assistant_message: "private answer" }, "Codex");
  const feed = (await board(c)).feed ?? [];
  assert.ok(feed.some((e) => e.type === "activity" && e.agent === "Codex" && e.text === "Fix UI"));
  assert.ok(feed.some((e) => e.type === "activity" && e.files?.join(",") === "app.ts,styles.css"));
  assert.doesNotMatch(JSON.stringify(feed), /private answer|private content|123 456/);
});

test("combining an existing checkout preserves two distinct teammates and isolates private chat", async () => {
  const dir = teammate("Jade");
  const original = await room.connect(dir, { goal: "Demo" }, "Claude", relay.url);
  const second = await room.connect(teammate("Casey"), { invite: original.code }, "Codex", relay.url);
  const seat = await request<Session>(relay.url, "/join", {
    invite: original.code,
    person: "Jade",
    recovery: "a".repeat(64),
  });
  const browser = { ...original, ...seat };
  const { code } = await request<{ code: string }>(relay.url, "/" + seat.room + "/link", {}, browser);
  const invite = relay.url + "/#room=" + seat.room + "&pair=" + code;
  const paired = await room.connect(dir, { invite, switch_room: true, combine_checkout: true }, "Claude", relay.url);
  assert.equal(paired.member, seat.member);
  assert.deepEqual(
    (await board(second)).members.map((m) => m.id),
    [seat.member, second.member],
  );
  await assert.rejects(board(original), /Connect/);
  await change(browser, "chat", { action: "ask", text: "personal question", agent: "claude" });
  const read = (b: room.RoomConfig) => request<Question[]>(relay.url, "/" + b.room + "/chat", undefined, b);
  assert.deepEqual(await read(second), []);
  assert.doesNotMatch(JSON.stringify(await board(second)), /personal question/);
  const question = (await read(paired))[0];
  assert.equal(question?.text, "personal question");
  const target = { id: question.id, agent: "claude" };
  await change(paired, "chat", { ...target, action: "claim" });
  await assert.rejects(change(paired, "chat", { ...target, action: "claim" }), /claimed/);
  await change(paired, "chat", { ...target, action: "reply", text: "private reply" });
  assert.equal((await read(browser))[0]?.reply, "private reply");
});
