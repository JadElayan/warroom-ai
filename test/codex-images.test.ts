import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFileSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { codexImages } from "../src/codex-images.ts";
import { localDir, writeRoom, type Connection, type change } from "../src/connection.ts";
import { tmp } from "./helpers.ts";

const session = "01a290a3-17fb-7631-8947-ca4dd6055711",
  turn = "01a290a3-1833-7e51-8ed5-094cd404bc2e";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
function fixture() {
  const home = tmp("codex-session"),
    root = tmp("checkout");
  const dir = join(home, "sessions", "2026", "12", "19");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "rollout-2026-12-19T15-28-57-" + session + ".jsonl");
  const input = { session_id: session, turn_id: turn, cwd: root, transcript_path: path };
  const c: Connection = {
    origin: "https://example.invalid",
    room: "123456789abcdef0",
    member: "person",
    token: "token",
    code: "",
    joined: "session",
    cursor: 0,
    seen: 0,
    share: { attachments: true, codexImages: true, prompts: false, files: false, replies: false },
  };
  writeRoom(root, c);
  mkdirSync(localDir(root), { recursive: true });
  writeFileSync(path, "");
  const calls: unknown[] = [];
  const send: typeof change = (_c, action, data) => {
    calls.push({ action, data });
    return Promise.resolve({ id: session });
  };
  const run = (event: "UserPromptSubmit" | "PostToolUse" | "Stop", extra: object = {}) =>
    codexImages(root, c, { ...input, ...extra }, event, send, home);
  function add({
    role = "user",
    id = turn,
    kind = "user.image",
    by = "user",
    url = "data:image/png;base64," + png,
    thread = session,
    prompt = "Share the reference",
  } = {}) {
    const message = {
      type: "response_item",
      payload: {
        type: "message",
        role,
        content: [{ type: "input_image", image_url: url }],
        internal_chat_message_metadata_passthrough: {
          turn_id: id,
          content_item_kinds: [kind],
          content_item_metadata: [{ provenance: { type: by } }],
        },
      },
    };
    const submit = {
      type: "event_msg",
      payload: {
        type: "item_completed",
        thread_id: thread,
        turn_id: id,
        item: {
          type: "UserMessage",
          content: [
            { type: "local_image", path: "private-name.png" },
            { type: "text", text: prompt },
          ],
        },
      },
    };
    appendFileSync(path, JSON.stringify(message) + "\n" + JSON.stringify(submit) + "\n");
  }
  return { home, root, c, calls, add, run, path };
}

test("Codex only sends the new user image once, leaving private prompts and file names behind", async () => {
  const { c, root, calls, add, run } = fixture();
  add({ prompt: "old private message" });
  c.share.codexImages = false;
  await run("UserPromptSubmit");
  c.share.codexImages = true;
  await run("Stop");
  assert.equal(calls.length, 0);
  await run("UserPromptSubmit");
  assert.equal(await run("PostToolUse"), "");
  add({ prompt: "private text" });
  assert.match(await run("PostToolUse"), /Shared reference/);
  await run("Stop");
  assert.equal(calls.length, 1);
  assert.ok(JSON.stringify(calls).includes(png));
  assert.doesNotMatch(JSON.stringify(calls), /private|description|file_path/);
  assert.equal(readdirSync(localDir(root)).length, 0);
});

test("Codex stop handles current attachments with filtered descriptions even without tool calls", async () => {
  const { c, run, add, calls } = fixture();
  c.share.prompts = true;
  await run("UserPromptSubmit");
  add({ prompt: "About page. token=private-value" });
  assert.match(await run("Stop"), /Shared reference/);
  assert.match(JSON.stringify(calls), /About page/);
  assert.doesNotMatch(JSON.stringify(calls), /token|private-value/);
});

test("Codex never shares historical, generated, unverified, remote or oversized images", async () => {
  for (const data of [
    { role: "assistant" },
    { by: "harness" },
    { kind: "tool.image" },
    { id: session },
    { thread: turn },
    { url: "https://example.invalid/image" },
    { url: "file:///private.png" },
    { url: "data:image/png;base64,AAAA" },
    { url: "data:image/webp;base64," + png },
    { url: "data:image/png;base64," + "A".repeat(2796208) },
  ]) {
    const { run, add, calls } = fixture();
    add();
    await run("UserPromptSubmit");
    add(data);
    await run("Stop");
    assert.deepEqual(calls, []);
  }
});

test("Codex fails closed if context, checkout, file, opt-in or pairing changes mid-turn", async () => {
  for (const mode of [
    "missing",
    "no-marker",
    "other-turn",
    "wrong-file",
    "other-checkout",
    "changed-room",
    "share-off",
    "session-access-off",
    "corrupt",
  ]) {
    const { run, root, home, c, add, calls, path } = fixture();
    if (mode !== "no-marker") await run("UserPromptSubmit");
    if (mode === "changed-room") c.joined = "other";
    if (mode === "share-off") c.share.attachments = false;
    if (mode === "session-access-off") c.share.codexImages = false;
    if (mode === "corrupt") appendFileSync(path, '{"turn":"' + turn + '","type":"input_image",bad}\n');
    add();
    const other = join(root, "rollout-2026-12-19T15-28-57-" + session + ".jsonl");
    writeFileSync(other, "");
    await run(
      "Stop",
      mode === "missing"
        ? { transcript_path: null }
        : mode === "other-turn"
          ? { turn_id: session }
          : mode === "other-checkout"
            ? { cwd: home }
            : mode === "wrong-file"
              ? { transcript_path: other }
              : {},
    );
    assert.equal(calls.length, 0, mode);
  }
});
