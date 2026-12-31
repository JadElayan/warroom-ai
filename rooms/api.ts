import { projectProgress } from "./project-summary.ts";
import { consolidate } from "./membership.ts";
import { fileRequest, type storage } from "./files.ts";
import { activeDesktop, chat } from "./chat.ts";
import { checkEdit, integrationNotes, preflight, staleFiles } from "./preflight.ts";
import { visibleFunctionReviewCandidates } from "./function-review.ts";
import { visibleComponentReviewCandidates } from "./component-review.ts";
import { resolutionOperation } from "./resolution-plans.ts";
import { handleAgent } from "./agent.ts";
import type { Store } from "./types.ts";
import { ingest, remember } from "./updates.ts";
import {
  hash,
  create,
  joinRoom,
  identify,
  view,
  requireValue,
  pair,
  act,
  editProject,
  recover,
  protect,
  agentSync,
  issuePairing,
  redeemPairing,
} from "./model.ts";
import { checkPreview, duePreview } from "./previews.ts";
export async function roomApi(
  req: Request,
  db: Store,
  realtime?: { url: string; key: string },
  files?: ReturnType<typeof storage>,
  deferPreview?: () => void,
) {
  const json = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const url = new URL(req.url);
    const origin = req.headers.get("origin");
    if (origin) requireValue(new URL(origin).host === (req.headers.get("host") || url.host), "Different origin.", 403);
    const match = url.pathname.match(
      /^\/api\/rooms(?:\/([0-9a-f]{16}|recover|join)(?:\/(join|pair|act|mcp|summary|edit|delete|protect|verify|link|redeem|sync|chat|file))?)?$/,
    );
    requireValue(match, "Unknown endpoint.", 404);
    const [, id = "", action = ""] = match,
      token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]+)$/)?.[1] || "";
    const post = req.method === "POST";
    if (post) requireValue(req.headers.get("content-type")?.startsWith("application/json"), "Expected JSON.", 415);
    if (action === "mcp") {
      requireValue(post, "Use POST.", 405);
      const room = db.read(id);
      identify(room, token, true);
      if (room.orders.some((o) => o.preview && !o.done)) await checkPreview(db, room);
      return await handleAgent(req, db, id, token);
    }
    const data: unknown = post ? await req.json() : {};
    requireValue(data && typeof data === "object" && !Array.isArray(data), "Invalid request.");
    const body = data as Record<string, unknown>;
    if (id === "recover" && post) return json(recover(db, body.code));
    if (!id && post) {
      const { room, session } = create(body);
      db.save(room);
      return json(session, 201);
    }
    if (id === "join" && post) {
      requireValue(typeof body.invite === "string" && body.invite.length >= 6, "Invalid invitation");
      const [key] = db.findRecovery(hash("invite:" + body.invite));
      requireValue(key, "Room not found.", 404);
      const room = db.read(key);
      const session = joinRoom(room, body);
      db.save(room);
      return json(session);
    }
    let room = db.read(id);
    if (action === "join" && post) {
      const session = joinRoom(room, body);
      db.save(room);
      return json(session);
    }
    if (action === "redeem" && post) {
      const session = redeemPairing(room, body.code);
      if (body.combine !== undefined) consolidate(room, session.member, body.combine);
      db.save(room);
      return json(session);
    }
    const agent = req.headers.get("x-warroom-client") === "paired";
    if (agent)
      requireValue(
        (!action && req.method === "GET") || ["act", "verify", "sync", "chat", "file"].includes(action),
        "Member access required.",
        403,
      );
    let member = identify(room, token, agent);
    if (action === "file") return await fileRequest(room, member.id, body, post, url, db, files, agent);
    if (action === "chat") {
      if (!post)
        return json(
          url.searchParams.has("status")
            ? { turns: member.chat ?? [], desktop: activeDesktop(member) }
            : (member.chat ?? []),
        );
      chat(member, body, agent);
      if (body.action === "desktop" && body.checkout && !body.offline)
        agentSync(room, member, body.agent === "claude" ? "Claude Code" : "Codex", body.checkout, null);
      db.save(room);
      return json({ ok: true });
    }
    if (action === "link" && post) {
      const code = issuePairing(member);
      db.save(room);
      return json({ code });
    }
    const canManage = room.members[0]?.id === member.id;
    if (action === "summary" && req.method === "GET") {
      const { name, goal, repo, deadline } = room;
      if (url.searchParams.get("progress") === "1")
        return json({ name, repo, progress: projectProgress(room, Date.now()) });
      return json({ name, goal, repo, deadline, canManage });
    }
    if (!action && req.method === "GET") {
      if (deferPreview && duePreview(room, Date.now())) deferPreview();
      else if (!deferPreview) await checkPreview(db, room);
      room = db.read(id);
      member = identify(room, token, agent);
      if (req.headers.has("x-warroom-agent")) {
        agentSync(
          room,
          member,
          req.headers.get("x-warroom-agent"),
          decodeURIComponent(req.headers.get("x-warroom-checkout") || ""),
          null,
        );
        db.save(room);
      }
      return json({
        ...view(room),
        integrationNotes: integrationNotes(room, member.id),
        realtime: realtime ? { ...realtime, topic: "warroom:" + room.id } : undefined,
        invite: agent ? undefined : room.invite,
      });
    }
    requireValue(post, "Use POST.", 405);
    if (action === "edit" || action === "delete") {
      requireValue(canManage, "Only the project creator can change project settings.", 403);
      if (action === "delete") {
        requireValue(body.confirmName === room.name, "Enter the current project name to delete it.", 409);
        db.remove(id);
        return json({ ok: true });
      }
      editProject(room, member, body);
    } else if (action === "pair") {
      const secret = pair(member);
      db.save(room);
      return json({ token: secret });
    } else if (action === "protect") protect(room, member, body.code);
    else if (action === "verify") agentSync(room, member, body.agent, body.checkout, body.ack, body.detects);
    else if (action === "sync") {
      requireValue(!body.importHistory || !agent, "Member access required.", 403);
      ingest(room, member, body);
    } else if (action === "act" && typeof body.action === "string" && body.action.startsWith("resolution-")) {
      const result = resolutionOperation(room, member, body, db.revision?.(id), db.atomicRevision === true, agent);
      if (result.changed) db.save(room);
      return json(result.data);
    } else if (action === "act" && body.action === "component-site-context") {
      const order = room.orders.find((item) => item.id === body.id);
      requireValue(
        order && order.owner === member.id && !order.done && !order.preview,
        "Choose your own open order.",
        403,
      );
      const revision = db.revision?.(id);
      requireValue(
        typeof revision === "number" && Number.isSafeInteger(revision) && revision > 0,
        "Room revision is unavailable.",
        409,
      );
      return json({ roomRevision: revision, componentRevision: order.intent?.componentRevision ?? 0 });
    } else if (action === "act" && body.action === "component-review")
      return json(visibleComponentReviewCandidates(room, member));
    else if (action === "act" && body.action === "function-review")
      return json(visibleFunctionReviewCandidates(room, member));
    else if (action === "act" && body.action === "remember") remember(room, member, body);
    else if (action === "act") {
      requireValue(!agent || body.action !== "override", "Use the dashboard to override.", 403);
      if (body.expectedRoomRevision !== undefined) {
        requireValue(
          body.action === "intent" &&
            typeof body.expectedRoomRevision === "number" &&
            Number.isSafeInteger(body.expectedRoomRevision) &&
            body.expectedRoomRevision > 0,
          "Invalid room revision.",
        );
        requireValue(db.revision?.(id) === body.expectedRoomRevision, "Room changed; rediscover the sites.", 409);
      }
      if (body.action === "precheck") {
        const result = checkEdit(room, member, body, Date.now());
        if (!("order" in result)) return json(result);
        db.save(room);
        return json(result);
      }
      act(room, member, body);
      if (body.action === "intent" || body.action === "reserve") {
        const result = preflight(view(room), member.id, body.id);
        db.save(room);
        const files = body.action === "reserve" && Array.isArray(body.files) ? body.files.map(String) : [];
        return json({ ...result, stale: staleFiles(room, member.id, files) });
      }
    } else requireValue(false, "Unknown action.", 404);
    db.save(room);
    return json({ ok: true });
  } catch (e) {
    const err = e as Error & { code?: string; status?: number };
    return json({ error: err.code ? "Room storage unavailable." : err.message }, err.status || (err.code ? 500 : 400));
  }
}
