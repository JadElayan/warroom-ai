import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { evaluateHeldout } from "./multihop-heldout-evaluate.mjs";
const [resultsPath, auditPath, outputPath, mode] = process.argv.slice(2);
if (!resultsPath || !auditPath || !outputPath)
  throw Error("Provide first-attempt results, audit and new scored output");
if (mode && !["disjoint-dev", "final24"].includes(mode)) throw Error("Unknown evaluation mode");
const datasetName =
  mode === "disjoint-dev"
    ? "multihop-disjoint-dev.json"
    : mode === "final24"
      ? "multihop-final-frozen.json"
      : "multihop-heldout-frozen.json";
const freezeName =
  mode === "disjoint-dev"
    ? "multihop-disjoint-dev-freeze.json"
    : mode === "final24"
      ? "multihop-final-freeze.json"
      : "multihop-heldout-freeze.json";
const bytes = (name) =>
  name === "multihop-heldout-frozen.json" || name === "multihop-heldout-independent-review.json"
    ? gunzipSync(readFileSync(new URL("./" + name + ".gz", import.meta.url)))
    : readFileSync(new URL("./" + name, import.meta.url));
const freeze = JSON.parse(bytes(freezeName).toString());
const hash = (x) => createHash("sha256").update(x).digest("hex");
for (const [name, key] of [
  [datasetName, "datasetSha256"],
  ["multihop-pilot-guidance.json", "guidanceSha256"],
  ...(mode === "disjoint-dev"
    ? []
    : mode === "final24"
      ? [
          ["multihop-final-review-packet.json", "reviewPacketSha256"],
          ["multihop-final-review-judgments.json", "reviewSha256"],
        ]
      : [
          ["multihop-heldout-review-packet.json", "reviewPacketSha256"],
          ["multihop-heldout-independent-review.json", "reviewSha256"],
        ]),
])
  if (hash(bytes(name)) !== freeze[key]) throw Error("Frozen input changed: " + name);
const data = JSON.parse(bytes(datasetName).toString()).cases;
const lines = (p) => {
  const b = readFileSync(p);
  return (p.endsWith(".gz") ? gunzipSync(b) : b).toString().trim().split("\n").filter(Boolean).map(JSON.parse);
};
const originals = lines(resultsPath),
  audit = lines(auditPath);
const expectedCount = mode === "disjoint-dev" ? 6 : 24;
if (originals.length !== expectedCount || new Set(originals.map((x) => x.id)).size !== expectedCount)
  throw Error("Unexpected first-attempt count");
for (const c of data) {
  const prompts = audit.filter((x) => x.id === c.id && x.stage === "prompt");
  if (prompts.length !== 1) throw Error("Missing or duplicate prompt " + c.id);
  const payload = JSON.parse(prompts[0].prompt);
  if (Object.hasOwn(payload, "expected") || Object.hasOwn(payload, "outcome") || Object.hasOwn(payload, "targetLayer"))
    throw Error("Label present in prompt " + c.id);
  if (prompts[0].model !== freeze.model || prompts[0].reasoningEffort !== freeze.reasoningEffort)
    throw Error("Model mismatch " + c.id);
}
const rows = data.map((c) => {
  const old = originals.find((x) => x.id === c.id),
    event = audit.find((x) => x.id === c.id && x.stage === "result");
  if (!old) throw Error("Missing first attempt " + c.id);
  const replay = old.valid && event ? evaluateHeldout(c, event.raw) : null;
  if (!replay?.valid) {
    const rel = (n) => ({ predicted: 0, expected: n, matched: 0, falsePositive: 0, falseNegative: n });
    const e = c.expected;
    return {
      id: c.id,
      valid: false,
      pipeline: null,
      expectedOutcome: e.outcome,
      strictCorrect: false,
      relationships: {
        sourceApi: rel(e.sourceLink ? 1 : 0),
        apiType: rel(e.apiType ? 1 : 0),
        typeReact: rel(e.viewSites.length),
      },
      evidence: Array.from({ length: 3 + (e.sourceLink ? 1 : 0) + (e.apiType ? 1 : 0) + e.viewSites.length }, () => ({
        correct: false,
      })),
      chainScore: { tp: 0, fp: 0, fn: e.outcome === "finding" ? (e.target === "react" ? e.viewSites.length : 1) : 0 },
      incorrectDefinite: 0,
      usage: old.usage ?? null,
      elapsedMs: old.elapsedMs ?? null,
      error: old.error ?? "schema or execution failure",
    };
  }
  return {
    id: c.id,
    ...replay,
    originalPipeline: old.pipeline,
    usage: old.usage ?? null,
    elapsedMs: old.elapsedMs ?? null,
  };
});
writeFileSync(outputPath, rows.map((x) => JSON.stringify(x)).join("\n") + "\n", { flag: "wx" });
const totals = {
  cases: expectedCount,
  firstAttemptCompleted: 0,
  schemaValid: 0,
  pipelineAvailable: 0,
  strictCorrect: 0,
  advisoryCorrect: 0,
  sourceCorrect: 0,
  scopeCorrect: 0,
  evidenceCorrect: 0,
  evidenceTotal: 0,
  incorrectDefinite: 0,
  chain: { tp: 0, fp: 0, fn: 0 },
  relationships: {
    sourceApi: { tp: 0, fp: 0, fn: 0 },
    apiType: { tp: 0, fp: 0, fn: 0 },
    typeReact: { tp: 0, fp: 0, fn: 0 },
  },
  tokens: { input: 0, cachedInput: 0, output: 0, reasoningOutput: 0 },
  latencyMs: [],
};
for (const r of rows) {
  if (audit.some((x) => x.id === r.id && x.stage === "result")) totals.firstAttemptCompleted++;
  if (r.valid) totals.schemaValid++;
  if (r.valid && r.pipeline !== null && !["unavailable", "truncated"].includes(r.pipeline)) totals.pipelineAvailable++;
  if (r.strictCorrect) totals.strictCorrect++;
  if (r.pipeline !== null && r.pipeline === r.expectedOutcome) totals.advisoryCorrect++;
  if (r.sourceCorrect) totals.sourceCorrect++;
  if (r.scopeCorrect) totals.scopeCorrect++;
  totals.incorrectDefinite += r.incorrectDefinite ?? 0;
  for (const e of r.evidence) {
    totals.evidenceTotal++;
    if (e.correct) totals.evidenceCorrect++;
  }
  for (const k of ["tp", "fp", "fn"]) totals.chain[k] += r.chainScore[k];
  for (const [name, v] of Object.entries(r.relationships)) {
    totals.relationships[name].tp += v.matched;
    totals.relationships[name].fp += v.falsePositive;
    totals.relationships[name].fn += v.falseNegative;
  }
  totals.tokens.input += r.usage?.input_tokens ?? 0;
  totals.tokens.cachedInput += r.usage?.cached_input_tokens ?? 0;
  totals.tokens.output += r.usage?.output_tokens ?? 0;
  totals.tokens.reasoningOutput += r.usage?.reasoning_output_tokens ?? 0;
  if (r.elapsedMs !== null && r.elapsedMs !== undefined) totals.latencyMs.push(r.elapsedMs);
}
totals.latencyMs.sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      totals,
      discrepancies: rows
        .filter((r) => !r.strictCorrect)
        .map((r) => ({
          id: r.id,
          valid: r.valid,
          pipeline: r.pipeline,
          expected: r.expectedOutcome,
          sourceCorrect: r.sourceCorrect,
          apiCorrect: r.apiCorrect,
          typeCorrect: r.typeCorrect,
          scopeCorrect: r.scopeCorrect,
          relationships: r.relationships,
          evidence: r.evidence.filter((x) => !x.correct),
          chain: r.chainScore,
          error: r.error ?? r.pipelineError,
        })),
    },
    null,
    2,
  ),
);
