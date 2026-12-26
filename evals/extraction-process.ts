import { spawn } from "node:child_process";

type ProcessOptions = {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  input: string;
  timeoutMs: number;
};
export function extractionFailure(input: {
  command: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  elapsedMs: number;
  timeoutMs: number;
  timeoutTriggered: boolean;
  stdinError: boolean;
  spawnError?: string;
  stdoutBytes: number;
  stderrBytes: number;
}) {
  const command = input.command === "codex" || input.command === "claude" ? input.command : "agent";
  const signal = input.signal && /^SIG[A-Z0-9]+$/.test(input.signal) ? input.signal : "none";
  const spawnError = input.spawnError && /^[A-Z0-9_]{1,32}$/.test(input.spawnError) ? input.spawnError : "none";
  const timedOut = input.timeoutTriggered;
  return new Error(
    `${command} subprocess failed (exit=${String(input.code)}, signal=${signal}, elapsedMs=${Math.max(0, Math.floor(input.elapsedMs))}, timeoutTriggered=${String(timedOut)}, timeoutMs=${input.timeoutMs}, stdinError=${String(input.stdinError)}, spawnError=${spawnError}, stdoutBytes=${input.stdoutBytes}, stderrBytes=${input.stderrBytes})`,
  );
}
export async function runExtractionProcess(options: ProcessOptions): Promise<{ stdout: string; elapsedMs: number }> {
  const started = Date.now();
  return await new Promise((resolve, reject) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "",
      stdoutBytes = 0,
      stderrBytes = 0,
      stdinError = false,
      spawnError: string | undefined,
      timeoutTriggered = false;
    const timer = setTimeout(() => {
      timeoutTriggered = true;
      child.kill();
    }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      spawnError = error.code ?? "UNKNOWN";
    });
    child.stdin.on("error", () => {
      stdinError = true;
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      const elapsedMs = Date.now() - started;
      if (code !== 0 || signal !== null || spawnError !== undefined || stdinError) {
        reject(
          extractionFailure({
            command: options.command,
            code,
            signal,
            elapsedMs,
            timeoutMs: options.timeoutMs,
            timeoutTriggered,
            stdinError,
            spawnError,
            stdoutBytes,
            stderrBytes,
          }),
        );
        return;
      }
      resolve({ stdout, elapsedMs });
    });
    child.stdin.end(options.input);
  });
}
