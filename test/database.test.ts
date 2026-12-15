import { PGlite } from "@electric-sql/pglite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hash } from "../rooms/model.ts";
test("Postgres upgrades existing projects, protects membership, emits empty invalidations and rejects stale writes", async (t) => {
  const db = new PGlite();
  t.after(async () => {
    await db.close();
  });
  const sql = readFileSync(new URL("../supabase/projects.sql", import.meta.url), "utf8");
  // Stand in only for Supabase's managed extension. All War Room SQL runs unchanged.
  await db.exec(`
 create role anon;
 create role authenticated;
 create role service_role;
 create schema realtime;
 create table realtime.signals(payload jsonb,event text,topic text,private boolean);
 create function realtime.send(jsonb,text,text,boolean) returns void language sql as 'insert into realtime.signals values ($1,$2,$3,$4)';
 create table public.warroom_projects (id text primary key, revision bigint not null default 1, state jsonb not null,recovery_digests text[] not null default '{}', relay_code text);
 insert into public.warroom_projects(id,state,relay_code) values ('1234567890abcdef','{"invite":"old-code"}','unused');
 `);
  await db.exec(sql);
  await db.exec(sql);
  const secret = "test".repeat(16),
    id = "1234567890abcdef";
  await db.query("insert into warroom_config(key,value) values ('host_secret',$1)", [secret]);
  await db.exec("set role anon");
  await assert.rejects(db.query("select * from warroom_projects"), /permission denied/);
  await assert.rejects(db.query("select warroom_project_get('wrong',$1)", [id]), /forbidden/);
  const found = await db.query<{ matches: { id: string }[] }>("select warroom_project_recover($1,$2) as matches", [
    secret,
    hash("invite:old-code"),
  ]);
  assert.equal(found.rows[0]?.matches[0]?.id, id);
  const save = () =>
    db.query<{ saved: boolean }>("select warroom_project_save($1,$2,$3,1,'{}') as saved", [
      secret,
      id,
      JSON.stringify({ name: "Updated", invite: "old-code" }),
    ]);
  assert.equal((await save()).rows[0]?.saved, true);
  assert.equal((await save()).rows[0]?.saved, false);
  await db.query("select warroom_project_delete($1,$2,2)", [secret, id]);
  await db.exec("reset role");
  const signals = await db.query("select * from realtime.signals");
  const expected = { payload: {}, event: "changed", topic: "warroom:" + id, private: false };
  assert.deepEqual(signals.rows, [expected, expected]);
});

test("short-code RPCs and Projects use one protected row and preserve legacy tables", async (t) => {
  const db = new PGlite();
  t.after(async () => {
    await db.close();
  });
  await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema realtime;create function realtime.send(jsonb,text,text,boolean) returns void language sql as 'select null::void';
 create table warroom_rooms(code text primary key); insert into warroom_rooms values('LEGACY');`);
  for (let i = 0; i < 2; i++)
    for (const file of ["projects", "schema"])
      await db.exec(readFileSync(new URL("../supabase/" + file + ".sql", import.meta.url), "utf8"));
  assert.equal((await db.query("select * from warroom_rooms where code='LEGACY'")).rows.length, 1);
  const secret = "h".repeat(64);
  await db.query("insert into warroom_config values ('host_secret_sha256',$1)", [hash(secret)]);
  await db.exec("set role anon");
  const one = async <T>(sql: string, args: unknown[] = []) =>
    (await db.query<{ data: T }>("select " + sql + " as data", args)).rows[0]!.data;
  type Seat = { code: string; name: string; token: string; member: string };
  const a = await one<Seat>("warroom_room_create('Signup','Ana')");
  assert.match(a.code, /^[A-HJKMNP-Z2-9]{6}$/);
  const b = await one<Seat>("warroom_room_join($1,'Ben')", [a.code]);
  assert.equal(a.code, b.code);
  await assert.rejects(one("warroom_short_room($1)", [a.code]), /permission denied/);
  const info = await one<{ members: { name: string; role: string }[] }>("warroom_room_get($1)", [a.code]);
  assert.deepEqual(
    info.members.map((m) => m.role),
    ["host", "member"],
  );
  assert.doesNotMatch(JSON.stringify(info), /credential|agentKey|token|recovery/);
  const push = (token: string, events: unknown[]) =>
    one<number>("warroom_events_push($1,$2,$3)", [a.code, token, JSON.stringify(events)]);
  const goal = { type: "goal", id: "g-12345678", text: "Record demo", author: "Fake" };
  await assert.rejects(push("invalid", [goal]), /not a member/);
  await assert.rejects(
    push(a.token, [{ type: "decision", id: "d-12345678", text: "X", supersedes: null }]),
    /invalid room event/,
  );
  assert.equal(await push(b.token, [goal, goal]), 1);
  assert.equal(await push(b.token, [goal]), 1);
  const pull = await one<{ event: { author: string; member: string } }[]>("warroom_events_pull($1,0,1)", [a.code]);
  assert.equal(pull[0]?.event.author, "Ben");
  assert.equal(pull[0].event.member, b.member);
  const message = {
    id: "m-12345678",
    type: "message",
    kind: "question",
    to_member: null,
    to_name: "room",
    priority: "next",
    text: "Ready?",
    depth: 0,
  };
  assert.equal(await push(b.token, [message]), 2);
  await assert.rejects(push(a.token, [{ ...message, id: "m-12345679", depth: 5 }]), /invalid message/);
  const records = () =>
    one<{ id: string; revision: number; state: import("../rooms/types.ts").Room }[]>("warroom_project_recover($1,$2)", [
      secret,
      hash("invite:" + a.code),
    ]);
  const initial = (await records())[0]!;
  assert.equal(initial.state.goal, goal.text);
  assert.equal(initial.state.members[1]?.credential, hash(b.token));
  const commit = { id: "a-abc12345", type: "activity", kind: "commit", commit: "abc1234", files: ["ui.ts"] };
  await assert.rejects(push(a.token, [{ ...commit, commit: "not-a-hash" }]), /invalid room event/);
  assert.equal(await push(a.token, [commit]), 3);
  const task = { type: "task", id: "t-aaaaaaaa", title: "Signup" };
  await push(a.token, [
    task,
    { type: "task_assign", id: "n-12345678", task_id: task.id, assignee: "Ana" },
    { type: "task_status", id: "p-12345678", task_id: task.id, status: "active" },
  ]);
  await assert.rejects(
    push(b.token, [{ type: "task_status", id: "p-abcdefab", task_id: task.id, status: "done" }]),
    /invalid task transition/,
  );
  assert.equal((await records())[0]?.state.orders[0]?.owner, a.member);
  await assert.rejects(
    push(a.token, [
      { type: "task_status", id: "p-abcdefaa", task_id: task.id, status: "done", preview: "javascript:x" },
    ]),
    /invalid task transition/,
  );
  assert.equal(
    await one("warroom_project_save($1,$2,$3,$4,'{}')", [
      secret,
      initial.id,
      JSON.stringify(initial.state),
      initial.revision,
    ]),
    false,
  );
  await one("warroom_project_save($1,'aaaaaaaaaaaaaaaa',$2,0,'{}')", [
    secret,
    JSON.stringify({ invite: "ABCDEF", members: [] }),
  ]);
  for (const code of ["ABCDEF", "11223344556677"])
    await assert.rejects(one("warroom_room_get($1)", [code]), /room not found/);
});
