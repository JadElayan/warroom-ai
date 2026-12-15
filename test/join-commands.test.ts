import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, joinCommands } from "../web/lib/joinCommands.ts";

test("join commands carry the code and the person's name", () => {
  assert.equal(joinCommands("claude", "K7Q2XM", "Sam Lee").join, "/warroom:join K7Q2XM Sam Lee");
  assert.equal(joinCommands("codex", "K7Q2XM", "Sam").join, "$war-room join K7Q2XM Sam");
  assert.equal(joinCommands("claude", "K7Q2XM", "   ").join, "/warroom:join K7Q2XM", "no name, no trailing space");
  assert.equal(joinCommands("claude", "K7Q2XM", "").install.length, 2);
  assert.match(joinCommands("codex", "K7Q2XM", "").install[0] ?? "", /npx -y github:JadElayan\/warroom-ai codex/);
});

test("names are one trimmed line of at most 60 characters", () => {
  assert.equal(cleanName("  Sam\n  Lee  "), "Sam Lee");
  assert.equal(cleanName("x".repeat(80)).length, 60);
});
