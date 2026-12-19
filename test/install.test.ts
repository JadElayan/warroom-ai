import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.ts";

const bin = fileURLToPath(new URL("../scripts/warroom-ai.js", import.meta.url));
const run = (home: string, ...args: string[]) =>
  execFileSync("node", [bin, ...args], {
    cwd: home,
    encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: "", WARROOM_HOME: "" },
  });

test("codex install: copies the server, registers it in config.toml, installs the skill, and is idempotent", () => {
  const home = tmp("home");
  mkdirSync(join(home, ".codex"));
  const config = join(home, ".codex", "config.toml");
  writeFileSync(
    config,
    [
      'model = "gpt-5.5"',
      "",
      "[mcp_servers.warroom]",
      'command = "old"',
      "[mcp_servers.warroom.env]",
      'X = "1"',
      "",
      "[mcp_servers.other]",
      'command = "npx"',
      "",
    ].join("\r\n"),
  );

  const hooks = join(home, ".codex", "hooks.json");
  writeFileSync(hooks, JSON.stringify({ hooks: { Stop: [{ hooks: [{ command: "existing" }] }] } }));
  const out = run(home, "codex");
  assert.match(out, /installed for Codex/);
  const server = join(home, ".warroom", "dist", "server.js");
  assert.ok(existsSync(server));
  assert.ok(
    existsSync(join(home, ".warroom", "prompts", "conflict-check.md")),
    "the conflict prompt sits next to dist/",
  );
  assert.ok(existsSync(join(home, ".agents", "skills", "war-room", "SKILL.md")));

  const toml = readFileSync(config, "utf8");
  assert.match(toml, /^model = "gpt-5.5"/);
  assert.match(toml, /\[mcp_servers\.other\]\ncommand = "npx"/, "other servers are kept");
  assert.doesNotMatch(toml, /command = "old"|X = "1"/, "the hand-written warroom table is replaced");
  assert.ok(toml.includes(`args = [${JSON.stringify(server)}]`));
  assert.match(toml, /WARROOM_AGENT = "Codex"/);

  run(home, "codex");
  assert.equal(readFileSync(config, "utf8"), toml, "running it again changes nothing");

  assert.equal(readFileSync(hooks, "utf8").match(/UserPromptSubmit Codex/g)?.length, 1);
  assert.equal(readFileSync(hooks, "utf8").match(/PreToolUse Codex/g)?.length, 1);
  assert.ok(existsSync(join(home, ".warroom", "dist", "hook.js")));
  run(home, "codex", "--uninstall");
  assert.match(readFileSync(hooks, "utf8"), /existing/);
  assert.doesNotMatch(readFileSync(hooks, "utf8"), /hook\.js/);
  const after = readFileSync(config, "utf8");
  assert.doesNotMatch(after, /warroom/i);
  assert.match(after, /\[mcp_servers\.other\]/);
  assert.ok(!existsSync(join(home, ".agents", "skills", "war-room")));
});

test("codex install works with no Codex config yet", () => {
  const home = tmp("fresh-home");
  run(home, "codex");
  assert.match(readFileSync(join(home, ".codex", "config.toml"), "utf8"), /^# >>> War Room/);
});

test("agents-md adds one War Room section and updates it in place", () => {
  const dir = tmp("agents");
  writeFileSync(join(dir, "AGENTS.md"), "# Rules\n\nBe nice.\n");
  run(dir, "agents-md");
  run(dir, "agents-md");
  const text = readFileSync(join(dir, "AGENTS.md"), "utf8");
  assert.match(text, /^# Rules\n\nBe nice\.\n\n<!-- war-room:start -->/);
  assert.equal(text.split("<!-- war-room:start -->").length, 2);
});
