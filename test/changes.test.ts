import { PGlite } from "@electric-sql/pglite";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { roomChanges } from "../rooms/changes.ts";
import { hostedApi } from "../rooms/host.ts";
import { act, create, identify } from "../rooms/model.ts";
import type { Room } from "../rooms/types.ts";

const secret = "s".repeat(64);
const env = { SUPABASE_URL: "https://db.test", SUPABASE_KEY: "public", WARROOM_HOST_SECRET: secret };
// The real SQL behind the host's HTTP transport. Only Supabase's managed Realtime extension is a stand-in.
async function database(t: TestContext) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema realtime;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as 'select null::void';`);
  await db.exec(readFileSync(new URL("../supabase/projects.sql", import.meta.url), "utf8"));
  await db.query("insert into warroom_config values ('host_secret',$1)", [secret]);
  await db.exec("set role anon");
  const calls: { name: string; size: number }[] = [];
  const call = async (name: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args);
    const values = keys.map((k) => (k === "p_state" || k === "p_patch" ? JSON.stringify(args[k]) : args[k]));
    const params = keys.map((k, i) => k + " => $" + String(i + 1)).join(",");
    const { rows } = await db.query<{ data: unknown }>("select " + name + "(" + params + ") as data", values);
    return rows[0]?.data;
  };
  const transport: typeof fetch = async (input, init) => {
    assert.ok(typeof input === "string" && typeof init?.body === "string");
    const name = input.split("/rpc/")[1] ?? "";
    calls.push({ name, size: init.body.length });
    return Response.json(await call(name, JSON.parse(init.body) as Record<string, unknown>));
  };
  return { call, calls, transport };
}

test("a hosted edit sends only its change, and the stored room matches a full save", async (t) => {
  const { call, calls, transport } = await database(t);
  const { room, session } = create({ person: "Ana", goal: "Ship" });
  const member = identify(room, session.token);
  for (let i = 0; i < 30; i++) act(room, member, { action: "add", title: "Step " + String(i), acceptance: "Check" });
  await call("warroom_project_save", {
    p_secret: secret,
    p_id: room.id,
    p_state: room,
    p_revision: 0,
    p_digests: [],
  });
  const send = (body: object, use = transport) =>
    hostedApi(
      new Request("https://app.test/api/rooms/" + room.id + "/act", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.token, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
      use,
    );
  assert.equal((await send({ action: "claim", id: room.orders[3]?.id })).status, 200);
  const write = calls.at(-1);
  assert.equal(write?.name, "warroom_project_patch");
  assert.ok(write.size * 5 < JSON.stringify(room).length, String(write.size) + " bytes");
  const read = async () => {
    const rows = await call("warroom_project_get", { p_secret: secret, p_id: room.id });
    return (rows as { state: Room; revision: number }[])[0];
  };
  const stored = await read();
  assert.equal(stored?.revision, 2);
  assert.equal(stored.state.orders[3]?.owner, member.id);
  assert.equal(stored.state.orders.length, 30);
  const results = await Promise.all([4, 5].map((i) => send({ action: "claim", id: room.orders[i]?.id })));
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  );
  const after = await read();
  assert.deepEqual([after?.state.orders[4]?.owner, after?.state.orders[5]?.owner], [member.id, member.id]);
  // A database that has not been upgraded does not advertise patches, so the host keeps full saves.
  const older: typeof fetch = async (input, init) => {
    const res = await transport(input, init);
    if (typeof input !== "string" || !input.endsWith("project_get")) return res;
    const rows = (await res.json()) as { id: string; state: Room; revision: number }[];
    return Response.json(rows.map(({ id, state, revision }) => ({ id, state, revision })));
  };
  assert.equal((await send({ action: "claim", id: room.orders[6]?.id }, older)).status, 200);
  assert.equal(calls.at(-1)?.name, "warroom_project_save");
});

test("patches need the host secret, the exact revision and a valid path", async (t) => {
  const { call } = await database(t);
  const id = "a".repeat(16);
  await call("warroom_project_save", {
    p_secret: secret,
    p_id: id,
    p_state: { name: "A", orders: [1] },
    p_revision: 0,
    p_digests: [],
  });
  const patch = (p_patch: unknown, p_revision = 1, p_secret = secret) =>
    call("warroom_project_patch", { p_secret, p_id: id, p_patch, p_revision, p_digests: [] });
  await assert.rejects(patch([{ path: ["name"], value: "B" }], 1, "wrong"), /forbidden/);
  assert.equal(await patch([{ path: ["name"], value: "B" }], 9), false);
  for (const path of [[], ["a", "0", "b"], ["orders", "5"], ["orders", "-1"], ["orders", "x"], ["name", "0"]])
    await assert.rejects(patch([{ path, value: 1 }]), /invalid path/);
  await assert.rejects(patch([]), /invalid patch/);
  await assert.rejects(patch([{ path: ["name"] }]), /invalid path/);
  assert.equal(
    await patch([
      { path: ["orders", "1"], value: 2 },
      { path: ["name"], value: null },
    ]),
    true,
  );
  const [row] = (await call("warroom_project_get", { p_secret: secret, p_id: id })) as { state: unknown }[];
  assert.deepEqual(row?.state, { name: null, orders: [1, 2] });
});

test("shortened lists are replaced whole, removed fields need a full save and no change writes nothing", () => {
  const { room } = create({ person: "Ana" });
  const stored = JSON.parse(JSON.stringify(room)) as Room;
  assert.deepEqual(roomChanges(stored, structuredClone(stored)), []);
  assert.deepEqual(roomChanges(stored, { ...stored, events: [] }), [{ path: ["events"], value: [] }]);
  const { goal, ...rest } = stored;
  assert.equal(goal, "");
  assert.equal(roomChanges(stored, rest as Room), undefined);
  assert.equal(roomChanges(stored, { ...stored, group: undefined }), undefined);
});
