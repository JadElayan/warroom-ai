import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { teammate, hookOutput, runHook } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { connect } from "../src/room.ts";
import { board, readRoom, writeRoom } from "../src/connection.ts";
import { reactScan } from "../src/react-scan.ts";
import { sharedObservations } from "../src/project-map.ts";
import { reactHints } from "../rooms/react-observations.ts";
import { signals } from "../rooms/integration.ts";
import { act, create, joinRoom, view } from "../rooms/model.ts";
import { checkEdit, integrationNotes } from "../rooms/preflight.ts";

const file = "ui/InviteButton.tsx",
  screen = "pages/Signup.tsx";
const button = (props: string) =>
  "export interface Props { " + props + " }\nexport function InviteButton(p: Props){return <button />}";
const form = (attrs: string) =>
  'import {InviteButton as CTA} from "../ui/InviteButton";\nexport function Signup(){return <CTA ' + attrs + " />}";
const before = button("label: string"),
  caller = form('label="local-private-copy"');
function save(dir: string, path: string, src: string) {
  mkdirSync(join(dir, "ui"), { recursive: true });
  mkdirSync(join(dir, "pages"), { recursive: true });
  writeFileSync(join(dir, path), src);
  return { tool_name: "Edit", tool_input: { file_path: join(dir, path) } };
}
function workspace(name: string) {
  const dir = teammate(name);
  save(dir, file, before);
  save(dir, screen, caller);
  return dir;
}
const patch = (source: string, next: string) => ({
  tool_name: "apply_patch",
  tool_input: {
    command: "*** Begin Patch\n*** Update File: " + screen + "\n@@\n-" + source + "\n+" + next + "\n*** End Patch",
  },
});

test("two ordinary edits warn Claude and Codex before integration and clear after repair without any agent report", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const a = workspace("Ava"),
    b = workspace("Kai");
  const first = await connect(a, { goal: "Ship", share_react: true }, "Claude", relay.url);
  const second = await connect(b, { invite: first.code, share_react: true }, "Codex", relay.url);
  const line = caller.split("\n")[1] ?? "";
  await runHook(b, "PostToolUse", patch(line, line), "Codex");
  const proposal = {
    tool_name: "Edit",
    tool_input: { file_path: join(a, file), old_string: "label: string", new_string: "caption: string" },
  };
  const warning = await hookOutput(a, "PreToolUse", proposal, "Claude");
  assert.notEqual(warning.permissionDecision, "deny");
  assert.match(
    warning.additionalContext ?? "",
    /Proposed edit.*InviteButton.*missing required caption.*label is not declared/,
  );
  assert.equal(readFileSync(join(a, file), "utf8"), before);
  const draftState = await board(first);
  assert.equal(draftState.orders.length, 2);
  assert.doesNotMatch(JSON.stringify(draftState), /caption|local-private-copy|export function/);
  const result = await runHook(a, "PostToolUse", save(a, file, button("caption: string")), "Claude");
  assert.match(result, /React .*InviteButton.*Signup.tsx:2:.*missing required caption/);
  const notice = await runHook(b, "UserPromptSubmit", { prompt: "private-local-message" }, "Codex");
  assert.match(notice, /InviteButton.*label is not declared/);
  const remote = await board(second);
  assert.match(remote.integrationNotes?.join("") ?? "", /caption/);
  assert.doesNotMatch(JSON.stringify(remote), /local-private-copy|private-local-message|export function|old_string/);
  const repaired = caller.replace("label=", "caption=");
  save(b, screen, repaired);
  await runHook(b, "PostToolUse", patch(line, repaired.split("\n")[1] ?? ""), "Codex");
  assert.deepEqual((await board(first)).integrationNotes, []);
  const proposed = await hookOutput(b, "PreToolUse", patch(repaired.split("\n")[1] ?? "", line), "Codex");
  assert.equal(proposed.permissionDecision, "deny", "the independent file-import hold must remain intact");
  assert.match(proposed.permissionDecisionReason ?? "", /Proposed edit.*missing required caption/);
  assert.deepEqual((await board(first)).integrationNotes, []);
});

test("React sharing is separate from API sharing, and needs explicit checkout and file permissions", async (t) => {
  const dir = workspace("Kai"),
    relay = await startRelay();
  t.after(relay.close);
  const seat = await connect(dir, { goal: "Ship", share_integration: true }, "Claude", relay.url);
  const saved = readRoom(dir);
  assert.ok(saved);
  const edit = save(dir, file, before);
  await runHook(dir, "PostToolUse", edit);
  saved.share.files = false;
  saved.share.react = true;
  writeRoom(dir, saved);
  await runHook(dir, "PostToolUse", edit);
  const state = await board(seat);
  assert.doesNotMatch(JSON.stringify(state), /"symbol":"InviteButton"|label/);
  assert.ok(state.orders.every((o) => !o.observed?.react));
  const source = before + '\nfetch("/api/private")';
  save(dir, file, source);
  const observations = sharedObservations(dir, [file], { files: true, prompts: false, replies: false, react: true });
  assert.equal(observations?.react?.length, 1);
  assert.deepEqual(observations.api, []);
  assert.equal(sharedObservations(dir, [file], saved.share), undefined);
});

test("only exact relative component identities match, including aliases and a local re-export", () => {
  const dir = workspace("Rae");
  const read = (source: string) => reactScan(dir, screen, source);
  const change = (source: string) => reactScan(dir, file, source);
  const mismatched = change(button("label: number"));
  const warn = reactHints(read(caller), mismatched);
  assert.match(warn.join(""), /label expects number, received string/);
  save(dir, "ui/index.ts", 'export { InviteButton as Button } from "./InviteButton"');
  assert.deepEqual(
    reactHints(
      read(caller.replace("InviteButton as CTA", "Button as CTA").replace("../ui/InviteButton", "../ui")),
      mismatched,
    ),
    warn,
  );
  save(dir, "other.tsx", before);
  assert.deepEqual(reactHints(read(caller.replace("../ui/InviteButton", "../other")), mismatched), []);
  assert.deepEqual(reactHints(read(caller), change(button("caption?:string; [key:string]: unknown"))), []);
  assert.deepEqual(reactHints(read(form("{...values}")), mismatched), []);
  assert.deepEqual(reactHints(read(caller.replace("Signup()", "Signup(CTA: Custom)")), mismatched), []);
  assert.deepEqual(
    reactHints(read(caller), change(button("label:string; count: number") + "\nInviteButton.defaultProps={count:0}")),
    [],
  );
  assert.deepEqual(read("const broken = <"), []);
  assert.deepEqual(change(button("apiToken: string")), []);
  assert.deepEqual(read(form('password="value"')), []);
  assert.deepEqual(reactHints(read(form("label={unknownValue}")), mismatched), []);
  const def = change("export default function Button(p: {caption:string}){return <button />}");
  assert.match(
    reactHints(read(caller.replace("{InviteButton as CTA}", "CTA")), def).join(""),
    /missing required caption/,
  );
});

test("evidence is strictly scoped, expires, and is removed on release", () => {
  const dir = workspace("Ava"),
    now = Date.UTC(2026, 11, 20);
  const { room } = create({ goal: "Ship", person: "Ava" });
  joinRoom(room, { person: "Kai", invite: room.invite });
  const [a, b] = room.members;
  assert.ok(a && b);
  const source = { api: [], db: [], react: reactScan(dir, file, button("amount: number")) };
  const usage = { api: [], db: [], react: reactScan(dir, screen, caller) };
  assert.equal(signals.safeParse({ ...source, react: [{ ...source.react[0], value: "private" }] }).success, false);
  assert.throws(
    () => checkEdit(room, a, { files: [file], observed: usage, capture: true }, now),
    /Invalid integration/,
  );
  const p = checkEdit(room, a, { files: [file], observed: source, capture: true }, now);
  assert.ok("order" in p);
  const u = checkEdit(room, b, { files: [screen], observed: usage, capture: true }, now);
  assert.ok(u.mayStart);
  assert.match(integrationNotes(view(room), a.id, now).join(""), /missing required amount/);
  assert.deepEqual(integrationNotes(view(room), b.id, now + 31 * 60000), []);
  act(room, a, { action: "release", id: p.order }, now);
  assert.deepEqual(integrationNotes(view(room), b.id, now), []);
});
