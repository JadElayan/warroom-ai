import assert from "node:assert/strict";
import * as z from "zod/v4";
import { hostedApi } from "../rooms/host.ts";
import { act, hash } from "../rooms/model.ts";
import type { Order, PrivateMember, Room } from "../rooms/types.ts";

const text = z.record(z.string(), z.unknown());
export const token = (id: string) => id.repeat(64);
const member = (id: string): PrivateMember => ({
  id,
  name: id,
  synced: null,
  credential: hash(token(id)),
  agentKey: hash(token(id === "a" ? "d" : "e")),
});
export const order = (id: string, owner: string): Order => ({
  id,
  title: id,
  owner,
  acceptance: "verify",
  after: "",
  done: false,
  artifact: "",
});
export const api = { method: "GET", route: "/users", service: "accounts", fields: ["name"], fieldsComplete: true };
export function fixture() {
  const a = member("a"),
    b = member("b"),
    c = member("c");
  const room: Room = {
    id: "aaaaaaaaaaaaaaaa",
    name: "test",
    goal: "",
    deadline: "",
    repo: "",
    invite: "invite",
    members: [a, b, c],
    events: [],
    orders: [order("a1", "a"), order("b1", "b")],
  };
  act(
    room,
    a,
    {
      action: "intent",
      id: "a1",
      contracts: [{ ...api, role: "consumer", impact: "unknown", evidenceFile: "src/client.ts" }],
    },
    1,
  );
  act(
    room,
    b,
    {
      action: "intent",
      id: "b1",
      contracts: [{ ...api, role: "provider", impact: "breaking", evidenceFile: "src/server.ts" }],
    },
    1,
  );
  let row = { id: room.id, state: room, revision: 1 };
  const transport = (url: string, init: RequestInit): Promise<Response> => {
    const name = url.split("/rpc/")[1];
    if (typeof init.body !== "string") throw Error("Expected JSON RPC body.");
    const args = text.parse(JSON.parse(init.body) as unknown);
    if (name === "warroom_project_get") return Promise.resolve(Response.json([structuredClone(row)]));
    if (name === "warroom_project_save") {
      if (args.p_revision !== row.revision) return Promise.resolve(Response.json(false));
      row = { id: room.id, state: args.p_state as Room, revision: row.revision + 1 };
      return Promise.resolve(Response.json(true));
    }
    throw Error(`Unexpected RPC ${String(name)}`);
  };
  const call = async (body: Record<string, unknown>, who = "a", paired = false) => {
    const req = new Request(`https://room.example/api/rooms/${room.id}/act`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token(who)}`,
        ...(paired ? { "x-warroom-client": "paired" } : {}),
      },
      body: JSON.stringify(body),
    });
    const response = await hostedApi(
      req,
      { SUPABASE_URL: "https://example.invalid", SUPABASE_KEY: "test", WARROOM_HOST_SECRET: "x".repeat(64) },
      transport as typeof fetch,
    );
    return { status: response.status, data: text.parse((await response.json()) as unknown) };
  };
  const rpc = async (method: string, params: object) => {
    const req = new Request(`https://room.example/api/rooms/${room.id}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token("d")}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const response = await hostedApi(
      req,
      { SUPABASE_URL: "https://example.invalid", SUPABASE_KEY: "test", WARROOM_HOST_SECRET: "x".repeat(64) },
      transport as typeof fetch,
    );
    return text.parse((await response.json()) as unknown);
  };
  const candidates = async () => {
    const r = await call({ action: "resolution-candidates", id: "a1" });
    return z
      .object({
        revision: z.number(),
        truncated: z.boolean(),
        candidates: z.array(
          z.object({
            id: z.string(),
            orders: z.array(z.string()),
            source: z.object({
              evidence: z.array(z.string()),
              participants: z.array(z.object({ orderId: z.string(), memberId: z.string().optional() })),
            }),
            references: z.array(z.object({ order: z.string(), kind: z.string(), reference: z.unknown() })),
          }),
        ),
      })
      .parse(r.data);
  };
  const propose = async () => {
    const x = await candidates();
    const candidate = x.candidates[0];
    assert.ok(candidate);
    return call({ action: "resolution-propose", id: "a1", candidate: candidate.id, expectedRoomRevision: x.revision });
  };
  const list = async () => {
    const r = await call({ action: "resolution-list" });
    return z
      .object({
        revision: z.number(),
        plans: z.array(z.looseObject({ id: z.string(), version: z.number(), status: z.string() })),
      })
      .parse(r.data);
  };
  const review = async (id: string, who = "a") => {
    const r = await call({ action: "resolution-review", id }, who);
    return z.object({ revision: z.number(), candidate: z.string(), version: z.number() }).parse(r.data);
  };
  const vote = async (id: string, who: string, decision = "approve") => {
    const x = await review(id, who);
    return call(
      {
        action: "resolution-decide",
        id,
        version: x.version,
        candidate: x.candidate,
        expectedRoomRevision: x.revision,
        decision,
      },
      who,
    );
  };
  const external = (change: (next: Room) => void) => {
    const next = structuredClone(row.state);
    change(next);
    row = { ...row, state: next, revision: row.revision + 1 };
  };
  return { room, call, rpc, candidates, propose, list, review, vote, current: () => row, external };
}
