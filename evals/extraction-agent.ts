import { spawn } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function callExtractionAgent({
  prompt,
  system,
  schema,
  useCodex,
  model,
}: {
  prompt: string;
  system: string;
  schema: string;
  useCodex: boolean;
  model: string;
}): Promise<{ raw: unknown; usage: unknown; elapsedMs: number }> {
  const started = Date.now();
  const cwd = mkdtempSync(join(tmpdir(), "warroom-extraction-"));
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      key.startsWith("WARROOM_") ||
      ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_PROJECT_DIR"].includes(key)
    )
      Reflect.deleteProperty(env, key);
  try {
    return await new Promise<{ raw: unknown; usage: unknown; elapsedMs: number }>((resolveCall, reject) => {
      const outputFile = join(cwd, "output.json");
      const command = useCodex ? "codex" : "claude";
      const cliArgs = useCodex
        ? [
            "-a",
            "never",
            "exec",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--ephemeral",
            "--ignore-user-config",
            "-m",
            model,
            "-c",
            'model_reasoning_effort="medium"',
            "--json",
            "-c",
            "mcp_servers={}",
            "-c",
            "features.shell_tool=false",
            "-c",
            'web_search="disabled"',
            "--output-last-message",
            outputFile,
            "-",
          ]
        : [
            "-p",
            "--tools",
            "",
            "--strict-mcp-config",
            "--no-session-persistence",
            "--permission-mode",
            "dontAsk",
            "--setting-sources",
            "",
            "--output-format",
            "json",
            "--json-schema",
            schema,
            "--system-prompt",
            system,
          ];
      const child = spawn(command, cliArgs, { cwd, env, stdio: ["pipe", "pipe", "pipe"], timeout: 90000 });
      let stdout = "",
        stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.once("error", reject);
      child.stdin.on("error", reject);
      child.once("close", (code) => {
        if (code !== 0) {
          let detail = stderr.slice(-500);
          try {
            const status = JSON.parse(stdout) as { result?: unknown };
            if (typeof status.result === "string") detail = status.result.slice(0, 250);
          } catch {
            /* CLI output was not JSON. */
          }
          reject(Error(`${command} exited ${String(code)}: ${detail}`));
          return;
        }
        try {
          if (useCodex) {
            const text = readFileSync(outputFile, "utf8");
            let raw: unknown = text;
            try {
              raw = JSON.parse(text) as unknown;
            } catch {
              /* Preserve malformed output for scoring. */
            }
            const events: unknown[] = stdout.split("\n").flatMap((line) => {
              try {
                return [JSON.parse(line) as unknown];
              } catch {
                return [];
              }
            });
            const event = events.find(
              (e) => typeof e === "object" && e !== null && "type" in e && e.type === "turn.completed",
            );
            const usage = event && typeof event === "object" && "usage" in event ? event.usage : null;
            resolveCall({ raw, usage, elapsedMs: Date.now() - started });
            return;
          }
          const result = JSON.parse(stdout) as { structured_output?: unknown };
          resolveCall({ raw: result.structured_output, usage: null, elapsedMs: Date.now() - started });
        } catch {
          reject(Error("Unreadable Claude response"));
        }
      });
      child.stdin.end(useCodex ? system + "\n" + prompt : prompt);
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
