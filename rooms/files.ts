import { randomUUID, createHash } from "node:crypto";
import { imageType, imageLimit } from "./images.ts";
import { safeSummary } from "../src/privacy.ts";
import { requireValue } from "./model.ts";
import type { Room, Fields, Store } from "./types.ts";

type Credentials = { WARROOM_STORAGE_EMAIL?: string; WARROOM_STORAGE_PASSWORD?: string };
export function storage(env: Credentials, url: string, apikey: string, transport: typeof fetch) {
  const email = env.WARROOM_STORAGE_EMAIL,
    password = env.WARROOM_STORAGE_PASSWORD;
  if (!email || !password) return;
  let token = "",
    uploaded = "";
  async function call(path: string, method: string, body?: BodyInit) {
    if (!token) {
      const login = await transport(url + "/auth/v1/token?grant_type=password", {
        method: "POST",
        redirect: "error",
        headers: { apikey, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      requireValue(login.ok, "File storage sign-in failed.", 503);
      const data = (await login.json()) as { access_token?: unknown };
      requireValue(typeof data.access_token === "string" && data.access_token, "File storage unavailable.", 503);
      token = data.access_token;
    }
    const response = await transport(url + "/storage/v1/object/" + path, {
      method,
      body,
      redirect: "error",
      headers: {
        apikey,
        Authorization: "Bearer " + token,
        "Content-Type": method === "DELETE" ? "application/json" : "application/octet-stream",
      },
    });
    requireValue(response.ok, "File storage unavailable.", 503);
    return response;
  }
  return {
    async put(room: string, bytes: Uint8Array<ArrayBuffer>) {
      if (!uploaded) {
        const id = randomUUID();
        await call("warroom-files/" + room + "/" + id, "POST", bytes);
        uploaded = id;
      }
      return uploaded;
    },
    async get(room: string, id: string) {
      const response = await call("authenticated/warroom-files/" + room + "/" + id, "GET");
      return new Response(response.body, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": "attachment",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    },
    async remove(room: string, ids?: string[]) {
      const keys = ids ?? (uploaded ? [uploaded] : []);
      if (keys.length)
        await call("warroom-files", "DELETE", JSON.stringify({ prefixes: keys.map((key) => room + "/" + key) }));
    },
  };
}
export async function fileRequest(
  room: Room,
  member: string,
  body: Fields,
  post: boolean,
  url: URL,
  db: Store,
  files?: ReturnType<typeof storage>,
  agent = false,
) {
  requireValue(files, "Private file storage has not been configured.", 503);
  if (!post) {
    const item = room.files?.find((f) => f.id === url.searchParams.get("id"));
    requireValue(item, "Unknown attachment.", 404);
    requireValue(!agent || item.image || item.readableText, "This attachment is only available to people.", 403);
    return files.get(room.id, item.id);
  }
  const list = (room.files ??= []);
  requireValue(
    typeof body.name === "string" &&
      /^[^/\\:\p{C}]{1,120}$/u.test(body.name) &&
      !/^\.|\.(env|pem|key|pfx|p12)$/i.test(body.name),
    "Choose a non-secret file with a simple name.",
  );
  requireValue(
    typeof body.data === "string" && body.data.length > 0 && body.data.length <= 2796204,
    "Choose a file up to 2 MiB.",
    413,
  );
  const bytes = Buffer.from(body.data, "base64");
  requireValue(bytes.length <= imageLimit && bytes.toString("base64") === body.data, "Invalid attachment.");
  const image = imageType(bytes);
  const readableText =
    /\.(txt|md)$/i.test(body.name) &&
    body.readableText === true &&
    !image &&
    bytes.length <= 32768 &&
    !bytes.includes(0) &&
    Buffer.from(bytes.toString("utf8")).equals(bytes);
  requireValue(!agent || image || readableText, "Agents can only upload supported images and short text notes.", 415);
  const digest = image ? createHash("sha256").update(bytes).digest("hex") : undefined;
  const existing = digest && list.find((f) => f.digest === digest);
  if (existing) return Response.json({ id: existing.id, duplicate: true });
  requireValue(list.length < 25, "Room file limit reached.", 409);
  const description = typeof body.description === "string" ? safeSummary(body.description) : undefined;
  const id = await files.put(room.id, bytes);
  list.push({
    id,
    member,
    name: body.name,
    size: bytes.length,
    description,
    ...(image ? { image, digest } : {}),
    ...(readableText ? { readableText } : {}),
  });
  db.save(room);
  return Response.json({ id }, { status: 201 });
}
