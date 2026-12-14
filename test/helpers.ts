import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Tests never call the real API or the hosted Supabase project.
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.WARROOM_DIR;
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.WARROOM_AGENT;
delete process.env.WARROOM_SUPABASE_URL;
delete process.env.WARROOM_SUPABASE_KEY;

export const tmp = (name: string) => mkdtempSync(join(tmpdir(), `warroom-${name}-`));

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A fresh git repo with a teammate's name set, and no global config leaking in. */
export function teammate(name: string): string {
  const dir = tmp(name.toLowerCase());
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", name);
  git(dir, "config", "user.email", `${name.toLowerCase()}@example.com`);
  return dir;
}

/** A teammate already in an (offline) room: enough for tools that only write locally. */
export function offlineMember(name: string): string {
  const dir = teammate(name);
  mkdirSync(join(dir, ".warroom"), { recursive: true });
  writeFileSync(
    join(dir, ".warroom", "room.json"),
    JSON.stringify({ code: "TESTAA", name: "Test", member: "m-local", token: "t", cursor: 0, seen: 0 }),
  );
  return dir;
}
