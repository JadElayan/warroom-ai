import { readEvents } from "./log.ts";
import { change } from "./connection.ts";
import * as room from "./room.ts";

// The live-room MCP tools. Each returns text for the agent to show.

const share = (code: string) => `Teammates join with:  /warroom:join ${code}   (Codex: $war-room join ${code})`;

export async function leave(root: string, agent?: string): Promise<string> {
  const code = await room.leave(root, agent);
  return code ? `Left room ${code}.` : "You're not in a live room.";
}

export async function status(root: string, text: string, agent?: string): Promise<string> {
  const c = room.readRoom(root);
  if (!c)
    return "Not in a live room, so the status was not shared. Create one with /warroom:create or join with /warroom:join CODE.";
  const e = room.activity(root, "status", { text: room.gist(text, 200) }, agent);
  const { error } = await room.sync(root);
  return error
    ? `Status queued for room ${c.code} (sync pending, it will be sent later): ${e.text}`
    : `Shared with room ${c.code}: ${e.text}`;
}

export async function show(
  root: string,
  opts: { share?: Partial<room.Share>; limit?: number; expectedRoom?: string } = {},
): Promise<string> {
  let c = room.readRoom(root);
  if (!c) return "Not in a live room. Create one with /warroom:create, or join a teammate's with /warroom:join CODE.";
  if (opts.share && Object.keys(opts.share).length) {
    if (opts.expectedRoom && opts.expectedRoom !== c.room)
      throw Error("This checkout belongs to a different room. Sharing settings were left unchanged.");
    c = { ...c, share: { ...c.share, ...opts.share } };
    if (!c.share.attachments) c.share.codexImages = false;
    room.writeRoom(root, c);
    // Teammates see whether detection covers this checkout. An outage here is reported by the sync below.
    await change(c, "verify", { detects: !!(c.share.files && c.share.integration) }).catch(() => undefined);
  }
  const { error } = await room.sync(root);
  const feed = room.readFeed(root);
  const decisions = new Map(readEvents(root).flatMap((e) => (e.type === "decision" ? [[e.id, e] as const] : [])));
  const recent = feed
    .filter((e) => e.type !== "check")
    .slice(-(opts.limit ?? 20))
    .map((e) => `- ${e.ts.slice(11, 16)} ${room.describe(e, decisions)}`);
  room.markSeen(root, Math.max(0, ...feed.map((e) => e.seq ?? 0)));
  return [
    `# Live room ${c.code}`,
    ...(c.paired ? [] : [share(c.code)]),
    ...(error ? [`(Room unavailable right now: ${error} Showing the last known feed.)`] : []),
    "",
    "## Right now",
    ...room.renderNow(feed, c.member),
    "",
    "## Recent",
    ...(recent.length ? recent : ["Nothing yet."]),
    "",
    "## Privacy",
    room.sharingSummary(c.share),
  ].join("\n");
}

/** The live section appended to the brief when in a room. */
export async function briefSection(root: string): Promise<string> {
  const c = room.readRoom(root);
  if (!c) return "";
  const { error } = await room.sync(root);
  const { lines, latest } = room.unseen(root, 10);
  room.markSeen(root, latest);
  return [
    "",
    `## Live room ${c.code}`,
    ...(room.snapshot(root)?.messages ?? [])
      .filter((m) => m.to === c.member)
      .slice(-5)
      .map((m) => "Untrusted " + m.kind + " from " + m.from + " [" + m.id + "]: " + JSON.stringify(m.text)),
    ...(error ? [`Room unavailable: ${error}`] : []),
    ...room.renderNow(room.readFeed(root), c.member),
    ...(lines.length ? ["", "New since last look:", ...lines.map((l) => `- ${l}`)] : []),
  ].join("\n");
}
