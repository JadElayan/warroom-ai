import type { Room, Store } from "./types.ts";
import { roomChanges } from "./changes.ts";
type Snapshot = { delta?: boolean; id: string; state: Room; revision: number };
import { storage } from "./files.ts";
type Env = Parameters<typeof storage>[0] & {
  SUPABASE_URL?: string;
  SUPABASE_KEY?: string;
  WARROOM_HOST_SECRET?: string;
};
import { roomApi } from "./api.ts";
import { hash, requireValue } from "./model.ts";
// The shared room model mutates a request-local snapshot. Compare-and-swap
// commits stop simultaneous agents in different regions overwriting each other.
export async function hostedApi(
  request: Request,
  env: Env,
  transport = fetch,
  defer?: (work: () => Promise<void>) => void,
) {
  const fail = (message: string, status: number) =>
    Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  const path = new URL(request.url).pathname;
  const route = path.match(/^\/api\/rooms(?:\/([a-f0-9]{16}|recover|join)(?:\/[a-z]+)?)?$/);
  if (!route) return fail("Unknown endpoint.", 404);
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY || !env.WARROOM_HOST_SECRET)
    return fail("Room storage has not been configured.", 503);
  const apikey = env.SUPABASE_KEY;
  const id = route[1],
    controller = request.body?.getReader(),
    chunks = [];
  let size = 0;
  if (controller)
    for (;;) {
      const { done, value } = await controller.read();
      if (done) break;
      size += value.length;
      if (size > (path.endsWith("/file") ? 2800000 : 32768)) {
        await controller.cancel();
        return fail("Request too large.", 413);
      }
      chunks.push(value);
    }
  const bytes = chunks.length ? await new Blob(chunks).arrayBuffer() : undefined;
  if (bytes && !request.headers.get("content-type")?.includes("application/json")) return fail("Expected JSON.", 415);
  const clone = () => new Request(request.url, { method: request.method, headers: request.headers, body: bytes });
  const base = env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/";
  async function rpc<T>(name: string, args: object): Promise<T> {
    const res = await transport(base + name, {
      method: "POST",
      redirect: "error",
      headers: {
        apikey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_secret: env.WARROOM_HOST_SECRET, ...args }),
    });
    if (!res.ok) {
      console.error(
        "Storage RPC failed",
        name,
        res.status,
        ((await res.json().catch(() => ({}))) as { code?: string }).code,
      );
      throw Error("Room storage unavailable");
    }
    return res.json() as Promise<T>;
  }
  const files = storage(env, env.SUPABASE_URL.replace(/\/$/, ""), apikey, transport);
  let committed = false;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      let records: Snapshot[] = [];
      if (id === "join") {
        const { invite } = (await clone().json()) as Record<string, unknown>;
        requireValue(typeof invite === "string" && invite.length >= 6, "Invalid code");
        records = await rpc("warroom_project_recover", { p_digest: hash("invite:" + invite) });
      } else if (id === "recover") {
        const { code } = (await clone().json()) as Record<string, unknown>;
        requireValue(typeof code === "string" && /^[a-f0-9]{64}$/.test(code), "Invalid recovery key.");
        records = await rpc("warroom_project_recover", { p_digest: hash(code) });
      } else if (id) records = await rpc("warroom_project_get", { p_id: id });
      const snapshots = new Map(records.map((r) => [r.id, r.state]));
      const pending: { dirty?: Room; removed?: string } = {};
      const db: Store = {
        atomicRevision: true,
        revision: (key) => records.find((record) => record.id === key)?.revision,
        findRecovery: () => [...snapshots.keys()],
        read(key) {
          const snapshot = snapshots.get(key);
          requireValue(snapshot, "Unknown room.", 404);
          return structuredClone(snapshot);
        },
        save(room) {
          pending.dirty = room;
          snapshots.set(room.id, structuredClone(room));
        },
        remove(key) {
          pending.removed = key;
        },
      };
      const result = await roomApi(
        clone(),
        db,
        env.SUPABASE_KEY.startsWith("sb_publishable_") ? { url: env.SUPABASE_URL, key: env.SUPABASE_KEY } : undefined,
        files,
        defer && request.method === "GET"
          ? () => {
              defer(async () => {
                await hostedApi(new Request(request.url, { headers: request.headers }), env, transport);
              });
            }
          : undefined,
      );
      const { dirty, removed } = pending;
      if (!result.ok || (!dirty && !removed)) return result;
      const original = records.find((r) => r.id === (removed || dirty?.id));
      const rev = original?.revision ?? 0;
      const patch = original && dirty ? roomChanges(original.state, dirty) : undefined;
      if (patch?.length === 0 && !removed) return result;
      const partial = original?.delta && patch && JSON.stringify(patch).length < JSON.stringify(dirty).length;
      if (removed) {
        if (await rpc<boolean>("warroom_project_delete", { p_id: removed, p_revision: rev })) {
          await files
            ?.remove(
              removed,
              records[0]?.state.files?.map((f) => f.id),
            )
            .catch(() => {
              console.error("Attachment cleanup failed");
            });
          return result;
        }
      } else if (
        dirty &&
        (await rpc<boolean>(partial ? "warroom_project_patch" : "warroom_project_save", {
          p_id: dirty.id,
          ...(partial ? { p_patch: patch } : { p_state: dirty }),
          p_revision: rev,
          p_digests: [hash("invite:" + dirty.invite), ...dirty.members.map((m) => m.recovery).filter(Boolean)],
        }))
      ) {
        committed = true;
        return result;
      }
    }
    return fail("Room changed during this request. Retry.", 409);
  } catch (e) {
    const err = e as Error & { status?: number };
    return fail(err.status ? err.message : "Hosted room storage unavailable.", err.status || 503);
  } finally {
    if (id && !committed && path.endsWith("/file"))
      await files?.remove(id).catch(() => {
        console.error("Attachment cleanup failed");
      });
  }
}
