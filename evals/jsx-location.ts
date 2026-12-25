import ts from "typescript";

/** Checks syntax in supplied local fixture text only; it does not establish identity or revision. */
export function validateJsxSite(
  source: string,
  file: string,
  site: { line: number; column: number },
): "valid" | "invalid" | "unavailable" {
  if (
    source.length > 524288 ||
    !/\.(?:tsx|jsx)$/.test(file) ||
    !Number.isSafeInteger(site.line) ||
    !Number.isSafeInteger(site.column) ||
    site.line < 1 ||
    site.column < 1
  )
    return "unavailable";
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JSX,
  );
  const result = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve },
  });
  if (result.diagnostics?.some((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error))
    return "unavailable";
  let matches = 0;
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const location = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
      if (location.line + 1 === site.line && location.character + 1 === site.column) matches++;
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return matches === 1 ? "valid" : "invalid";
}
