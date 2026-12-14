import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { git, repo, tmp } from "./helpers.ts";
// @ts-ignore plain JS module
import { startRelay } from "../relay/server.js";
// @ts-ignore plain JS module
import { pullRoom } from "../dashboard/server.js";
import * as tools from "../src/tools.ts";
import * as roomTools from "../src/roomtools.ts";
import * as room from "../src/room.ts";
import { readEvents } from "../src/log.ts";

const hook = fileURLToPath(new URL("../dist/hook.js", import.meta.url));
let relay: { url: string; close: () => void };

before(async () => {
  delete process.env.WARROOM_RELAY_URL;
  delete process.env.WARROOM_RELAY_KEY;
  relay = await startRelay({ port: 0, host: "127.0.0.1", memory: true });
});
after(() => relay.close());

function teammate(name: string): string {
  const dir = tmp(name.toLowerCase());
  git(dir, "init", "-b", "main");
  return repo(dir, name);
}

/** Run a hook the way Claude Code does: JSON on stdin, context JSON on stdout. Async, so the relay keeps serving. */
function runHook(root: string, event: string, input: object): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [hook, event], { env: { ...process.env, WARROOM_DIR: root } });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`hook exited ${code}: ${err}`));
      resolve(out.trim() ? JSON.parse(out).hookSpecificOutput.additionalContext : "");
    });
    child.stdin.end(JSON.stringify({ hook_event_name: event, cwd: root, ...input }));
  });
}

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
  assert.match(room.newCode(), /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(room.normalizeCode(" k7q-2xm "), "K7Q2XM");
});

test(
  "two teammates in a live room see each other's work without git",
  { skip: !existsSync(hook) && "run npm run build first" },
  async () => {
    const ana = teammate("Ana");
    const ben = teammate("Ben");

    const created = await roomTools.create(ana, "Claude", relay.url);
    const code = /Created live room ([A-Z0-9]{6})/.exec(created)?.[1];
    assert.ok(code, created);
    assert.match(created, /\/warroom:join/);
    assert.match(created, /Never shared/);
    assert.ok(existsSync(join(ana, ".warroom", "local", ".gitignore")), "room state is git-ignored");

    assert.match(await roomTools.join(ben, "nope99", "Codex", relay.url), /No room NOPE99/);
    const joined = await roomTools.join(ben, code.toLowerCase(), "Codex", relay.url);
    assert.match(joined, new RegExp(`Joined live room ${code}`));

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
    const feed = await pullRoom({ url: relay.url }, code, 0);
    assert.ok(feed.some((r: any) => r.event.kind === "done" && /login form/.test(r.event.text)));

    // Sharing can be turned off.
    assert.match(await roomTools.show(ben, { share: { prompts: false } }), /Turned off: prompts/);
    await runHook(ben, "UserPromptSubmit", { prompt: "Secret plan that should stay on this machine" });
    await room.flush(ben);
    assert.ok(!(await pullRoom({ url: relay.url }, code, 0)).some((r: any) => /Secret plan/.test(r.event.text ?? "")));

    assert.match(await roomTools.leave(ben, "Codex"), new RegExp(`Left room ${code}`));
    assert.equal(room.readRoom(ben), null);
    assert.equal(await runHook(ben, "UserPromptSubmit", { prompt: "anything at all here" }), "");
  },
);

test("the relay queues while unreachable and sends later", async () => {
  const ana = teammate("Ana");
  const r2 = await startRelay({ port: 0, host: "127.0.0.1", memory: true });
  await roomTools.create(ana, "Claude", r2.url);
  const code = room.readRoom(ana)!.code;
  r2.close();
  const msg = await roomTools.status(ana, "Offline for a bit");
  assert.match(msg, /queued/);
  assert.ok(readFileSync(join(ana, ".warroom", "local", "outbox.jsonl"), "utf8").includes("Offline for a bit"));
  assert.equal(room.readRoom(ana)!.code, code);
});

test("the dashboard shows the room's live feed", async () => {
  const ana = teammate("Ana");
  await roomTools.create(ana, "Claude", relay.url);
  await roomTools.status(ana, "Wiring the live feed", "Claude");
  // @ts-ignore plain JS module
  const { startDashboard } = await import("../dashboard/server.js");
  const d = await startDashboard({ dir: ana, port: 0, open: false, fetch: false });
  try {
    let body: any;
    for (let i = 0; i < 40; i++) {
      body = await (await fetch(`http://127.0.0.1:${d.port}/api/events`)).json();
      if (body.events.some((e: any) => e.type === "activity" && e.kind === "status")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(body.room.code, room.readRoom(ana)!.code);
    assert.ok(body.events.some((e: any) => e.type === "activity" && e.text === "Wiring the live feed"));
  } finally {
    d.close();
  }
});
