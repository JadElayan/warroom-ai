import { replay } from "./replay.ts";
import { subagentNotice } from "./subagents.ts";
import { safeSummary, scrub } from "../src/privacy.ts";
import { recordWork } from "./work.ts";
import { postSteps, finishSteps } from "./steps.ts";
import * as z from "zod/v4";
import { randomUUID } from "node:crypto";
import { requireValue, act } from "./model.ts";
import { kinds, type Room, type PrivateMember, type Fields } from "./types.ts";
const short = z.string().trim().min(1).max(240);
const text = z.string().trim().min(1).max(4096);
const id = z.string().regex(/^[a-z]-[a-f0-9]{6,32}(\/\d+)?$/);
const base = z.object({ id, ts: z.iso.datetime(), agent: short.optional() });
const ids = z.array(id).max(500);
const schema = z.discriminatedUnion("type", [
  base.extend({
    type: z.literal("activity"),
    kind: z.enum(["join", "leave", "status", "prompt", "edit", "done", "commit"]),
    text: text.optional(),
    files: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(1024)
          .transform((f) => f.replaceAll("\\", "/").replace(/^\.\//, ""))
          .refine((f) => !/^([a-z]:|\/)/i.test(f) && !f.split("/").includes("..")),
      )
      .max(100)
      .optional(),
    commit: z
      .string()
      .regex(/^[a-f0-9]{7,64}$/)
      .optional(),
    orderId: short.optional(),
    steps: z.array(short.max(180)).max(8).optional(),
    completedSteps: z.array(short.max(180)).max(8).optional(),
  }),
  base.extend({
    type: z.literal("decision"),
    text,
    area: short.optional(),
    source: z.enum(["decide", "resolve", "agent"]),
    supersedes: ids,
  }),
  base.extend({
    type: z.literal("check"),
    decision_id: id,
    against: ids,
    model: short,
    prompt_version: short,
    result: z.unknown(),
  }),
  base.extend({
    type: z.literal("conflict"),
    decision_a: id,
    decision_b: id,
    confidence: z.number().min(0).max(1),
    reason: text,
  }),
  base.extend({ type: z.literal("resolution"), decision_id: id, conflict_id: id, choice: z.enum(["A", "B", "other"]) }),
  base.extend({ type: z.literal("goal"), text }),
  base.extend({ type: z.literal("owner"), area: short, person: short }),
  base.extend({ type: z.literal("blocker"), text, area: short.optional() }),
  base.extend({ type: z.literal("unblock"), blocker_id: id }),
  base.extend({ type: z.literal("supersede"), decision_id: id, replaces: id }),
  base.extend({
    type: z.literal("kickoff"),
    text,
    orders: z.array(z.object({ title: short, acceptance: short, assignee: short })).max(20),
  }),
  base.extend({ type: z.literal("progress"), order_id: id, status: z.enum(["active", "done"]) }),
]);
export function remember(room: Room, member: PrivateMember, body: Fields) {
  const { area, text, replaces } = z
    .object({
      area: short.max(64).transform((s) => s.replace(/\s+/g, " ")),
      text: short.max(180).transform((s) => s.replace(/\s+/g, " ")),
      replaces: id.optional(),
    })
    .parse(body);
  requireValue(
    [area, text].every((s) => safeSummary(s) === s),
    "Use plain text without secrets, code blocks or links.",
  );
  if (replaces) {
    const state = replay((room.feed ?? []).flatMap((e) => (e.type === "activity" ? [] : [e])));
    requireValue(
      state.active.some((d) => d.id === replaces),
      "That decision has changed. Refresh and try again.",
      409,
    );
    requireValue(
      room.members[0]?.id === member.id || room.feed?.some((e) => e.id === replaces && e.member === member.id),
      "Only the author or room owner can replace this decision.",
      403,
    );
  }
  ingest(
    room,
    member,
    {
      events: [
        {
          type: "decision",
          id: "d-" + randomUUID().replaceAll("-", "").slice(0, 16),
          area,
          text,
          ts: new Date().toISOString(),
          source: "decide",
          supersedes: replaces ? [replaces] : [],
        },
      ],
    },
    false,
  );
}
export function ingest(room: Room, member: PrivateMember, body: Fields, syncAgent = true) {
  const feed = (room.feed ??= []);
  const known = new Set(feed.map((e) => e.id));
  const imported = body.importHistory === true;
  if (imported) requireValue(room.members[0]?.id === member.id, "Only the owner can import reviewed history.", 403);
  const batch = z
    .array(z.looseObject({ author: short.optional() }))
    .max(50)
    .parse(body.events);
  for (const raw of batch) {
    const e = schema.parse(raw);
    if (known.has(e.id)) continue;
    known.add(e.id);
    if (e.type === "goal" || e.type === "kickoff") room.goal = e.text;
    if (e.type === "kickoff") {
      requireValue(room.orders.length + e.orders.length <= 200, "Order limit reached");
      e.orders.forEach((order, i) =>
        room.orders.push({
          ...order,
          id: e.id + "/" + String(i + 1),
          owner: room.members.find((m) => m.name === order.assignee)?.id ?? null,
          after: "",
          done: false,
          artifact: "",
        }),
      );
    }
    if (e.type === "progress") {
      const order = room.orders.find((o) => o.id === e.order_id);
      requireValue(order && !order.preview, "Use the order handoff for deployments");
      if (!order.owner) act(room, member, { action: "claim", id: order.id });
      requireValue(imported || order.owner === member.id, "Order belongs to a teammate", 403);
      if (e.status === "done")
        act(room, imported ? (room.members.find((m) => m.id === order.owner) ?? member) : member, {
          action: "finish",
          id: order.id,
          message: "Acceptance verified",
        });
    }
    if (e.type === "activity") {
      if (e.text) e.text = safeSummary(e.text) || undefined;
      if (e.kind === "prompt" && !e.text) continue;
      if (!imported && !e.orderId && e.steps && (e.kind === "prompt" || e.kind === "status")) {
        postSteps(room, member, e.steps, e.kind, e.completedSteps, e.kind === "prompt" ? e.text : "");
      }
      delete e.steps;
      if (!imported && e.kind === "status" && e.completedSteps) finishSteps(room, member, e.completedSteps, Date.now());
      delete e.completedSteps;
      if (!imported && !subagentNotice({ ...e, author: member.name }))
        recordWork(room, member.id, e, (feed.at(-1)?.seq ?? 0) + 1);
    }
    feed.push({
      ...e,
      member: member.id,
      author: imported && raw.author ? raw.author : member.name,
      seq: (feed.at(-1)?.seq ?? 0) + 1,
    });
  }
  if (syncAgent) member.synced = new Date().toISOString();
  // Keep the durable decision graph. Only discard transient activity.
  let transient = feed.filter((e) => e.type === "activity").length;
  if (transient > 250) room.feed = feed.filter((e) => e.type !== "activity" || transient-- <= 250);
}
export const messageSchema = z.object({
  kind: z.enum(kinds),
  to: short,
  message: z.string().trim().min(1).max(600),
  parent: short.optional(),
  requestId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,160}$/)
    .optional(),
});
export function sendMessage(room: Room, member: PrivateMember, body: Fields, automatic = false) {
  const { kind, to, message: raw, parent, requestId } = messageSchema.parse(body);
  const message = scrub(raw);
  const messages = (room.messages ??= []);
  const from = member.id,
    at = Date.now();
  const previous = messages.find((m) => m.id === parent);
  const host = room.members[0]?.id;
  const coordinator = kind === "coordinate";
  if (coordinator) requireValue(to === host && !parent, "Coordinator requests go to the host", 403);
  const ownReview = from === host && (coordinator || (kind === "reply" && previous?.kind === "coordinate"));
  requireValue((to !== from || ownReview) && room.members.some((m) => m.id === to), "Choose another member");
  if (parent || kind === "reply")
    requireValue(previous && previous.to === from && previous.from === to, "Invalid reply target", 403);
  const depth = previous ? previous.depth + 1 : 1;
  requireValue(depth <= 4, "Conversation limit reached. Ask a human.", 429);
  const id = requestId ? from + "-" + requestId : randomUUID();
  if (
    messages.some(
      (m) =>
        m.id === id ||
        (m.from === from &&
          m.to === to &&
          m.kind === kind &&
          m.parent === parent &&
          m.text === message &&
          at - m.at < 60000),
    )
  )
    return;
  if (!automatic)
    requireValue(
      messages.filter((m) => m.from === from && at - m.at < 60000).length < 6,
      "Message rate limit reached",
      429,
    );
  messages.push({ id, from, to, kind, text: message, parent, depth, at });
  room.messages = messages.slice(-200);
}
