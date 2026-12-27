import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { evaluate } from "./multihop-pilot-evaluate.mjs";
const [output, ...pairs] = process.argv.slice(2);
if (!output || pairs.length !== 4)
  throw Error("Provide new score output, first results/audit and remaining results/audit");
const lines = (p) => {
  const bytes = readFileSync(p);
  return (p.endsWith(".gz") ? gunzipSync(bytes).toString() : bytes.toString())
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);
};
const datasetBytes = readFileSync(new URL("./multihop-pilot.json", import.meta.url));
const freeze = JSON.parse(readFileSync(new URL("./multihop-pilot-freeze.json", import.meta.url), "utf8"));
if (createHash("sha256").update(datasetBytes).digest("hex") !== freeze.datasetSha256)
  throw Error("Frozen labels changed");
const dataset = JSON.parse(datasetBytes.toString()).cases;
const results = [...lines(pairs[0]), ...lines(pairs[2])];
const audits = [...lines(pairs[1]), ...lines(pairs[3])];
if (results.length !== 10 || new Set(results.map((x) => x.id)).size !== 10)
  throw Error("Expected one first attempt for each case");
const outputRows = results.map((r) => {
  const c = dataset.find((x) => x.id === r.id);
  const entry = audits.find((x) => x.id === r.id && x.stage === "result");
  if (!c) throw Error("Unknown case");
  const replay = r.valid && entry ? evaluate(c, entry.raw) : null;
  if (!replay?.valid) {
    const missing = (expected) => ({
      expected,
      predicted: 0,
      matched: 0,
      falsePositive: 0,
      falseNegative: expected ? 1 : 0,
    });
    const evidenceKinds = [
      "source",
      "apiProvider",
      "typeUse",
      ...(c.expected.sourceLink ? ["sourceMapping"] : []),
      ...(c.expected.apiType ? ["responseMapping"] : []),
      ...(c.expected.typeBinding ? ["jsxBinding"] : []),
    ];
    return {
      ...r,
      relationships: {
        sourceApi: missing(c.expected.sourceLink),
        apiType: missing(c.expected.apiType),
        typeReact: missing(c.expected.typeBinding),
      },
      evidence: evidenceKinds.map((kind) => ({ kind, correct: false })),
      advisoryCorrect: false,
      strictCorrect: false,
      scopeCorrect: false,
      apiIdentityCorrect: false,
    };
  }
  const raw = entry.raw,
    e = c.expected;
  const providers = raw.api.contracts.filter((x) => x.role === "provider");
  const apiIdentityCorrect =
    providers.length === 1 &&
    providers[0].method?.toUpperCase() === "GET" &&
    providers[0].route === "/orders/:id" &&
    providers[0].responseStatus === 200 &&
    providers[0].revision === c.revision &&
    (e.serviceResolved ? providers[0].service === "orders" : providers[0].service === undefined);
  const sourceCount = e.sourceKind === "db" ? raw.source.databaseContracts.length : raw.source.functionContracts.length;
  const otherCount = e.sourceKind === "db" ? raw.source.functionContracts.length : raw.source.databaseContracts.length;
  const scopeCorrect =
    sourceCount === 1 &&
    otherCount === 0 &&
    raw.api.contracts.length === 1 &&
    raw.api.functionContracts.length === (e.sourceKind === "fn" ? 1 : 0) &&
    raw.type.typeContracts.length === 1 &&
    raw.view.componentContracts.length === (e.typeBinding ? 1 : 0);
  const relCorrect = Object.values(replay.relationships).every((x) => x.falsePositive === 0 && x.falseNegative === 0);
  const evidenceCorrect = replay.evidence.every((x) => x.correct);
  const advisoryCorrect = replay.pipeline === e.outcome;
  return {
    ...r,
    ...replay,
    originalFirstAttemptPipeline: r.pipeline,
    originalRunnerAdvisoryCorrect: r.advisoryCorrect ?? r.strictCorrect,
    advisoryCorrect,
    scopeCorrect,
    apiIdentityCorrect,
    strictCorrect:
      advisoryCorrect && scopeCorrect && apiIdentityCorrect && replay.sourceCorrect && relCorrect && evidenceCorrect,
  };
});
writeFileSync(output, outputRows.map((x) => JSON.stringify(x)).join("\n") + "\n", { flag: "wx" });
const totals = {
  cases: outputRows.length,
  available: 0,
  advisoryCorrect: 0,
  strictCorrect: 0,
  scopeCorrect: 0,
  apiIdentityCorrect: 0,
  evidenceCorrect: 0,
  evidenceTotal: 0,
  relationships: {},
  tokens: { input: 0, output: 0 },
  latencyMs: [],
};
for (const r of outputRows) {
  if (r.valid && r.pipeline !== null && r.pipeline !== "unavailable") totals.available++;
  for (const k of ["advisoryCorrect", "strictCorrect", "scopeCorrect", "apiIdentityCorrect"]) if (r[k]) totals[k]++;
  for (const e of r.evidence ?? []) {
    totals.evidenceTotal++;
    if (e.correct) totals.evidenceCorrect++;
  }
  for (const [k, v] of Object.entries(r.relationships ?? {})) {
    const x = (totals.relationships[k] ??= { tp: 0, fp: 0, fn: 0 });
    x.tp += v.matched;
    x.fp += v.falsePositive;
    x.fn += v.falseNegative;
  }
  if (r.usage) {
    totals.tokens.input += r.usage.input_tokens ?? 0;
    totals.tokens.output += r.usage.output_tokens ?? 0;
  }
  if (r.elapsedMs) totals.latencyMs.push(r.elapsedMs);
}
totals.latencyMs.sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      totals,
      discrepancies: outputRows
        .filter((r) => !r.strictCorrect)
        .map((r) => ({
          id: r.id,
          pipeline: r.pipeline,
          expected: r.expectedOutcome,
          sourceCorrect: r.sourceCorrect,
          scopeCorrect: r.scopeCorrect,
          apiIdentityCorrect: r.apiIdentityCorrect,
          relationships: r.relationships,
          evidence: r.evidence?.filter((x) => !x.correct),
        })),
    },
    null,
    2,
  ),
);
