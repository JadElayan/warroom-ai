import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";

test("database-to-API pilot scores unavailable predictions and unsupported links as failures", () => {
  const root = mkdtempSync(join(tmpdir(), "warroom-db-api-score-"));
  try {
    const rows = readFileSync(new URL("../evals/cross-db-api-pilot-results.jsonl", import.meta.url), "utf8")
      .trim()
      .split("\n")
      .map((line) => z.record(z.string(), z.unknown()).parse(JSON.parse(line) as unknown));
    const unavailable = rows.find((row) => row.id === "x02"),
      unsupported = rows.find((row) => row.id === "x09");
    assert.ok(unavailable && unsupported);
    Object.assign(unavailable, {
      apiValid: false,
      databaseValid: false,
      predictedLinks: 0,
      supportedLinks: 0,
      scopeCorrect: false,
      evidenceCorrect: false,
      metadataCorrect: false,
      outcome: null,
      strictCorrect: false,
      pipelineError: "unavailable",
      apiDetails: null,
      dbDetails: null,
    });
    Object.assign(unsupported, { predictedLinks: 1, scopeCorrect: false, strictCorrect: false });
    const input = join(root, "input.jsonl"),
      output = join(root, "scores.jsonl");
    writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const script = fileURLToPath(new URL("../evals/cross-db-api-score.ts", import.meta.url));
    const result = execFileSync(process.execPath, [script, input, output], { encoding: "utf8" });
    const totals = z
      .object({
        expectedLinks: z.number(),
        linkTP: z.number(),
        linkFP: z.number(),
        linkFN: z.number(),
        missingControls: z.number(),
        appropriateMissing: z.number(),
        unavailable: z.number(),
        strictCorrect: z.number(),
      })
      .parse(JSON.parse(result) as unknown);
    assert.deepEqual(totals, {
      expectedLinks: 9,
      linkTP: 8,
      linkFP: 1,
      linkFN: 1,
      missingControls: 1,
      appropriateMissing: 0,
      unavailable: 1,
      strictCorrect: 5,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("database-change evidence accepts only frozen alternatives and matching identities", () => {
  const root = mkdtempSync(join(tmpdir(), "warroom-db-api-evidence-"));
  try {
    const original = readFileSync(
      new URL("../evals/cross-db-api-evidence-dev-combined-results.jsonl", import.meta.url),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((line) => z.record(z.string(), z.unknown()).parse(JSON.parse(line) as unknown));
    const run = (path: string, database: string, suffix: string) => {
      const rows = structuredClone(original),
        selected = rows.find((row) => row.id === "e06");
      assert.ok(selected);
      const db = z.record(z.string(), z.unknown()).parse(selected.dbDetails);
      const refs = z.array(z.unknown()).parse(db.databaseContracts);
      refs.push({
        role: "changes",
        identity: { resolution: "resolved", database, schema: "public", table: "receipts", revision: "abcdef1" },
        changes: [{ kind: "type-change", column: "amount" }],
        complete: true,
        evidenceFile: path,
      });
      db.databaseContracts = refs;
      selected.dbDetails = db;
      const input = join(root, suffix + ".jsonl"),
        output = join(root, suffix + "-score.jsonl");
      writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
      const script = fileURLToPath(new URL("../evals/cross-db-api-score.ts", import.meta.url));
      const result = execFileSync(process.execPath, [script, input, output, "cross-db-api-evidence-dev.json"], {
        encoding: "utf8",
      });
      return z.object({ databaseEvidenceCorrect: z.number() }).parse(JSON.parse(result) as unknown)
        .databaseEvidenceCorrect;
    };
    assert.equal(run("evidence06/migrations/next.sql", "app", "migration"), 6);
    assert.equal(run("evidence06/db/schema.ts", "app", "assigned-schema"), 6);
    assert.equal(run("evidence06/server/query.ts", "app", "query"), 5);
    assert.equal(run("evidence06/db/schema.ts", "different", "wrong-identity"), 5);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unsupported unresolved identity does not earn missing-evidence credit", () => {
  const root = mkdtempSync(join(tmpdir(), "warroom-unresolved-score-"));
  try {
    const rows = readFileSync(new URL("../evals/cross-db-api-pilot-results.jsonl", import.meta.url), "utf8")
      .trim()
      .split("\n")
      .map((line) => z.record(z.string(), z.unknown()).parse(JSON.parse(line) as unknown));
    const missing = rows.find((row) => row.id === "x09");
    assert.ok(missing);
    Object.assign(missing, { relationCorrect: false, predictedLinks: 0, strictCorrect: false });
    const input = join(root, "input.jsonl"),
      output = join(root, "scores.jsonl");
    writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const script = fileURLToPath(new URL("../evals/cross-db-api-score.ts", import.meta.url));
    const result = execFileSync(process.execPath, [script, input, output], { encoding: "utf8" });
    const totals = z
      .object({ missingControls: z.number(), appropriateMissing: z.number(), strictCorrect: z.number() })
      .parse(JSON.parse(result) as unknown);
    assert.deepEqual(totals, { missingControls: 1, appropriateMissing: 0, strictCorrect: 6 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
