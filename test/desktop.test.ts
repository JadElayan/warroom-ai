import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, linkSync } from "node:fs";
import { join } from "node:path";
import { tmp, teammate, hookOutput, runHook } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { board, change, request } from "../src/connection.ts";
import { connect } from "../src/room.ts";
import { act, create, identify, view, pair } from "../rooms/model.ts";
import { activeDesktop, chat } from "../rooms/chat.ts";
import { answerChat } from "../src/chat.ts";
import { reviewEdit } from "../src/desktop-edit.ts";
import { importsFor, sourcePath } from "../src/discovery.ts";
import { saveDelay } from "../src/desktop-watch.ts";
import { latestSession, validThread } from "../src/session-choice.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Desktop } from "../rooms/types.ts";

const id = "a".repeat(32);
const pulse = { action: "desktop", desktop: id, resume: true, agent: "codex" };
const ask = { action: "ask", mode: "continue", desktop: id, agent: "codex", text: "Follow up privately." };
test("only a live paired desktop can accept continuing its locally chosen conversation", async () => {
  const { room, session } = create({ person: "Alex" });
  const member = identify(room, session.token);
  const submit = (body: object, paired = false, now = 100) => {
    chat(member, { ...body }, paired, now);
  };
  assert.throws(() => {
    submit(pulse);
  }, /paired/);
  assert.throws(() => {
    submit(ask);
  }, /Reconnect/);
  submit({ ...pulse, resume: false }, true);
  assert.throws(() => {
    submit(ask);
  }, /Select/);
  submit(pulse, true);
  assert.throws(() => {
    submit({ ...ask, mode: "execute" });
  }, /valid action/);
  assert.throws(() => {
    submit({ ...ask, agent: "claude" });
  }, /Reconnect/);
  assert.throws(() => {
    submit({ ...ask, desktop: "other" });
  }, /Reconnect/);
  assert.throws(() => {
    submit(ask, false, 150101);
  }, /Reconnect/);
  submit(ask);
  assert.doesNotMatch(JSON.stringify(view(room)), /desktop|Follow up privately/);
  let calls = 0;
  const run = (device?: string) =>
    answerChat(
      member.chat ?? [],
      "codex",
      (body) => {
        submit(body, true, 110);
        return Promise.resolve();
      },
      () => Promise.reject(Error("Wrong listener")),
      "",
      110,
      device
        ? {
            id: device,
            verify: () => {},
            run: (turn) => {
              calls++;
              return Promise.resolve("Checked " + turn.text);
            },
          }
        : undefined,
    );
  await run();
  await run("other");
  assert.equal(member.chat?.[0]?.started, undefined);
  await run(id);
  await run(id);
  assert.equal(calls, 1);
  assert.equal(member.chat?.[0]?.reply, "Checked Follow up privately.");
  submit({ ...ask, mode: "edit" });
  const turn = member.chat[1];
  assert.ok(turn);
  submit({ ...pulse, desktop: "b".repeat(32), replace: true }, true);
  assert.throws(() => {
    submit({ action: "claim", agent: "codex", desktop: id, id: turn.id }, true);
  }, /different desktop/);
  pair(member);
  assert.equal(activeDesktop(member, 105), undefined);
});
test("desktop status and requests never appear for a second teammate", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const browser = await connect(teammate("Jad"), { goal: "Ship" }, "Codex", relay.url);
  const guest = await connect(teammate("Sam"), { invite: browser.code }, "Claude", relay.url);
  const { code } = await request<{ code: string }>(relay.url, "/" + browser.room + "/link", {}, browser);
  const dir = teammate("Desktop");
  const paired = await connect(
    dir,
    { invite: relay.url + "/#room=" + browser.room + "&pair=" + code },
    "Codex",
    relay.url,
  );
  await change(paired, "chat", pulse);
  await change(browser, "chat", ask);
  const status = (c: typeof browser) =>
    request<{ desktop?: Desktop; turns: unknown[] }>(relay.url, "/" + browser.room + "/chat?status=1", undefined, c);
  assert.equal((await status(browser)).desktop?.id, id);
  assert.deepEqual(await status(guest), { turns: [] });
  assert.doesNotMatch(JSON.stringify(await board(guest)), /Follow up privately|desktop"/);
  const session = "01234567-0123-0123-0123-012345678901";
  await runHook(dir, "SessionStart", { session_id: session }, "Codex");
  assert.equal(latestSession(dir, "codex"), session);
  assert.equal(latestSession(dir, "claude"), "");
  assert.equal(validThread("--last"), false);
  await change(paired, "chat", { ...pulse, offline: true });
  assert.equal((await status(browser)).desktop, undefined);
});
function fixture() {
  const dir = tmp("edit"),
    path = join(dir, "Card.tsx");
  writeFileSync(path, "const color = 'red';\r\n");
  const review: Parameters<typeof reviewEdit>[2] = {
    choose: () => Promise.resolve(path),
    propose: () => Promise.resolve(JSON.stringify({ find: "'red'", replace: "'blue'" })),
    approve: () => Promise.resolve(true),
    verify: () => {},
    check: () => Promise.resolve(true),
    changed: () => Promise.resolve(),
  };
  return { dir, path, review };
}
test("approval gates one exact replacement and the room can still stop it", async () => {
  const { dir, path, review } = fixture();
  await reviewEdit(dir, "Blue", { ...review, approve: () => Promise.resolve(false) });
  await reviewEdit(dir, "Blue", { ...review, check: () => Promise.resolve(false) });
  await assert.rejects(
    reviewEdit(dir, "Blue", { ...review, check: () => Promise.reject(Error("offline")) }),
    /offline/,
  );
  await assert.rejects(reviewEdit(dir, "Blue", { ...review, propose: () => Promise.resolve('{"execute":"no"}') }));
  assert.equal(readFileSync(path, "utf8"), "const color = 'red';\r\n");
  const answer = await reviewEdit(dir, "Blue", review);
  assert.match(answer, /Applied/);
  assert.equal(readFileSync(path, "utf8"), "const color = 'blue';\r\n");
});
test("outside files, linked files, sensitive source and stale proposals fail closed", async () => {
  const { dir, path, review } = fixture();
  let calls = 0;
  const rejected = (choice: string) =>
    reviewEdit(dir, "Blue", {
      ...review,
      choose: () => Promise.resolve(choice),
      propose: () => {
        calls++;
        return Promise.resolve("");
      },
    });
  await assert.rejects(rejected(fixture().path));
  const token = join(dir, "auth.ts");
  writeFileSync(token, 'const password = "example";');
  await assert.rejects(rejected(token));
  const alias = join(dir, "alias.ts");
  linkSync(token, alias);
  await assert.rejects(rejected(alias));
  assert.equal(calls, 0);
  const result = await reviewEdit(dir, "Blue", {
    ...review,
    approve: () => {
      writeFileSync(path, "teammate changed");
      return Promise.resolve(true);
    },
  });
  assert.match(result, /changed/);
  assert.equal(readFileSync(path, "utf8"), "teammate changed");
});
test("desktop discovery follows local re-exports, ignores hidden files and terminates on cycles", () => {
  const root = tmp("imports");
  writeFileSync(join(root, "index.ts"), 'export * from "./lib";');
  writeFileSync(join(root, "lib.ts"), 'export * from "./types";');
  writeFileSync(join(root, "types.ts"), 'export * from "./index";');
  writeFileSync(join(root, ".local.ts"), "private");
  assert.equal(sourcePath(root, ".local.ts"), "");
  assert.equal(sourcePath(root, "index.ts"), "index.ts");
  assert.deepEqual(importsFor(root, ["index.ts"]), ["lib.ts", "types.ts"]);
});
test("relative imports use existing reservations without requiring an intent report", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const a = teammate("Provider"),
    b = teammate("Consumer");
  const options = { share_steps: true };
  const first = await connect(a, { goal: "Ship", ...options }, "Claude", relay.url);
  await connect(b, { invite: first.code, ...options }, "Codex", relay.url);
  writeFileSync(join(b, "client.ts"), 'import { get } from "./api";\n// import x from "./private";\n');
  writeFileSync(join(b, "api.ts"), "export const get = 1;");
  writeFileSync(join(b, "private.ts"), "");
  assert.deepEqual(importsFor(b, ["client.ts"]), ["api.ts"]);
  await runHook(a, "PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(a, "api.ts") } }, "Claude");
  const patch = {
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: client.ts\n*** End Patch" },
  };
  const result = await hookOutput(b, "PreToolUse", patch, "Codex");
  assert.equal(result.permissionDecision, undefined, "a detected import never blocks the edit");
  assert.match(result.additionalContext ?? "", /Imports api\.ts\. .*still in progress and this file may change/);
  const state = await board(first);
  assert.doesNotMatch(JSON.stringify(state), /export const get/);
  assert.deepEqual(state.orders[1]?.intent?.needs, ["import:api.ts"]);
});
test("inferred imports respect explicit order and expire with reservations", () => {
  const { room, session } = create({ person: "Jad" });
  const m = identify(room, session.token);
  act(room, m, { action: "add", title: "Build UI", acceptance: "Test" });
  const [one] = room.orders;
  assert.ok(one);
  const two = { ...one, id: "2", owner: "b", after: one.id };
  one.owner = m.id;
  room.orders.push(two);
  act(room, m, { action: "reserve", id: one.id, files: ["ui.ts"], imports: ["api.ts"] }, 10);
  two.intent = { files: ["api.ts"], until: 100, priority: {}, needs: [], provides: [], topics: [] };
  const graph = schedule(room.orders, 20);
  assert.ok(!graph.cycle);
  assert.deepEqual(graph.pending(one), []);
  assert.match(graph.warnings.get(one.id)?.join("") ?? "", /mutual/);
  two.after = "";
  const warned = schedule(room.orders, 20);
  assert.deepEqual(warned.pending(one), []);
  assert.match(warned.warnings.get(one.id)?.join("") ?? "", /Imports api\.ts/);
  assert.deepEqual(schedule(room.orders, 101).warnings.get(one.id), []);
});
test("saves are batched quickly, never wait past the cap and back off during an outage", () => {
  assert.equal(saveDelay(1, 0, 0), 200);
  assert.equal(saveDelay(40, 0, 0), 900);
  assert.equal(saveDelay(1, 0, 850), 50);
  assert.equal(saveDelay(1, 0, 5000), 0);
  assert.deepEqual(
    [1, 2, 3, 9].map((failures) => saveDelay(1, failures, 0)),
    [2500, 5000, 10000, 60000],
  );
});
