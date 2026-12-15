import assert from "node:assert/strict";
import { test } from "node:test";
import { advise } from "../src/coordinator.ts";
import { replay, type Stored } from "../src/events.ts";
import { resolvePreview, checkPreview } from "../rooms/previews.ts";
import { act, create, joinRoom } from "../rooms/model.ts";
import { plan } from "../rooms/coordinator.ts";
import { router } from "../src/delivery.ts";
import { responder } from "../src/adapters.ts";
import { store } from "../rooms/local.ts";
import { tmp } from "./helpers.ts";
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
    state: "Ready",
    sha: SHA,
    url: "https://app-git-x.vercel.app/",
  });
  assert.deepEqual(calls, ["/pulls/12", `/deployments?sha=${SHA}&per_page=20`, "/deployments/7/statuses?per_page=1"]);

  const none = (url: string) => Promise.resolve(ok(url.endsWith("/pulls/12") ? { head: { sha: SHA } } : []));
  assert.equal((await resolvePreview("https://github.com/acme/app/pull/12", none)).state, "Waiting for preview");
  await assert.rejects(resolvePreview("https://gitlab.com/a/b/-/merge_requests/1"), /Invalid GitHub PR/);
  await assert.rejects(
    resolvePreview("https://github.com/acme/app/pull/12", () => Promise.resolve(new Response("", { status: 404 }))),
    /GitHub returned 404/,
  );
});

function fixture() {
  const { room } = create({ name: "Launch", goal: "Ship", person: "Ana", template: "empty" });
  joinRoom(room, { person: "Ben", invite: room.invite });
  const [a, b] = room.members;
  assert.ok(a && b);
  return { room, a, b };
}
test("handoff finishes an order with its PR and preview after the assignee reports proof", async () => {
  const { room, a, b } = fixture(),
    db = store(tmp("preview"));
  act(room, a, { action: "add", title: "Signup page", acceptance: "a new user can sign up" });
  const signup = room.orders[0];
  assert.ok(signup);
  assert.throws(() => {
    act(room, a, { action: "add", title: "Welcome email", after: "t-nope", acceptance: "Sent" });
  }, /prerequisite/);
  act(room, b, { action: "claim", id: signup.id });
  const finish = { action: "finish", id: signup.id, message: "Verified signup" };
  assert.throws(() => {
    act(room, b, { ...finish, pr: "not a link" });
  }, /GitHub/);
  act(room, b, { ...finish, pr: "https://github.com/acme/app/pull/3" });
  assert.equal(signup.done, false);
  db.save(room);
  await checkPreview(db, room, () =>
    Promise.resolve({ state: "Ready", sha: SHA, url: "https://preview.example.com/" }),
  );
  const t = db.read(room.id).orders[0];
  assert.equal(t?.done, true);
  assert.equal(t.owner, b.id);
  assert.equal(t.acceptance, "a new user can sign up");
  assert.equal(t.preview?.pr, "https://github.com/acme/app/pull/3");
  assert.equal(t.artifact, "https://preview.example.com/");
  act(room, a, { action: "add", title: "Docs", acceptance: "README explains setup" });
  const id = room.orders[1]?.id;
  act(room, a, { action: "claim", id });
  act(room, a, { action: "finish", id, message: "Read it through; token=abc123secretvalue" });
  assert.match(room.orders[1]?.summary ?? "", /Read it through/);
  assert.doesNotMatch(JSON.stringify(room), /abc123secretvalue/);
});
test("coordinate with notify sends each requested suggestion to its recipient once", () => {
  const { room, a, b } = fixture();
  for (const title of ["Write the API", "Write the tests"])
    act(room, a, { action: "add", title, acceptance: "Tests pass" });
  const proposals = plan(room).split;
  assert.equal(proposals[0]?.order.title, "Write the API");
  for (const { owner, order } of proposals)
    if (owner.id !== a.id) {
      const request = {
        action: "message",
        kind: "proposal",
        to: owner.id,
        message: "Coordinator: Give " + order.title + " to " + owner.name,
        requestId: order.id,
      };
      act(room, a, request);
      act(room, a, request);
    }
  assert.equal(room.messages?.length, 1);
  assert.equal(room.messages[0]?.to, b.id);
  assert.match(room.messages[0].text, /Give Write the tests to Ben/);
});
test("the listener answers questions for an away teammate, read-only, within its limits", async () => {
  const { room, a, b } = fixture();
  act(room, a, { action: "message", to: b.id, kind: "question", message: "Which file defines the users table?" });
  const question = room.messages?.[0];
  assert.ok(question);
  const prompts: string[] = [];
  const reply = responder(
    (prompt) => {
      prompts.push(prompt);
      return Promise.resolve("src/db/schema.ts.");
    },
    (body) => {
      act(room, b, body);
      return Promise.resolve();
    },
  );
  const send = router([{ member: b.id, trusted: new Set([a.id]), wake: reply }], () => question.at);
  await send([question]);
  await send([question]);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0] ?? "", /users table/);
  const response = room.messages?.[1];
  assert.ok(response);
  assert.equal(response.parent, question.id);
  assert.equal(response.to, a.id);
  assert.equal(response.text, "src/db/schema.ts.");
  await reply(response);
  assert.equal(prompts.length, 1);
  let attempts = 0;
  const failed = router(
    [
      {
        member: b.id,
        trusted: new Set([a.id]),
        wake: () => {
          attempts++;
          return Promise.reject(Error("offline"));
        },
      },
    ],
    () => question.at,
  );
  const batch = Array.from({ length: 8 }, (_, i) => ({ ...question, id: String(i) }));
  await failed(batch);
  await failed(batch);
  assert.equal(attempts, 3);
});
