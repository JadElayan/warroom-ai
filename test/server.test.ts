import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { startFakeSupabase, type FakeSupabase } from "./fake-supabase.ts";
import { git, teammate } from "./helpers.ts";

const server = fileURLToPath(new URL("../dist/server.js", import.meta.url));
const built = { skip: !existsSync(server) && "run npm run build first" };
let supabase: FakeSupabase;

before(async () => {
  supabase = await startFakeSupabase();
});
after(() => supabase.close());

type Reply = { id?: number; result?: { tools?: { name: string }[]; content?: { text: string }[] }; error?: unknown };

/** Talk to the built server over stdio the way Claude Code, Codex or Cursor would. Returns each call's text. */
async function session(cwd: string, calls: [string, object][], env: Record<string, string> = { WARROOM_DIR: cwd }) {
  const child = spawn("node", [server], {
    cwd,
    env: { ...process.env, WARROOM_SUPABASE_URL: supabase.url, WARROOM_SUPABASE_KEY: supabase.key, ...env },
  });
  const replies = new Map<number, Reply>();
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      const msg = JSON.parse(line) as Reply;
      if (msg.id !== undefined) replies.set(msg.id, msg);
    }
  });
  const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const wait = async (id: number): Promise<Reply> => {
    for (let i = 0; i < 400 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 25));
    const reply = replies.get(id);
    assert.ok(reply, `reply ${id} arrived`);
    return reply;
  };
  send({
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  });
  assert.ok((await wait(1)).result, "initialize succeeded");
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/list" });
  const tools = ((await wait(2)).result?.tools ?? []).map((t) => t.name).sort();
  const texts: string[] = [];
  for (const [i, [name, args]] of calls.entries()) {
    send({ id: 10 + i, method: "tools/call", params: { name, arguments: args } });
    texts.push((await wait(10 + i)).result?.content?.[0]?.text ?? "");
  }
  child.kill();
  return { tools, texts };
}

test("built server: one room, decisions and the no-key conflict check end to end", built, async () => {
  const ana = teammate("Ana");
  const ben = teammate("Ben");

  const first = await session(ana, [
    ["brief", {}],
    ["create", { name: "Signup app" }],
    ["owner", { area: "ui", person: "Ana" }],
    ["decide", { text: "Make the signup button blue", area: "ui" }],
  ]);
  assert.deepEqual(first.tools, [
    "assign",
    "blocked",
    "brief",
    "conflicts",
    "coordinate",
    "create",
    "decide",
    "goal",
    "handoff",
    "inbox",
    "join",
    "leave",
    "owner",
    "record_check",
    "resolve",
    "room",
    "send",
    "status",
    "task",
    "task_status",
    "unblock",
  ]);
  assert.match(first.texts[0]!, /isn't in a War Room yet/);
  const code = /Created War Room ([A-Z0-9]{6})/.exec(first.texts[1]!)?.[1];
  assert.ok(code, first.texts[1]);
  assert.match(first.texts[3]!, /No conflict/, "nothing earlier to compare with");
  const blueId = /Logged decision (d-[0-9a-f]+)/.exec(first.texts[3]!)?.[1];
  assert.ok(blueId);

  // Ben joins from his own checkout. With no API key, the server hands the check to his own agent.
  const second = await session(ben, [
    ["join", { code }],
    ["decide", { text: "Make the signup button green", area: "ui" }],
  ]);
  assert.match(second.texts[0]!, new RegExp(`Joined War Room ${code}`));
  const packet = second.texts[1]!;
  assert.match(packet, /CONFLICT CHECK NEEDED/);
  assert.match(
    packet,
    /You review decisions logged by a small software team/,
    "the prompt file was found next to dist/",
  );
  assert.match(packet, new RegExp(`<decision id="${blueId}" author="Ana"`));
  const greenId = /Logged decision (d-[0-9a-f]+)/.exec(packet)?.[1];
  assert.ok(greenId);

  // His agent answers; the conflict reaches Ana's brief.
  const third = await session(ben, [
    [
      "record_check",
      {
        decision_id: greenId,
        reason: "Same button, blue vs green.",
        conflict: true,
        confidence: 0.95,
        conflicting_decision_id: blueId,
      },
    ],
  ]);
  assert.match(third.texts[0]!, /^CONFLICT c-/);
  const fourth = await session(ana, [
    ["conflicts", {}],
    ["brief", {}],
  ]);
  assert.match(fourth.texts[0]!, /A \(Ana\): Make the signup button blue\n {2}B \(Ben\): Make the signup button green/);
  assert.match(fourth.texts[1]!, /## Open questions\n- \[c-[0-9a-f]+\] Ana: "Make the signup button blue" vs Ben/);
  assert.match(fourth.texts[1]!, new RegExp(`## Room ${code}`));
  assert.ok(!existsSync(join(ana, ".warroom", "log.jsonl")), "nothing is written for git");
});

test("built server under Codex: finds the repo from the cwd and records the agent", built, async () => {
  const dir = teammate("Jad");
  const sub = join(dir, "src", "app");
  mkdirSync(sub, { recursive: true });
  // No WARROOM_DIR or CLAUDE_PROJECT_DIR: Codex starts the server in a folder inside the project.
  const codex = await session(
    sub,
    [
      ["create", { name: "Codex room" }],
      ["decide", { text: "Use Postgres", area: "backend" }],
    ],
    { WARROOM_AGENT: "Codex" },
  );
  assert.match(codex.texts[1]!, /Logged decision d-[0-9a-f]+ by Jad \(Codex\)/);
  assert.ok(existsSync(join(dir, ".warroom", "room.json")), "membership is at the git root");
  assert.ok(!existsSync(join(sub, ".warroom")));
  assert.equal(git(dir, "status", "--porcelain"), "", ".warroom/ ignores itself");
});
