import assert from "node:assert/strict";
import { test } from "node:test";
import { tmp } from "./helpers.ts";
// @ts-ignore The room host also runs directly under Node.
import { roomServer } from "../rooms/server.js";

test("two members join, an agent hands off a preview, and the waiting order unlocks", async (t) => {
  const dir = tmp("rooms");
  const server = roomServer(dir);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/api/rooms";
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
    const result = await res.json();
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
  await add("Record video", ui.id);
  const video = (await request(path, undefined, ben.token)).orders[1];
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
  const finish = await rpc("tools/call", {
    name: "room_update",
    arguments: { action: "finish", id: ui.id, message: "Signup ready", artifact: "https://example.com/ui" },
  });
  assert.ok(!finish.result.isError, JSON.stringify(finish));
  const brief = await rpc("tools/call", { name: "room_brief", arguments: {} });
  assert.match(brief.result.content[0].text, /Ready to start · Record video/);
  const latest = await request(path, undefined, ben.token);
  assert.equal(latest.events.at(-1).artifact, "https://example.com/ui");
  assert.ok(latest.members[0].synced);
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
