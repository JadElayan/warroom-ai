import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsxAudit } from "../evals/jsx-audit.ts";
test("evaluation journal preserves presented candidate and review contexts without overwriting", () => {
  const root = mkdtempSync(join(tmpdir(), "jsx-audit-"));
  try {
    const file = join(root, "audit.jsonl"),
      audit = createJsxAudit(file);
    const candidates = [
      {
        path: "src/View.tsx",
        candidates: [
          { id: "a".repeat(64), tag: "Card", enclosing: "Main", occurrence: 1, site: { line: 2, column: 4 } },
        ],
      },
    ];
    const context = { id: "b".repeat(64), caller: "order", change: { kind: "remove", property: "label" } };
    audit("case", "consumerCandidates", candidates);
    audit("case", "reviewCandidates", { candidates: [context], truncated: false });
    audit("case", "selectedReviewCandidates", [context]);
    audit("case", "reviewCandidate", context);
    audit("case", "reviewRecorded", { candidate: context.id, verdict: "unknown" });
    const rows = readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    assert.deepEqual(rows, [
      { id: "case", stage: "consumerCandidates", data: candidates },
      { id: "case", stage: "reviewCandidates", data: { candidates: [context], truncated: false } },
      { id: "case", stage: "selectedReviewCandidates", data: [context] },
      { id: "case", stage: "reviewCandidate", data: context },
      { id: "case", stage: "reviewRecorded", data: { candidate: context.id, verdict: "unknown" } },
    ]);
    assert.throws(() => createJsxAudit(file));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
