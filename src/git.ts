import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** The project the log belongs to: WARROOM_DIR, then Claude Code's project dir, then the git root of the cwd. */
export function repoRoot(cwd = process.cwd()): string {
  const explicit = process.env.WARROOM_DIR || process.env.CLAUDE_PROJECT_DIR;
  if (explicit) return explicit;
  return git(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
}

/** Who is writing: git config user.name in the project. */
export function author(root: string): string {
  return git(root, ["config", "user.name"]) || process.env.USER || "unknown";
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
