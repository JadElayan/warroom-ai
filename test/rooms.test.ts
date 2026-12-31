import assert from "node:assert/strict";
import { test } from "node:test";
import { tmp } from "./helpers.ts";

import { roomServer } from "./host.ts";

test("two members join, an agent hands off a preview, and the waiting order unlocks", async (t) => {
  const dir = tmp("rooms");
  const server = roomServer(dir);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + String((server.address() as import("node:net").AddressInfo).port) + "/api/rooms";
  async function request(path: string, body?: unknown, token?: string, expected = 200) {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Authorization: "Bearer " + (token || ""),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = (await res.json()) as import("./host.ts").TestResult;
    assert.equal(res.status, expected, JSON.stringify(result));
    return result;
  }
  const ana = await request("", { person: "Ana", name: "Demo", goal: "Ship signup" }, undefined, 201);
  const path = "/" + ana.room;
  const overview = await request(path, undefined, ana.token);
  await request(path, undefined, undefined, 401);
  await request(path + "/join", { person: "Ben", invite: "bad" }, undefined, 403);
  const ben = await request(path + "/join", { person: "Ben", invite: overview.invite });
  const add = async (title: string, after = "") =>
    request(path + "/act", { action: "add", title, after, acceptance: "Can be opened" }, ana.token);
  await add("Build UI");
  const [ui] = (await request(path, undefined, ana.token)).orders;
  assert.ok(ui);
  await add("Record video", ui.id);
  const video = (await request(path, undefined, ben.token)).orders[1]!;
  const act = (action: string, id: string, token: string, expected = 200) =>
    request(path + "/act", { action, id, message: "Ready" }, token, expected);
  await act("claim", ui.id, ana.token);
  await act("claim", video.id, ben.token);
  await act("claim", ui.id, ben.token, 409);
  await act("finish", video.id, ben.token, 409);
  const agent = (await request(path + "/pair", {}, ana.token)).token;
  const rpc = (method: string, params: object) =>
    request(path + "/mcp", { jsonrpc: "2.0", id: 1, method, params }, agent);
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  assert.ok(init.result.serverInfo);
  const listed = await rpc("tools/list", {});
  assert.match(JSON.stringify(listed.result), /room_resolution/);
  assert.match(JSON.stringify(listed.result), /multiHopAdvisories/);
  assert.match(JSON.stringify(listed.result), /typeValueLinks/);
  await request(
    path + "/act",
    {
      action: "intent",
      id: video.id,
      contracts: [
        {
          method: "GET",
          route: "/signup",
          service: "app",
          role: "provider",
          impact: "breaking",
          fields: ["name"],
          evidenceFile: "src/api.ts",
        },
      ],
    },
    ben.token,
  );
  const planned = await rpc("tools/call", {
    name: "room_update",
    arguments: {
      action: "intent",
      id: ui.id,
      topics: ["signup"],
      contracts: [
        {
          method: "GET",
          route: "/signup",
          service: "app",
          role: "consumer",
          impact: "unknown",
          fields: ["name"],
          evidenceFile: "src/ui.ts",
        },
      ],
    },
  });
  assert.match(planned.result.content[0]!.text, /"resolutionRecommendations":\[\{/);
  assert.match(planned.result.content[0]!.text, /"kind":"coordinate-updates"/);
  assert.match(planned.result.content[0]!.text, /"resolutionRecommendationSourcesTruncated":false/);
  const finish = await rpc("tools/call", {
    name: "room_update",
    arguments: { action: "finish", id: ui.id, message: "Signup ready", artifact: "https://example.com/ui" },
  });
  assert.ok(!finish.result.isError, JSON.stringify(finish));
  const brief = await rpc("tools/call", { name: "room_brief", arguments: {} });
  assert.match(brief.result.content[0]!.text, /Ready to start · Record video/);
  const latest = await request(path, undefined, ben.token);
  assert.equal(latest.events.at(-1)!.artifact, "https://example.com/ui");
  assert.ok(latest.members[0]!.synced);
  assert.ok(!JSON.stringify(latest).includes(agent));
  await act("finish", video.id, ben.token);
  const edited = {
    name: "Rehearsal",
    goal: "Record demo",
    repo: "https://example.com/repo",
    deadline: "2026-12-13T05:00:00Z",
  };
  assert.equal((await request(path + "/summary", undefined, ben.token)).canManage, false);
  await request(path + "/edit", edited, ben.token, 403);
  await request(path + "/edit", { ...edited, repo: "invalid" }, ana.token, 400);
  await request(path + "/edit", edited, ana.token);
  const updated = await request(path + "/summary", undefined, ana.token);
  assert.deepEqual(updated, { ...edited, canManage: true });
  await request(path + "/delete", { confirmName: edited.name }, ben.token, 403);
  await request(path + "/delete", { confirmName: "Demo" }, ana.token, 409);
  await request(path + "/delete", { confirmName: edited.name }, ana.token);
  await request(path, undefined, ben.token, 404);
  await request(path + "/join", { person: "Ben", invite: overview.invite }, undefined, 404);
});

test("a preview only unlocks a handoff after the PR head deploys successfully", async () => {
  const { resolvePreview, checkPreview } = await import("../rooms/previews.ts");

  const { store } = await import("../rooms/local.ts");
  const { create, act } = await import("../rooms/model.ts");
  const db = store(tmp("preview"));
  const { room } = create({ name: "Demo", goal: "Ship signup", person: "Ana", template: "demo" });
  const [ui] = room.orders;
  assert.ok(ui);
  const pr = "https://github.com/sample/team/pull/42";
  act(room, room.members[0]!, { action: "claim", id: ui.id });
  act(room, room.members[0]!, { action: "finish", id: ui.id, pr, message: "Signup checked" });
  assert.throws(() => {
    act(room, room.members[0]!, {
      action: "finish",
      id: ui.id,
      artifact: "https://example.com",
      message: "Skip preview",
    });
  }, /Wait for the submitted/);
  const sha = "b".repeat(40);
  const url = "https://preview.example.com/";
  let success = false;
  function get(path: string) {
    if (path.endsWith("/pulls/42")) return Promise.resolve(Response.json({ head: { sha } }));
    if (path.includes("?sha="))
      return Promise.resolve(
        Response.json([
          { id: 3, sha: "a".repeat(40), environment: "Preview" },
          { id: 4, sha, environment: "Preview" },
        ]),
      );
    assert.ok(path.includes("/4/statuses"));
    return Promise.resolve(Response.json([{ state: success ? "success" : "pending", environment_url: url }]));
  }
  const resolve = (link: string) => resolvePreview(link, get);
  await checkPreview(db, room, resolve);
  assert.equal(db.read(room.id).orders[0]!.done, false);
  success = true;
  const retry = db.read(room.id);
  retry.orders[0]!.preview!.checked = 0;
  await checkPreview(db, retry, resolve);
  const final = db.read(room.id);
  assert.equal(final.orders[0]!.artifact, url);
  assert.match(final.events.at(-1)!.message, /Ready to start · Record the demo/);
  assert.equal(final.events.at(-1)!.artifact, url);
});
