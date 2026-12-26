import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { extractionFailure, runExtractionProcess } from "../evals/extraction-process.ts";

test("failure diagnostics classify signals conservatively without including subprocess content", () => {
  const error = extractionFailure({
    command: "codex",
    code: null,
    signal: "SIGTERM",
    elapsedMs: 90000,
    timeoutMs: 90000,
    timeoutTriggered: true,
    stdinError: false,
    stdoutBytes: 45,
    stderrBytes: 100,
  });
  assert.match(error.message, /signal=SIGTERM/);
  assert.match(error.message, /timeoutTriggered=true/);
  assert.equal(error.message.includes("secret-source"), false);
  assert.match(
    extractionFailure({
      command: "codex",
      code: null,
      signal: "SIGTERM",
      elapsedMs: 100,
      timeoutMs: 90000,
      timeoutTriggered: false,
      stdinError: false,
      stdoutBytes: 0,
      stderrBytes: 0,
    }).message,
    /timeoutTriggered=false/,
  );
});

test("subprocess exit status survives a closed stdin and raw output is never included in failures", async () => {
  await assert.rejects(
    runExtractionProcess({
      command: process.execPath,
      args: ["-e", "process.stderr.write('secret-source'); process.exit(7)"],
      cwd: tmpdir(),
      env: process.env,
      input: "x".repeat(1024 * 1024),
      timeoutMs: 90000,
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /exit=7/);
      assert.equal(error.message.includes("secret-source"), false);
      return true;
    },
  );
});

test("spawn errors identify the error code without exposing paths or source", async () => {
  await assert.rejects(
    runExtractionProcess({
      command: "/nonexistent/private-path-agent",
      args: [],
      cwd: tmpdir(),
      env: process.env,
      input: "secret-source",
      timeoutMs: 90000,
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /spawnError=ENOENT/);
      assert.equal(error.message.includes("private-path"), false);
      assert.equal(error.message.includes("secret-source"), false);
      return true;
    },
  );
});
