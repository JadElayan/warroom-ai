import { advise } from "../rooms/coordinator.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { teammate, hookOutput, runHook } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { board, readRoom, request, writeRoom, change } from "../src/connection.ts";
import { connect } from "../src/room.ts";
import { analyze } from "../src/analyze.ts";
import { checkShape, integrationBrief } from "../src/project-map.ts";
import { act, create, identify, joinRoom, pair, view } from "../rooms/model.ts";
import { checkEdit, integrationNotes, preflight } from "../rooms/preflight.ts";
import { roomMemory } from "../rooms/memory.ts";
import { schedule } from "../rooms/schedule.ts";
import { workflow } from "../rooms/workflow.ts";
import type { PrivateMember, Room } from "../rooms/types.ts";

const now = Date.UTC(2026, 11, 21, 18);
const api = (fields: string) => `export async function POST() { return Response.json({ ${fields} }); }`;
const ui = (fields: string[]) =>
  `async function go() { const r = await fetch("/api/signup", { method: "POST" }); const d = await r.json(); show(${fields
    .map((f) => "d." + f)
    .join(", ")}); }`;
const apiFile = "app/api/signup/route.ts";

function team(...names: string[]) {
  const { room, session } = create({ person: names[0], goal: "Ship signup" });
  for (const person of names.slice(1)) joinRoom(room, { person, invite: room.invite });
  assert.ok(identify(room, session.token));
  const who = (name: string) => {
    const found = room.members.find((m) => m.name === name);
    assert.ok(found);
    return found;
  };
  return { room, who };
}
function start(room: Room, member: PrivateMember, title: string) {
  act(room, member, { action: "add", title, acceptance: "Check it" }, now);
  const order = room.orders.at(-1);
  assert.ok(order);
  act(room, member, { action: "claim", id: order.id }, now);
  return order;
}
function save(room: Room, member: PrivateMember, file: string, source: string, at = now) {
  const { api, db } = analyze(file, source);
  return checkEdit(room, member, { files: [file], observed: { api, db }, capture: true }, at);
}
const notesFor = (room: Room, member: PrivateMember, at = now) =>
  integrationNotes(view(room), member.id, at).join("\n");

test("two checkouts sharing only POST /api/signup are connected from code, without a report", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const back = teammate("Ana"),
    front = teammate("Ben");
  const first = await connect(back, { goal: "Ship signup", share_integration: true }, "Claude", relay.url);
  await connect(front, { invite: first.code, share_integration: true }, "Codex", relay.url);
  const write = (root: string, file: string, source: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
    return { tool_name: "Edit", tool_input: { file_path: join(root, file) } };
  };
  await runHook(back, "PostToolUse", write(back, apiFile, api("id: 'secret-value-1'")));
  const edit = write(front, "ui/Signup.ts", ui(["id", "userId"]));
  const before = await hookOutput(front, "PreToolUse", edit, "Codex");
  assert.notEqual(before.permissionDecision, "deny", "independent UI work continues");
  assert.match(before.additionalContext ?? "", /POST \/api\/signup.*missing response fields: userId/);
  assert.match(before.additionalContext ?? "", /sample data/);
  assert.match(
    await runHook(back, "PostToolUse", { ...edit, tool_input: { file_path: join(back, apiFile) } }),
    /userId/,
  );
  const state = JSON.stringify(await board(first));
  assert.doesNotMatch(state, /secret-value|Response\.json|show\(/, "source and values stay local");
});

test("a detected API only warns a Codex patch, and a team-ordered hold still offers an independent task", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const apiRoot = teammate("Provider"),
    uiRoot = teammate("Client");
  const first = await connect(apiRoot, { goal: "Ship", share_integration: true }, "Claude", relay.url);
  const second = await connect(uiRoot, { invite: first.code, share_integration: true }, "Codex", relay.url);
  mkdirSync(dirname(join(apiRoot, apiFile)), { recursive: true });
  writeFileSync(join(apiRoot, apiFile), api("id:1"));
  await runHook(
    apiRoot,
    "PostToolUse",
    { tool_name: "Edit", tool_input: { file_path: join(apiRoot, apiFile) } },
    "Claude",
  );
  for (const title of ["Connect signup API", "Write demo script"]) {
    await change(second, "act", { action: "add", title, acceptance: "Check" });
  }
  const { orders } = await board(second);
  const wire = orders.find((o) => o.title === "Connect signup API");
  const provider = orders.find((o) => o.observed?.api.length);
  assert.ok(wire && provider);
  await change(second, "act", { action: "claim", id: wire.id });
  writeFileSync(join(uiRoot, "form.ts"), ui(["userId"]));
  const patch = {
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: form.ts\n*** End Patch" },
  };
  const warned = await hookOutput(uiRoot, "PreToolUse", patch, "Codex");
  assert.equal(warned.permissionDecision, undefined);
  assert.match(warned.additionalContext ?? "", /missing response fields: userId.*still in progress.*Suggested fix/);
  await change(second, "act", { action: "reorder", id: wire.id, after: provider.id });
  const result = await hookOutput(uiRoot, "PreToolUse", patch, "Codex");
  assert.equal(result.permissionDecision, "deny");
  assert.match(result.permissionDecisionReason ?? "", /Write demo script/);
  assert.match(result.permissionDecisionReason ?? "", /missing response fields: userId/);
});
test("a replacement API hides a stale sample from prompt and room_integration", () => {
  const { room, who } = team("Ana", "Ben", "Cy");
  const ana = who("Ana"),
    ben = who("Ben"),
    cy = who("Cy");
  const old = start(room, ana, "Original endpoint");
  save(room, ana, apiFile, api("id: 1"));
  act(room, ana, { action: "finish", id: old.id, message: "Handed off" }, now);
  const lookup = () => integrationBrief(view(room), ben.id, "Build signup", now);
  assert.equal(lookup().length, 1);
  start(room, cy, "Rework signup response");
  save(room, cy, apiFile, api("userId: 2"));
  assert.deepEqual(
    lookup().map((e) => e.placeholderOnly),
    [{ userId: "sample-userId" }],
  );
  save(room, cy, apiFile, "export const removed=true;");
  assert.deepEqual(lookup(), []);
});

test("an integration step after a UI on sample data is warned, not held, while the provider is still working", () => {
  const { room, who } = team("Ana", "Ben", "Cy");
  const ana = who("Ana"),
    ben = who("Ben"),
    cy = who("Cy");
  const provider = start(room, ana, "Build signup API");
  const screen = start(room, ben, "Design signup form");
  const wire = start(room, cy, "Integrate signup");
  wire.after = screen.id;
  const script = start(room, cy, "Write demo script");
  script.after = screen.id;
  save(room, ana, apiFile, api("id: 1"));
  save(room, ben, "ui/Signup.ts", ui(["id"]));
  const graph = () => schedule(room.orders, now);
  provider.minutes = 30;
  screen.minutes = 5;
  wire.minutes = 10;
  script.minutes = 10;
  room.deadline = new Date(now + 35 * 60000).toISOString();
  assert.match(advise(view(room), "deadline", now), /at least 5 min.*Prioritize Build signup API/);
  assert.match(advise(view(room), "deadline", now), /POST \/api\/signup/);
  assert.deepEqual(graph().pending(screen), []);
  assert.deepEqual(graph().pending(wire), [screen.id]);
  assert.deepEqual(graph().pending(script), [screen.id]);
  act(room, ben, { action: "finish", id: screen.id, message: "UI built with sample data" }, now);
  assert.deepEqual(graph().pending(wire), []);
  assert.equal(preflight(view(room), cy.id, wire.id, now).mayStart, true);
  assert.match(notesFor(room, cy), /Build signup API is still in progress/);
  const other = start(room, ana, "Record unrelated walkthrough");
  other.owner = null;
  other.assignee = ana.name;
  const options = preflight(view(room), cy.id, wire.id, now).alternatives.map((a) => a.id);
  assert.ok(options.includes(script.id));
  assert.ok(!options.includes(other.id));
  assert.deepEqual(graph().pending(script), []);
  act(room, ana, { action: "finish", id: provider.id, message: "Ready" }, now);
  assert.equal(notesFor(room, cy), "");
  assert.doesNotMatch(advise(view(room), "deadline", now), /Deadline at risk/);
});

test("an unordered goal splits UI and API work before the integration milestone, without undoing explicit order", () => {
  const parts = [
    "Build signup API",
    "Design signup UI",
    "Write script",
    "Integrate signup",
    "Deploy preview",
    "Record demo",
  ];
  const plan = (sep: string) => create({ template: "auto", goal: parts.join(sep) }).room;
  const room = plan(", ");
  const [apiStep, screen, script, joinStep, deploy, recording] = room.orders;
  assert.ok(apiStep && screen && script && joinStep && deploy && recording);
  const graph = schedule(room.orders, now);
  for (const o of [apiStep, screen, script]) assert.deepEqual(graph.pending(o), []);
  assert.deepEqual(new Set(graph.pending(joinStep)), new Set([apiStep.id, screen.id]));
  assert.deepEqual(graph.pending(deploy), [joinStep.id]);
  assert.deepEqual(new Set(graph.pending(recording)), new Set([deploy.id, script.id]));
  const sequential = plan(" then ");
  assert.equal(sequential.orders[1]?.after, sequential.orders[0]?.id);
});

test("without the project choice, or with file sharing off, nothing inferred leaves the checkout", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  for (const [share, files] of [
    [{}, true],
    [{ share_integration: false }, true],
    [{ share_integration: true }, false],
  ] as const) {
    const dir = teammate("Ana");
    const seat = await connect(dir, { goal: "Ship", ...share }, "Claude", relay.url);
    const saved = readRoom(dir);
    assert.ok(saved);
    saved.share.files = files;
    writeRoom(dir, saved);
    mkdirSync(join(dir, "app/api/signup"), { recursive: true });
    writeFileSync(join(dir, apiFile), api("id: 1"));
    const edit = { tool_name: "Edit", tool_input: { file_path: join(dir, apiFile) } };
    await runHook(dir, "PreToolUse", edit);
    await runHook(dir, "PostToolUse", edit);
    assert.doesNotMatch(JSON.stringify(await board(seat)), /observed|\/api\/signup"/);
  }
});

test("integration and UI work continue with a warning, and finishing the API notifies both owners", () => {
  const { room, who } = team("Ana", "Ben", "Cy");
  const [ana, ben, cy] = [who("Ana"), who("Ben"), who("Cy")];
  const server = start(room, ana, "Build signup API");
  const screen = start(room, ben, "Build signup UI");
  const wire = start(room, cy, "Connect signup to the API");
  save(room, ana, apiFile, api("id: 1"));
  save(room, ben, "ui/Signup.ts", ui(["id", "userId"]));
  save(room, cy, "lib/client.ts", ui(["id"]));
  assert.equal(preflight(view(room), ben.id, screen.id, now).mayStart, true);
  assert.equal(preflight(view(room), cy.id, wire.id, now).mayStart, true);
  assert.match(notesFor(room, cy), /still in progress and its endpoint may change/);
  act(room, ana, { action: "finish", id: server.id, message: "Endpoint ready" }, now);
  assert.equal(preflight(view(room), cy.id, wire.id, now).mayStart, true);
  const sent = (id: string) => room.messages?.filter((m) => m.to === id).map((m) => m.text) ?? [];
  assert.equal(sent(cy.id).length, 1);
  assert.match(sent(cy.id)[0] ?? "", /POST \/api\/signup was handed off.*Connect signup/);
  assert.equal(sent(ben.id).length, 1);
  assert.match(sent(ben.id)[0] ?? "", /POST \/api\/signup was handed off.*userId/);
  assert.match(notesFor(room, ben), /userId.*already finished/, "the gap stays visible after the handoff");
  save(room, ben, "ui/Signup.ts", ui(["id"]));
  assert.equal(notesFor(room, ben), "", "a fixed field clears the warning");
});

test("a renamed column warns readers before and after the migration, and only for that column", () => {
  const { room, who } = team("Ana", "Ben", "Cy");
  const [ana, ben, cy] = [who("Ana"), who("Ben"), who("Cy")];
  const migration = start(room, ana, "Rename the email column");
  save(room, ana, "db/002.sql", "alter table users rename column email to address;");
  save(room, ben, "lib/users.ts", 'db.from("users").select("id, email")');
  save(room, cy, "lib/names.ts", 'db.from("users").select("id, name")');
  assert.match(notesFor(room, ben), /users\.email · rename column.*before integration/);
  assert.match(notesFor(room, ana), /before migration/);
  assert.equal(notesFor(room, cy), "");
  act(room, ana, { action: "finish", id: migration.id, message: "Migrated" }, now);
  assert.match(notesFor(room, ben), /Already changed in Rename the email column/);
});

test("observations follow edits, leases, releases and later owners of the same file", () => {
  const { room, who } = team("Ana", "Ben", "Cy");
  const [ana, ben, cy] = [who("Ana"), who("Ben"), who("Cy")];
  const server = start(room, ana, "Build signup API");
  save(room, ana, apiFile, api("id: 1"));
  save(room, ben, "ui/Signup.ts", ui(["userId"]));
  assert.match(notesFor(room, ben), /userId/);
  assert.equal(notesFor(room, ben, now + 31 * 60000), "", "an expired lease is not current evidence");
  save(room, ana, apiFile, "export const unrelated = 1;");
  assert.equal(notesFor(room, ben), "", "a removed handler clears its observation");
  save(room, ana, apiFile, api("id: 1"));
  act(room, ana, { action: "finish", id: server.id, message: "Ready" }, now);
  assert.match(notesFor(room, ben), /userId/);
  start(room, cy, "Extend signup response");
  save(room, cy, apiFile, api("id: 1, userId: 2"));
  assert.doesNotMatch(notesFor(room, ben), /missing response fields/, "the newer owner supersedes the old shape");
});

test("dynamic route folders are matched between a handler and a template literal client", () => {
  const { room, who } = team("Ana", "Ben");
  const [ana, ben] = [who("Ana"), who("Ben")];
  save(room, ana, "app/(main)/api/users/[id]/route.ts", "export const GET = () => Response.json({ name: 1 });");
  const client = "const r = await fetch(`/api/users/${id}`); const user = await r.json(); show(user.email);";
  save(room, ben, "ui/Profile.ts", client);
  assert.match(notesFor(room, ben), /GET \/api\/users\/\[id\].*email/);
});

test("an explicit prerequisite wins over inferred order and never creates a cycle", () => {
  const { room, who } = team("Ana", "Ben");
  const [ana, ben] = [who("Ana"), who("Ben")];
  const wire = start(room, ben, "Connect signup to the API");
  const server = start(room, ana, "Build signup API");
  act(room, ana, { action: "reorder", id: server.id, after: wire.id }, now);
  save(room, ana, apiFile, api("id: 1"));
  save(room, ben, "lib/client.ts", ui(["id"]));
  const graph = schedule(room.orders, now);
  assert.equal(graph.cycle, false);
  assert.deepEqual(graph.pending(wire), []);
  assert.deepEqual(graph.pending(server), [wire.id]);
  assert.match(notesFor(room, ben), /existing prerequisite/);
});

test("forged, oversized or unrelated evidence is rejected without changing the order", () => {
  const { room, who } = team("Ana");
  const ana = who("Ana");
  start(room, ana, "Build signup API");
  const [ref] = analyze(apiFile, api("id: 1")).api;
  assert.ok(ref);
  for (const bad of [
    { ...ref, evidenceFile: "other.ts" },
    { ...ref, route: "/api/users/84213" },
    { ...ref, service: "billing" },
    { ...ref, fields: ["apiKey"] },
    { ...ref, source: "code" },
  ])
    assert.throws(() => checkEdit(room, ana, { files: [apiFile], observed: { api: [bad], db: [] } }, now), /evidence/);
  assert.throws(
    () => checkEdit(room, ana, { files: [apiFile], observed: { api: Array(7).fill(ref), db: [] } }, now),
    /evidence/,
  );
  assert.equal(room.orders[0]?.observed, undefined);
});

test("a failed deployment keeps recording blocked while the script proceeds", () => {
  const { room, who } = team("Ana", "Ben", "Cy");
  const [ana, ben, cy] = [who("Ana"), who("Ben"), who("Cy")];
  const deploy = start(room, ana, "Deploy the signup page");
  const script = start(room, ben, "Write the demo script");
  const record = start(room, cy, "Record the demo video");
  act(room, cy, { action: "reorder", id: record.id, after: deploy.id }, now);
  act(
    room,
    ana,
    { action: "finish", id: deploy.id, message: "Deployed", pr: "https://github.com/example/app/pull/1" },
    now,
  );
  assert.ok(deploy.preview);
  deploy.preview.state = "Preview failure";
  assert.equal(preflight(view(room), cy.id, record.id, now).mayStart, false);
  assert.equal(preflight(view(room), ben.id, script.id, now).mayStart, true);
  assert.throws(() => {
    act(room, ana, { action: "finish", id: deploy.id, message: "Works for me", artifact: "https://x.example/" }, now);
  }, /preview/);
});

test("prompts and the lookup tool use local placeholders and label unverified behavior", () => {
  const { room, who } = team("Ana", "Ben");
  const [ana, ben] = [who("Ana"), who("Ben")];
  const server = start(room, ana, "Build signup API");
  save(room, ana, apiFile, api("id: 1, isNew: true, total: 9931"));
  const brief = () => integrationBrief(view(room), ben.id, "Style the signup form", now)[0];
  assert.deepEqual(brief()?.placeholderOnly, { id: "sample-id", isNew: false, total: 0 });
  assert.match(brief()?.status ?? "", /code only/);
  act(room, ana, { action: "finish", id: server.id, message: "Ready" }, now);
  assert.match(brief()?.status ?? "", /unverified/);
  assert.deepEqual(integrationBrief(view(room), ben.id, "Write the pitch", now), []);
  save(room, ben, "ui/Signup.ts", ui(["id", "email"]));
  const shape = checkShape(view(room), "post /api/signup", ["id"], now);
  assert.deepEqual([shape.known, shape.missing], [true, ["email"]]);
  assert.equal(checkShape(view(room), "GET /api/other", ["id"], now).known, false);
});

test("memory links an endpoint to both sides, and rooms without observations read as before", () => {
  const { room, who } = team("Ana", "Ben");
  const [ana, ben] = [who("Ana"), who("Ben")];
  const live = Date.now();
  start(room, ana, "Build signup API");
  const old = roomMemory(view(room));
  assert.ok(old.every((n) => n.kind !== "API"));
  assert.deepEqual(integrationNotes(view(room), ana.id, live), []);
  save(room, ana, apiFile, api("id: 1"), live);
  save(room, ben, "ui/Signup.ts", ui(["id"]), live);
  const node = roomMemory(view(room)).find((n) => n.kind === "API");
  assert.equal(node?.title, "POST /api/signup");
  assert.match(node.text, /Returns id.*not tested\nReads id/);
  assert.ok(room.orders.every((o) => node.links.includes(o.id)));
});

test("a revoked pairing cannot add observations", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const { room, who } = team("Ana");
  const ana = who("Ana");
  const old = pair(ana);
  pair(ana);
  assert.throws(() => identify(room, old, true), /Connect/);
  const seat = await connect(teammate("Ana"), { goal: "Ship" }, "Claude", relay.url);
  await assert.rejects(
    request(relay.url, "/" + seat.room + "/act", { action: "precheck", files: [apiFile] }, { ...seat, token: old }),
    /Connect/,
  );
});

// Each case states what a teammate should see. The totals below are the measured result, not a target.
const cases: {
  name: string;
  a: [string, string, string];
  b: [string, string, string];
  warn: boolean;
  hold: boolean;
}[] = [
  { name: "same file", a: ["Build form", "ui/a.ts", ""], b: ["Style form", "ui/a.ts", ""], warn: true, hold: true },
  {
    name: "missing field",
    a: ["Build API", apiFile, api("id: 1")],
    b: ["Build UI", "ui/a.ts", ui(["userId"])],
    warn: true,
    hold: false,
  },
  {
    name: "integration step",
    a: ["Build API", apiFile, api("id: 1")],
    b: ["Integrate signup", "ui/a.ts", ui(["id"])],
    warn: true,
    hold: false,
  },
  {
    name: "renamed column",
    a: ["Migrate", "db/1.sql", "alter table users drop column email;"],
    b: ["Build list", "ui/a.ts", 'db.from("users").select("email")'],
    warn: true,
    hold: false,
  },
  {
    name: "different method",
    a: ["Build API", apiFile, api("id: 1").replace("POST", "DELETE")],
    b: ["Integrate signup", "ui/a.ts", ui(["id"])],
    warn: false,
    hold: false,
  },
  {
    name: "different table",
    a: ["Migrate", "db/1.sql", "alter table teams drop column email;"],
    b: ["Build list", "ui/a.ts", 'db.from("users").select("email")'],
    warn: false,
    hold: false,
  },
  {
    name: "independent",
    a: ["Build API", apiFile, api("id: 1")],
    b: ["Style footer", "ui/footer.css", ".footer { color: red }"],
    warn: false,
    hold: false,
  },
];
test("scenario totals: no missed or unnecessary warnings or holds", (t) => {
  const totals = { missedWarnings: 0, extraWarnings: 0, missedHolds: 0, extraHolds: 0 };
  for (const { a, b, warn, hold } of cases) {
    const { room, who } = team("Ana", "Ben");
    const [ana, ben] = [who("Ana"), who("Ben")];
    start(room, ana, a[0]);
    start(room, ben, b[0]);
    save(room, ana, a[1], a[2]);
    const result = save(room, ben, b[1], b[2]);
    const held = !result.mayStart;
    const warned = held || notesFor(room, ben) !== "";
    totals.missedWarnings += Number(warn && !warned);
    totals.extraWarnings += Number(!warn && warned);
    totals.missedHolds += Number(hold && !held);
    totals.extraHolds += Number(!hold && held);
  }
  t.diagnostic(String(cases.length) + " scenarios " + JSON.stringify(totals));
  assert.deepEqual(totals, { missedWarnings: 0, extraWarnings: 0, missedHolds: 0, extraHolds: 0 });
});

test("five agents keep working in parallel, including on the step that tests a detected API", () => {
  const { room, who } = team("Ana", "Ben", "Cy", "Dee", "Eli");
  const work: [string, string, string, string][] = [
    ["Ana", "Build signup API", apiFile, api("id: 1")],
    ["Ben", "Build signup UI", "ui/Signup.ts", ui(["id"])],
    ["Cy", "Write the pitch", "docs/pitch.css", ""],
    ["Dee", "Build the footer", "ui/footer.ts", "export const footer = 1;"],
    ["Eli", "Test signup end to end", "test/signup.ts", ui(["id"])],
  ];
  for (const [name, title, file, source] of work) {
    start(room, who(name), title);
    save(room, who(name), file, source);
  }
  assert.ok(workflow(room, now).every((i) => i.status === "Working now"));
  assert.match(notesFor(room, who("Eli")), /Build signup API is still in progress/);
});
