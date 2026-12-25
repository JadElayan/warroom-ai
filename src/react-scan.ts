import { parse } from "@babel/parser";
import type { Node, Program, TSTypeElement, JSXElement } from "@babel/types";
import { realpathSync } from "node:fs";
import { reactObservation, type ReactObservation } from "../rooms/react-observations.ts";
import { relativeModule } from "./discovery.ts";
import { readJsx } from "./jsx-sites.ts";
import { walk } from "./syntax.ts";

type Target = { declaration: string; symbol: string };
type Kind = ReactObservation["props"][number]["kind"];
function kind(node: Node | undefined | null): Kind {
  switch (node?.type) {
    case "TSNumberKeyword":
    case "NumericLiteral":
      return "number";
    case "TSStringKeyword":
    case "StringLiteral":
    case "TemplateLiteral":
      return "string";
    case "TSBooleanKeyword":
    case "BooleanLiteral":
      return "boolean";
    default:
      return "unknown";
  }
}
function signature(program: Program, parameter: Node | undefined) {
  if (
    !parameter ||
    !(parameter.type === "Identifier" || parameter.type === "ObjectPattern") ||
    parameter.typeAnnotation?.type !== "TSTypeAnnotation"
  )
    return;
  const annotation = parameter.typeAnnotation.typeAnnotation;
  if (annotation.type === "TSTypeLiteral") return annotation.members;
  if (annotation.type !== "TSTypeReference" || annotation.typeName.type !== "Identifier" || annotation.typeParameters)
    return;
  const name = annotation.typeName.name;
  const matches = program.body.flatMap((node) => {
    const d = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    return d && (d.type === "TSTypeAliasDeclaration" || d.type === "TSInterfaceDeclaration") && d.id.name === name
      ? [d]
      : [];
  });
  const d = matches[0];
  if (!d || matches.length !== 1 || d.typeParameters) return;
  if (d.type === "TSInterfaceDeclaration") return d.extends?.length ? undefined : d.body.body;
  return d.typeAnnotation.type === "TSTypeLiteral" ? d.typeAnnotation.members : undefined;
}
function exported(file: string, symbol: string, fields: TSTypeElement[]) {
  const props = [];
  let open = false;
  for (const f of fields) {
    if (f.type === "TSIndexSignature") {
      open = true;
      continue;
    }
    if (f.type !== "TSPropertySignature" || f.computed || f.key.type !== "Identifier") return;
    props.push({ name: f.key.name, optional: !!f.optional, kind: kind(f.typeAnnotation?.typeAnnotation) });
  }
  return { role: "exports", symbol, evidenceFile: file, props, open };
}

function usage(file: string, target: Target, n: JSXElement) {
  const loc = n.openingElement.loc?.start;
  if (!loc) return;
  const props = [];
  for (const a of n.openingElement.attributes) {
    // Spreads can change both presence and effective type. Leave these to explicit review.
    if (a.type !== "JSXAttribute" || a.name.type !== "JSXIdentifier") return;
    if (a.name.name === "key" || a.name.name.includes("-")) continue;
    const value = a.value?.type === "JSXExpressionContainer" ? a.value.expression : a.value;
    props.push({ name: a.name.name, kind: value ? kind(value) : "boolean" });
  }
  const children = n.children.filter((c) =>
    c.type === "JSXText"
      ? !!c.value.trim()
      : c.type !== "JSXExpressionContainer" || c.expression.type !== "JSXEmptyExpression",
  );
  if (children.length)
    props.push({
      name: "children",
      kind: children.length === 1 && children[0]?.type === "JSXText" ? "string" : "unknown",
    });
  return { role: "uses", ...target, evidenceFile: file, line: loc.line, column: loc.column + 1, props };
}

// Resolve a direct import or one named re-export in a local TypeScript barrel.
// No module is loaded or evaluated. Ambiguous and external imports are ignored.
function bindings(root: string, file: string, tree: Program) {
  const imports = new Map<string, Target>();
  let budget = 16,
    barrels = 3;
  for (const node of tree.body) {
    if (node.type !== "ImportDeclaration" || node.importKind === "type" || !node.source.value.startsWith(".")) continue;
    if (--budget < 0) break;
    const from = relativeModule(root, file, node.source.value);
    if (!from || !/\.tsx?$/.test(from)) continue;
    const reexports = new Map<string, Target>();
    if (from.endsWith(".ts")) {
      if (--barrels < 0) continue;
      const barrel = parse(readJsx(root, from), { sourceType: "module", plugins: ["typescript"] }).program;
      for (const exp of barrel.body) {
        if (exp.type !== "ExportNamedDeclaration" || exp.exportKind === "type" || !exp.source) continue;
        if (--budget < 0) break;
        const declaration = relativeModule(root, from, exp.source.value);
        if (!declaration?.endsWith(".tsx")) continue;
        for (const spec of exp.specifiers)
          if (spec.type === "ExportSpecifier" && spec.exportKind !== "type" && spec.exported.type === "Identifier")
            reexports.set(spec.exported.name, { declaration, symbol: spec.local.name });
      }
    }
    for (const spec of node.specifiers) {
      const symbol =
        spec.type === "ImportDefaultSpecifier"
          ? "default"
          : spec.type === "ImportSpecifier" && spec.importKind !== "type" && spec.imported.type === "Identifier"
            ? spec.imported.name
            : undefined;
      if (!symbol) continue;
      const target = from.endsWith(".tsx") ? { declaration: from, symbol } : reexports.get(symbol);
      if (target) imports.set(spec.local.name, target);
    }
  }
  return imports;
}

export function reactScan(root: string, file: string, source: string): ReactObservation[] {
  if (!file.endsWith(".tsx") || source.length > 98304) return [];
  try {
    const tree = parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] }).program;
    const result: ReactObservation[] = [];
    const record = (value: unknown) => {
      const parsed = reactObservation.safeParse(value);
      if (parsed.success && result.length < 8) result.push(parsed.data);
    };
    const callable = (name: string, fn: Node, def = false) => {
      if (
        !/^[A-Z]/.test(name) ||
        !(
          fn.type === "FunctionDeclaration" ||
          fn.type === "ArrowFunctionExpression" ||
          fn.type === "FunctionExpression"
        )
      )
        return;
      const fields = signature(tree, fn.params[0]);
      if (fields) record(exported(file, def ? "default" : name, fields));
    };
    const imports = bindings(realpathSync(root), file, tree);
    for (const node of tree.body) {
      if (node.type !== "ExportNamedDeclaration" && node.type !== "ExportDefaultDeclaration") continue;
      const d = node.declaration;
      if (d?.type === "FunctionDeclaration" && d.id) callable(d.id.name, d, node.type === "ExportDefaultDeclaration");
      if (d?.type === "VariableDeclaration")
        for (const entry of d.declarations)
          if (entry.id.type === "Identifier" && entry.init) callable(entry.id.name, entry.init);
    }
    const sites: JSXElement[] = [];
    const defaults = new Set<string>();
    walk(tree, (node) => {
      // A same-named local binding makes an import unreliable. Abstain across the file.
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier") imports.delete(node.id.name);
      if (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression"
      ) {
        if (node.type !== "ArrowFunctionExpression" && node.id) imports.delete(node.id.name);
        for (const p of node.params) if (p.type === "Identifier") imports.delete(p.name);
      }
      if (
        node.type === "AssignmentExpression" &&
        node.left.type === "MemberExpression" &&
        node.left.object.type === "Identifier" &&
        node.left.property.type === "Identifier" &&
        node.left.property.name === "defaultProps"
      )
        defaults.add(node.left.object.name);
      if (node.type === "JSXElement") sites.push(node);
    });
    for (const n of sites) {
      if (result.length >= 8) break;
      const tag = n.openingElement.name;
      if (tag.type !== "JSXIdentifier" || !/^[A-Z]/.test(tag.name)) continue;
      const target = imports.get(tag.name);
      if (target) record(usage(file, target, n));
    }
    return defaults.size
      ? result.filter((r) => r.role === "uses" || (r.symbol !== "default" && !defaults.has(r.symbol)))
      : result;
  } catch {
    return [];
  }
}
