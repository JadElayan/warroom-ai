import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmp } from "./helpers.ts";
import { analyze } from "../src/analyze.ts";
import { checkoutMap, observations } from "../src/project-map.ts";

const route = "app/api/signup/route.ts";
const provided = (source: string, file = route) => analyze(file, source).api[0];
const read = (source: string) => analyze("ui/Signup.tsx", source).api[0];

test("route handlers and fetch clients become method, route and key names only", () => {
  const api = provided(`export async function POST(req: Request) {
    const body = await req.json();
    if (!body.email) return Response.json({ error: "Missing hunter2" }, { status: 400 });
    return Response.json({ id: 42, email: "ana@example.com" });
  }`);
  assert.deepEqual(
    [api?.method, api?.route, api?.role, api?.fields],
    ["POST", "/api/signup", "provider", ["id", "email"]],
  );
  assert.doesNotMatch(JSON.stringify(api), /ana@|hunter2|42/);
  const use = read(`export function Signup() {
    async function go() {
      const res = await fetch("/api/signup?plan=pro-9931", { method: "POST", body: "{}" });
      const data = await res.json();
      if (!res.ok) return show(data.error);
      show(data.userId, data?.email);
    }
    return <button onClick={go}>Join</button>;
  }`);
  assert.deepEqual(
    [use?.method, use?.route, use?.role, use?.fields],
    ["POST", "/api/signup", "consumer", ["userId", "email"]],
  );
  assert.doesNotMatch(JSON.stringify(use), /9931/);
});

test("arrow handlers, route groups and Express handlers are recognized", () => {
  const arrow = "export const GET = async () => NextResponse.json({ name: 1 });";
  assert.deepEqual(provided(arrow, "web/app/(main)/api/users/[id]/route.ts")?.route, "/api/users/[id]");
  const express = provided('app.post("/api/users/:id", (req, res) => res.status(201).json({ name: 1 }));', "api.js");
  assert.deepEqual([express?.route, express?.fields], ["/api/users/[id]", ["name"]]);
});

test("incomplete response shapes stay unknown instead of inventing missing fields", () => {
  const handler = (body: string) => `export function POST() { ${body} }`;
  for (const body of [
    "return Response.json({ ...user, id: 1 });",
    "return Response.json({ [key]: 1, id: 1 });",
    "return Response.json(user);",
    "if (cached) return Response.json({ cached: 1 }); return Response.json({ id: 1 });",
    "return Response.json({ id: 1 }, { status: code });",
    "return Response.json({ id: 1 }, options);",
    "return Response.json({ a, b, c, d, e, f, g, h, i, j, k });",
  ])
    assert.deepEqual(provided(handler(body))?.fields, [], body);
});

test("a reused variable name in another function does not leak fields between endpoints", () => {
  const { api } = analyze(
    "client.ts",
    `async function a() { const r = await fetch("/api/one"); const data = await r.json(); return data.first; }
     async function b() { const r = await fetch("/api/two"); const data = await r.json(); return data.second; }`,
  );
  assert.deepEqual(
    api.map((ref) => ref.fields),
    [["first"], ["second"]],
  );
});

test("concrete IDs, outside hosts, computed paths, credentials and broken syntax are not shared", () => {
  for (const call of [
    'fetch("/api/users/84213")',
    'fetch("https://api.example.com/users")',
    "fetch(url)",
    "fetch(`/api/user-${id}`)",
    'fetch("/api/users", options)',
    'fetch("/api/users", { ...options })',
  ])
    assert.equal(read(call), undefined, call);
  assert.deepEqual(read('const { token, name } = await (await fetch("/api/me")).json();')?.fields, ["name"]);
  assert.deepEqual(analyze("ui.tsx", 'fetch("/api/users"); const = ').api, []);
});

test("migrations and queries report table and column names without strings or function bodies", () => {
  const changes = (sql: string) =>
    analyze("db/001.sql", sql).db.flatMap((d) => (d.role === "changes" ? d.changes : []));
  assert.deepEqual(
    changes(
      "-- don't\nupdate users set plan = 'drop table users;';\nalter table public.users rename column email to address;",
    ),
    [{ kind: "rename-column", column: "email", renamedTo: "address" }],
  );
  assert.deepEqual(changes("insert into notes values ('; drop table users;');"), []);
  assert.deepEqual(changes("create function f() returns void as $$ drop table users; $$ language sql;"), []);
  const [query] = analyze("db.ts", 'await db.from("users").select("id, email").eq("email", "ana@example.com")').db;
  assert.ok(query?.role === "uses");
  assert.deepEqual([query.identity.table, query.columns, query.operation], ["users", ["id", "email"], "select"]);
  assert.doesNotMatch(JSON.stringify(query), /ana@/);
});

test("the checkout scan skips dependencies, builds, hidden files, links, secrets and large files", () => {
  const root = tmp("scan");
  const source = 'export function Card() { return process.env.API_URL }\nfetch("/api/cards");';
  for (const dir of ["src", "node_modules/x", "dist", ".next"]) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "card.ts"), source);
  }
  writeFileSync(join(root, ".env"), "API_URL=https://private.example");
  writeFileSync(join(root, "src/credentials.ts"), source);
  writeFileSync(join(root, "src/large.ts"), source + "\n//" + "x".repeat(100000));
  symlinkSync(join(root, "src"), join(root, "linked"), "junction");
  const map = checkoutMap(root);
  assert.deepEqual(
    map.map((m) => m.file),
    ["src/card.ts"],
  );
  assert.deepEqual([map[0]?.symbols, map[0]?.environment, map[0]?.api], [["Card"], ["API_URL"], ["GET /api/cards"]]);
  assert.doesNotMatch(JSON.stringify(map), /private\.example/);
  assert.deepEqual(observations(root, ["../outside.ts", "src/missing.ts", "node_modules/x/card.ts"]), {
    api: [],
    db: [],
  });
});
