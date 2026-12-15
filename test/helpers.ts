import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Tests never call the real API: the checks use a fake model or the no-key path.
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.WARROOM_DIR;
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.WARROOM_AGENT;

export const tmp = (name: string) => mkdtempSync(join(realpathSync.native(tmpdir()), `warroom-${name}-`));

process.env.WARROOM_CONNECTIONS = tmp("connections");

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A git repo with a teammate's name set, and no global config leaking in. */
export function repo(dir: string, name: string): string {
  git(dir, "config", "user.name", name);
  git(dir, "config", "user.email", `${name.toLowerCase()}@example.com`);
  return dir;
}
