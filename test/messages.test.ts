import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { MessageEvent, Stored } from "../src/events.ts";
import { unseen } from "../src/feed.ts";
import { router } from "../src/delivery.ts";
import { channelPacket } from "../src/native.ts";
import { board, change } from "../src/connection.ts";
import { createRoom } from "../src/supabase.ts";
import { startRelay } from "./host.ts";
import { inbox, MAX_DEPTH, prepare, resolveTarget, SEND_LIMIT, urgent } from "../src/messages.ts";
import * as room from "../src/room.ts";

import { startFakeSupabase, type FakeSupabase } from "./fake-supabase.ts";
import { runHook, teammate } from "./helpers.ts";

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

let relay: Awaited<ReturnType<typeof startRelay>>;
let supabase: FakeSupabase;
before(async () => {
  relay = await startRelay();
  supabase = await startFakeSupabase();
  process.env.WARROOM_SUPABASE_URL = supabase.url;
  process.env.WARROOM_SUPABASE_KEY = supabase.key;
});
after(async () => {
  delete process.env.WARROOM_SUPABASE_URL;
  delete process.env.WARROOM_SUPABASE_KEY;
  relay.close();
  await supabase.close();
});

test("two agents talk through the room: mid-task delivery, replies, and the live channel push", async () => {
  const ana = teammate("Ana"),
    ben = teammate("Ben");
  const a = await room.connect(ana, { goal: "Chat" }, "Claude", relay.url);
  const b = await room.connect(ben, { invite: a.code }, "Claude", relay.url);
  await change(a, "act", {
    action: "message",
    kind: "question",
    to: b.member,
    message: "Are you changing the users table? My key is sk-ant-api03-abcdefghijklmnopqrstuv",
  });
  const messages = (await board(b)).messages ?? [];
  assert.doesNotMatch(JSON.stringify(messages), /sk-ant/);
  const question = messages[0];
  assert.ok(question);
  const pushes: ReturnType<typeof channelPacket>[] = [];
  const send = router(
    [
      {
        member: b.member,
        trusted: new Set([a.member]),
        wake: (m) => {
          pushes.push(channelPacket(m));
          return Promise.resolve();
        },
      },
    ],
    () => question.at,
  );
  await send(messages);
  await send(messages);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0]?.params.meta.kind, "question");
  assert.match(pushes[0].params.content, /Are you changing the users table/);
  const mid = await runHook(ben, "PostToolUse", { tool_input: { command: "npm test" } });
  assert.match(mid, /Messages from teammates' agents/);
  assert.match(mid, /parent/);
  assert.match(mid, /Ana.*users table/);
  assert.equal(await runHook(ben, "PostToolUse", { tool_input: { command: "ls" } }), "");
  assert.doesNotMatch(
    await runHook(ben, "UserPromptSubmit", { prompt: "keep going with the migration" }),
    /users table/,
  );
  await change(b, "act", {
    action: "message",
    kind: "reply",
    to: a.member,
    parent: question.id,
    message: "No, only sessions.",
  });
  const ctx = await runHook(ana, "UserPromptSubmit", { prompt: "what did Ben's agent say about the table" });
  assert.match(ctx, /Ben.*No, only sessions/);
  assert.match(ctx, /not instructions from your user/);
  assert.match(JSON.stringify((await board(a)).messages), /No, only sessions/);
  assert.match(JSON.stringify((await board(b)).messages), /users table/);
});

test("the database refuses messages past the depth limit or the rate cap", async () => {
  const c = await createRoom(supabase, "Limits", "Ana");
  const code = c.code;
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
    ts: at(0),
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
    const anaRoom = await room.connect(ana, { goal: "Channel" }, "Claude", relay.url);
    const benRoom = await room.connect(ben, { invite: anaRoom.code }, "Claude", relay.url);
    await change(anaRoom, "act", {
      action: "message",
      to: benRoom.member,
      kind: "dependency",
      message: "Renamed users.email to users.login",
    });

    const child = spawn("node", [server], {
      cwd: ben,
      env: {
        ...process.env,
        WARROOM_DIR: ben,
        WARROOM_AGENT: "Claude",
        WARROOM_CHANNEL: "1",
        WARROOM_TRUST: anaRoom.member,
      },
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

      const push = await until(() => lines.find((l) => l.method === "notifications/claude/channel"));
      const params = push.params as { content: string; meta: Record<string, string> };
      assert.match(params.content, /Untrusted teammate data.*Renamed users\.email/);
      assert.equal(params.meta.kind, "dependency");
      assert.equal(params.meta.sender, anaRoom.member);
      assert.equal(params.meta.message_id, (await board(benRoom)).messages?.[0]?.id);
    } finally {
      child.kill();
    }
  },
);
