import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";

test("unavailable held-out pipelines cannot receive relationship or strict credit", () => {
  const root = mkdtempSync(join(tmpdir(), "warroom-api-score-"));
  try {
    const rows = readFileSync(new URL("../evals/cross-api-heldout-results.jsonl", import.meta.url), "utf8")
      .trim()
      .split("\n")
      .map((line) => z.record(z.string(), z.unknown()).parse(JSON.parse(line) as unknown));
    const first = rows[0];
    assert.ok(first && first.id === "h01");
    Object.assign(first, {
      consumerValid: false,
      predictedLink: false,
      supportedLink: false,
      allLinks: 0,
      outcome: null,
      scopeDetail: null,
      pipelineError: "unavailable",
      metadataCorrect: false,
    });
    const input = join(root, "input.jsonl"),
      output = join(root, "scores.jsonl");
    writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const script = fileURLToPath(new URL("../evals/cross-api-pilot-score.ts", import.meta.url));
    const result = execFileSync(process.execPath, [script, input, output, "cross-api-heldout-frozen.json"], {
      encoding: "utf8",
    });
    const totals = z
      .object({
        expectedLinks: z.number(),
        relationshipTP: z.number(),
        relationshipUnavailable: z.number(),
        outcomeUnavailable: z.number(),
        strictCorrect: z.number(),
      })
      .parse(JSON.parse(result) as unknown);
    assert.deepEqual(totals, {
      expectedLinks: 15,
      relationshipTP: 13,
      relationshipUnavailable: 1,
      outcomeUnavailable: 1,
      strictCorrect: 17,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("final attribution counts missing references as failures including mixed-role uses", () => {
  const root = mkdtempSync(join(tmpdir(), "warroom-api-attribution-"));
  try {
    const rows = readFileSync(new URL("../evals/cross-api-final-results.jsonl", import.meta.url), "utf8")
      .trim()
      .split("\n")
      .map((line) => z.record(z.string(), z.unknown()).parse(JSON.parse(line) as unknown));
    const first = rows.find((row) => row.id === "f01"),
      mixed = rows.find((row) => row.id === "f10");
    assert.ok(first && mixed);
    Object.assign(first, { scopeDetail: null, strictCorrect: false });
    const scope = z.record(z.string(), z.unknown()).parse(mixed.scopeDetail);
    scope.providerTypes = [];
    mixed.scopeDetail = scope;
    const input = join(root, "input.jsonl"),
      output = join(root, "attribution.jsonl");
    writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const script = fileURLToPath(new URL("../evals/cross-api-final-attribution.ts", import.meta.url));
    const result = execFileSync(process.execPath, [script, input, output], { encoding: "utf8" });
    const totals = z
      .object({
        providerExpected: z.number(),
        providerCorrect: z.number(),
        consumerExpected: z.number(),
        consumerCorrect: z.number(),
        mappingExpected: z.number(),
        mappingCorrect: z.number(),
        mixedMetadataErrors: z.number(),
        strictCorrect: z.number(),
      })
      .parse(JSON.parse(result) as unknown);
    assert.deepEqual(totals, {
      providerExpected: 20,
      providerCorrect: 19,
      consumerExpected: 24,
      consumerCorrect: 22,
      mappingExpected: 19,
      mappingCorrect: 17,
      mixedMetadataErrors: 1,
      strictCorrect: 18,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
