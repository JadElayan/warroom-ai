import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { git, repo, tmp } from "./helpers.ts";

const server = fileURLToPath(new URL("../dist/server.js", import.meta.url));

/** Talk to the built server over stdio the way Cursor or Claude Code would. */
async function session(
  cwd: string,
  protocolVersion: string,
  calls: [string, object][],
  { client = "test", env = { WARROOM_DIR: cwd } as Record<string, string> } = {},
) {
  const child = spawn("node", [server], { cwd, env: { ...process.env, ...env } });
  const replies = new Map<number, any>();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (line.trim()) {
        const msg = JSON.parse(line);
        if (msg.id !== undefined) replies.set(msg.id, msg);
      }
    }
  });
  const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const wait = async (id: number) => {
    for (let i = 0; i < 200 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(replies.has(id), `reply ${id} arrived`);
    return replies.get(id);
  };

  send({
    id: 0,
    method: "initialize",
    params: { protocolVersion, capabilities: {}, clientInfo: { name: client, version: "1" } },
  });
  const init = await wait(0);
  send({ method: "notifications/initialized" });
  send({ id: 1, method: "tools/list", params: {} });
  const list = await wait(1);
  const results = [];
  for (const [i, [name, args]] of calls.entries()) {
    send({ id: 10 + i, method: "tools/call", params: { name, arguments: args } });
    results.push(await wait(10 + i));
  }
  child.kill();
  return { init, list, results };
}

test(
  "built server: tools, logging, and the no-key conflict check end to end",
  { skip: !existsSync(server) && "run npm run build first" },
  async () => {
    const dir = tmp("server");
    git(dir, "init", "-b", "main");
    repo(dir, "Ana");
    const first = await session(dir, "2025-06-18", [
      ["owner", { area: "ui", person: "Ana" }],
      ["decide", { text: "Make the signup button blue", area: "ui" }],
    ]);
    assert.ok(first.init.result, `initialize succeeded: ${JSON.stringify(first.init.error)}`);
    const names = first.list.result.tools.map((t: any) => t.name).sort();
    assert.deepEqual(names, [
      "blocked",
      "brief",
      "conflicts",
      "decide",
      "goal",
      "kickoff",
      "live",
      "live_create",
      "live_join",
      "live_leave",
      "order_progress",
      "owner",
      "record_check",
      "resolve",
      "room_brief",
      "room_connect",
      "room_update",
      "room_verify",
      "status",
      "unblock",
    ]);
    const firstDecision = first.results[1].result.content[0].text;
    assert.match(firstDecision, /No conflict/, "nothing earlier to compare with");
    const blueId = firstDecision.match(/Logged decision (d-[0-9a-f]+)/)![1];

    // Ben, with no API key: the server hands the check to his own agent.
    git(dir, "config", "user.name", "Ben");
    const second = await session(dir, "2025-06-18", [["decide", { text: "Make the signup button green", area: "ui" }]]);
    const packet = second.results[0].result.content[0].text;
    assert.match(packet, /CONFLICT CHECK NEEDED/);
    assert.match(
      packet,
      /You review decisions logged by a small software team/,
      "the prompt file was found next to dist/",
    );
    assert.match(packet, new RegExp(`<decision id="${blueId}" author="Ana"`));
    const greenId = packet.match(/Logged decision (d-[0-9a-f]+)/)![1];

    // The agent answers; the server records the conflict and lists it.
    const third = await session(dir, "2025-06-18", [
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
      ["conflicts", {}],
      ["brief", {}],
    ]);
    assert.match(third.results[0].result.content[0].text, /^CONFLICT c-/);
    assert.match(
      third.results[1].result.content[0].text,
      /A \(Ana\): Make the signup button blue\n  B \(Ben\): Make the signup button green/,
    );
    assert.match(
      third.results[2].result.content[0].text,
      /## Open questions\n- \[c-[0-9a-f]+\] Ana: "Make the signup button blue" vs Ben/,
    );
    assert.ok(existsSync(join(dir, ".warroom", "log.jsonl")));
  },
);

test(
  "built server under Codex: finds the repo from the cwd and records the agent",
  { skip: !existsSync(server) && "run npm run build first" },
  async () => {
    const dir = tmp("codex");
    git(dir, "init", "-b", "main");
    repo(dir, "Jad");
    const sub = join(dir, "src", "app");
    mkdirSync(sub, { recursive: true });
    // No WARROOM_DIR or CLAUDE_PROJECT_DIR: Codex starts the server in a folder inside the project.
    const codex = await session(sub, "2025-06-18", [["decide", { text: "Use Postgres", area: "backend" }]], {
      client: "codex-mcp-client",
      env: {},
    });
    assert.match(codex.results[0].result.content[0].text, /Logged decision d-[0-9a-f]+ by Jad \(Codex\)/);
    assert.ok(existsSync(join(dir, ".warroom", "log.jsonl")), "the log is at the git root, not in the subfolder");
    assert.ok(!existsSync(join(sub, ".warroom")));

    // WARROOM_AGENT (set by the Claude plugin and the Codex installer) wins over the client name.
    const claude = await session(dir, "2025-06-18", [["brief", {}]], {
      client: "something",
      env: { WARROOM_AGENT: "Claude" },
    });
    const event = JSON.parse(
      readFileSync(join(dir, ".warroom", "log.jsonl"), "utf8")
        .trim()
        .split("\n")[0] ?? "{}",
    );
    assert.equal(event.agent, "Codex");
    assert.match(claude.results[0].result.content[0].text, /Use Postgres \(Jad \(Codex\), backend/);
  },
);

test("a kickoff survives a retry and exposes verified progress to another session", async () => {
  const dir = tmp("workflow");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  const plan = {
    goal: "Ship signup",
    orders: [{ title: "Build signup", assignee: "Ana", acceptance: "Visitor can register" }],
  };
  const start = await session(dir, "2025-06-18", [
    ["kickoff", plan],
    ["kickoff", plan],
  ]);
  const message = start.results[0].result.content[0].text;
  assert.equal(start.results[1].result.content[0].text, message);
  const id = message.match(/w-[0-9a-f]+\/1/)![0];
  const finish = await session(dir, "2025-06-18", [
    ["order_progress", { id, status: "active" }],
    ["order_progress", { id, status: "done" }],
    ["order_progress", { id, status: "active" }],
    ["brief", {}],
  ]);
  assert.match(finish.results[2].result.content[0].text, /already done/);
  assert.match(finish.results[3].result.content[0].text, /done · Ana · Build signup — Done when: Visitor can register/);
});

test("Claude plugin connects a checkout, reads repository activity and delivers a room update", async (t) => {
  // @ts-ignore The packaged room host is JavaScript.
  const { roomServer } = await import("../rooms/server.js");
  const data = tmp("room-store"),
    dir = tmp("room-repo");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  const host = roomServer(data);
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  t.after(() => host.close());
  const env = {
    WARROOM_DIR: dir,
    WARROOM_DATA: data,
    WARROOM_CONNECTIONS: tmp("bindings"),
    WARROOM_ORIGIN: "http://127.0.0.1:" + host.address().port,
  };
  const result = await session(
    dir,
    "2025-06-18",
    [
      ["room_connect", { goal: "Demo", share_repository: true }],
      ["owner", { area: "UI", person: "Ana" }],
      ["decide", { text: "Use the existing War Room colors" }],
      ["room_update", { action: "note", message: "Preview ready" }],
      ["room_brief", {}],
    ],
    { client: "Claude Code", env },
  );
  const state = JSON.parse(result.results.at(-1).result.content[0].text);
  assert.equal(state.repository.owners[0].name, "Ana");
  assert.match(JSON.stringify(state.repository.events), /Use the existing War Room colors/);
  assert.equal(state.events.at(-1).message, "Preview ready");
});
