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
 * The project folder: WARROOM_DIR, then Claude Code's project dir, then the git root of the cwd
 * (Codex and most other agents start the server in the project folder), then the cwd itself.
 */
export function repoRoot(cwd = process.cwd()): string {
  const explicit = process.env.WARROOM_DIR || process.env.CLAUDE_PROJECT_DIR;
  if (explicit) return explicit;
  return git(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
}

/** The commit at HEAD: short hash, subject, changed files and when it was made. */
export function lastCommit(root: string): { sha: string; subject: string; files: string[]; at: number } | null {
  const out = git(root, ["log", "-1", "--format=%h%x1f%s%x1f%ct", "--name-only"]);
  const [head, ...files] = (out ?? "").split("\n");
  const [sha, subject, time] = (head ?? "").split("\x1f");
  if (!sha || subject === undefined || !time) return null;
  return { sha, subject, files: files.filter(Boolean), at: Number(time) * 1000 };
}

/** Which coding agent is writing (Claude, Codex...): WARROOM_AGENT, set by each agent's install. */
export const agentName = () => process.env.WARROOM_AGENT?.trim() || undefined;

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
