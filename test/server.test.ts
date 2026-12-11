import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { git, repo, tmp } from "./helpers.ts";

const server = fileURLToPath(new URL("../dist/server.js", import.meta.url));

/** Talk to the built server over stdio the way Cursor or Claude Code would. */
async function session(cwd: string, protocolVersion: string, calls: [string, object][]) {
  const child = spawn("node", [server], { cwd, env: { ...process.env, WARROOM_DIR: cwd } });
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

  send({ id: 0, method: "initialize", params: { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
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

test("built server lists the M1 tools and writes to the log", { skip: !existsSync(server) && "run npm run build first" }, async () => {
  const dir = tmp("server");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  const { init, list, results } = await session(dir, "2025-06-18", [
    ["owner", { area: "ui", person: "Ana" }],
    ["decide", { text: "Make the signup button blue", area: "ui" }],
    ["brief", {}],
  ]);
  assert.ok(init.result, `initialize succeeded: ${JSON.stringify(init.error)}`);
  const names = list.result.tools.map((t: any) => t.name).sort();
  assert.deepEqual(names, ["blocked", "brief", "decide", "goal", "owner", "unblock"]);
  const brief = results[2].result.content[0].text;
  assert.match(brief, /ui: Ana/);
  assert.match(brief, /Make the signup button blue \(Ana, ui/);
  assert.ok(existsSync(join(dir, ".warroom", "log.jsonl")));
});
