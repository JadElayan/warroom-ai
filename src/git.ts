import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/**
 * The project the log belongs to: WARROOM_DIR, then Claude Code's project dir, then the git root of the cwd
 * (Codex and most other agents start the server in the project folder), then the cwd itself.
 */
export function repoRoot(cwd = process.cwd()): string {
  const explicit = process.env.WARROOM_DIR || process.env.CLAUDE_PROJECT_DIR;
  if (explicit) return explicit;
  return git(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
}

const AGENTS: [RegExp, string][] = [
  [/codex/i, "Codex"],
  [/claude/i, "Claude"],
  [/cursor/i, "Cursor"],
  [/gemini/i, "Gemini"],
  [/copilot|vscode|visual studio code/i, "Copilot"],
];

/**
 * Which coding agent is writing: WARROOM_AGENT when set (the Claude plugin and the Codex installer set it),
 * else a name recognised in the MCP client's own name, else nothing.
 */
export function agentName(clientName?: string): string | undefined {
  const explicit = process.env.WARROOM_AGENT?.trim();
  if (explicit) return explicit;
  if (!clientName) return undefined;
  return AGENTS.find(([re]) => re.test(clientName))?.[1];
}

/**
 * Who is writing: git config user.name, then the name part of user.email,
 * then the OS account (USERNAME on Windows, USER elsewhere).
 */
export function author(root: string): string {
  const name = git(root, ["config", "user.name"]);
  if (name) return name;
  const email = git(root, ["config", "user.email"]);
  if (email && email.includes("@")) return email.split("@")[0] ?? email;
  try {
    const os = userInfo().username;
    if (os) return os;
  } catch {
    // Some sandboxes have no passwd entry.
  }
  return process.env.USERNAME || process.env.USER || "unknown";
}

const UNION_RULE = ".warroom/log.jsonl merge=union";

/** Make git keep both sides' lines when two teammates append to the log. */
export function ensureGitattributes(root: string): void {
  const path = join(root, ".gitattributes");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (current.split("\n").some((line) => line.trim() === UNION_RULE)) return;
  const prefix = current && !current.endsWith("\n") ? "\n" : "";
  appendFileSync(path, `${prefix}${UNION_RULE}\n`);
}
