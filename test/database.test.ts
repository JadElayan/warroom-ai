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
