import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore Plain JS handler shared by Vercel and Cloudflare.
import { GET, POST } from "../api/rooms.js";

// A fake Supabase that implements the secret-gated RPCs in memory.
function fakeSupabase(secret: string) {
  const rows = new Map<string, { id: string; state: unknown; revision: number; digests: string[] }>();
  const calls: string[] = [];
  const transport = async (url: string, init: RequestInit) => {
    const name = url.split("/rpc/")[1] ?? "";
    const args = JSON.parse(String(init.body));
    calls.push(name);
    if (args.p_secret !== secret) return new Response("{}", { status: 403 });
    const out = (r: any) => ({ id: r.id, state: r.state, revision: r.revision });
    let result: unknown;
    if (name === "warroom_project_get") result = rows.has(args.p_id) ? [out(rows.get(args.p_id))] : [];
    else if (name === "warroom_project_recover")
      result = [...rows.values()].filter((r) => r.digests.includes(args.p_digest)).map(out);
    else if (name === "warroom_project_save") {
      const cur = rows.get(args.p_id);
      if (args.p_revision === 0 ? cur : cur?.revision !== args.p_revision) result = false;
      else {
        rows.set(args.p_id, {
          id: args.p_id,
          state: args.p_state,
          revision: (cur?.revision || 0) + 1,
          digests: args.p_digests,
        });
        result = true;
      }
    } else if (name === "warroom_project_delete")
      result = rows.get(args.p_id)?.revision === args.p_revision ? rows.delete(args.p_id) : false;
    return Response.json(result);
  };
  return { rows, calls, transport };
}

test("hosted handler stores rooms through secret-gated RPCs", async () => {
  const secret = "s".repeat(64);
  const fake = fakeSupabase(secret);
  const realFetch = globalThis.fetch;
  Object.assign(process.env, {
    SUPABASE_URL: "https://db.example",
    SUPABASE_KEY: "sb_publishable_x",
    WARROOM_HOST_SECRET: secret,
  });
  globalThis.fetch = fake.transport as typeof fetch;
  try {
    const call = async (path: string, body?: unknown, token = "") => {
      // Vercel delivers rewritten paths as /api/rooms?path=...
      const url = "https://warroom.example/api/rooms" + (path ? "?path=" + path.slice(1) : "");
      const req = new Request(url, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: body ? JSON.stringify(body) : undefined,
      });
      const res = await (body ? POST : GET)(req);
      return { status: res.status, data: await res.json() };
    };
    const created = await call("", { person: "Ana", name: "Demo", goal: "Ship signup" });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const room = await call("/" + created.data.room, undefined, created.data.token);
    assert.equal(room.data.name, "Demo");
    const ben = await call("/" + created.data.room + "/join", { person: "Ben", invite: room.data.invite });
    assert.equal(ben.status, 200, JSON.stringify(ben.data));
    assert.equal(fake.rows.get(created.data.room)!.revision, 2);
    assert.equal((await call("/" + created.data.room, undefined, "bad")).status, 401);
    process.env.WARROOM_HOST_SECRET = "wrong".repeat(10);
    assert.equal((await call("/" + created.data.room, undefined, created.data.token)).status, 503);
  } finally {
    globalThis.fetch = realFetch;
    process.env.WARROOM_HOST_SECRET = secret;
  }
});
