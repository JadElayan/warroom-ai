import { test } from "node:test";
import assert from "node:assert/strict";
import { discoverJsxSites, selectJsxSite } from "../evals/jsx-discovery.ts";
const input = {
  path: "src/View.tsx",
  revision: "abcdef1",
  checkout: "checkout-1",
  source: 'import {Card as Alias} from "./Card";\nconst x = <Alias\n label="x"><Nested /><Alias /></Alias>;',
};
test("discovery finds nested, aliased and multiline sites without emitting source", () => {
  const found = discoverJsxSites(input, "local-secret");
  assert.equal(found.status, "ok");
  assert.equal(found.truncated, false);
  assert.deepEqual(
    found.candidates.map((c) => ({ tag: c.tag, site: c.site })),
    [
      { tag: "Alias", site: { line: 2, column: 11 } },
      { tag: "Nested", site: { line: 3, column: 12 } },
      { tag: "Alias", site: { line: 3, column: 22 } },
    ],
  );
  assert.equal(new Set(found.candidates.map((c) => c.id)).size, 3);
  assert.ok(!JSON.stringify(found).includes("label="));
});
test("selection rejects altered source, revision, path, checkout or candidate", () => {
  const candidate = discoverJsxSites(input, "local-secret").candidates[0];
  assert.ok(candidate);
  assert.deepEqual(selectJsxSite(input, "local-secret", candidate.id), candidate);
  for (const changed of [
    { ...input, source: input.source + " " },
    { ...input, revision: "abcdef2" },
    { ...input, path: "src/Other.tsx" },
    { ...input, checkout: "checkout-2" },
  ])
    assert.equal(selectJsxSite(changed, "local-secret", candidate.id), undefined);
  assert.equal(selectJsxSite(input, "local-secret", "0".repeat(64)), undefined);
});
test("malformed, unsupported, unsafe and over-cap files fail closed", () => {
  for (const bad of [
    { ...input, source: "const x = <Card" },
    { ...input, path: ".env" },
    { ...input, revision: "unknown" },
    { ...input, source: "const x = <> " + "<A />".repeat(21) + "</>;" },
  ]) {
    const found = discoverJsxSites(bad, "local-secret");
    assert.deepEqual(found.candidates, []);
  }
});
