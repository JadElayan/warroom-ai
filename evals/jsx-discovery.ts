import { createHash, createHmac } from "node:crypto";
import ts from "typescript";
import { evidencePath } from "../rooms/contracts.ts";
import { scrub } from "../src/privacy.ts";

type Input = { path: string; revision: string; source: string; checkout: string };
type Candidate = { id: string; tag: string; site: { line: number; column: number } };
export function discoverJsxSites(
  input: Input,
  key: string,
): { candidates: Candidate[]; truncated: boolean; status: "ok" | "unavailable" } {
  if (
    !key ||
    !input.checkout ||
    !evidencePath.safeParse(input.path).success ||
    !/\.(?:tsx|jsx)$/.test(input.path) ||
    !/^[a-f0-9]{7,64}$/.test(input.revision) ||
    input.source.length > 524288
  )
    return { candidates: [], truncated: false, status: "unavailable" };
  const check = ts.transpileModule(input.source, {
    fileName: input.path,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve },
  });
  if (check.diagnostics?.some((d) => d.category === ts.DiagnosticCategory.Error))
    return { candidates: [], truncated: false, status: "unavailable" };
  const file = ts.createSourceFile(
    input.path,
    input.source,
    ts.ScriptTarget.Latest,
    true,
    input.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JSX,
  );
  const digest = createHash("sha256").update(input.source).digest("hex");
  const candidates: Candidate[] = [];
  const state = { truncated: false };
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (candidates.length >= 20) {
        state.truncated = true;
        return;
      }
      const tag = node.tagName.getText(file);
      if (!/^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(tag) || tag.length > 100 || scrub(tag) !== tag) {
        state.truncated = true;
        return;
      }
      const pos = file.getLineAndCharacterOfPosition(node.getStart(file));
      const site = { line: pos.line + 1, column: pos.character + 1 };
      const context = { checkout: input.checkout, path: input.path, revision: input.revision, digest, tag, site };
      const id = createHmac("sha256", key).update(JSON.stringify(context)).digest("hex");
      candidates.push({ id, tag, site });
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { candidates: state.truncated ? [] : candidates, truncated: state.truncated, status: "ok" };
}
export function selectJsxSite(input: Input, key: string, id: string): Candidate | undefined {
  const result = discoverJsxSites(input, key);
  if (result.status !== "ok" || result.truncated || !/^[a-f0-9]{64}$/.test(id)) return undefined;
  const matches = result.candidates.filter((candidate) => candidate.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}
