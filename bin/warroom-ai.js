#!/usr/bin/env node
// War Room installer for agents other than Claude Code, run with:
//   npx -y github:JadElayan/warroom-ai codex
// It copies the server to ~/.warroom, registers it in Codex's config.toml and installs the
// war-room skill for Codex. Plain JavaScript with no dependencies, so npx runs it without a build.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")).version;

const home = homedir();
const installDir = process.env.WARROOM_HOME || join(home, ".warroom");
const codexHome = process.env.CODEX_HOME || join(home, ".codex");
const codexConfig = join(codexHome, "config.toml");
const skillDir = join(home, ".agents", "skills", "war-room");

const BEGIN = "# >>> War Room (managed by npx warroom-ai, re-run it to update)";
const END = "# <<< War Room";

/** Drop our earlier block, and any hand-written [mcp_servers.warroom] tables, from config.toml. */
export function stripWarroom(toml) {
  const lines = toml.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const t = line.trim();
    if (t === BEGIN) {
      skipping = true;
      continue;
    }
    if (skipping && t === END) {
      skipping = false;
      continue;
    }
    if (/^\[\s*mcp_servers\s*\.\s*"?warroom"?\s*(\.|\])/.test(t)) {
      skipping = "table";
      continue;
    }
    if (skipping === "table" && t.startsWith("[")) skipping = false;
    if (!skipping) out.push(line);
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

export function warroomBlock(serverPath) {
  return [
    BEGIN,
    "[mcp_servers.warroom]",
    'command = "node"',
    `args = [${JSON.stringify(serverPath)}]`,
    'env = { WARROOM_AGENT = "Codex" }',
    "startup_timeout_sec = 20",
    END,
  ].join("\n");
}

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(pkgRoot, from), to);
}

function installCodex() {
  // 1. A stable copy of the server, so it keeps working after npx clears its cache.
  copy("dist/server.js", join(installDir, "dist", "server.js"));
  copy("prompts/conflict-check.md", join(installDir, "prompts", "conflict-check.md"));
  writeFileSync(
    join(installDir, "package.json"),
    JSON.stringify({ name: "warroom-installed", version, type: "module" }, null, 2) + "\n",
  );
  const serverPath = join(installDir, "dist", "server.js");

  // 2. Register it with Codex (CLI, IDE extension and app all read this file).
  mkdirSync(codexHome, { recursive: true });
  const current = existsSync(codexConfig) ? readFileSync(codexConfig, "utf8") : "";
  const kept = stripWarroom(current);
  writeFileSync(codexConfig, (kept ? kept + "\n\n" : "") + warroomBlock(serverPath) + "\n");

  // 3. The skill that tells Codex when to log and check decisions.
  copy("codex/skills/war-room/SKILL.md", join(skillDir, "SKILL.md"));

  console.log(`War Room ${version} is installed for Codex.

  Server:  ${serverPath}
  Config:  ${codexConfig}  ([mcp_servers.warroom])
  Skill:   ${join(skillDir, "SKILL.md")}

Next:
  1. Restart Codex (close and reopen the CLI, IDE extension or app).
  2. Open Codex in your project folder and type:  $war-room brief
     (or just tell it a decision, like "let's use Postgres": it logs it and checks for conflicts)

Decisions go to .warroom/log.jsonl in the repo, the same log Claude Code's War Room plugin uses,
so Claude and Codex on one repo share decisions and catch each other's conflicts.
Re-run this command to update. Remove with:  npx -y github:JadElayan/warroom-ai codex --uninstall`);
}

function uninstallCodex() {
  if (existsSync(codexConfig)) {
    const kept = stripWarroom(readFileSync(codexConfig, "utf8"));
    writeFileSync(codexConfig, kept ? kept + "\n" : "");
  }
  rmSync(skillDir, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
  console.log("War Room is removed from Codex. Your projects' .warroom/ logs are untouched.");
}

const AGENTS_BEGIN = "<!-- war-room:start -->";
const AGENTS_END = "<!-- war-room:end -->";

/** Add a short War Room section to AGENTS.md in the current folder, for every teammate's Codex. */
function agentsMd() {
  const path = join(process.cwd(), "AGENTS.md");
  const section = readFileSync(join(pkgRoot, "codex", "AGENTS-section.md"), "utf8").trim();
  const block = `${AGENTS_BEGIN}\n${section}\n${AGENTS_END}`;
  const current = existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n/g, "\n") : "";
  const start = current.indexOf(AGENTS_BEGIN);
  const end = current.indexOf(AGENTS_END);
  const next =
    start >= 0 && end > start
      ? current.slice(0, start) + block + current.slice(end + AGENTS_END.length)
      : (current.trimEnd() ? current.trimEnd() + "\n\n" : "") + block + "\n";
  writeFileSync(path, next);
  console.log(`Added the War Room section to ${path}. Commit it so teammates' agents follow it too.`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "codex" && rest.includes("--uninstall")) uninstallCodex();
else if (cmd === "codex") installCodex();
else if (cmd === "agents-md") agentsMd();
else if (cmd === "serve") await import("../dist/server.js");
else if (cmd === "rooms") (await import("../rooms/server.js")).launch();
else if (cmd === "dashboard") await (await import("../dashboard/server.js")).runCli(rest);
else if (cmd === "relay") await (await import("../relay/server.js")).runCli(rest);
else {
  console.log(`War Room ${version}: a shared team brain for AI coding agents.

Usage:
  warroom-ai rooms                                      Start the project web app on port 7421
  npx -y github:JadElayan/warroom-ai codex              Install (or update) War Room for OpenAI Codex
  npx -y github:JadElayan/warroom-ai codex --uninstall  Remove it from Codex
  npx -y github:JadElayan/warroom-ai agents-md          Add War Room rules to this repo's AGENTS.md
  npx -y github:JadElayan/warroom-ai serve              Run the MCP server on stdio (for any MCP client)
  npx -y github:JadElayan/warroom-ai dashboard          Open the live War Room dashboard for this repo
                                                         (--demo for a simulated team, --room CODE to watch a live room,
                                                          --port N, --no-open, --no-fetch)
  npx -y github:JadElayan/warroom-ai relay              Run your own live-room relay (no cloud account needed;
                                                         --port N, --memory, --file path)

Claude Code users install the plugin instead:
  /plugin marketplace add JadElayan/warroom-ai
  /plugin install warroom@warroom-ai`);
  if (cmd && cmd !== "help" && cmd !== "--help" && cmd !== "-h") process.exitCode = 1;
}
