import { safeSummary } from "../src/privacy.ts";
import type { Room, PrivateMember } from "./types.ts";
import { act } from "./model.ts";
import { workflow } from "./workflow.ts";

const action =
  /^(?:add|build|change|connect|create|deploy|design|develop|edit|fix|implement|improve|integrate|launch|make|move|publish|record|redesign|refactor|remove|rename|replace|ship|style|test|update|upload|write)\s+\S.{2,}/i;
const normalized = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "")
    .trim();

function requestTitle(text: string) {
  return text
    .trim()
    .replace(/^(?:please |first[, ]+|next[, ]+|finally[, ]+|then )+/i, "")
    .replace(/^(?:(?:I|we) (?:want|need) (?:you )?to |(?:I|we)(?:['’]d| would) like (?:you )?to |let['’]s )/i, "")
    .replace(/^(?:I want|we need) ((?:a|an) .*\b(?:website|app|site|dashboard|page|form)\b.*)$/i, "Build $1")
    .replace(/^(?:we['’]re|I['’]m) building /i, "Build ")
    .replace(/,? please[.!]?$/i, "")
    .trim();
}

export function promptSteps(summary: string) {
  if (
    !summary ||
    /\[code\]|\[redacted\]|\b(?:maybe|instead of|don't|do not|not yet|if|unless|whether|or)\b/i.test(summary)
  )
    return [];
  const request = summary
    .replace(/^(?:(?:okay|ok|hey|alright|so|um|uh)[,.! ]+)+/i, "")
    .replace(/^(?:plan|steps|tasks|to-do)\s*:\s*/i, "")
    .replace(/^(?:1[.)]|[-*•])\s+/, "");
  const polite = /^(?:please )?(?:can|could|would|will) you (?:please )?/i;
  const direct = polite.test(request) ? request.replace(polite, "").replace(/\?$/, "") : request;
  if (direct.includes("?")) return [];
  const parts = direct.split(/\s+(?:\d+[.)]|[-*•])\s+|[,.;]?\s+(?:and\s+)?then\s+|[.;]\s+(?=(?:next|finally)[, ])/i);
  if (parts.at(-1)?.includes("…")) parts.pop();
  const titles = parts.map(requestTitle);
  if (
    titles.length > 8 ||
    titles.some(
      (p) =>
        !action.test(p) ||
        p.length > 180 ||
        /…|^(?:make sure|make sense|change nothing|tell me|make it possible to)\b/i.test(p),
    )
  )
    return [];
  return titles;
}

// The room accepts only short plan titles. Do not infer completion or rewrite a teammate's work.
export function postSteps(
  room: Room,
  member: PrivateMember,
  titles: string[],
  source: "prompt" | "status",
  completed: string[] = [],
) {
  const clean = titles.map((t) => safeSummary(t).trim());
  if (!clean.length || clean.some((t) => !t || /\[code\]|\[redacted\]|[#&](?:pair|invite|join)=/i.test(t))) return;
  const owned = room.orders.filter((o) => o.owner === member.id && !o.done);
  if (source === "prompt" && clean.length === 1 && owned.length) return;
  const steps = [...new Map(clean.map((title) => [normalized(title), title])).entries()];
  if (
    room.orders.length + steps.length > 200 ||
    steps.some(([key]) => room.orders.some((o) => !o.done && normalized(o.title) === key && o.owner !== member.id))
  )
    return;
  // A broad request can become the first concrete task without losing the original prompt or creating a second active order.
  const current = owned[0],
    first = steps[0];
  if (
    source === "status" &&
    !completed.length &&
    first &&
    owned.length === 1 &&
    current?.automatic === "prompt" &&
    current.focus &&
    !current.intent &&
    !current.preview &&
    !current.after &&
    !current.additional?.length &&
    !current.minutes &&
    current.work?.prompts.length === 1 &&
    !current.work.files.length &&
    !current.work.commits.length &&
    !current.work.changed &&
    !steps.some(([key]) => key === normalized(current.title)) &&
    !room.orders.some(
      (o) => o.after === current.id || o.additional?.includes(current.id) || normalized(o.title) === first[0],
    )
  ) {
    current.title = first[1];
    current.automatic = "plan";
  }
  let after = "";
  for (const [key, title] of steps) {
    const existing = room.orders.find((o) => normalized(o.title) === key && (!o.done || o.owner === member.id));
    if (existing) {
      if (!existing.owner || existing.owner !== member.id) return;
      after = existing.id;
      continue;
    }
    act(room, member, { action: "add", title, acceptance: "Verify the result before handing it off.", after });
    const added = room.orders.at(-1);
    if (!added) return;
    added.automatic = source === "prompt" ? "prompt" : "plan";
    act(room, member, { action: "claim", id: added.id });
    if (!owned.length && !after) act(room, member, { action: "focus", id: added.id });
    after = added.id;
  }
}

export function finishSteps(room: Room, member: PrivateMember, titles: string[], now: number) {
  for (const title of titles) {
    const matches = room.orders.filter(
      (o) => o.automatic && !o.done && !o.preview && o.owner === member.id && normalized(o.title) === normalized(title),
    );
    const target = matches[0];
    if (
      !target ||
      matches.length !== 1 ||
      workflow(room, now).find((w) => w.order === target)?.status !== "Working now"
    )
      continue;
    act(room, member, { action: "finish", id: target.id, message: "Marked complete in the agent’s plan." }, now);
  }
}
