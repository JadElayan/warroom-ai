import { parse } from "@babel/parser";
import type { Node, CallExpression } from "@babel/types";
import { signals, type Signals } from "../rooms/integration.ts";
import type { ContractReference } from "../rooms/contracts.ts";
import type { DatabaseReference } from "../rooms/database-contracts.ts";

export type Outline = Signals & { symbols: string[]; environment: string[]; auth: boolean; style: boolean };
const identifier = /^[a-zA-Z_][a-zA-Z0-9_]{0,48}$/;
const safe = (name: string) =>
  identifier.test(name) && !/password|secret|credential|token|api_?key|^__|^constructor$|^prototype$/i.test(name);
const skipped = new Set(["loc", "extra", "errors", "comments", "leadingComments", "trailingComments", "innerComments"]);
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
// A small walker keeps the syntax-tree library out of the bundle every hook loads.
function walk(node: Node, visit: (n: Node) => void) {
  visit(node);
  for (const [key, value] of Object.entries(node) as [string, unknown][]) {
    if (skipped.has(key)) continue;
    const children: unknown[] = Array.isArray(value) ? value : [value];
    for (const child of children) if (isNode(child)) walk(child, visit);
  }
}
function literal(n: Node | undefined) {
  return n?.type === "StringLiteral" ? n.value : "";
}
function property(n: Node | undefined) {
  return n?.type === "Identifier" ? n.name : literal(n);
}
function member(n: Node | undefined) {
  return (n?.type === "MemberExpression" || n?.type === "OptionalMemberExpression") && !n.computed
    ? property(n.property)
    : "";
}
// A spread, computed key or long list leaves the shape unknown. A partial list would invent missing fields.
function objectKeys(n: Node | undefined) {
  if (n?.type !== "ObjectExpression" || n.properties.length > 10) return [];
  const keys = n.properties.map((p) => (p.type === "ObjectProperty" && !p.computed ? property(p.key) : ""));
  return keys.every((k) => identifier.test(k)) ? keys.filter(safe) : [];
}
function endpoint(n: Node | undefined) {
  if (n?.type === "TemplateLiteral") {
    const path =
      n.quasis
        .map((q) => q.value.raw)
        .join("[id]")
        .split("?")[0] ?? "";
    if (!path.split("/").every((part) => !part.includes("[id]") || part === "[id]")) return "";
    return path;
  }
  return literal(n).split("?")[0] ?? "";
}
function statusCode(call: CallExpression) {
  const chained = call.callee.type === "MemberExpression" ? call.callee.object : undefined;
  if (chained?.type === "CallExpression" && member(chained.callee) === "status") {
    const [code] = chained.arguments;
    return code?.type === "NumericLiteral" ? code.value : 0;
  }
  const options = call.arguments[1];
  if (!options) return 200;
  if (options.type !== "ObjectExpression") return 0;
  for (const p of options.properties)
    if (p.type === "ObjectProperty" && property(p.key) === "status")
      return p.value.type === "NumericLiteral" ? p.value.value : 0;
  return 200;
}
function response(node: Node | undefined) {
  if (!node) return [];
  const results: string[][] = [];
  walk(node, (n) => {
    if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression" || member(n.callee) !== "json") return;
    const target = n.callee.object;
    const base =
      target.type === "CallExpression" && target.callee.type === "MemberExpression" ? target.callee.object : target;
    if (!n.arguments.length || !/^(?:res|response|Response|NextResponse)$/.test(property(base))) return;
    const status = statusCode(n);
    if (status < 400) results.push(status ? objectKeys(n.arguments[0]) : []);
  });
  return results.length === 1 ? (results[0] ?? []) : [];
}
// Error bodies and array helpers are not promises about a successful response.
const incidental = /^(?:errors?|message|length|map|filter|forEach|find|some|every|slice|reduce|join|includes|then)$/;
function usage(tree: Node, call: CallExpression) {
  let scope = tree;
  const from = call.start ?? 0,
    to = call.end ?? 0;
  walk(tree, (n) => {
    if (/Function|Method/.test(n.type) && (n.start ?? 0) <= from && (n.end ?? 0) >= to) scope = n;
  });
  const bindings = new Set<string>(),
    outputs = new Set<string>(),
    fields = new Set<string>();
  const unwrap = (n: Node | undefined | null) => (n?.type === "AwaitExpression" ? n.argument : n);
  walk(scope, (n) => {
    if (n.type !== "VariableDeclarator") return;
    const init = unwrap(n.init);
    if (init === call && n.id.type === "Identifier") bindings.add(n.id.name);
    if (init?.type !== "CallExpression" || member(init.callee) !== "json" || init.callee.type !== "MemberExpression")
      return;
    const obj = unwrap(init.callee.object);
    if (obj !== call && !(obj?.type === "Identifier" && bindings.has(obj.name))) return;
    if (n.id.type === "Identifier") outputs.add(n.id.name);
    if (n.id.type === "ObjectPattern")
      for (const p of n.id.properties) if (p.type === "ObjectProperty" && !p.computed) fields.add(property(p.key));
  });
  walk(scope, (n) => {
    if (n.type !== "MemberExpression" && n.type !== "OptionalMemberExpression") return;
    if (n.object.type === "Identifier" && outputs.has(n.object.name)) fields.add(member(n));
  });
  return [...fields].filter((f) => safe(f) && !incidental.test(f)).slice(0, 10);
}
function identity(table: string) {
  return { resolution: "resolved" as const, database: "project", schema: "public", table };
}
function sql(file: string, source: string, record: (ref: DatabaseReference) => void) {
  // Parse only simple, complete migration statements. Functions, quoted names and escaped strings stay unknown.
  if (/[$"]|\be'/i.test(source)) return;
  for (const statement of source.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, " ").split(";")) {
    const m =
      /^\s*alter\s+table\s+(?:public\.)?(\w+)\s+(?:rename\s+column\s+(\w+)\s+to\s+(\w+)|drop\s+column\s+(?:if\s+exists\s+)?(\w+))\s*$/i.exec(
        statement,
      );
    if (m?.[1] && (m[4] || (m[2] && m[3] && safe(m[3]))))
      record({
        role: "changes",
        identity: identity(m[1]),
        evidenceFile: file,
        complete: false,
        changes: m[4]
          ? [{ kind: "drop-column", column: m[4] }]
          : [{ kind: "rename-column", column: m[2] ?? "", renamedTo: m[3] ?? "" }],
      });
    const drop = /^\s*drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?(\w+)\s*$/i.exec(statement);
    if (drop?.[1])
      record({
        role: "changes",
        identity: identity(drop[1]),
        evidenceFile: file,
        complete: false,
        changes: [{ kind: "drop-table" }],
      });
  }
}
export function analyze(file: string, source: string): Outline {
  const out: Outline = { api: [], db: [], symbols: [], environment: [], auth: false, style: /\.s?css$/i.test(file) };
  const record = (ref: DatabaseReference) => {
    if (out.db.length < 6 && signals.safeParse({ api: [], db: [ref] }).success) out.db.push(ref);
  };
  if (file.endsWith(".sql")) {
    sql(file, source, record);
    return out;
  }
  if (out.style) {
    out.symbols = [...source.matchAll(/(?:^|[;{\s])(--[\w-]{1,45})\s*:/g)].map((m) => m[1] ?? "").slice(0, 15);
    return out;
  }
  const route = file.match(/(?:^|\/)app\/(?:\([^)/]+\)\/)*(api\/.+)\/route\.[cm]?[jt]s$/)?.[1];
  const add = (method: string, path: string, role: ContractReference["role"], fields: string[]) => {
    if (out.api.length >= 6 || !path.startsWith("/")) return;
    const route = path.replace(/\/(?::\w+|\[\w+\])(?=\/|$)/g, "/[id]");
    if (route.split("/").some((x) => x.length > 30 || /\d{3}|[A-Z].*[A-Z].*\d/.test(x))) return;
    const ref: ContractReference = {
      method: method.toUpperCase(),
      route,
      service: "project",
      role,
      impact: "unknown",
      fields,
      evidenceFile: file,
    };
    if (signals.safeParse({ api: [ref], db: [] }).success) out.api.push(ref);
  };
  try {
    const tree = parse(source, {
      sourceType: "unambiguous",
      plugins: ["typescript", ...(/(?:\.[jt]sx|\.[cm]?js)$/.test(file) ? ["jsx" as const] : [])],
    });
    walk(tree, (n) => {
      if (n.type === "FunctionDeclaration" && n.id && out.symbols.length < 15) out.symbols.push(n.id.name);
      if (
        n.type === "VariableDeclarator" &&
        n.id.type === "Identifier" &&
        n.init?.type === "ArrowFunctionExpression" &&
        out.symbols.length < 15
      )
        out.symbols.push(n.id.name);
      if (n.type === "MemberExpression") {
        if (member(n) === "auth") out.auth = true;
        if (
          member(n.object) === "env" &&
          n.object.type === "MemberExpression" &&
          property(n.object.object) === "process" &&
          identifier.test(member(n)) &&
          out.environment.length < 10
        )
          out.environment.push(member(n));
      }
      if (
        route &&
        n.type === "ExportNamedDeclaration" &&
        n.declaration?.type === "FunctionDeclaration" &&
        n.declaration.id
      )
        add(n.declaration.id.name, "/" + route, "provider", response(n.declaration));
      if (route && n.type === "ExportNamedDeclaration" && n.declaration?.type === "VariableDeclaration")
        for (const d of n.declaration.declarations)
          if (d.id.type === "Identifier" && d.init && /Function/.test(d.init.type))
            add(d.id.name, "/" + route, "provider", response(d.init));
      if (n.type !== "CallExpression") return;
      const parent = n.callee.type === "MemberExpression" ? n.callee.object : undefined;
      const method = member(n.callee);
      if (
        parent?.type === "CallExpression" &&
        member(parent.callee) === "from" &&
        ["select", "insert", "update", "delete"].includes(method)
      ) {
        const table = literal(parent.arguments[0]);
        const columns =
          method === "select"
            ? literal(n.arguments[0])
                .split(",")
                .map((c) => c.trim())
                .filter(safe)
                .slice(0, 10)
            : objectKeys(n.arguments[0]);
        if (table)
          record({
            identity: identity(table),
            role: "uses",
            operation: method === "select" || method === "insert" || method === "update" ? method : "delete",
            columns,
            coverage: columns.length ? "partial" : "wildcard",
            evidenceFile: file,
          });
      }
      if (out.api.length >= 6) return;
      const path = endpoint(n.arguments[0]);
      if (!path.startsWith("/") || path.includes("#")) return;
      if (/^(app|router|server)$/.test(property(parent)) && /^(get|post|put|delete|patch)$/.test(method)) {
        add(method, path, "provider", response(n.arguments.at(-1)));
      } else if (property(n.callee) === "fetch") {
        const options = n.arguments[1];
        if (options && options.type !== "ObjectExpression") return;
        let verb = "GET";
        if (options)
          for (const p of options.properties) {
            if (p.type !== "ObjectProperty" || p.computed) return;
            if (property(p.key) === "method") verb = literal(p.value);
          }
        if (verb) add(verb, path, "consumer", usage(tree, n));
      } else if (property(parent) === "axios") add(method, path, "consumer", []);
    });
  } catch {
    // Incomplete syntax during typing must not stop the editor.
    return { ...out, api: [], db: [] };
  }
  return out;
}
