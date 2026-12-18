import { randomUUID } from "node:crypto";
import { requireValue } from "./model.ts";
import { scrub } from "../src/privacy.ts";
import type { Fields, PrivateMember } from "./types.ts";

export function chat(member: PrivateMember, body: Fields, paired: boolean, now = Date.now(), id = randomUUID()) {
  const turns = (member.chat ??= []);
  function text() {
    requireValue(
      typeof body.text === "string" && body.text.trim() && body.text.length <= 600,
      "Enter 1–600 characters.",
    );
    return scrub(body.text.trim());
  }
  if (body.action === "ask") {
    requireValue(!paired, "Ask from your dashboard.", 403);
    requireValue(body.agent === "claude" || body.agent === "codex", "Choose Claude or Codex.");
    requireValue(
      turns.filter((t) => now - t.at < 60000).length < 3 && turns.filter((t) => now - t.at < 3600000).length < 12,
      "Chat limit reached. Try later.",
      429,
    );
    turns.push({ id, agent: body.agent, at: now, text: text() });
    member.chat = turns.slice(-12);
    return;
  }
  requireValue(paired, "Pair your checkout first.", 403);
  const t = turns.find((v) => v.id === body.id);
  requireValue(t && !t.reply && t.agent === body.agent, "Question unavailable.", 409);
  if (body.action === "claim") {
    requireValue(!t.started && now - t.at < 300000, "Question expired or already claimed.", 409);
    t.started = now;
  } else {
    requireValue(body.action === "reply" && t.started, "Claim a question first.", 409);
    t.reply = text();
  }
}
