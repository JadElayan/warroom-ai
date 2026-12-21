import assert from "node:assert/strict";
import { test } from "node:test";
import * as z from "zod/v4";
import { GET, POST } from "../web/app/api/rooms/[[...path]]/route.ts";

// A fake Supabase that implements the secret-gated RPCs in memory.
function fakeSupabase(secret: string) {
  const rows = new Map<string, { id: string; state: unknown; revision: number; digests: string[] }>();
  const calls: string[] = [];
  const transport = (url: string, init: RequestInit) => {
    const name = url.split("/rpc/")[1]!;
    assert.equal(typeof init.body, "string");
    const args = JSON.parse(init.body as string) as {
      p_secret: string;
      p_id: string;
      p_revision: number;
      p_digest: string;
      p_state: unknown;
      p_digests: string[];
    };
    calls.push(name);
    if (args.p_secret !== secret) return Promise.resolve(new Response("{}", { status: 403 }));
    const out = (r: { id: string; state: unknown; revision: number }) => ({
      id: r.id,
      state: r.state,
      revision: r.revision,
    });
    let result: unknown;
    if (name === "warroom_project_get") result = rows.has(args.p_id) ? [out(rows.get(args.p_id)!)] : [];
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
    return Promise.resolve(Response.json(result));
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
      const url = "https://warroom.example/api/rooms" + path;
      const req = new Request(url, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: body ? JSON.stringify(body) : undefined,
      });
      const res = await (body ? POST : GET)(req);
      return { status: res.status, data: (await res.json()) as import("./host.ts").TestResult };
    };
    const created = await call("", { person: "Ana", name: "Demo", goal: "Ship signup" });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const room = await call("/" + created.data.room, undefined, created.data.token);
    assert.equal(room.data.name, "Demo");
    const ben = await call("/join", { person: "Ben", invite: room.data.invite });
    assert.equal(ben.status, 200, JSON.stringify(ben.data));
    assert.equal(fake.rows.get(created.data.room)!.revision, 2);
    assert.equal((await call("/" + created.data.room, undefined, "bad")).status, 401);
    const owner = created.data.token,
      id = "/" + created.data.room;
    const code = "a".repeat(64);
    assert.equal((await call(id + "/protect", { code }, owner)).status, 200);
    const restored = await call("/recover", { code });
    assert.equal(restored.data.length, 1);
    assert.equal((await call(id, undefined, restored.data[0]!.token)).data.members.length, 2);
    assert.equal((await call("/recover", { code: "b".repeat(64) })).status, 404);
    const notes = await Promise.all(
      ["Design", "Video"].map((message) => call(id + "/act", { action: "note", message }, owner)),
    );
    assert.ok(notes.every((r) => r.status === 200));
    assert.deepEqual(
      (await call(id, undefined, owner)).data.events
        .slice(-2)
        .map((e: { message: string }) => e.message)
        .sort(),
      ["Design", "Video"],
    );
    assert.equal((await call("/join", { person: "Bad code", invite: "XXXXXX" })).status, 404);
    const participants = [owner, ben.data.token];
    for (const [i, token] of participants.entries()) {
      assert.equal(
        (await call(id + "/act", { action: "add", title: "Order " + String(i), acceptance: "Preview works" }, token))
          .status,
        200,
      );
      const order = (await call(id, undefined, token)).data.orders[i];
      assert.ok(order);
      assert.equal((await call(id + "/act", { action: "claim", id: order.id }, token)).status, 200);
    }
    const orders = (await call(id, undefined, owner)).data.orders;
    const reservations = await Promise.all(
      participants.map((token, i) =>
        call(id + "/act", { action: "intent", id: orders[i]?.id, files: ["Signup.tsx"] }, token),
      ),
    );
    assert.ok(reservations.every((r) => r.status === 200));
    assert.deepEqual(reservations.map((r) => "mayStart" in r.data && r.data.mayStart === true).sort(), [false, true]);
    assert.ok((await call(id, undefined, owner)).data.orders.every((o) => o.intent?.files.includes("Signup.tsx")));
    assert.equal(
      (await call(id + "/act", { action: "add", title: "Second caller", acceptance: "works" }, owner)).status,
      200,
    );
    const reviewOrders = (await call(id, undefined, owner)).data.orders;
    assert.ok(reviewOrders[0] && reviewOrders[1] && reviewOrders[2]);
    const callerA = reviewOrders[0].id,
      provider = reviewOrders[1].id,
      callerB = reviewOrders[2].id;
    assert.equal((await call(id + "/act", { action: "claim", id: callerB }, owner)).status, 200);
    const identity = { resolution: "resolved", declaration: "src/lib.ts", symbol: "run", revision: "abcdef1" };
    const consumer = {
      role: "calls",
      identity,
      site: { line: 1, column: 1 },
      language: "typescript",
      argumentCount: 1,
      spread: "none",
      arguments: [{ position: 0, state: "present" }],
      returnUse: "ignored",
      overload: { resolution: "single" },
      complete: true,
      evidenceFile: "src/caller.ts",
    };
    const changed = {
      role: "changes",
      identity,
      changes: [{ kind: "parameter-type", position: 0 }],
      overload: { resolution: "single" },
      rest: "none",
      complete: true,
      evidenceFile: "src/lib.ts",
    };
    for (const order of [callerA, callerB])
      assert.equal(
        (await call(id + "/act", { action: "intent", id: order, functionContracts: [consumer] }, owner)).status,
        200,
      );
    assert.equal(
      (await call(id + "/act", { action: "intent", id: provider, functionContracts: [changed] }, ben.data.token))
        .status,
      200,
    );
    const review = await call(id + "/act", { action: "function-review" }, ben.data.token);
    const candidates = z.object({ candidates: z.array(z.object({ id: z.string() })) }).parse(review.data).candidates;
    assert.equal(candidates.length, 2);
    const results = await Promise.all(
      candidates.map((candidate, i) =>
        call(
          id + "/act",
          { action: "function-assess", candidate: candidate.id, verdict: i ? "incompatible" : "compatible" },
          ben.data.token,
        ),
      ),
    );
    assert.ok(
      results.every((result) => result.status === 200),
      JSON.stringify(results),
    );
    const saved = (await call(id, undefined, owner)).data.orders.find((order) => order.id === provider);
    const savedData = z
      .object({
        intent: z.object({
          functionContracts: z.array(z.object({ changes: z.array(z.object({ assessments: z.array(z.unknown()) })) })),
        }),
      })
      .parse(saved);
    assert.equal(savedData.intent.functionContracts[0]?.changes[0]?.assessments.length, 2);
    const refreshed = await call(id + "/act", { action: "function-review" }, ben.data.token);
    const freshCandidates = z
      .object({ candidates: z.array(z.object({ id: z.string(), caller: z.string() })) })
      .parse(refreshed.data).candidates;
    const sameCaller = freshCandidates.find((candidate) => candidate.caller === callerA);
    assert.ok(sameCaller);
    assert.equal(
      (
        await call(
          id + "/act",
          { action: "function-assess", candidate: sameCaller.id, verdict: "unknown" },
          ben.data.token,
        )
      ).status,
      200,
    );
    const afterUnknown = await call(id + "/act", { action: "function-review" }, ben.data.token);
    const concurrentCandidates = z
      .object({ candidates: z.array(z.object({ id: z.string(), caller: z.string() })) })
      .parse(afterUnknown.data).candidates;
    const concurrentCaller = concurrentCandidates.find((candidate) => candidate.caller === callerA);
    assert.ok(concurrentCaller);
    const competing = await Promise.all(
      ["compatible", "incompatible"].map((verdict) =>
        call(id + "/act", { action: "function-assess", candidate: concurrentCaller.id, verdict }, ben.data.token),
      ),
    );
    assert.deepEqual(competing.map((result) => result.status).sort(), [200, 400]);
    process.env.WARROOM_HOST_SECRET = "wrong".repeat(10);
    assert.equal((await call("/" + created.data.room, undefined, created.data.token)).status, 503);
  } finally {
    globalThis.fetch = realFetch;
    process.env.WARROOM_HOST_SECRET = secret;
  }
});
