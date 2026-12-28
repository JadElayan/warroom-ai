import { runExtractionProcess } from "./extraction-process.ts";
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
    const result = await runExtractionProcess({
      command,
      args: cliArgs,
      cwd,
      env,
      input: useCodex ? system + "\n" + prompt : prompt,
      timeoutMs: 90000,
    });
    if (useCodex) {
      let text: string;
      try {
        text = readFileSync(outputFile, "utf8");
      } catch {
        throw Error("Agent output file unavailable");
      }
      let raw: unknown = text;
      try {
        raw = JSON.parse(text) as unknown;
      } catch {
        /* Preserve malformed output for schema scoring. */
      }
      const events: unknown[] = result.stdout.split("\n").flatMap((line) => {
        try {
          return [JSON.parse(line) as unknown];
        } catch {
          return [];
        }
      });
      const event = events.find(
        (entry) => typeof entry === "object" && entry !== null && "type" in entry && entry.type === "turn.completed",
      );
      const usage = event && typeof event === "object" && "usage" in event ? event.usage : null;
      return { raw, usage, elapsedMs: Date.now() - started };
    }
    try {
      const output = JSON.parse(result.stdout) as { structured_output?: unknown };
      return { raw: output.structured_output, usage: null, elapsedMs: Date.now() - started };
    } catch {
      throw Error("Agent returned unreadable structured output");
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
