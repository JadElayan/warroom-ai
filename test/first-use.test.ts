import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { act, create, joinRoom } from "../rooms/model.ts";
import { postSteps, promptSteps } from "../rooms/steps.ts";
import { checkEdit } from "../rooms/preflight.ts";
import { workflow } from "../rooms/workflow.ts";
import { connect } from "../src/room.ts";
import { board } from "../src/connection.ts";
import { startRelay } from "./host.ts";
import { teammate, hookOutput, runHook } from "./helpers.ts";

test("standalone agent cannot accidentally duplicate a browser name or inherit its permissions", () => {
  const { room } = create({ person: "Jad" });
  const member = { person: "Chinmay", invite: room.invite, recovery: "a".repeat(64) };
  assert.equal(joinRoom(room, member).member, joinRoom(room, member).member);
  assert.throws(() => joinRoom(room, { person: " chinMAY ", invite: room.invite }), /Connect agent/);
  assert.equal(room.members.length, 2);
});

test("a named handoff follows signup and requires proof before recording", () => {
  for (const prompt of [
    "I can handle the signup screen. Once the UI is ready, Chinmay can record the demo.",
    "Design the signup form then have Chinmay record the demo",
  ]) {
    const { room } = create({ person: "Jad" });
    const member = room.members[0];
    assert.ok(member);
    const other = joinRoom(room, { person: "Chinmay", invite: room.invite });
    postSteps(room, member, promptSteps(prompt), "prompt", [], prompt);
    const [first, second] = room.orders;
    assert.ok(first && second);
    assert.equal(second.owner, other.member);
    assert.equal(second.after, first.id);
    act(room, member, { action: "finish", id: first.id, message: "No preview yet" });
    assert.equal(workflow(room).find((w) => w.order === second)?.status, "On hold");
    assert.equal(room.messages?.length ?? 0, 0);
    act(room, member, { action: "finish", id: first.id, message: "Checked", artifact: "https://demo.example.org/" });
    assert.equal(workflow(room).find((w) => w.order === second)?.status, "Working now");
    assert.match(room.messages?.[0]?.text ?? "", /demo.example.org/);
  }
});

test("parallel goals and scripts run independently and a manual text update cannot release recording", () => {
  const { room } = create({ template: "auto", goal: "Build the signup form and write tests in parallel" });
  assert.deepEqual(
    room.orders.map((o) => o.after),
    ["", ""],
  );
  const demo = create({
    template: "auto",
    goal: "Build signup, design UI, write script, deploy preview, record demo",
  }).room;
  const [signup, ui, script, deploy, record] = demo.orders;
  assert.ok(signup && ui && script && deploy && record);
  assert.equal(script.after, "");
  assert.equal(ui.after, signup.id);
  assert.equal(deploy.after, ui.id);
  assert.equal(record.after, deploy.id);
  assert.deepEqual(record.additional, [script.id]);
  const manual = create({ template: "auto", goal: "Ship signup. Chinmay records the demo when the UI is ready." }).room;
  const person = manual.members[0],
    form = manual.orders[0];
  assert.ok(person && form);
  assert.equal(manual.orders[1]?.assignee, "Chinmay");
  act(manual, person, { action: "claim", id: form.id });
  assert.throws(() => {
    act(manual, person, { action: "finish", id: form.id, message: "No preview yet" });
  }, /HTTPS preview/);
  assert.equal(form.done, false);
});

test("unassigned and same-title edits see holds before writing, private prompts stay private", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const a = teammate("Marcus"),
    b = teammate("Chinmay");
  const prefs = { share_steps: true, share_prompts: true };
  const c = await connect(a, { goal: "Campus", ...prefs }, "Claude", relay.url);
  await connect(b, { invite: c.code, ...prefs }, "Codex", relay.url);
  await runHook(
    b,
    "PreToolUse",
    { tool_name: "Edit", tool_input: { file_path: join(b, "..", "private.ts") } },
    "Codex",
  );
  assert.equal((await board(c)).orders.length, 0);
  const prompt = "Design the signup form";
  await runHook(a, "UserPromptSubmit", { prompt }, "Claude");
  await runHook(a, "PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(a, "Signup.tsx") } }, "Claude");
  const patch = {
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: Signup.tsx\n*** End Patch" },
  };
  assert.equal((await hookOutput(b, "PreToolUse", patch, "Codex")).permissionDecision, "deny");
  await runHook(b, "UserPromptSubmit", { prompt }, "Codex");
  assert.equal((await hookOutput(b, "PreToolUse", patch, "Codex")).permissionDecision, "deny");
  assert.equal((await board(c)).orders.length, 1);
  await runHook(b, "PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(b, "styles.css") } }, "Codex");
  assert.deepEqual((await board(c)).orders[1]?.intent?.files, ["styles.css"]);
});

test("precheck validates paths before creating work and respects the step sharing preference", () => {
  const { room } = create({ person: "Jad" });
  const member = room.members[0];
  assert.ok(member);
  for (const files of [[], ["../secret"], ["/Users/jad/x"], ["token=secret"], [false]]) {
    assert.throws(() => checkEdit(room, member, { files, capture: true }, 1000), /relative files/);
  }
  assert.equal(checkEdit(room, member, { files: ["src/app.ts"] }, 1000).mayStart, true);
  assert.equal(room.orders.length, 0);
});

test("an exact goal prompt reuses an unclaimed step and respects its suggested teammate", () => {
  const goal = "Ship signup. Chinmay records the demo when the UI is ready.";
  const { room } = create({ person: "Jad", goal, template: "auto" });
  joinRoom(room, { person: "Sam", invite: room.invite });
  joinRoom(room, { person: "Chinmay", invite: room.invite });
  const [jad, sam, chinmay] = room.members;
  assert.ok(jad && sam && chinmay);
  postSteps(room, jad, ["Ship signup"], "prompt");
  assert.equal(room.orders[0]?.owner, jad.id);
  postSteps(room, sam, ["Record the demo"], "prompt");
  assert.equal(room.orders[1]?.owner, null);
  postSteps(room, chinmay, ["Record the demo"], "prompt");
  assert.equal(room.orders[1].owner, chinmay.id);
  assert.equal(room.orders.length, 2);
});
