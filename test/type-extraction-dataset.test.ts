import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod/v4";
import { typeReferences } from "../rooms/type-contracts.ts";
import { typePairOutcome } from "../evals/type-extraction-pairs.ts";
import { extractionPrompt } from "../evals/extraction-input.ts";

const schema = z.array(
  z.object({
    id: z.string().regex(/^[dh]\d\d$/),
    split: z.enum(["dev", "heldout"]),
    request: z.string(),
    files: z.array(z.object({ path: z.string(), fixture: z.string().regex(/^(dev|heldout)\/[a-z]+\.txt$/) })),
    expected: typeReferences.unwrap(),
    abstain: z.boolean(),
    pair: z.string().optional(),
    pairExpected: z.enum(["advisory", "none", "inconclusive"]).optional(),
  }),
);
test("type extraction labels and fixture snapshots remain separate and pairs score as labeled", () => {
  const cases = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/type-extraction-cases.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  assert.equal(cases.filter((c) => c.split === "dev").length, 24);
  assert.equal(cases.filter((c) => c.split === "heldout").length, 8);
  const developmentPaths = new Set(cases.filter((c) => c.split === "dev").flatMap((c) => c.files.map((f) => f.path)));
  assert.ok(
    cases.filter((c) => c.split === "heldout").every((c) => c.files.every((f) => !developmentPaths.has(f.path))),
  );
  assert.ok(cases.filter((c) => c.split === "heldout").every((c) => Number(c.id.slice(1)) >= 9));
  for (const item of cases) {
    const snapshot = item.files.map((f) => ({
      path: f.path,
      content: readFileSync(join("evals/type-fixtures", f.fixture), "utf8"),
    }));
    const prompt = extractionPrompt({
      request: item.request,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot: snapshot,
    });
    assert.equal(prompt.includes('"expected"'), false);
    assert.equal(prompt.includes('"pairExpected"'), false);
    assert.equal(prompt.includes(`"${item.id}"`), false);
    if (item.pair) {
      const paired = cases.filter((c) => c.pair === item.pair);
      assert.equal(paired.length, 2);
      assert.equal(paired[0]?.split, paired[1]?.split);
      assert.equal(typePairOutcome(paired[0]?.expected, paired[1]?.expected), item.pairExpected);
    }
  }
  assert.equal(typePairOutcome([], cases[0]?.expected), "unavailable");
});

test("fresh completeness cases are isolated and pair labels agree with the matcher", () => {
  const freshSchema = z.array(
    z.object({
      id: z.string().regex(/^h\d\d$/),
      split: z.literal("heldout"),
      request: z.string(),
      files: z.array(z.object({ path: z.string(), fixture: z.string().regex(/^completeness\/[a-z]+\.txt$/) })),
      expected: typeReferences.unwrap(),
      abstain: z.boolean(),
      pair: z.string().optional(),
      pairExpected: z.enum(["advisory", "none", "inconclusive"]).optional(),
    }),
  );
  const cases = freshSchema.parse(
    JSON.parse(readFileSync(new URL("../evals/type-completeness-cases.json", import.meta.url), "utf8")) as unknown,
  );
  const old = schema.parse(
    JSON.parse(readFileSync(new URL("../evals/type-extraction-cases.json", import.meta.url), "utf8")) as unknown,
  );
  const paths = new Set(old.flatMap((c) => c.files.map((f) => f.path)));
  assert.equal(cases.length, 10);
  assert.ok(cases.every((c) => !old.some((o) => o.id === c.id) && c.files.every((f) => !paths.has(f.path))));
  for (const item of cases) {
    const snapshot = item.files.map((f) => ({
      path: f.path,
      content: readFileSync(join("evals/type-fixtures", f.fixture), "utf8"),
    }));
    const prompt = extractionPrompt({
      request: item.request,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot: snapshot,
    });
    assert.equal(prompt.includes('"expected"'), false);
    assert.equal(prompt.includes(`"${item.id}"`), false);
    if (item.pair) {
      const paired = cases.filter((c) => c.pair === item.pair);
      assert.equal(paired.length, 2);
      assert.equal(typePairOutcome(paired[0]?.expected, paired[1]?.expected), item.pairExpected);
    }
  }
});

test("type-level evaluation keeps expected answers out of isolated synthetic snapshots", () => {
  const typeLevelSchema = z.array(
    z.object({
      id: z.string().regex(/^h3[1-6]$/),
      split: z.literal("heldout"),
      request: z.string(),
      files: z.array(z.object({ path: z.string(), fixture: z.string().regex(/^typelevel\/[a-z]+\.txt$/) })),
      expected: typeReferences.unwrap(),
      abstain: z.boolean(),
    }),
  );
  const cases = typeLevelSchema.parse(
    JSON.parse(readFileSync(new URL("../evals/type-level-cases.json", import.meta.url), "utf8")) as unknown,
  );
  assert.equal(cases.length, 6);
  assert.equal(new Set(cases.map((item) => item.id)).size, 6);
  for (const item of cases) {
    const repositorySnapshot = item.files.map((file) => ({
      path: file.path,
      content: readFileSync(join("evals/type-fixtures", file.fixture), "utf8"),
    }));
    const prompt = extractionPrompt({
      request: item.request,
      guidance: "guidance",
      intentSchema: {},
      outputSchema: {},
      repositorySnapshot,
    });
    assert.equal(prompt.includes('"expected"'), false);
    assert.equal(prompt.includes(`"${item.id}"`), false);
    assert.equal(item.abstain, item.expected.length === 0);
  }
});
