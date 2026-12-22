import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSelections } from "../evals/jsx-selection-validation.ts";
const first = { id: "a".repeat(64), tag: "Card", site: { line: 1, column: 1 }, enclosing: "Main", occurrence: 1 };
const second = { id: "b".repeat(64), tag: "Card", site: { line: 2, column: 1 }, enclosing: "Other", occurrence: 1 };
const available = [{ path: "src/View.tsx", candidates: [first, second] }];
test("selection validation rejects invented IDs, wrong paths, duplicates and ambiguity", () => {
  assert.deepEqual(
    validateSelections(["src/View.tsx"], available, { choices: [{ index: 0, candidate: first.id }], abstained: false }),
    [first],
  );
  for (const [paths, answer] of [
    [["src/View.tsx"], { choices: [{ index: 0, candidate: "c".repeat(64) }], abstained: false }],
    [["src/Other.tsx"], { choices: [{ index: 0, candidate: first.id }], abstained: false }],
    [
      ["src/View.tsx"],
      {
        choices: [
          { index: 0, candidate: first.id },
          { index: 0, candidate: second.id },
        ],
        abstained: false,
      },
    ],
    [
      ["src/View.tsx", "src/View.tsx"],
      {
        choices: [
          { index: 0, candidate: first.id },
          { index: 1, candidate: first.id },
        ],
        abstained: false,
      },
    ],
    [["src/View.tsx"], { choices: [], abstained: true }],
  ] as const)
    assert.throws(() => validateSelections([...paths], available, answer));
});
