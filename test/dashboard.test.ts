import { test } from "node:test";
import assert from "node:assert/strict";
import { create, act, view, joinRoom, editProject } from "../rooms/model.ts";
import { plan, advise } from "../rooms/coordinator.ts";
import { ingest } from "../rooms/updates.ts";
import { router, watch } from "../src/delivery.ts";
import { channelPacket } from "../src/native.ts";
import { responder } from "../src/adapters.ts";
import type { Message } from "../rooms/types.ts";

test("empty setup gets usable labels and no invented goal or order", () => {
  for (const fields of [
    {},
    { person: " ", name: " ", goal: "  ", group: " ", repo: " ", deadline: " ", template: "goal" },
  ]) {
    const { room } = create(fields);
    assert.equal(room.name, "Untitled project " + room.id.slice(0, 4).toUpperCase());
    assert.equal(room.members[0]?.name, "Guest 1");
    assert.equal(room.goal, "");
    assert.equal(room.orders.length, 0);
    assert.equal(advise(view(room), "goal"), "No goal set yet.");
    assert.match(advise(view(room), "next"), /^Start with one testable order\./);
  }
  assert.equal(create({ template: "demo" }).room.orders.length, 3);
});

test("unnamed teammates need a valid invite and get distinct names, including on rejoin", () => {
  const { room } = create({ person: " guest 2 " });
  assert.throws(() => joinRoom(room, {}), /invitation/);
  const invite = room.invite,
    recovery = "a".repeat(64);
  const first = joinRoom(room, { invite, recovery });
  joinRoom(room, { invite, person: " " });
  assert.equal(joinRoom(room, { invite, recovery }).member, first.member);
  assert.deepEqual(
    room.members.map((m) => m.name),
    ["guest 2", "Guest 1", "Guest 3"],
  );
});

test("project settings keep the title when blank and let the owner add or clear a goal", () => {
  const { room } = create({});
  const owner = room.members[0];
  assert.ok(owner);
  editProject(room, owner, { name: " Launch ", goal: " Finish signup ", deadline: "Friday" });
  assert.equal(room.goal, "Finish signup");
  editProject(room, owner, { name: " ", goal: " " });
  assert.equal(room.name, "Launch");
  assert.equal(room.goal, "");
  assert.equal(room.deadline, "Friday");
});

test("optional setup still rejects malformed or oversized values", () => {
  for (const fields of [
    { name: 123 },
    { person: [] },
    { goal: false },
    { person: "X".repeat(61) },
    { name: "X".repeat(81) },
    { goal: "X".repeat(601) },
  ])
    assert.throws(() => create(fields), /shorter/);
  assert.throws(() => create({ repo: "invalid" }), /web URL/);
});

const seed = () => {
  const { room } = create({ name: "Launch", goal: "Finish signup", person: "Ana", template: "demo" });
  const a = room.members[0]!;
  joinRoom(room, { person: "Ben", invite: room.invite });
  const b = room.members[1]!;
  return { room, a, b };
};
test("dashboard ranks unblockers, shares work and explains the recording dependency without writes", () => {
  const { room } = seed(),
    before = structuredClone(room);
  const board = view(room),
    { split, waiting } = plan(board);
  assert.deepEqual(
    split.map((t) => t.owner.name),
    ["Ana", "Ben"],
  );
  assert.equal(split[0]!.count, 1);
  assert.equal(waiting[0]!.title, "Record the demo");
  assert.match(advise(board, "What is blocked?"), /Finish “Build the demo flow” before starting “Record the demo”/);
  assert.deepEqual(room, before);
});
test("structured activity deduplicates delivery, ignores forged author and rejects malformed events", () => {
  const { room, a } = seed();
  const event = {
    id: "d-abcdef",
    type: "decision",
    author: "Ben",
    ts: new Date(0).toISOString(),
    source: "decide",
    text: "Use red",
    supersedes: [],
  };
  ingest(room, a, { events: [event, event] });
  assert.throws(() => {
    ingest(room, a, { events: [{ ...event, supersedes: null }] });
  });
  assert.equal(plan(view(room)).state.active.length, 1);
  assert.equal(plan(view(room)).state.active[0]!.author, "Ana");
});
test("rejects spoofed replies, duplicates, cross-recipient replies, deep chains and excessive sends", () => {
  const { room, a, b } = seed();
  const send = (i: number, parent?: string) => {
    act(room, i % 2 ? b : a, {
      action: "message",
      kind: parent ? "reply" : "question",
      to: i % 2 ? a.id : b.id,
      message: "Request " + String(i),
      parent,
    });
  };
  send(0);
  send(0);
  assert.equal(room.messages?.length, 1);
  assert.throws(() => {
    send(2, room.messages![0]!.id);
  }, /Invalid reply/);
  for (let i = 1; i < 4; i++) send(i, room.messages.at(-1)!.id);
  assert.throws(() => {
    send(4, room.messages!.at(-1)!.id);
  }, /limit/);
  for (let i = 4; i < 12; i += 2) send(i);
  assert.throws(() => {
    send(12);
  }, /rate limit/);
});
test("two native sessions route trusted messages once and leave routine activity at checkpoints", async () => {
  const { room, a, b } = seed(),
    calls: string[] = [],
    answers: object[] = [];
  const deliver = router([
    {
      member: a.id,
      trusted: new Set([b.id]),
      wake: (m) => Promise.resolve(calls.push(channelPacket(m).method)).then(() => undefined),
    },
    {
      member: b.id,
      trusted: new Set([a.id]),
      wake: responder(
        () => {
          calls.push("turn/start");
          return Promise.resolve("Wait for UI");
        },
        (body) => {
          answers.push(body);
          act(room, b, body);
          return Promise.resolve();
        },
      ),
    },
  ]);
  act(room, a, { action: "note", message: "Routine" });
  await deliver(room.messages ?? []);
  assert.deepEqual(calls, []);
  act(room, a, { action: "message", to: b.id, kind: "dependency", message: "Can we record?" });
  const m = room.messages![0]!;
  await deliver([{ ...m, id: "untrusted", from: "other" }, { ...m, id: "old", at: 0 }, m, m]);
  await deliver(room.messages!);
  assert.deepEqual(calls, ["turn/start", "notifications/claude/channel"]);
  assert.equal(answers.length, 1);
});
test("wake budget and permissions are independent for concurrent sessions", async () => {
  const delivered: string[] = [];
  const route = router(
    ["a", "b"].map((member) => ({
      member,
      trusted: new Set(["sender"]),
      wake: (m) => {
        delivered.push(m.id);
        return Promise.resolve();
      },
    })),
    () => 500,
  );
  const messages: Message[] = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    kind: "question",
    from: "sender",
    to: i % 2 ? "a" : "b",
    depth: 1,
    text: "Q",
    at: 400,
  }));
  await Promise.all([route(messages), route(messages)]);
  assert.equal(delivered.length, 6);
  assert.equal(new Set(delivered).size, 6);
});
test("socket subscription and reconnect reload authoritative state and catch up once", async (t) => {
  const { room, a, b } = seed();
  const calls: string[] = [];
  let reconnect!: () => void;
  const ready = Promise.withResolvers<true>(),
    done = Promise.withResolvers<true>();
  const dispatch = router([
    {
      member: b.id,
      trusted: new Set([a.id]),
      wake: (m) => {
        calls.push(m.id);
        done.resolve(true);
        return Promise.resolve();
      },
    },
  ]);
  const stop = watch(
    () => Promise.resolve({ ...view(room), realtime: { url: "wss://test", key: "public", topic: "test" } }),
    dispatch,
    (_, refresh) => {
      reconnect = refresh;
      ready.resolve(true);
      return () => {};
    },
  );
  t.after(stop);
  await ready.promise;
  act(room, a, { action: "message", to: b.id, kind: "question", message: "Ready?" });
  reconnect();
  reconnect();
  await done.promise;
  assert.deepEqual(calls, [room.messages![0]!.id]);
});

test("history import preserves attribution, is idempotent and requires the owner", () => {
  const { room, a, b } = seed();
  const body = {
    importHistory: true,
    events: [
      {
        id: "d-123456",
        type: "decision",
        source: "decide",
        author: "Original",
        ts: new Date(0).toISOString(),
        text: "Use SQLite",
        supersedes: [],
      },
    ],
  };
  assert.throws(() => {
    ingest(room, b, body);
  }, /Only the owner/);
  ingest(room, a, body);
  ingest(room, a, body);
  assert.equal(room.feed?.length, 1);
  assert.equal(room.feed[0]!.author, "Original");
});
test("resources reject plaintext secrets, credentials and token links", () => {
  const { room, a } = seed();
  for (const url of ["password", "https://me:pw@example.com", "https://example.com?token=secret"])
    assert.throws(() => {
      act(room, a, { action: "resource", kind: "Environment", url });
    });
  act(room, a, { action: "resource", kind: "Environment", url: "https://vault.example.com/project" });
  assert.equal(room.resources?.Environment, "https://vault.example.com/project");
});

test("only the room host can receive coordinator questions and only opt-in responders read context", async () => {
  const { room, a, b } = seed();
  const question = { action: "message", kind: "coordinate", message: "What can we do in parallel?" };
  assert.throws(() => {
    act(room, a, { ...question, to: b.id });
  }, /go to the host/);
  act(room, a, { ...question, to: a.id });
  const m = room.messages![0]!;
  const prompts: string[] = [];
  const model = (input: string) => {
    prompts.push(input);
    return Promise.resolve("Prepare the shot list.");
  };
  const post = (body: Record<string, unknown>) => {
    act(room, a, body);
    return Promise.resolve();
  };
  await responder(model, post)(m);
  assert.equal(prompts.length, 0);
  await responder(model, post, () => Promise.resolve(advise(view(room), "split")))(m);
  assert.match(prompts[0]!, /Build the demo flow/);
  assert.equal(room.messages?.at(-1)?.parent, m.id);
  assert.equal(room.orders[0]!.owner, null);
});

test("project groups are optional and remain scoped to the room", () => {
  const { room } = create({ name: "Lab", goal: "Test", person: "Teacher", group: "CS 101" });
  assert.equal(view(room).group, "CS 101");
  assert.throws(() => {
    create({ name: "Lab", goal: "Test", person: "Teacher", group: "x".repeat(81) });
  });
});
