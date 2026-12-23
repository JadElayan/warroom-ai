import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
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

export function teammate(name: string) {
  const dir = tmp(name.toLowerCase());
  git(dir, "init", "-b", "main");
  return repo(dir, name);
}

const hook = fileURLToPath(new URL("../dist/hook.js", import.meta.url));
export function runHook(root: string, event: string, input: object, agent = ""): Promise<string> {
  return hookOutput(root, event, input, agent).then((r) => r.additionalContext ?? "");
}
type HookOutput = {
  systemMessage?: string;
  additionalContext?: string;
  permissionDecision?: string;
  permissionDecisionReason?: string;
};
export function hookOutput(root: string, event: string, input: object, agent = ""): Promise<HookOutput> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [hook, event, agent], { env: { ...process.env, WARROOM_DIR: root } });
    let out = "";
    let err = "";
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString();
    });
    child.stderr.on("data", (c: Buffer) => {
      err += c.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`hook exited ${code}: ${err}`));
        return;
      }
      const { hookSpecificOutput, systemMessage } = JSON.parse(out.trim() || "{}") as {
        hookSpecificOutput?: HookOutput;
        systemMessage?: string;
      };
      resolve({ ...hookSpecificOutput, ...(systemMessage ? { systemMessage } : {}) });
    });
    child.stdin.end(JSON.stringify({ hook_event_name: event, cwd: root, ...input }));
  });
}
