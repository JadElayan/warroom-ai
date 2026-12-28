// Finds the coding agents on this computer, signs them in and gives them the War Room plugin.
import { execFile, execFileSync, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import type { DesktopAccount, DesktopAgent } from "../rooms/bridge.ts";
import { executable, isolatedEnv } from "../src/adapters.ts";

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

const commands = {
  claude: { status: ["auth", "status"], login: ["auth", "login"], signedOut: /"loggedIn":\s*false/ },
  codex: { status: ["login", "status"], login: ["login"], signedOut: /not logged in/i },
};

async function account(agent: DesktopAgent): Promise<DesktopAccount> {
  let file: string;
  try {
    file = executable(agent);
  } catch {
    return { agent, status: "missing" };
  }
  const { status, signedOut } = commands[agent];
  // Same environment as the agent's turns. Both exit with an error when signed out, so read what they say.
  // Anything unclear counts as ready: a turn that fails explains itself, a wrong "sign in" would lock people out.
  const said = await run(file, status, { env: isolatedEnv(), timeout: 15000, windowsHide: true }).catch(
    (error: unknown) => error as { stdout?: string; stderr?: string },
  );
  return { agent, status: signedOut.test((said.stdout ?? "") + (said.stderr ?? "")) ? "signed-out" : "ready" };
}

export const accounts = () => Promise.all([account("claude"), account("codex")]);

let login: ChildProcess | undefined;
/** Both agents open their own sign-in page and finish through a local callback. War Room never sees the login. */
export async function signIn(agent: DesktopAgent) {
  // Asking again replaces a sign-in whose browser tab was closed.
  login?.kill();
  const attempt = run(executable(agent), commands[agent].login, {
    env: isolatedEnv(),
    timeout: 10 * 60000,
    windowsHide: true,
  });
  login = attempt.child;
  await attempt.catch(() => undefined);
  return accounts();
}

export function cancelSignIn() {
  login?.kill();
}

/**
 * Adds the plugin that checks edits against teammates' work. Safe to repeat: an older copy is
 * updated. Returns what the person still has to do, or undefined when nothing is left.
 */
export async function addPlugin(agent: DesktopAgent, installer: { command: string; script: string }) {
  const options = { timeout: 120000, windowsHide: true };
  try {
    if (agent === "claude") {
      const claude = executable("claude");
      await run(claude, ["plugin", "marketplace", "add", "JadElayan/warroom-ai"], options);
      await run(claude, ["plugin", "install", "warroom@warroom-ai"], options);
      // Install leaves an older copy as it is.
      await run(claude, ["plugin", "update", "warroom@warroom-ai"], options);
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
