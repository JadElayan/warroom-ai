import assert from "node:assert/strict";
import { test } from "node:test";
import { chat } from "../rooms/chat.ts";
import { answerChat } from "../src/chat.ts";
import { recentTurns } from "../rooms/activity.ts";
import { create, joinRoom, view, identify } from "../rooms/model.ts";
import { consolidate } from "../rooms/membership.ts";
import { hostedApi } from "../rooms/host.ts";
import { roomMemory } from "../rooms/memory.ts";
import type { Room } from "../rooms/types.ts";
const make = () => create({ name: "Demo", person: "A", goal: "Launch" });
test("only the standalone credential can transfer ownership, and a linked seat is protected", () => {
  const { room, session } = make();
  const other = joinRoom(room, { person: "A", invite: room.invite, recovery: "1".repeat(64) });
  assert.throws(() => {
    consolidate(room, other.member, "bad");
  }, /Connect/);
  assert.throws(() => {
    consolidate(room, session.member, other.token);
  }, /standalone/);
  consolidate(room, other.member, session.token);
  assert.deepEqual(
    room.members.map((m) => m.id),
    [other.member],
  );
  assert.ok(room.events.every((e) => e.member === other.member));
  assert.throws(() => identify(room, session.token), /Connect/);
});
test("private chat is hidden, bound to the chosen CLI, claimed once and rate limited", async () => {
  const { room, session } = make(),
    m = identify(room, session.token);
  const ask = { action: "ask", agent: "claude", text: "Which colors?" };
  assert.throws(() => {
    chat(m, ask, true);
  }, /dashboard/);
  chat(m, ask, false, 100);
  assert.doesNotMatch(JSON.stringify(view(room)), /Which colors/);
  let calls = 0;
  const send = (body: object) => {
    chat(m, { ...body }, true, 110);
    return Promise.resolve();
  };
  const run = (a: string, now: number) =>
    answerChat(
      m.chat ?? [],
      a,
      send,
      (p) => {
        calls++;
        assert.match(p, /Which colors/);
        return Promise.resolve("Red and black");
      },
      "Design",
      now,
    );
  await run("codex", 110);
  await run("claude", 400000);
  assert.equal(calls, 0);
  await run("claude", 110);
  await run("claude", 111);
  assert.equal(calls, 1);
  assert.equal(m.chat?.[0]?.reply, "Red and black");
  assert.throws(() => send({ action: "claim", agent: "claude", id: m.chat?.[0]?.id }), /unavailable/);
  chat(m, ask, false, 130);
  chat(m, ask, false, 140);
  assert.throws(() => {
    chat(m, ask, false, 150);
  }, /limit/);
  await answerChat(m.chat ?? [], "claude", send, () => Promise.reject(Error("private stack")), "", 151);
  assert.match(m.chat[1]?.reply ?? "", /sign-in/);
});
test("unassigned prompt, edit and end form one card without duplicating orders", () => {
  const base = { type: "activity" as const, author: "A", agent: "Codex", member: "a", ts: "2026-01-01T00:00:00Z" };
  const cards = recentTurns([
    { ...base, id: "1", kind: "prompt", text: "Build UI" },
    { ...base, id: "2", kind: "edit", files: ["app.ts"] },
    { ...base, id: "3", kind: "done" },
    { ...base, id: "4", kind: "prompt", orderId: "o", text: "Assigned" },
  ]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0]?.ended, true);
  assert.deepEqual(cards[0].files, ["app.ts"]);
});
test("private file authentication precedes upload, retries preserve one object, memory holds metadata", async () => {
  const { room, session } = make();
  let state = room,
    puts = 0,
    saves = 0;
  const env = {
    SUPABASE_URL: "https://db.test",
    SUPABASE_KEY: "public",
    WARROOM_HOST_SECRET: "host",
    WARROOM_STORAGE_EMAIL: "test",
    WARROOM_STORAGE_PASSWORD: "test",
  };
  const transport: typeof fetch = (input, init) => {
    assert.equal(typeof input, "string");
    if (typeof input !== "string") throw Error("expected URL");
    const url = input;
    if (url.endsWith("project_get")) return Promise.resolve(Response.json([{ id: room.id, state, revision: 1 }]));
    if (url.endsWith("project_save")) {
      if (++saves === 1) return Promise.resolve(Response.json(false));
      state = (JSON.parse(typeof init?.body === "string" ? init.body : "") as { p_state: Room }).p_state;
      return Promise.resolve(Response.json(true));
    }
    if (url.includes("/auth/")) return Promise.resolve(Response.json({ access_token: "limited" }));
    if (init?.method === "POST") puts++;
    return Promise.resolve(new Response("demo"));
  };
  const send = (token: string, body?: object, id = "") =>
    hostedApi(
      new Request("https://app.test/api/rooms/" + room.id + "/file?id=" + id, {
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
      }),
      env,
      transport,
    );
  const data = { name: "style.md", data: "ZGVtbw==" };
  assert.equal((await send("bad", data)).status, 401);
  assert.equal((await send(session.token, { ...data, name: ".env" })).status, 400);
  assert.equal(puts, 0);
  assert.equal((await send(session.token, data)).status, 201);
  assert.equal(puts, 1);
  assert.ok(roomMemory(view(state)).some((n) => n.title === "style.md" && n.links.includes("goal")));
  assert.equal((await send(session.token, undefined, "other")).status, 404);
  assert.equal(await (await send(session.token, undefined, state.files?.[0]?.id)).text(), "demo");
  assert.doesNotMatch(JSON.stringify(state), /ZGVtbw==/);
});
