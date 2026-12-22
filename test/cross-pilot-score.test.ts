import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { scoreCrossPilot, type ScopeTarget } from "../evals/cross-pilot-score.ts";
test("missing extraction cannot receive credit for a negative relationship or outcome", () => {
  const score = scoreCrossPilot([
    { expectedLink: false, predictedLink: null, expectedOutcome: "none", outcome: null },
    { expectedLink: true, predictedLink: false, expectedOutcome: "inconclusive", outcome: "none" },
    { expectedLink: true, predictedLink: true, expectedOutcome: "inconclusive", outcome: "inconclusive" },
    { expectedLink: false, predictedLink: true, expectedOutcome: "none", outcome: "inconclusive" },
  ]);
  assert.deepEqual(score, {
    cases: 4,
    linkTP: 1,
    linkFP: 1,
    linkFN: 1,
    linkTN: 0,
    linkUnavailable: 1,
    expectedLinks: 2,
    nonmatchUnproven: 0,
    missingEvidenceExpected: 0,
    missingEvidenceCorrect: 0,
    evidenceErrors: 0,
    outcomeCorrect: 1,
    strictOutcomeCorrect: 0,
    scopeErrors: 0,
    outcomeFP: 1,
    outcomeFN: 1,
    outcomeUnavailable: 1,
  });
});

test("pilot labels are separate from the agent prompt", async () => {
  const { readFileSync } = await import("node:fs");
  const { extractionPrompt } = await import("../evals/extraction-input.ts");
  const raw: unknown = JSON.parse(
    readFileSync(new URL("../evals/cross-extraction-pilot.json", import.meta.url), "utf8"),
  );
  const z = await import("zod/v4");
  const data = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          expectedLink: z.boolean(),
          expectedOutcome: z.enum(["inconclusive", "none"]),
          consumerRequest: z.string(),
          files: z.array(z.object({ path: z.string(), content: z.string() })),
        }),
      ),
    })
    .parse(raw);
  assert.equal(data.cases.length, 8);
  assert.equal(new Set(data.cases.map((item) => item.id)).size, 8);
  assert.equal(data.cases.filter((item) => item.expectedLink).length, 5);
  const item = data.cases[0];
  assert.ok(item);
  const prompt = extractionPrompt({
    request: item.consumerRequest,
    guidance: "guidance",
    intentSchema: {},
    outputSchema: {},
    repositorySnapshot: item.files,
  });
  assert.doesNotMatch(prompt, /expectedLink|expectedOutcome|expectedType|expectedChange/);
});

test("rescoring counts unexecuted cases as unavailable", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const z = await import("zod/v4");
  const dir = mkdtempSync(join(tmpdir(), "cross-score-"));
  try {
    const file = join(dir, "results.jsonl");
    const revision = "abcdef0123456789abcdef0123456789abcdef01";
    const consumer = {
      raw: {
        componentContracts: [
          {
            role: "uses",
            evidenceFile: "pilot/x06/View.tsx",
            identity: { resolution: "resolved", declaration: "pilot/x06/Card.tsx", symbol: "Card", revision },
          },
        ],
      },
    };
    const provider = {
      raw: {
        typeContracts: [
          {
            role: "changes",
            evidenceFile: "pilot/x06/types.ts",
            identity: { resolution: "resolved", declaration: "pilot/x06/types.ts", symbol: "CardProps", revision },
          },
        ],
      },
    };
    writeFileSync(
      file,
      JSON.stringify({ id: "x06", predictedLink: false, outcome: "none", consumer, provider }) + "\n",
    );
    const result: unknown = JSON.parse(
      execFileSync(process.execPath, ["evals/cross-pilot-rescore.ts", file], { encoding: "utf8" }),
    );
    const score = z
      .object({
        cases: z.number(),
        linkTN: z.number(),
        linkUnavailable: z.number(),
        outcomeCorrect: z.number(),
        outcomeUnavailable: z.number(),
      })
      .parse(result);
    assert.deepEqual(score, { cases: 8, linkTN: 1, linkUnavailable: 7, outcomeCorrect: 1, outcomeUnavailable: 7 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("strict outcomes fail when a provider includes an extra contextual reference", () => {
  const score = scoreCrossPilot([
    {
      expectedLink: true,
      predictedLink: true,
      expectedOutcome: "inconclusive",
      outcome: "inconclusive",
      scopeCorrect: false,
    },
    { expectedLink: false, predictedLink: false, expectedOutcome: "none", outcome: "none", scopeCorrect: true },
  ]);
  assert.equal(score.outcomeCorrect, 2);
  assert.equal(score.strictOutcomeCorrect, 1);
  assert.equal(score.scopeErrors, 1);
});

test("reference scope requires the expected role and evidence, including legitimate mixed-role uses", async () => {
  const { scoreReferenceScope } = await import("../evals/cross-pilot-score.ts");
  const identity = { resolution: "resolved", declaration: "src/Props.ts", symbol: "Props", revision: "abcdef1" };
  const expected: ScopeTarget[] = [
    {
      role: "changes",
      evidenceFile: "src/Props.ts",
      declaration: "src/Props.ts",
      symbol: "Props",
      revision: "abcdef1",
    },
    {
      role: "uses",
      evidenceFile: "src/Admin.tsx",
      declaration: "src/Props.ts",
      symbol: "Props",
      revision: "abcdef1",
      mode: "construct",
      properties: ["label"],
    },
  ];
  const change = { role: "changes", evidenceFile: "src/Props.ts", identity };
  const use = { role: "uses", evidenceFile: "src/Admin.tsx", identity, mode: "construct", properties: ["label"] };
  assert.deepEqual(scoreReferenceScope([change, use], expected), {
    matched: 2,
    optionalMatched: 0,
    extra: 0,
    missing: 0,
  });
  assert.deepEqual(scoreReferenceScope([change, { ...use, evidenceFile: "src/Other.tsx" }], expected), {
    matched: 1,
    optionalMatched: 0,
    extra: 1,
    missing: 1,
  });
  assert.deepEqual(scoreReferenceScope([change, change], expected), {
    matched: 1,
    optionalMatched: 0,
    extra: 1,
    missing: 1,
  });
});

test("targeted development labels contain alias, ambiguous and mixed-role controls before execution", async () => {
  const { readFileSync } = await import("node:fs");
  const z = await import("zod/v4");
  const raw: unknown = JSON.parse(
    readFileSync(new URL("../evals/cross-scope-development.json", import.meta.url), "utf8"),
  );
  const cases = z
    .object({
      cases: z.array(
        z.object({
          id: z.string(),
          expectedLink: z.boolean(),
          expectedProviderScope: z.array(z.object({ role: z.string() })),
          expectedChange: z.object({ kind: z.string() }),
        }),
      ),
    })
    .parse(raw).cases;
  assert.equal(cases.length, 8);
  assert.equal(new Set(cases.map((item) => item.id)).size, 8);
  assert.equal(cases.filter((item) => !item.expectedLink).length, 2);
  assert.equal(cases.filter((item) => item.expectedProviderScope.some((ref) => ref.role === "uses")).length, 2);
  assert.equal(cases.filter((item) => item.expectedChange.kind === "unknown").length, 1);
});

test("mixed JSX work has a separately required provider component reference", async () => {
  const { providerComponentScope } = await import("../evals/cross-pilot-labels.ts");
  const { scoreReferenceScope } = await import("../evals/cross-pilot-score.ts");
  const targets = providerComponentScope("cross-scope-development.json", "p05");
  assert.equal(targets.length, 1);
  assert.deepEqual(scoreReferenceScope([], targets), { matched: 0, optionalMatched: 0, extra: 0, missing: 1 });
  assert.deepEqual(providerComponentScope("cross-scope-development.json", "p06"), []);
  assert.deepEqual(providerComponentScope("cross-extraction-pilot.json", "x01"), []);
});

test("strict end-to-end scoring rejects a missing relationship even when no warning is expected", () => {
  const score = scoreCrossPilot([
    { expectedLink: true, predictedLink: false, expectedOutcome: "none", outcome: "none", scopeCorrect: true },
  ]);
  assert.equal(score.outcomeCorrect, 1);
  assert.equal(score.linkFN, 1);
  assert.equal(score.strictOutcomeCorrect, 0);
});

test("rescoring preserves schema failures as unavailable rather than crashing", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const z = await import("zod/v4");
  const dir = mkdtempSync(join(tmpdir(), "cross-invalid-"));
  try {
    const file = join(dir, "results.jsonl");
    writeFileSync(
      file,
      JSON.stringify({
        id: "p01",
        predictedLink: null,
        outcome: null,
        consumer: { raw: "invalid output" },
        provider: { raw: {} },
      }) + "\n",
    );
    const raw: unknown = JSON.parse(
      execFileSync(
        process.execPath,
        ["evals/cross-pilot-rescore.ts", "--dataset", "cross-scope-development.json", file],
        { encoding: "utf8" },
      ),
    );
    const score = z
      .object({ cases: z.number(), linkUnavailable: z.number(), outcomeUnavailable: z.number() })
      .parse(raw);
    assert.deepEqual(score, { cases: 8, linkUnavailable: 8, outcomeUnavailable: 8 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing relationship evidence is not counted as an established non-match", async () => {
  const { classifyRelationshipEvidence } = await import("../evals/cross-pilot-score.ts");
  const revision = "abcdef1";
  const component = { resolution: "resolved", declaration: "src/Panel.tsx", symbol: "Panel", revision };
  const a = { resolution: "resolved", declaration: "src/A.ts", symbol: "Props", revision };
  const b = { resolution: "resolved", declaration: "src/B.ts", symbol: "Props", revision };
  assert.equal(
    classifyRelationshipEvidence({ identity: component, propsType: a, equivalentTypeUse: true }, { identity: a }),
    "linked",
  );
  assert.equal(
    classifyRelationshipEvidence({ identity: component, propsType: a, equivalentTypeUse: true }, { identity: b }),
    "nonmatch",
  );
  assert.equal(
    classifyRelationshipEvidence(
      { identity: component, propsType: { resolution: "unresolved", symbol: "Props" } },
      { identity: b },
    ),
    "missing",
  );
  assert.equal(
    classifyRelationshipEvidence(
      { identity: component, propsType: a, equivalentTypeUse: true },
      { identity: { ...a, revision: "1234567" } },
    ),
    "missing",
  );
  const score = scoreCrossPilot([
    {
      expectedLink: false,
      predictedLink: false,
      expectedEvidence: "missing",
      predictedEvidence: "missing",
      expectedOutcome: "none",
      outcome: "none",
      scopeCorrect: true,
    },
    {
      expectedLink: false,
      predictedLink: false,
      expectedEvidence: "nonmatch",
      predictedEvidence: "nonmatch",
      expectedOutcome: "none",
      outcome: "none",
      scopeCorrect: true,
    },
  ]);
  assert.equal(score.linkTN, 1);
  assert.equal(score.missingEvidenceExpected, 1);
  assert.equal(score.missingEvidenceCorrect, 1);
  assert.equal(score.strictOutcomeCorrect, 2);
});

test("an unproven non-match cannot receive established non-match credit", () => {
  const score = scoreCrossPilot([
    {
      expectedLink: false,
      predictedLink: false,
      expectedEvidence: "nonmatch",
      predictedEvidence: "missing",
      expectedOutcome: "none",
      outcome: "none",
      scopeCorrect: true,
    },
  ]);
  assert.equal(score.linkTN, 0);
  assert.equal(score.nonmatchUnproven, 1);
  assert.equal(score.strictOutcomeCorrect, 0);
});

test("a fabricated different props type cannot earn non-match credit", async () => {
  const { classifyRelationshipEvidence } = await import("../evals/cross-pilot-score.ts");
  const revision = "abcdef1";
  const use = {
    identity: { resolution: "resolved", declaration: "src/Panel.tsx", symbol: "Panel", revision },
    propsType: { resolution: "resolved", declaration: "src/Invented.ts", symbol: "Props", revision },
    equivalentTypeUse: true,
  };
  const change = { identity: { resolution: "resolved", declaration: "src/Other.ts", symbol: "Props", revision } };
  const predictedEvidence = classifyRelationshipEvidence(use, change, {
    declaration: "src/Actual.ts",
    symbol: "Props",
  });
  assert.equal(predictedEvidence, "unsupported");
  const score = scoreCrossPilot([
    {
      expectedLink: false,
      predictedLink: false,
      expectedEvidence: "nonmatch",
      predictedEvidence,
      expectedOutcome: "none",
      outcome: "none",
      scopeCorrect: true,
    },
  ]);
  assert.equal(score.linkTN, 0);
  assert.equal(score.strictOutcomeCorrect, 0);
});

test("an evidenced optional duplicate type reference is accepted without being required", async () => {
  const { scoreReferenceScope } = await import("../evals/cross-pilot-score.ts");
  const identity = { resolution: "resolved", declaration: "src/Props.ts", symbol: "Props", revision: "abcdef1" };
  const required: ScopeTarget = {
    role: "changes",
    evidenceFile: "src/Props.ts",
    declaration: "src/Props.ts",
    symbol: "Props",
    revision: "abcdef1",
  };
  const optional: ScopeTarget = {
    role: "uses",
    evidenceFile: "src/Admin.tsx",
    declaration: "src/Props.ts",
    symbol: "Props",
    revision: "abcdef1",
    mode: "construct",
    properties: ["label"],
    optional: true,
  };
  const change = { role: "changes", evidenceFile: "src/Props.ts", identity };
  const use = { role: "uses", evidenceFile: "src/Admin.tsx", identity, mode: "construct", properties: ["label"] };
  assert.deepEqual(scoreReferenceScope([change], [required, optional]), {
    matched: 1,
    optionalMatched: 0,
    extra: 0,
    missing: 0,
  });
  assert.deepEqual(scoreReferenceScope([change, use], [required, optional]), {
    matched: 1,
    optionalMatched: 1,
    extra: 0,
    missing: 0,
  });
  assert.deepEqual(scoreReferenceScope([change, { ...use, evidenceFile: "src/Unrelated.tsx" }], [required, optional]), {
    matched: 1,
    optionalMatched: 0,
    extra: 1,
    missing: 0,
  });
});
