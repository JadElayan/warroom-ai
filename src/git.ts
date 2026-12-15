import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";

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
  [/opencode/i, "OpenCode"],
  [/grok/i, "Grok"],
  [/gemini/i, "Gemini"],
  [/copilot|vscode|visual studio code/i, "Copilot"],
];

/**
 * Which coding agent is writing: WARROOM_AGENT when set (the Claude plugin and the Codex installer set it),
 * else a name recognised in the MCP client's own name, else nothing.
 */
// Stdio clients on the 2025 protocol only send identity at initialize.
export function peerName(peer: { getClientVersion: () => { name: string } | undefined }) {
  return agentName(peer.getClientVersion()?.name);
}
function agentName(clientName?: string): string | undefined {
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
  if (email && email.includes("@")) return email.slice(0, email.indexOf("@"));
  try {
    const os = userInfo().username;
    if (os) return os;
  } catch {
    // Some sandboxes have no passwd entry.
  }
  return process.env.USERNAME || process.env.USER || "unknown";
}
