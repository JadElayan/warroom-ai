import { readEvents } from "./log.ts";
import * as room from "./room.ts";

// The live-room MCP tools. Each returns text for the agent to show.

const share = (code: string) =>
  `Teammates join with:  /warroom:join ${code}   (Codex: $war-room join ${code})`;

export async function create(root: string, agent?: string, relay?: string): Promise<string> {
  try {
    const c = await room.create(root, agent, relay);
    return [
      `Created live room ${c.code}.`,
      share(c.code),
      "",
      room.sharingSummary(c.share),
    ].join("\n");
  } catch (err) {
    return `Could not create a room: ${(err as Error).message}`;
  }
}

export async function join(root: string, code: string, agent?: string, relay?: string): Promise<string> {
  if (!room.normalizeCode(code)) return "Give the room code, such as /warroom:join K7Q2XM.";
  try {
    const c = await room.joinRoom(root, code, agent, relay);
    const feed = room.readFeed(root);
    return [
      `Joined live room ${c.code}. Teammates' updates now reach this agent as they happen.`,
      "",
      "Right now:",
      ...room.renderNow(feed, c.member),
      "",
      room.sharingSummary(c.share),
    ].join("\n");
  } catch (err) {
    const msg = (err as Error).message;
    return /not found/i.test(msg)
      ? `No room ${room.normalizeCode(code)}. Check the code with whoever created it.`
      : `Could not join: ${msg}`;
  }
}

export async function leave(root: string, agent?: string): Promise<string> {
  const code = await room.leave(root, agent);
  return code
    ? `Left room ${code}. Decisions stay in .warroom/log.jsonl; share them through git as before.`
    : "You're not in a live room.";
}

export async function status(root: string, text: string, agent?: string): Promise<string> {
  const c = room.readRoom(root);
  if (!c) return "Not in a live room, so the status was not shared. Create one with /warroom:create or join with /warroom:join CODE.";
  const e = room.activity(root, "status", { text: room.gist(text, 200) }, agent);
  const { error } = await room.sync(root);
  return error ? `Status queued for room ${c.code} (relay unreachable, it will be sent later): ${e.text}` : `Shared with room ${c.code}: ${e.text}`;
}

export async function show(
  root: string,
  opts: { share?: Partial<room.Share>; limit?: number } = {},
): Promise<string> {
  let c = room.readRoom(root);
  if (!c) return "Not in a live room. Create one with /warroom:create, or join a teammate's with /warroom:join CODE.";
  if (opts.share && Object.keys(opts.share).length) {
    c = { ...c, share: { ...c.share, ...opts.share } };
    room.writeRoom(root, c);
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
    share(c.code),
    ...(error ? [`(Relay unreachable right now: ${error} Showing the last known feed.)`] : []),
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
    ...(error ? [`Relay unreachable: ${error}`] : []),
    ...room.renderNow(room.readFeed(root), c.member),
    ...(lines.length ? ["", "New since last look:", ...lines.map((l) => `- ${l}`)] : []),
  ].join("\n");
}
