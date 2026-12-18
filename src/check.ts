import Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { append, loadState, pairKey, who, type DecisionEvent, type State } from "./log.ts";
import { reviewCandidates, reviewToken } from "./review-token.ts";

/** The four fields of a verdict, `reason` first so the model explains before it answers. */
export const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    reason: { type: "string" },
    conflict: { type: "boolean" },
    inconclusive: { type: "boolean" },
    confidence: { type: "number" },
    conflicting_decision_id: { type: ["string", "null"] },
  },
  required: ["reason", "conflict", "inconclusive", "confidence", "conflicting_decision_id"],
  additionalProperties: false,
} as const;

export type Verdict = {
  reason: string;
  conflict: boolean;
  inconclusive?: boolean;
  confidence: number;
  conflicting_decision_id: string | null;
};

const MAX_EARLIER = 150;

// src/check.ts and dist/server.js both sit one level under the plugin root.
const PROMPT_PATH = fileURLToPath(new URL("../prompts/conflict-check.md", import.meta.url));

export function loadPrompt(path = PROMPT_PATH): { version: string; system: string } {
  const raw = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const [head, ...rest] = raw.split("\n---\n");
  const version = (head ?? "").match(/version:\s*(\S+)/)?.[1] ?? "unknown";
  return { version, system: rest.join("\n---\n").trim() };
}

type Config = { threshold: number; model: string };

function loadConfig(root: string): Config {
  const path = join(root, ".warroom", "config.json");
  let file: Partial<Config> = {};
  if (existsSync(path)) {
    try {
      file = JSON.parse(readFileSync(path, "utf8")) as Partial<Config>;
    } catch {
      // A broken config file falls back to the defaults.
    }
  }
  return {
    threshold: typeof file.threshold === "number" ? file.threshold : 0.75,
    model: process.env.WARROOM_MODEL || file.model || "claude-opus-5-5",
  };
}

/**
 * The active decisions this one has never been compared with, newest first.
 * For a new decision that's all of them. After a git pull it's only the ones that arrived from teammates.
 * Area is only a label, so it doesn't filter.
 */
export function earlierDecisions(state: State, decision: DecisionEvent): DecisionEvent[] {
  return state.active
    .filter((d) => d.id !== decision.id && !state.checkedPairs.has(pairKey(d.id, decision.id)))
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, MAX_EARLIER);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function tag(name: string, d: DecisionEvent, withId: boolean): string {
  const attrs = [
    withId ? `id="${d.id}"` : "",
    `author="${esc(who(d))}"`,
    `date="${d.ts.slice(0, 10)}"`,
    d.area ? `area="${esc(d.area)}"` : "",
  ];
  return `<${name} ${attrs.filter(Boolean).join(" ")}>${esc(d.text)}</${name}>`;
}

export function renderUserMessage(earlier: DecisionEvent[], decision: DecisionEvent): string {
  return [
    "<earlier_decisions>",
    ...earlier.map((d) => tag("decision", d, true)),
    "</earlier_decisions>",
    "",
    tag("new_decision", decision, false),
  ].join("\n");
}

/** Turn whatever came back into a verdict we can trust, or null if it is unusable. */
export function normalize(raw: unknown): Verdict | null {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (
    typeof o.conflict !== "boolean" ||
    typeof o.reason !== "string" ||
    typeof o.confidence !== "number" ||
    !Number.isFinite(o.confidence) ||
    (o.inconclusive !== undefined && typeof o.inconclusive !== "boolean") ||
    (o.inconclusive === true && (o.conflict || o.conflicting_decision_id !== null)) ||
    (o.conflicting_decision_id !== null && typeof o.conflicting_decision_id !== "string") ||
    (!o.conflict && o.conflicting_decision_id !== null)
  )
    return null;
  const confidence = o.confidence;
  return {
    reason: o.reason,
    conflict: o.conflict,
    inconclusive: o.inconclusive === true,
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0,
    conflicting_decision_id: typeof o.conflicting_decision_id === "string" ? o.conflicting_decision_id : null,
  };
}

/** Does this verdict flag a conflict we act on? Pure, so the eval uses the same rule as the plugin. */
export function flags(v: Verdict | null, earlierIds: string[], threshold: number): string | null {
  if (!v || v.inconclusive || !v.conflict || v.confidence < threshold) return null;
  if (!v.conflicting_decision_id || !earlierIds.includes(v.conflicting_decision_id)) return null;
  return v.conflicting_decision_id;
}

/**
 * Same person with the same agent: a contradiction means they changed their mind.
 * The same person's Claude and Codex disagreeing is a real conflict. Lines from before agents were
 * recorded match any agent of that person.
 */
function sameWriter(a: DecisionEvent, b: DecisionEvent): boolean {
  return a.author === b.author && (!a.agent || !b.agent || a.agent === b.agent);
}

/** Save a verdict (from the API or from the teammate's own agent) and act on it. Returns text for the agent. */
function recordVerdict(root: string, decisionId: string, raw: unknown, model: string, reviewed: string[]): string {
  const state = loadState(root);
  const decision = state.decisions.get(decisionId);
  if (!decision) return `No decision ${decisionId}.`;
  if (!state.active.some((d) => d.id === decisionId))
    return `Decision ${decisionId} is no longer active; review again.`;
  const active = new Set(state.active.map((d) => d.id));
  const ids = [...new Set(reviewed)].filter((id) => id !== decisionId && active.has(id));
  const unchecked = ids.filter((id) => !state.checkedPairs.has(pairKey(id, decisionId)));
  const verdict = normalize(raw);
  const { version } = loadPrompt();
  const { threshold } = loadConfig(root);

  const hit = flags(verdict, ids, threshold);
  const covered = !verdict || verdict.inconclusive ? [] : verdict.conflict ? (hit ? [hit] : []) : unchecked;
  append(root, {
    type: "check",
    decision_id: decisionId,
    against: covered,
    model,
    prompt_version: version,
    result: raw,
  });

  if (!verdict) return `The check for ${decisionId} returned something unusable, so it stays unchecked.`;
  if (verdict.inconclusive)
    return `The check for ${decisionId} was inconclusive: ${verdict.reason}. It stays unchecked.`;
  if (!hit) {
    if (verdict.conflict)
      return `No conflict flagged for ${decisionId} (confidence ${verdict.confidence} is below ${threshold}, or the id didn't match): ${verdict.reason}`;
    return `No conflict for ${decisionId}.`;
  }

  const other = state.decisions.get(hit);
  if (!other) return `No conflict for ${decisionId}: ${hit} is not a known decision.`;
  if (state.openConflicts.some((c) => pairKey(c.decision_a, c.decision_b) === pairKey(hit, decisionId)))
    return `Conflict for ${decisionId} and ${hit} is already recorded.`;
  if (sameWriter(other, decision)) {
    append(root, { type: "supersede", decision_id: decisionId, replaces: hit });
    return `${who(decision)} changed their mind: ${decisionId} replaces ${hit} ("${other.text}").`;
  }

  const [a, b] = [other, decision].sort((x, y) => x.ts.localeCompare(y.ts) || x.id.localeCompare(y.id));
  if (!a || !b) throw Error("Conflict decisions unavailable.");
  const c = append(root, {
    type: "conflict",
    decision_a: a.id,
    decision_b: b.id,
    confidence: verdict.confidence,
    reason: verdict.reason,
  });
  return [
    `CONFLICT ${c.id}: this contradicts an earlier decision. Tell the user before acting on either one.`,
    `A (${who(a)}, ${a.ts.slice(0, 10)}): ${a.text}`,
    `B (${who(b)}): ${b.text}`,
    `Why: ${verdict.reason}`,
    `Resolve with /warroom:resolve ${c.id} A|B|other`,
  ].join("\n");
}

export type ModelCall = (system: string, user: string, model: string) => Promise<unknown>;

export const hasApiKey = () =>
  process.env.WARROOM_CHECK_MODE === "api" &&
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

/** The server-side check with the Anthropic API and structured outputs. */
export const callAnthropic: ModelCall = async (system, user, model) => {
  const client = new Anthropic();
  const res = await client.messages.create({
    model,
    max_tokens: 8000,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { effort: "low", format: { type: "json_schema", schema: VERDICT_SCHEMA } },
  });
  if (res.stop_reason === "refusal") return null;
  const block = res.content.find((b) => b.type === "text");
  return block && "text" in block ? block.text : null;
};

/** Check one decision now with the API. Any failure leaves it unchecked instead of crashing. */
async function checkWithApi(root: string, decisionId: string, call: ModelCall = callAnthropic): Promise<string> {
  const state = loadState(root);
  const decision = state.decisions.get(decisionId);
  if (!decision) return `No decision ${decisionId}.`;
  const earlier = earlierDecisions(state, decision);
  if (earlier.length === 0)
    return recordVerdict(
      root,
      decisionId,
      { reason: "Nothing earlier", conflict: false, confidence: 0, conflicting_decision_id: null },
      "none",
      [],
    );
  const { system } = loadPrompt();
  const { model } = loadConfig(root);
  try {
    const raw = await call(system, renderUserMessage(earlier, decision), model);
    if (raw === null) return `The model declined to check ${decisionId}; it stays unchecked.`;
    return recordVerdict(
      root,
      decisionId,
      raw,
      model,
      earlier.map((d) => d.id),
    );
  } catch (err) {
    return `Couldn't run the conflict check for ${decisionId} (${(err as Error).message}). It stays unchecked; /warroom:conflicts retries it.`;
  }
}

/** With no API key, the teammate's own agent judges: give it the prompt and the data, and ask for record_check. */
export function reviewRequest(root: string, decisionId: string): string {
  const state = loadState(root);
  const decision = state.decisions.get(decisionId);
  if (!decision) return `No decision ${decisionId}.`;
  const earlier = earlierDecisions(state, decision);
  if (earlier.length === 0)
    return recordVerdict(
      root,
      decisionId,
      { reason: "Nothing earlier", conflict: false, confidence: 0, conflicting_decision_id: null },
      "none",
      [],
    );
  const { system } = loadPrompt();
  const token = reviewToken(
    root,
    decisionId,
    earlier.map((d) => d.id),
  );
  return [
    `CONFLICT CHECK NEEDED for ${decisionId}. Judge it yourself using the instructions below, then call the War Room \`record_check\` tool with decision_id "${decisionId}", review_token "${token}", and your verdict. Do this before continuing with other work.`,
    "",
    "<instructions>",
    system,
    "</instructions>",
    "",
    renderUserMessage(earlier, decision),
  ].join("\n");
}

export function recordReview(root: string, decisionId: string, raw: unknown, token?: string): string {
  const candidates = token ? reviewCandidates(root, decisionId, token) : undefined;
  if (!candidates)
    return "Review token missing or invalid. Run conflicts for a fresh review and copy its review_token into record_check. If your client cannot send review_token, update or upgrade the integration first.";
  return recordVerdict(root, decisionId, raw, "agent", candidates);
}

/** Check a decision the best way available. */
export async function check(root: string, decisionId: string, call?: ModelCall): Promise<string> {
  return hasApiKey() || call ? checkWithApi(root, decisionId, call) : reviewRequest(root, decisionId);
}

/**
 * Decisions to check, newest first. Each uncompared pair is counted once, on its newer side,
 * so checking these covers every pair.
 */
export function pendingDecisions(state: State): DecisionEvent[] {
  const covered = new Set<string>();
  const pending: DecisionEvent[] = [];
  for (const d of [...state.active].sort((a, b) => b.ts.localeCompare(a.ts))) {
    const open = earlierDecisions(state, d).filter((o) => !covered.has(pairKey(o.id, d.id)));
    open.forEach((o) => covered.add(pairKey(o.id, d.id)));
    if (open.length) pending.push(d);
  }
  return pending;
}
