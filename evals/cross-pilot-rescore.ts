import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { scoreCrossPilot, scoreReferenceScope, type ScopeTarget } from "./cross-pilot-score.ts";
import { providerComponentScope } from "./cross-pilot-labels.ts";
const args = process.argv.slice(2),
  datasetIndex = args.indexOf("--dataset"),
  dataset = datasetIndex < 0 ? "cross-extraction-pilot.json" : args[datasetIndex + 1];
if (datasetIndex >= 0) args.splice(datasetIndex, 2);
const file = args[0];
if (!file || !dataset || !/^[\w.-]+\.json$/.test(dataset)) throw Error("Use [--dataset NAME.json] RESULTS.jsonl");
const labels = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        expectedLink: z.boolean(),
        expectedEvidence: z.enum(["linked", "nonmatch", "missing"]).optional(),
        expectedOutcome: z.enum(["inconclusive", "none"]),
        revision: z.string(),
        files: z.array(z.object({ path: z.string() })),
        expectedComponent: z.object({ declaration: z.string(), symbol: z.string() }),
        expectedType: z.object({ declaration: z.string(), symbol: z.string() }),
        expectedProviderScope: z
          .array(
            z.object({
              role: z.enum(["uses", "changes"]),
              evidenceFile: z.string(),
              mode: z.string().optional(),
              properties: z.array(z.string()).optional(),
              optional: z.boolean().optional(),
            }),
          )
          .optional(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL(`./${dataset}`, import.meta.url), "utf8")) as unknown).cases;
const rowSchema = z.object({
  id: z.string(),
  predictedLink: z.boolean().nullable(),
  predictedEvidence: z.enum(["linked", "nonmatch", "missing", "unsupported"]).nullable().optional(),
  definiteClaims: z.number().int().min(0).optional(),
  outcome: z.enum(["inconclusive", "none"]).nullable(),
  consumer: z.object({ raw: z.unknown() }).nullable().optional(),
  provider: z.object({ raw: z.unknown() }).nullable().optional(),
});
const rows = readFileSync(file, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => rowSchema.parse(JSON.parse(line) as unknown));
if (
  new Set(rows.map((row) => row.id)).size !== rows.length ||
  rows.some((row) => !labels.some((label) => label.id === row.id))
)
  throw Error("Duplicate or unknown case ID");
const scope = { expected: 0, matched: 0, optionalMatched: 0, extra: 0, missing: 0, unavailableCases: 0 };
const consumerRaw = z.object({ componentContracts: z.array(z.unknown()) });
const providerRaw = z.object({
  typeContracts: z.array(z.unknown()),
  componentContracts: z.array(z.unknown()).optional(),
});
const scored = labels.map((label) => {
  const row = rows.find((item) => item.id === label.id),
    view = label.files.find((item) => item.path.endsWith("/View.tsx"));
  if (!view) throw Error("Missing labeled consumer evidence");
  const consumerTarget: ScopeTarget = {
    role: "uses",
    evidenceFile: view.path,
    ...label.expectedComponent,
    revision: label.revision,
  };
  const providerTargets: ScopeTarget[] = (
    label.expectedProviderScope ?? [{ role: "changes" as const, evidenceFile: label.expectedType.declaration }]
  ).map((target) => ({ ...target, ...label.expectedType, revision: label.revision }));
  const componentTargets = providerComponentScope(dataset, label.id);
  scope.expected +=
    1 +
    providerTargets.filter((target) => !target.optional).length +
    componentTargets.filter((target) => !target.optional).length;
  let scopeCorrect: boolean | null = null;
  const consumer = consumerRaw.safeParse(row?.consumer?.raw),
    provider = providerRaw.safeParse(row?.provider?.raw);
  const available = row !== undefined && row.predictedLink !== null && consumer.success && provider.success;
  if (available) {
    const a = scoreReferenceScope(consumer.data.componentContracts, [consumerTarget]),
      b = scoreReferenceScope(provider.data.typeContracts, providerTargets),
      c = scoreReferenceScope(provider.data.componentContracts ?? [], componentTargets);
    scope.matched += a.matched + b.matched + c.matched;
    scope.optionalMatched += a.optionalMatched + b.optionalMatched + c.optionalMatched;
    scope.extra += a.extra + b.extra + c.extra;
    scope.missing += a.missing + b.missing + c.missing;
    scopeCorrect = a.extra + b.extra + c.extra + a.missing + b.missing + c.missing === 0;
  } else scope.unavailableCases++;
  return {
    expectedLink: label.expectedLink,
    ...(label.expectedEvidence
      ? {
          expectedEvidence: label.expectedEvidence,
          predictedEvidence: available ? (row.predictedEvidence ?? null) : null,
        }
      : {}),
    expectedOutcome: label.expectedOutcome,
    predictedLink: available ? row.predictedLink : null,
    outcome: available ? row.outcome : null,
    scopeCorrect,
  };
});
console.log(
  JSON.stringify(
    {
      ...scoreCrossPilot(scored),
      definiteClaims: rows.reduce((total, row) => total + (row.definiteClaims ?? 0), 0),
      referenceScope: scope,
    },
    null,
    2,
  ),
);
