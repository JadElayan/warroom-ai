import { safeSummary } from "../src/privacy.ts";
import type { Room, PrivateMember } from "./types.ts";
import { act } from "./model.ts";
import { workflow } from "./workflow.ts";

const action =
  /^(?:add|build|change|connect|create|deploy|design|develop|edit|fix|implement|improve|integrate|launch|make|move|publish|record|redesign|refactor|remove|rename|replace|ship|style|test|update|upload|write)\s+\S.{1,}/i;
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
    .replace(
      /^I(?: can|['’]ll) (?:handle|take) (.+?)\.\s*(?:Once|When) (?:the )?(?:UI|layout|screen|page|preview) is ready,?\s+([\p{L}][\p{L}-]{0,39}) (?:can|will) record (.+)$/iu,
      "Build $1 then have $2 record $3",
    )
    .replace(
      /\.\s+([\p{L}][\p{L}-]{0,39}) records? (.+?) (?:when|once) (?:the )?(?:UI|layout|screen|page|preview) is ready[.!]?$/iu,
      " then have $1 record $2",
    )
    .replace(
      /(?<!\bnext)(?<!\bfinally),\s+(?=(?:and )?(?:build|design|write|deploy|record|test|create|connect|implement|integrate) )/gi,
      " then ",
    )
    .replace(/ then and /gi, " then ")
    .replace(/\s+(?:in parallel|at the same time)[.!]?$/i, "")
    .replace(/\s+(?:while|in parallel with)\s+/i, " then ")
    .replace(/^(?:(?:okay|ok|hey|alright|so|um|uh)[,.! ]+)+/i, "")
    .replace(/^(?:plan|steps|tasks|to-do)\s*:\s*/i, "")
    .replace(/^(?:1[.)]|[-*•])\s+/, "");
  const polite = /^(?:please )?(?:can|could|would|will) you (?:please )?/i;
  const direct = polite.test(request) ? request.replace(polite, "").replace(/\?$/, "") : request;
  if (direct.includes("?")) return [];
  const separated = /\b(in parallel|at the same time)\b/i.test(summary)
    ? direct.replace(/ and (?=\w+ )/i, " then ")
    : direct;
  const parts = separated.split(/\s+(?:\d+[.)]|[-*•])\s+|[,.;]?\s+(?:and\s+)?then\s+|[.;]\s+(?=(?:next|finally)[, ])/i);
  if (parts.at(-1)?.includes("…")) parts.pop();
  const titles = parts.map((part) => requestTitle(part.replace(/^have [\p{L}][\p{L}-]{0,39} /iu, "")));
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
  source: "prompt" | "status" | "goal",
  completed: string[] = [],
  request = "",
) {
  const clean = titles.map((t) => safeSummary(t).trim());
  if (!clean.length || clean.some((t) => !t || /\[code\]|\[redacted\]|[#&](?:pair|invite|join)=/i.test(t))) return;
  const owned = room.orders.filter((o) => o.owner === member.id && !o.done);
  if (source === "prompt" && clean.length === 1 && owned.length) return;
  const steps = [...new Map(clean.map((title) => [normalized(title), title])).entries()];
  // Reuse a suggested goal step when its owner starts it with an exact shared request.
  const keyToClaim = steps[0]?.[0];
  if (source === "prompt" && steps.length === 1 && keyToClaim && !owned.length) {
    const matches = room.orders.filter((o) => !o.done && normalized(o.title) === keyToClaim);
    const proposed = matches[0];
    if (
      matches.length === 1 &&
      proposed &&
      !proposed.owner &&
      (!proposed.assignee || normalized(proposed.assignee) === normalized(member.name)) &&
      promptSteps(safeSummary(room.goal)).some((title) => normalized(title) === keyToClaim)
    ) {
      act(room, member, { action: "claim", id: proposed.id });
      act(room, member, { action: "focus", id: proposed.id });
      return;
    }
  }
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
  const parallel = steps.length === 2 && /\b(in parallel|at the same time|while)\b/i.test(request);
  const named =
    request.match(
      /\b(?:have |(?:ready,?\s+))([\p{L}][\p{L}-]{0,39}) (?:can |will )?(?:record|build|write|design|deploy|test|create|update)\b/iu,
    )?.[1] ?? request.match(/\.\s+([\p{L}][\p{L}-]{0,39}) records?\b/iu)?.[1];
  const last = steps.at(-1)?.[0];
  const script = /\b(?:write|prepare|draft)\b.*\b(?:script|narration|shot list)\b/i;
  const planDemo = steps.some(([, t]) => /^record\b/i.test(t)) && steps.some(([, t]) => /^deploy\b/i.test(t));
  // Split two clearly independent opening tasks in a goal list. Preserve written sequences.
  const ui = /\b(?:UI|frontend|front end|form|layout|screen)\b/i;
  const backend = /\b(?:API|backend|back end|endpoint)\b/i;
  const [one = "", two = "", join = ""] = steps.map(([, title]) => title).filter((t) => !planDemo || !script.test(t));
  const split =
    source === "goal" &&
    !/\b(?:before|after|then|once|until|when)\b/i.test(request) &&
    /^(?:connect|integrate|wire|deploy|test)\b/i.test(join) &&
    ((ui.test(one) && !backend.test(one) && backend.test(two) && !ui.test(two)) ||
      (backend.test(one) && !ui.test(one) && ui.test(two) && !backend.test(two)));
  let parallelId = "";
  let scriptId = "";
  let after = "";
  for (const [key, title] of steps) {
    const existing = room.orders.find((o) => normalized(o.title) === key && (!o.done || o.owner === member.id));
    if (existing) {
      if (!existing.owner || existing.owner !== member.id) return;
      after = existing.id;
      continue;
    }
    const firstInGroup =
      (split && title === two) || (parallel && key !== steps[0]?.[0]) || (planDemo && script.test(title));
    act(room, member, {
      action: "add",
      title,
      acceptance: "Verify the result before handing it off.",
      after: firstInGroup ? "" : after,
      additional:
        split && title === join && parallelId
          ? [parallelId]
          : planDemo && scriptId && /^record\b/i.test(title)
            ? [scriptId]
            : [],
    });
    const added = room.orders.at(-1);
    if (!added) return;
    if (split && title === one) parallelId = added.id;
    if (planDemo && script.test(title)) {
      scriptId = added.id;
      continue;
    }
    if (named && key === last && steps.length > 1) {
      added.assignee = named;
      const matching = room.members.filter((m) => m.name.toLowerCase() === named.toLowerCase());
      if (matching.length === 1 && matching[0]) added.owner = matching[0].id;
      after = added.id;
      continue;
    }
    if (source === "goal") {
      after = added.id;
      continue;
    }
    added.automatic = source === "prompt" ? "prompt" : "plan";
    if (parallel && after) {
      after = added.id;
      continue;
    }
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
