import { test } from "node:test";
import assert from "node:assert/strict";
import { demoRoom } from "../web/lib/demo.ts";
import { projectProgress } from "../rooms/project-summary.ts";
import { workflow } from "../rooms/workflow.ts";
import { hostedApi } from "../rooms/host.ts";
import { roomApi } from "../rooms/api.ts";
import { hash } from "../rooms/model.ts";
import type { Room, Store } from "../rooms/types.ts";
import { replay } from "../src/events.ts";

const now = Date.UTC(2026, 11, 18, 12);

test("demo and project list follow the same signup conflict through both handoffs", () => {
  const before = demoRoom(now);
  const held = workflow(before.board, now).find((s) => s.status === "On hold");
  assert.equal(held?.file, "app/signup/Signup.tsx");
  assert.equal(held.waitingOn?.owner, "sam");
  assert.equal(held.order.owner, "you");
  assert.equal(projectProgress(before.board, now).status, "1 order on hold");
  const next = demoRoom(now, 1);
  assert.equal(projectProgress(next.board, now).status, "2 steps left");
  assert.equal(workflow(next.board, now).find((s) => s.order.owner === "you")?.status, "Working now");
  assert.equal(workflow(next.board, now).find((s) => s.order.owner === "leo")?.status, "Up next");
  const final = demoRoom(now, 2);
  assert.equal(replay(final.events).tasks.get("layout")?.status, "done");
  assert.equal(workflow(final.board, now).at(-1)?.status, "Working now");
  assert.equal(projectProgress(final.board, now).status, "1 step left");
  assert.deepEqual(demoRoom(now), before);
});

test("project progress distinguishes offline members, empty rooms, and verified previews", () => {
  const { board } = demoRoom(now);
  const progress = projectProgress(board, now + 10 * 60000);
  assert.ok(progress.members.every((m) => !m.online));
  assert.ok(projectProgress(board, now).members.every((m) => m.online));
  const order = board.orders[0];
  assert.ok(order);
  board.orders = [order];
  assert.equal(projectProgress(board, now).status, "All steps complete");
  order.artifact = "https://preview.example";
  order.preview = { url: order.artifact, state: "Ready", pr: "https://example.org/pull/1", summary: "Done" };
  assert.equal(projectProgress(board, now).status, "Preview ready");
  board.orders = [];
  assert.equal(projectProgress(board, now).status, "No orders yet");
});

test("the dashboard summary authenticates members and excludes room history and credentials", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const { board } = demoRoom(now);
  const room: Room = {
    ...board,
    id: "a".repeat(16),
    invite: "private",
    members: board.members.map((m) => ({
      ...m,
      credential: hash(m === board.members[0] ? "abcd" : "ef"),
      agentKey: null,
    })),
  };
  const store: Store = {
    read: () => room,
    findRecovery: () => [],
    save: () => assert.fail(),
    remove: () => assert.fail(),
  };
  const request = (token: string) =>
    new Request("https://example.org/api/rooms/" + room.id + "/summary?progress=1", {
      headers: { Authorization: "Bearer " + token },
    });
  const allowed = await roomApi(request("abcd"), store);
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), {
    name: board.name,
    repo: board.repo,
    progress: {
      status: "1 order on hold",
      attention: true,
      last: now,
      members: board.members.map((m) => ({ name: m.name, online: true })),
    },
  });
  assert.equal((await roomApi(request("bad"), store)).status, 401);
  assert.equal(
    (
      await roomApi(request("abcd"), {
        ...store,
        read: () => {
          throw Object.assign(Error("Missing"), { status: 404 });
        },
      })
    ).status,
    404,
  );
});

test("parallel orders count as one remaining workflow step and blockers take priority", () => {
  const { board } = demoRoom(now);
  board.orders = board.orders.filter((o) => o.id !== "record");
  const layout = board.orders.find((o) => o.id === "layout");
  assert.ok(layout?.work);
  layout.work.files = ["app/styles.css"];
  assert.equal(projectProgress(board, now).status, "1 step left");
  board.feed = [
    {
      type: "blocker",
      id: "needs-config",
      author: "Maya",
      ts: new Date(now).toISOString(),
      text: "Missing configuration",
    },
  ];
  assert.equal(projectProgress(board, now).status, "1 open issue");
});
test("project status is unavailable on a storage failure", async () => {
  const request = new Request("https://example.org/api/rooms/aaaaaaaaaaaaaaaa/summary?progress=1");
  const res = await hostedApi(
    request,
    { SUPABASE_URL: "https://db.example.org", SUPABASE_KEY: "key", WARROOM_HOST_SECRET: "test" },
    () => Promise.reject(Error("offline")),
  );
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "Hosted room storage unavailable." });
});
