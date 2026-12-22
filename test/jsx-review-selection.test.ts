import { test } from "node:test";
import assert from "node:assert/strict";
import { combineReviewVerdicts, selectReviewCandidates } from "../evals/jsx-review-selection.ts";

test("review selection retains every distinct change for the specified caller, provider and site", () => {
  const site = { line: 2, column: 4 };
  const candidate = (id: string, caller = "caller", provider = "provider") => ({ id, caller, provider, use: { site } });
  const candidates = [candidate("a"), candidate("b"), candidate("c", "other"), candidate("d", "caller", "other")];
  assert.deepEqual(
    selectReviewCandidates({ candidates, truncated: false }, "caller", "provider", site),
    candidates.slice(0, 2),
  );
  assert.throws(() => selectReviewCandidates({ candidates, truncated: true }, "caller", "provider", site), /truncated/);
  assert.throws(
    () =>
      selectReviewCandidates(
        { candidates: [candidate("a"), candidate("a")], truncated: false },
        "caller",
        "provider",
        site,
      ),
    /ambiguous/,
  );
  assert.throws(
    () => selectReviewCandidates({ candidates, truncated: false }, "caller", "provider", { line: 3, column: 1 }),
    /missing/,
  );
});

test("review verdict aggregation distinguishes compatible, unknown and incompatible changes", () => {
  assert.equal(combineReviewVerdicts(["compatible", "compatible"]), "compatible");
  assert.equal(combineReviewVerdicts(["compatible", "unknown"]), "unknown");
  assert.equal(combineReviewVerdicts(["unknown", "incompatible"]), "incompatible");
  assert.throws(() => combineReviewVerdicts([]), /No review/);
});
