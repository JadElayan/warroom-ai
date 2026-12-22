import { test } from "node:test";
import assert from "node:assert/strict";
import { validateJsxSite } from "../evals/jsx-location.ts";

test("JSX location validation uses one-based UTF-16 positions without remapping", () => {
  const source = 'const smile = "😀";\r\nconst a = <Card />; const b = <Card />;';
  assert.equal(validateJsxSite(source, "view.tsx", { line: 2, column: 11 }), "valid");
  assert.equal(validateJsxSite(source, "view.tsx", { line: 2, column: 31 }), "valid");
  assert.equal(validateJsxSite(source, "view.tsx", { line: 2, column: 10 }), "invalid");
  assert.equal(validateJsxSite(source, "view.tsx", { line: 1, column: 1 }), "invalid");
  assert.equal(validateJsxSite('const x = "😀"; const c = <Card />;', "view.tsx", { line: 1, column: 27 }), "valid");
});
test("JSX validation rejects comment and string lookalikes and fails closed on invalid source", () => {
  assert.equal(validateJsxSite("// <Card />\nconst a = 1;", "view.tsx", { line: 1, column: 4 }), "invalid");
  assert.equal(validateJsxSite('const text = "<Card />";', "view.tsx", { line: 1, column: 15 }), "invalid");
  assert.equal(validateJsxSite("const a = <Card", "view.tsx", { line: 1, column: 11 }), "unavailable");
  assert.equal(validateJsxSite("const a = <Card />;", "view.txt", { line: 1, column: 11 }), "unavailable");
});
