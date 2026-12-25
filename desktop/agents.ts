// Finds the coding agents on this computer and gives them the War Room plugin.
import { execFile, execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import type { DesktopAgent } from "../rooms/bridge.ts";
import { executable } from "../src/adapters.ts";

const run = promisify(execFile);

/** Apps opened from Finder or the Start menu miss the folders a terminal adds to PATH. */
export function searchPath(path = "", platform: NodeJS.Platform = process.platform, home = homedir()) {
  const extra =
    platform === "win32"
      ? [
          join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Programs", "OpenAI", "Codex", "bin"),
          join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "npm"),
        ]
      : ["/opt/homebrew/bin", "/usr/local/bin", join(home, ".npm-global", "bin")];
  return [...new Set([...path.split(delimiter), join(home, ".local", "bin"), ...extra])]
    .filter(Boolean)
    .join(delimiter);
}

/**
 * The PATH a Mac terminal has. Apps opened from Finder get only the system folders, so Claude Code, Codex
 * or Node installed through nvm and similar tools would be missed.
 */
export function terminalPath(shell = process.env.SHELL || "/bin/zsh") {
  try {
    const printed = execFileSync(shell, ["-ilc", "printf 'warroom<%s>' \"$(printenv PATH)\""], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return /warroom<([^>]*)>/.exec(printed)?.[1] ?? "";
  } catch {
    return "";
  }
}

export function installedAgents(): DesktopAgent[] {
  return (["claude", "codex"] as const).filter((agent) => {
    try {
      return Boolean(executable(agent));
    } catch {
      return false;
    }
  });
}

/**
 * Adds the plugin that checks edits against teammates' work. Safe to repeat: both installers update in
 * place. Returns what the person still has to do, or undefined when nothing is left.
 */
export async function addPlugin(agent: DesktopAgent, installer: { command: string; script: string }) {
  const options = { timeout: 120000, windowsHide: true };
  try {
    if (agent === "claude") {
      const claude = executable("claude");
      await run(claude, ["plugin", "marketplace", "add", "JadElayan/warroom-ai"], options);
      await run(claude, ["plugin", "install", "warroom@warroom-ai"], options);
      return undefined;
    }
    await run(installer.command, [installer.script, "codex"], {
      ...options,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    return "Restart Codex and approve War Room in /hooks to stop clashing edits.";
  } catch {
    return "Connected, but the War Room plugin was not added. Saved files are still checked for conflicts.";
  }
}
