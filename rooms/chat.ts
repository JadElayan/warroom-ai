import { randomUUID } from "node:crypto";
import { requireValue } from "./model.ts";
import { scrub } from "../src/privacy.ts";
import type { Fields, PrivateMember } from "./types.ts";

export function activeDesktop(member: PrivateMember, now = Date.now()) {
  const device = member.desktop;
  return device && now - device.at < 150000 ? device : undefined;
}
export function chat(member: PrivateMember, body: Fields, paired: boolean, now = Date.now(), id = randomUUID()) {
  const turns = (member.chat ??= []);
  function text() {
    requireValue(
      typeof body.text === "string" && body.text.trim() && body.text.length <= 600,
      "Enter 1–600 characters.",
    );
    return scrub(body.text.trim());
  }
  const device = activeDesktop(member, now);
  if (body.action === "desktop") {
    requireValue(paired, "Only a paired desktop can connect.", 403);
    requireValue(body.agent === "claude" || body.agent === "codex", "Choose Claude or Codex.");
    requireValue(typeof body.desktop === "string" && /^[a-f0-9]{32}$/.test(body.desktop), "Invalid device.");
    if (body.offline === true) {
      if (member.desktop?.id === body.desktop) delete member.desktop;
      return;
    }
    requireValue(!device || device.id === body.desktop || body.replace === true, "Another desktop is active.", 409);
    member.desktop = { agent: body.agent, at: now, id: body.desktop, resume: body.resume === true };
    return;
  }
  if (body.action === "ask") {
    requireValue(!paired, "Ask from your dashboard.", 403);
    requireValue(body.agent === "claude" || body.agent === "codex", "Choose Claude or Codex.");
    requireValue(
      turns.filter((t) => now - t.at < 60000).length < 3 && turns.filter((t) => now - t.at < 3600000).length < 12,
      "Chat limit reached. Try later.",
      429,
    );
    const mode = body.mode;
    requireValue(mode === undefined || mode === "continue" || mode === "edit", "Choose a valid action.");
    if (mode) {
      requireValue(
        device && device.agent === body.agent && device.id === body.desktop,
        "Reconnect your desktop and try again.",
        409,
      );
      requireValue(mode !== "continue" || device.resume, "Select a local conversation first.", 409);
    }
    turns.push({ id, agent: body.agent, at: now, text: text(), ...(mode ? { mode, desktop: device?.id } : {}) });
    member.chat = turns.slice(-12);
    return;
  }
  requireValue(paired, "Pair your checkout first.", 403);
  const t = turns.find((v) => v.id === body.id);
  requireValue(t && !t.reply && t.agent === body.agent, "Question unavailable.", 409);
  if (t.mode)
    requireValue(
      device && device.id === t.desktop && t.desktop === body.desktop && device.agent === t.agent,
      "This request belongs to a different desktop.",
      409,
    );
  if (body.action === "claim") {
    requireValue(!t.started && now - t.at < 300000, "Question expired or already claimed.", 409);
    t.started = now;
  } else {
    requireValue(body.action === "reply" && t.started, "Claim a question first.", 409);
    t.reply = text();
  }
}
