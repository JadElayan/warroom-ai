// Run the conflict-check eval.
//   npm run eval                 uses the Anthropic API if ANTHROPIC_API_KEY is set, otherwise Claude Code (`claude -p`)
//   npm run eval -- --claude     force Claude Code, which is what teammates without a key get
//   npm run eval -- --api        force the API
// Options: --model <id>, --threshold <0-1>, --only <case id>
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  VERDICT_SCHEMA,
  callAnthropic,
  earlierDecisions,
  flags,
  hasApiKey,
  loadPrompt,
  normalize,
  renderUserMessage,
  type ModelCall,
} from "../src/check.ts";
import { replay, type DecisionEvent } from "../src/log.ts";
import { score } from "./score.ts";

type CaseDecision = { author: string; area?: string; text: string; supersedes?: number[] };
type Case = {
  id: string;
  kind: string;
  earlier: CaseDecision[];
  new: CaseDecision;
  expect: { conflict: boolean; with?: number };
};

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const backend = args.includes("--claude") ? "claude" : args.includes("--api") ? "api" : hasApiKey() ? "api" : "claude";
const threshold = Number(opt("threshold") ?? 0.75);
const model = opt("model") ?? process.env.WARROOM_MODEL ?? "claude-opus-5-5";

/** The no-key path: the same prompt through the user's own Claude Code, with no tools. */
const callClaudeCode: ModelCall = (system, user, chosen) =>
  new Promise((resolve, reject) => {
    const cliArgs = [
      "-p",
      "--system-prompt",
      system,
      "--json-schema",
      JSON.stringify(VERDICT_SCHEMA),
      "--output-format",
      "json",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
    ];
    if (opt("model")) cliArgs.push("--model", chosen);
    const child = spawn("claude", cliArgs, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr.on("data", (c: Buffer) => (err += c.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`claude exited ${code ?? "?"}: ${err || out}`.slice(0, 300)));
        return;
      }
      try {
        const res = JSON.parse(out) as { structured_output?: unknown; result?: unknown };
        if (res.structured_output) {
          resolve(res.structured_output);
          return;
        }
        const text = (typeof res.result === "string" ? res.result : "").replace(/^```(?:json)?\s*|\s*```$/g, "");
        resolve(text);
      } catch {
        reject(new Error(`unreadable output: ${out.slice(0, 200)}`));
      }
    });
    child.stdin.end(user);
  });

function build(c: Case): { decision: DecisionEvent; earlier: DecisionEvent[]; ids: string[] } {
  const base = Date.parse("2026-12-12T10:00:00Z");
  const ids = c.earlier.map((_, i) => `d-e${String(i).padStart(5, "0")}`);
  const events: DecisionEvent[] = c.earlier.map((d, i) => ({
    id: ids[i] ?? "",
    type: "decision",
    author: d.author,
    ts: new Date(base + i * 3600_000).toISOString(),
    text: d.text,
    area: d.area,
    source: "decide",
    supersedes: (d.supersedes ?? []).map((n) => ids[n] ?? ""),
  }));
  const decision: DecisionEvent = {
    id: "d-new000",
    type: "decision",
    author: c.new.author,
    ts: new Date(base + c.earlier.length * 3600_000).toISOString(),
    text: c.new.text,
    area: c.new.area,
    source: "decide",
    supersedes: [],
  };
  const state = replay([...events, decision]);
  return { decision, earlier: earlierDecisions(state, decision), ids };
}

const cases: Case[] = readFileSync(fileURLToPath(new URL("./cases.jsonl", import.meta.url)), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as Case)
  .filter((c: Case) => !opt("only") || c.id === opt("only"));

const { system, version } = loadPrompt();
const call = backend === "api" ? callAnthropic : callClaudeCode;
console.log(
  `War Room eval: ${cases.length} cases, backend ${backend}${backend === "api" || opt("model") ? `, model ${model}` : ""}, threshold ${threshold}, prompt v${version}\n`,
);

let tp = 0,
  fp = 0,
  fn = 0,
  tn = 0,
  errors = 0,
  inconclusive = 0;
const rows: string[] = [];
for (const c of cases) {
  const { decision, earlier, ids } = build(c);
  let raw: unknown = null;
  let error = "";
  try {
    raw = earlier.length ? await call(system, renderUserMessage(earlier, decision), model) : null;
  } catch (e) {
    error = (e as Error).message;
  }
  const v = normalize(raw);
  const hit = flags(
    v,
    earlier.map((d) => d.id),
    threshold,
  );
  const want = c.expect.conflict ? ids[c.expect.with ?? 0] : null;
  const outcome = score(want ?? null, hit, v?.inconclusive === true, Boolean(error || (earlier.length && !v)));
  const pass = outcome === "tp" || outcome === "tn";
  if (outcome === "tp") tp++;
  else if (outcome === "fp") fp++;
  else if (outcome === "fn") fn++;
  else if (outcome === "tn") tn++;
  else if (outcome === "inconclusive") inconclusive++;
  else errors++;
  rows.push(
    `${pass ? "PASS" : "FAIL"}  ${c.id.padEnd(20)} want ${want ? "conflict" : "none    "}  got ${outcome === "inconclusive" ? "inconclusive" : outcome === "error" ? "error" : hit ? "conflict" : "none"}  conf ${v ? v.confidence.toFixed(2) : "-   "}  ${error || v?.reason || "(no verdict)"}`,
  );
  console.log(rows.at(-1));
}

const precision = tp + fp ? tp / (tp + fp) : 1;
const recall = tp + fn ? tp / (tp + fn) : 1;
const failures = cases.filter((c) => c.id.startsWith("fm")).length;
const failurePasses = rows.filter((r, i) => cases[i]?.id.startsWith("fm") && r.startsWith("PASS")).length;
const controlFalseAlarms = rows.filter(
  (r, i) => !cases[i]?.id.startsWith("fm") && !cases[i]?.expect.conflict && r.includes("got conflict"),
).length;
console.log(
  `\nPrecision ${(precision * 100).toFixed(0)}%  Recall ${(recall * 100).toFixed(0)}%  (TP ${tp}, FP ${fp}, FN ${fn}, TN ${tn})`,
);
console.log(`Failure-mode cases right: ${failurePasses}/${failures}. False alarms on controls: ${controlFalseAlarms}.`);
if (errors) console.log(`${errors} case${errors === 1 ? "" : "s"} could not run (see the errors above).`);
if (inconclusive) console.log(`${inconclusive} case${inconclusive === 1 ? " was" : "s were"} inconclusive.`);
const ok = errors === 0 && inconclusive === 0 && controlFalseAlarms === 0 && failurePasses >= Math.min(4, failures);
console.log(
  ok
    ? "Pass bar met."
    : "Pass bar not met: no errors or inconclusive cases, zero false alarms on controls and at least 4 of 5 failure-mode cases.",
);
process.exitCode = ok ? 0 : 1;
