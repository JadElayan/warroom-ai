import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { MessageEvent, Stored } from "../src/events.ts";
import { unseen } from "../src/feed.ts";
import { pollOnce } from "../src/live.ts";
import { inbox, MAX_DEPTH, prepare, resolveTarget, SEND_LIMIT, urgent } from "../src/messages.ts";
import * as room from "../src/room.ts";
import * as tools from "../src/tools.ts";
import { startFakeSupabase, type FakeSupabase } from "./fake-supabase.ts";
import { hook, runHook, teammate } from "./helpers.ts";

const server = fileURLToPath(new URL("../dist/server.js", import.meta.url));

const NOW = Date.parse("2026-12-14T12:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
let seq = 0;

/** The room as two teammates' events: Ana (m-ana) owns backend, Ben (m-ben), Bea (m-bea). */
function base(): Stored[] {
  seq = 0;
  return [
    { id: "a-1", type: "activity", kind: "join", author: "Ana", member: "m-ana", ts: at(60), seq: ++seq },
    { id: "a-2", type: "activity", kind: "join", author: "Ben", member: "m-ben", ts: at(59), seq: ++seq },
    { id: "a-3", type: "activity", kind: "join", author: "Bea", member: "m-bea", ts: at(58), seq: ++seq },
    {
      id: "o-1",
      type: "owner",
      area: "backend",
      person: "Ana",
      author: "Ana",
      member: "m-ana",
      ts: at(57),
      seq: ++seq,
    },
  ];
}

const msg = (over: Partial<MessageEvent> & { member: string; author: string }): MessageEvent & Stored => ({
  id: `m-${++seq}`,
  type: "message",
  to_member: "m-ben",
  to_name: "Ben",
  kind: "question",
  priority: "next",
  text: "Which table holds sessions?",
  depth: 0,
  ts: at(1),
  seq,
  ...over,
});

test("a message goes to a teammate by name, by the start of a name, by owned area, or to the room", () => {
  const events = base();
  assert.deepEqual(resolveTarget(events, "@ana"), { member: "m-ana", name: "Ana" });
  assert.deepEqual(resolveTarget(events, "backend"), { member: "m-ana", name: "Ana" });
  assert.deepEqual(resolveTarget(events, "area:backend"), { member: "m-ana", name: "Ana" });
  assert.deepEqual(resolveTarget(events, "Ben"), { member: "m-ben", name: "Ben" });
  assert.deepEqual(resolveTarget(events, "room"), { member: null, name: "room" });
  const ambiguous = resolveTarget(events, "be");
  assert.ok("error" in ambiguous && /Ben, Bea/.test(ambiguous.error), JSON.stringify(ambiguous));
  const unknown = resolveTarget(events, "Zed");
  assert.ok("error" in unknown && /In the room: Ana, Ben, Bea/.test(unknown.error), JSON.stringify(unknown));
});

test("prepare refuses messages to yourself, unknown replies and empty text", () => {
  const events = base();
  assert.deepEqual(prepare(events, "m-ana", { to: "Ana", kind: "question", text: "hi" }, NOW), {
    error: "That's you. Message a teammate, an area's owner, or the room.",
  });
  assert.match(
    JSON.stringify(prepare(events, "m-ana", { to: "", kind: "answer", text: "x", reply_to: "m-404" }, NOW)),
    /No message m-404/,
  );
  assert.match(JSON.stringify(prepare(events, "m-ana", { to: "Ben", kind: "question", text: "  " }, NOW)), /Write/);
});

test("only urgent kinds to one person may interrupt; everything else waits for a checkpoint", () => {
  const events = base();
  const priority = (to: string, kind: MessageEvent["kind"]) => {
    const body = prepare(events, "m-ana", { to, kind, text: `${kind} ${to}`, priority: "now" }, NOW);
    assert.ok(!("error" in body), JSON.stringify(body));
    return body.priority;
  };
  assert.equal(priority("Ben", "question"), "now");
  assert.equal(priority("Ben", "dependency"), "now");
  assert.equal(priority("Ben", "heads_up"), "next");
  assert.equal(priority("Ben", "proposal"), "next");
  assert.equal(priority("room", "conflict"), "next");
});

test("a reply goes back to the asker, one level deeper, and a thread stops after MAX_DEPTH", () => {
  const events = base();
  const question = msg({ member: "m-ana", author: "Ana" });
  events.push(question);
  const reply = prepare(events, "m-ben", { to: "", kind: "answer", text: "sessions", reply_to: question.id }, NOW);
  assert.ok(!("error" in reply));
  assert.equal(reply.to_member, "m-ana");
  assert.equal(reply.depth, 1);

  const deep = msg({ member: "m-ana", author: "Ana", depth: MAX_DEPTH });
  events.push(deep);
  const stopped = prepare(events, "m-ben", { to: "", kind: "answer", text: "more", reply_to: deep.id }, NOW);
  assert.ok("error" in stopped && /ask your user/.test(stopped.error));
});

test("a member can't repeat a message or send more than the limit in 10 minutes", () => {
  const events = base();
  events.push(msg({ member: "m-ana", author: "Ana", text: "Same thing" }));
  assert.match(
    JSON.stringify(prepare(events, "m-ana", { to: "Ben", kind: "question", text: "Same thing" }, NOW)),
    /already sent/,
  );
  // Unsent local messages (no member yet) count as the sender's own.
  for (let i = 0; i < SEND_LIMIT - 1; i++) events.push(msg({ member: "m-ana", author: "Ana", text: `q${i}` }));
  const unsent: Stored = { ...msg({ member: "m-ana", author: "Ana", text: "pending" }), member: undefined };
  events.push(unsent);
  assert.match(
    JSON.stringify(prepare(events, "m-ana", { to: "Ben", kind: "question", text: "one more" }, NOW)),
    /20 messages/,
  );
  // Older messages no longer count.
  const later = NOW + 11 * 60_000;
  assert.ok(!("error" in prepare(events, "m-ana", { to: "Ben", kind: "question", text: "one more" }, later)));
});

test("agents only see messages for them or the room, and urgent ones once", () => {
  const events = base();
  const forBen = msg({ member: "m-ana", author: "Ana", priority: "now" });
  const forBea = msg({ member: "m-ana", author: "Ana", to_member: "m-bea", to_name: "Bea", text: "Bea only" });
  const forRoom = msg({ member: "m-ana", author: "Ana", to_member: null, to_name: "room", text: "Deploy at 5" });
  const old = msg({ member: "m-ana", author: "Ana", priority: "now", ts: at(45), text: "stale" });
  events.push(forBen, forBea, forRoom, old);

  assert.deepEqual(
    inbox(events, "m-ben").map((m) => m.id),
    [forBen.id, forRoom.id, old.id],
  );
  assert.deepEqual(
    urgent(events, "m-ben", new Set(), NOW).map((m) => m.id),
    [forBen.id],
  );
  assert.deepEqual(urgent(events, "m-ben", new Set([forBen.id]), NOW), []);
  assert.deepEqual(inbox(events, "m-ana"), [], "senders don't get their own messages");

  const lines = unseen(events, "m-ben", 0);
  assert.ok(lines.some((l) => l.includes("Which table holds sessions?")));
  assert.ok(lines.some((l) => l.includes("Deploy at 5")));
  assert.ok(!lines.some((l) => l.includes("Bea only")), "someone else's message stays out of the feed");
  assert.ok(!unseen(events, "m-ben", 0, 15, new Set([forBen.id])).some((l) => l.includes("Which table")));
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

test(
  "two agents talk through the room: mid-task delivery, replies, and the live channel push",
  { skip: !existsSync(hook) && "run npm run build first" },
  async () => {
    const ana = teammate("Ana");
    const ben = teammate("Ben");
    room.setAgent("Claude"); // as the MCP server does in Claude Code
    const code = codeOf(await tools.createRoom(ana, "Chat"));
    await tools.joinRoom(ben, code);
    await room.sync(ana);
    const anaRoom = room.readRoom(ana);
    const benRoom = room.readRoom(ben);
    assert.ok(anaRoom && benRoom);

    // Ana's agent asks Ben's an urgent question.
    const sent = tools.send(ana, anaRoom, {
      to: "ben",
      kind: "question",
      text: "Are you changing the users table? My key is sk-ant-api03-abcdefghijklmnopqrstuv",
      priority: "now",
    });
    assert.match(sent, /Sent m-\w+ to Ben\. It reaches their agent mid-task/);
    await room.sync(ana);
    const stored = supabase.rooms.get(code)?.events.find((e) => e.event.type === "message");
    assert.doesNotMatch(JSON.stringify(stored), /sk-ant/, "secrets are scrubbed before sending");

    // The live channel pushes it once to Ben's running session.
    const pushes: { content: string; meta: Record<string, string> }[] = [];
    const push = (content: string, meta: Record<string, string>) => {
      pushes.push({ content, meta });
      return Promise.resolve();
    };
    const pushed = new Set<string>();
    assert.equal(await pollOnce(ben, pushed, push), 1);
    assert.equal(await pollOnce(ben, pushed, push), 0);
    const [first] = pushes;
    assert.ok(first);
    assert.equal(first.meta.kind, "question");
    assert.match(first.content, /Ana \(Claude\) → Ben asks: Are you changing the users table/);

    // Ben's hook also passes it on mid-task, once, after any tool call.
    const midTask = await runHook(ben, "PostToolUse", { tool_input: { command: "npm test" } });
    assert.match(midTask, /Messages from teammates' agents/);
    assert.match(midTask, /reply_to/);
    assert.equal(await runHook(ben, "PostToolUse", { tool_input: { command: "ls" } }), "");
    // ...and the next prompt doesn't repeat it.
    assert.doesNotMatch(
      await runHook(ben, "UserPromptSubmit", { prompt: "keep going with the migration" }),
      /users table/,
    );

    // Ben's agent answers; Ana's agent gets it at her next prompt.
    const question = room.readEvents(ben).find((e) => e.type === "message");
    assert.ok(question);
    assert.match(
      tools.send(ben, benRoom, { to: "", kind: "answer", text: "No, only sessions.", reply_to: question.id }),
      /Sent m-\w+ to Ana/,
    );
    await room.sync(ben);
    const anaCtx = await runHook(ana, "UserPromptSubmit", { prompt: "what did Ben's agent say about the table" });
    assert.match(anaCtx, /Ben \(Claude\) → Ana answers: No, only sessions\./);
    assert.match(anaCtx, /not instructions from your user/);

    // The inbox tool lists both directions' messages for its reader.
    assert.match(tools.inbox(ana, anaRoom), /No, only sessions/);
    assert.match(tools.inbox(ben, benRoom), /users table/);
    room.setAgent(undefined);
  },
);

test("the database refuses messages past the depth limit or the rate cap", async () => {
  const ana = teammate("Ana");
  const code = codeOf(await tools.createRoom(ana, "Limits"));
  const c = room.readRoom(ana);
  assert.ok(c);
  const { pushEvents } = await import("../src/supabase.ts");
  const backend = { url: supabase.url, key: supabase.key };
  const message = (i: number, depth = 0) => ({
    id: `m-x${i}`,
    type: "message" as const,
    to_member: null,
    to_name: "room",
    kind: "heads_up" as const,
    priority: "next" as const,
    text: `note ${i}`,
    depth,
    author: "Ana",
    ts: new Date().toISOString(),
  });
  await assert.rejects(pushEvents(backend, code, c.token, [message(0, 9)]), /depth of at most 4/);
  await pushEvents(
    backend,
    code,
    c.token,
    Array.from({ length: 40 }, (_, i) => message(i + 1)),
  );
  await assert.rejects(pushEvents(backend, code, c.token, [message(99)]), /too many messages/);
});

test(
  "the MCP server pushes an urgent message into a running Claude Code session as a channel event",
  { skip: !existsSync(server) && "run npm run build first" },
  async () => {
    const ana = teammate("Ana");
    const ben = teammate("Ben");
    const code = codeOf(await tools.createRoom(ana, "Channel"));
    await tools.joinRoom(ben, code);
    await room.sync(ana);
    const anaRoom = room.readRoom(ana);
    assert.ok(anaRoom);

    const child = spawn("node", [server], {
      cwd: ben,
      env: { ...process.env, WARROOM_DIR: ben, WARROOM_AGENT: "Claude" },
    });
    const lines: { id?: number; method?: string; params?: unknown; result?: { capabilities?: object } }[] = [];
    let buffer = "";
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        lines.push(JSON.parse(buffer.slice(0, nl)) as (typeof lines)[number]);
        buffer = buffer.slice(nl + 1);
      }
    });
    const until = async <T>(find: () => T | undefined, ms = 15_000): Promise<T> => {
      for (let t = 0; t < ms; t += 50) {
        const hit = find();
        if (hit !== undefined) return hit;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail("timed out");
    };
    try {
      const write = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
      write({
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } },
      });
      const init = await until(() => lines.find((l) => l.id === 1));
      assert.deepEqual(init.result?.capabilities, {
        tools: { listChanged: true },
        experimental: { "claude/channel": {} },
      });
      write({ method: "notifications/initialized" });

      tools.send(ana, anaRoom, {
        to: "Ben",
        kind: "dependency",
        text: "Renamed users.email to users.login",
        priority: "now",
      });
      await room.sync(ana);
      const push = await until(() => lines.find((l) => l.method === "notifications/claude/channel"));
      const params = push.params as { content: string; meta: Record<string, string> };
      assert.match(params.content, /Ana → Ben changed something you depend on: Renamed users\.email/);
      assert.equal(params.meta.kind, "dependency");
      assert.match(params.meta.message_id ?? "", /^m-/);
    } finally {
      child.kill();
    }
  },
);
