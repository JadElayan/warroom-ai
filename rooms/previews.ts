import type { Room, Store } from "./types.ts";
import * as z from "zod/v4";
import { act } from "./model.ts";

export async function resolvePreview(
  pr: string,
  get: (path: string, options: RequestInit) => Promise<Response> = fetch,
) {
  const match = pr.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)$/);
  if (!match) throw Error("Invalid GitHub PR");
  const base = "https://api.github.com/repos/" + String(match[1]) + "/" + String(match[2]);
  async function json(path: string) {
    const res = await get(base + path, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "WarRoom-preview" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw Error("GitHub returned " + String(res.status));
    return res.json() as Promise<unknown>;
  }
  const { head } = z.object({ head: z.object({ sha: z.string() }) }).parse(await json("/pulls/" + String(match[3])));
  if (!/^[a-f0-9]{40}$/.test(head.sha)) throw Error("Missing PR revision");
  const deployments = z
    .array(z.object({ id: z.number(), sha: z.string(), environment: z.string() }))
    .parse(await json("/deployments?sha=" + head.sha + "&per_page=20"));
  const deployment = deployments.find(
    (d: { sha: string; environment: string; id: number }) =>
      d.sha === head.sha && /preview/i.test(d.environment) && Number.isSafeInteger(d.id),
  );
  if (!deployment) return { state: "Waiting for preview", sha: head.sha };
  const [status] = z
    .array(z.object({ state: z.string(), environment_url: z.string().nullish() }))
    .parse(await json("/deployments/" + String(deployment.id) + "/statuses?per_page=1"));
  if (status?.state === "success" && status.environment_url && /^https:\/\//.test(status.environment_url))
    return { state: "Ready", sha: head.sha, url: new URL(status.environment_url).href };
  return { state: "Preview " + (status?.state || "pending"), sha: head.sha };
}
export function duePreview(room: Room, now: number) {
  return room.orders.find((o) => !o.done && o.preview && (!o.preview.checked || now - o.preview.checked > 60000));
}
// Re-read after network I/O. A concurrent handoff must win over this poll.
export async function checkPreview(db: Store, room: Room, resolve = resolvePreview) {
  const order = duePreview(room, Date.now());
  if (!order?.preview) return;
  const { pr } = order.preview;
  order.preview.checked = Date.now();
  db.save(room);
  let result;
  try {
    result = await resolve(pr);
  } catch {
    result = { state: "Could not verify public GitHub deployment" };
  }
  const latest = db.read(room.id),
    current = latest.orders.find((o) => o.id === order.id);
  if (!current || current.done || current.preview?.pr !== pr) return;
  Object.assign(current.preview, result);
  const owner = latest.members.find((m) => m.id === current.owner);
  if (owner && "url" in result && result.url)
    act(latest, owner, {
      action: "finish",
      id: current.id,
      message: current.preview.summary,
      artifact: result.url,
      verifiedPreview: true,
    });
  db.save(latest);
}
