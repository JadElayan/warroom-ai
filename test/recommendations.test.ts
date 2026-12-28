import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hookOutput, runHook, teammate } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { connect } from "../src/room.ts";
import { analyze } from "../src/analyze.ts";
import { act, create, joinRoom, view } from "../rooms/model.ts";
import { checkEdit, integrationNotes, preflight } from "../rooms/preflight.ts";
import { databaseFix } from "../rooms/resolutions.ts";
import type { PrivateMember, Room } from "../rooms/types.ts";

const now = Date.UTC(2026, 11, 28, 18);
const migration = "db/2.sql";
const route = "app/api/users/route.ts";
const drop = "alter table users drop column email;";
const usersApi =
  'export async function GET() { const { data } = await db.from("users").select("id, email"); return Response.json({ users: data }); }';
const fix =
  "Suggested fix: Update app/api/users/route.ts to stop using users.email, or keep users.email until it does.";

function team(...names: string[]) {
  const { room } = create({ person: "Ana", goal: "Ship profiles" });
  for (const person of names) joinRoom(room, { person, invite: room.invite });
  return { room, members: room.members };
}
function save(room: Room, member: PrivateMember | undefined, file: string, source: string) {
  assert.ok(member);
  const { api, db, tables } = analyze(file, source);
  return checkEdit(
    room,
    member,
    { files: [file], observed: { api, db, ...(tables ? { tables } : {}) }, capture: true },
    now,
  );
}
const notes = (room: Room, member: PrivateMember | undefined) =>
  integrationNotes(view(room), member?.id ?? "", now).join("\n");

test("a dropped column gives both agents the evidence and a suggested fix, and blocks neither", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const ana = teammate("Ana"),
    ben = teammate("Ben");
  const first = await connect(ana, { goal: "Ship profiles", share_integration: true }, "Claude", relay.url);
  await connect(ben, { invite: first.code, share_integration: true }, "Codex", relay.url);
  const edit = (root: string, file: string, source: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
    return { tool_name: "Edit", tool_input: { file_path: join(root, file) } };
  };
  await runHook(ben, "PostToolUse", edit(ben, route, usersApi), "Codex");
  const change = edit(ana, migration, drop);
  const before = await hookOutput(ana, "PreToolUse", change);
  const after = await hookOutput(ana, "PostToolUse", change);
  const told = await hookOutput(ben, "UserPromptSubmit", { prompt: "Continue the users endpoint" }, "Codex");
  assert.notEqual(before.permissionDecision, "deny");
  for (const [name, seen] of [
    ["Ana", after],
    ["Ben", told],
  ] as const) {
    const context = seen.additionalContext ?? "";
    assert.match(context, /users\.email · drop column/, name);
    assert.ok(context.includes(`${route} ↔ ${migration} · serves GET /api/users`), name + " gets the evidence");
    assert.ok(context.includes(fix), name + " gets the fix");
    assert.match(context, /recommendations.*tell your user/i, name + " is not told to act alone");
    assert.ok(seen.systemMessage?.includes(fix), name + " sees it in person");
  }
  const next = await hookOutput(ben, "PreToolUse", edit(ben, route, usersApi), "Codex");
  assert.notEqual(next.permissionDecision, "deny", "the affected agent keeps working");
  assert.equal(readFileSync(join(ben, route), "utf8"), usersApi, "no code is changed");
});

test("the owner of finished work hears about a change that breaks it, until that change is finished", () => {
  const { room, members } = team("Ben");
  const [ana, ben] = members;
  assert.ok(ana && ben);
  save(room, ben, route, usersApi);
  act(room, ben, { action: "finish", id: room.orders[0]?.id, message: "Done" }, now);
  assert.equal(notes(room, ben), "");
  save(room, ana, migration, drop);
  assert.ok(notes(room, ben).includes(fix));
  assert.ok(notes(room, ana).includes(fix));
  act(room, ana, { action: "finish", id: room.orders[1]?.id, message: "Done" }, now);
  assert.equal(notes(room, ben), "");
});

test("a finished migration suggests restoring the column, and an open query is not certain to use it", () => {
  const { room, members } = team("Ben");
  const [ana, ben] = members;
  assert.ok(ana && ben);
  save(room, ana, migration, drop);
  act(room, ana, { action: "finish", id: room.orders[0]?.id, message: "Done" }, now);
  save(room, ben, route, usersApi.replace("id, email", "*"));
  assert.match(notes(room, ben), /Check whether app\/api\/users\/route\.ts uses it\. If so: .*restore users\.email/);
  save(room, ben, route, usersApi.replace("id, email", "id, name"));
  assert.equal(notes(room, ben), "", "an unrelated column stays quiet");
});

const identity = { resolution: "resolved", database: "app", schema: "public", table: "users", revision: "abcdef1" };
const dropped = {
  role: "changes",
  identity,
  changes: [
    { kind: "drop-column", column: "legacy" },
    { kind: "drop-column", column: "email" },
  ],
  complete: true,
  evidenceFile: migration,
};
const endpoint = (column: string) => ({
  method: "GET",
  route: "/users",
  service: "app",
  revision: "abcdef1",
  responseStatus: 200,
  role: "provider",
  impact: "unchanged",
  fields: [],
  evidenceFile: route,
  databaseLinks: [
    {
      identity,
      operation: "select",
      coverage: "partial",
      complete: false,
      dependencies: [{ use: "output", column, response: "email", relation: "direct" }],
      queryEvidenceFile: "src/users.ts",
      mappingEvidenceFile: route,
    },
  ],
});
const query = {
  role: "uses",
  identity,
  operation: "select",
  columns: ["email"],
  coverage: "complete",
  evidenceFile: "src/report.ts",
};
/** Give a member their own order with declared references. */
function declare(room: Room, member: PrivateMember | undefined, intent: object) {
  assert.ok(member);
  act(room, member, { action: "add", title: "Work for " + member.name, acceptance: "Check" }, now);
  const id = room.orders.at(-1)?.id;
  act(room, member, { action: "claim", id }, now);
  act(room, member, { action: "intent", id, ...intent }, now);
  return preflight(view(room), member.id, id, now);
}

test("declared references reach both owners with a fix for the column that is in use", () => {
  const { room, members } = team("Ben", "Cy", "Dee");
  const [ana, ben, cy, dee] = members;
  declare(room, ben, { contracts: [endpoint("email")] });
  declare(room, cy, { databaseContracts: [query] });
  declare(room, dee, { contracts: [{ ...endpoint("name"), route: "/names" }] });
  const result = declare(room, ana, { databaseContracts: [dropped] });
  assert.equal(result.mayStart, true);
  const seen = notes(room, ana);
  assert.match(seen, /Possible API impact \(drop column users\.email\) · GET \/users reads it .* with Ben/);
  assert.match(seen, /Database change .*src\/report\.ts with Cy .*Update src\/report\.ts to stop using users\.email/);
  assert.match(notes(room, ben), /with Ana .*Suggested fix: Update src\/users\.ts to stop using users\.email/);
  assert.match(notes(room, cy), /with Ana .*Suggested fix: Update src\/report\.ts to stop using users\.email/);
  assert.equal(notes(room, dee), "", "an endpoint that reads other columns stays quiet");
});

test("API and type findings name the caller to update on both sides", () => {
  const type = { resolution: "resolved", declaration: "src/user.ts", symbol: "User" };
  const cases: [name: string, caller: object, change: object, expected: RegExp][] = [
    [
      "API",
      { contracts: [{ ...endpointOf("consumer"), evidenceFile: "ui/users.ts" }] },
      { contracts: [{ ...endpointOf("provider"), impact: "breaking" }] },
      /Update ui\/users\.ts to the new response of GET \/users, or keep the old fields/,
    ],
    [
      "type",
      {
        typeContracts: [
          {
            role: "uses",
            identity: type,
            mode: "read",
            properties: ["name"],
            complete: true,
            evidenceFile: "ui/users.ts",
          },
        ],
      },
      {
        typeContracts: [
          {
            role: "changes",
            identity: type,
            changes: [{ kind: "rename", property: "name", renamedTo: "fullName" }],
            complete: true,
            evidenceFile: "src/user.ts",
          },
        ],
      },
      /Use fullName in ui\/users\.ts, or keep the old name working/,
    ],
  ];
  for (const [name, caller, change, expected] of cases) {
    const { room, members } = team("Ben");
    declare(room, members[1], caller);
    declare(room, members[0], change);
    for (const member of members) assert.match(notes(room, member), expected, name + " for " + member.name);
  }
});
function endpointOf(role: string) {
  return {
    method: "GET",
    route: "/users",
    service: "app",
    role,
    impact: "unknown",
    fields: ["name"],
    evidenceFile: route,
  };
}

test("every kind of database change has advice that names the reader", () => {
  const column = "email";
  for (const change of [
    { kind: "drop-table" },
    { kind: "unknown" },
    { kind: "rename-table", renamedTo: "people" },
    { kind: "drop-column", column },
    { kind: "type-change", column },
    { kind: "set-not-null", column },
    { kind: "drop-not-null", column },
    { kind: "rename-column", column, renamedTo: "mail" },
    { kind: "add-column", column, nullability: "not-null", supplied: "absent" },
    { kind: "drop-constraint", column, constraint: "unique" },
  ] as const) {
    const advice = databaseFix(change, "users", "src/users.ts");
    assert.match(advice, /src\/users\.ts/, change.kind);
    if (change.kind === "rename-table") assert.match(advice, /Use people/);
    if (change.kind === "rename-column") assert.match(advice, /Use mail/);
  }
});
