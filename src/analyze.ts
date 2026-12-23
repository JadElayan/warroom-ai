import { parse } from "@babel/parser";
import type { Node, CallExpression } from "@babel/types";
import { signals, type Signals, type TableReference } from "../rooms/integration.ts";
import type { ContractReference } from "../rooms/contracts.ts";
import type { DatabaseReference } from "../rooms/database-contracts.ts";
import { pythonHandlers, pythonPrefix } from "./python.ts";
import { prismaTables, sqlTables } from "./tables.ts";

export type Outline = Signals & { symbols: string[]; environment: string[]; auth: boolean; style: boolean };
/** What a file cannot tell by itself. Both answers stay on this computer. */
export type Neighbors = { read: (specifier: string) => string | undefined; mount: () => string };
const alone: Neighbors = { read: () => undefined, mount: () => "" };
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
const local = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?(?=\/|$)/i;
const baseName = /(?:url|base|host|origin|api|server|backend|endpoint)$/i;
/** The path part of an address on this project. Outside hosts return undefined. */
function ownPath(address: string) {
  const path = address.replace(local, "");
  return path === "" || path.startsWith("/") ? path.replace(/\/$/, "") : undefined;
}
/** The path a base such as API_URL adds. Undefined means it is not a base for this project. */
function basePath(n: Node | undefined, bases: Map<string, Node>, depth = 0): string | undefined {
  if (!n || depth > 3) return;
  if (n.type === "StringLiteral") return ownPath(n.value);
  if (n.type === "LogicalExpression") {
    const fallback = basePath(n.right, bases, depth + 1);
    return fallback ?? (n.right.type === "StringLiteral" ? undefined : basePath(n.left, bases, depth + 1));
  }
  if (n.type === "TemplateLiteral") {
    const path = endpoint(n, bases, depth + 1);
    return path ? path.replace(/\/$/, "") : undefined;
  }
  if (n.type === "Identifier") {
    const value = bases.get(n.name);
    return value ? basePath(value, bases, depth + 1) : baseName.test(n.name) ? "" : undefined;
  }
  const name = member(n);
  return name && baseName.test(name) ? "" : undefined;
}
function endpoint(n: Node | undefined, bases: Map<string, Node>, depth = 0): string {
  if (n?.type === "BinaryExpression" && n.operator === "+") {
    const base = basePath(n.left, bases, depth),
      path = endpoint(n.right, bases, depth);
    return base !== undefined && path.startsWith("/") ? base + path : "";
  }
  if (n?.type === "TemplateLiteral") {
    const parts = n.quasis.map((q) => q.value.raw);
    let prefix = "";
    if (parts[0] === "" && parts[1]?.startsWith("/")) {
      const [first] = n.expressions;
      const base = basePath(first, bases, depth);
      if (base === undefined) return "";
      prefix = base;
      parts.shift();
    }
    const path = ownPath((prefix + parts.join("[id]")).split("?")[0] ?? "") ?? "";
    if (!path.split("/").every((part) => !part.includes("[id]") || part === "[id]")) return "";
    return path;
  }
  return ownPath(literal(n).split("?")[0] ?? "") ?? "";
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
const unwrap = (n: Node | undefined | null) => (n?.type === "AwaitExpression" ? n.argument : n);
function patternKeys(n: Node) {
  return n.type === "ObjectPattern"
    ? n.properties.flatMap((p) => (p.type === "ObjectProperty" && !p.computed ? [property(p.key)] : []))
    : [];
}
function thenAfter(scope: Node, previous: Node) {
  let found: CallExpression | undefined;
  walk(scope, (n) => {
    if (n.type === "CallExpression" && member(n.callee) === "then" && n.callee.type === "MemberExpression")
      if (n.callee.object === previous) found = n;
  });
  return found;
}
/** Fields read from a response. Axios puts the parsed body in data, fetch returns it from json(). */
function usage(tree: Node, call: CallExpression, axios = false) {
  let scope = tree;
  const from = call.start ?? 0,
    to = call.end ?? 0;
  walk(tree, (n) => {
    if (/Function|Method/.test(n.type) && (n.start ?? 0) <= from && (n.end ?? 0) >= to) scope = n;
  });
  const bindings = new Set<string>(),
    outputs = new Set<string>(),
    fields = new Set<string>();
  const isResponse = (n: Node | undefined | null) => n === call || (n?.type === "Identifier" && bindings.has(n.name));
  // The parsed body, written as r.data or r.json().
  const isBody = (n: Node | undefined | null) => {
    if (axios) return n?.type === "MemberExpression" && member(n) === "data" && isResponse(unwrap(n.object));
    return (
      n?.type === "CallExpression" &&
      n.callee.type === "MemberExpression" &&
      member(n.callee) === "json" &&
      isResponse(unwrap(n.callee.object))
    );
  };
  const reads = (root: Node, isOutput: (n: Node) => boolean) => {
    walk(root, (n) => {
      if ((n.type === "MemberExpression" || n.type === "OptionalMemberExpression") && isOutput(n.object))
        fields.add(member(n));
    });
  };
  const receive = (target: Node) => {
    if (target.type === "Identifier") outputs.add(target.name);
    for (const key of patternKeys(target)) fields.add(key);
  };
  walk(scope, (n) => {
    if (n.type !== "VariableDeclarator") return;
    const init = unwrap(n.init);
    if (init === call && n.id.type === "Identifier") bindings.add(n.id.name);
    else if (init === call && axios && n.id.type === "ObjectPattern") {
      for (const p of n.id.properties) if (p.type === "ObjectProperty" && property(p.key) === "data") receive(p.value);
    } else if (isBody(init)) receive(n.id);
  });
  reads(scope, (n) => (n.type === "Identifier" && outputs.has(n.name)) || isBody(unwrap(n)));
  // fetch(...).then((r) => r.json()).then((data) => data.name)
  let previous: Node = call,
    parsed = false;
  for (let step = 0; step < 4; step++) {
    const next = thenAfter(scope, previous);
    if (!next) break;
    previous = next;
    const [handler] = next.arguments;
    if (handler?.type !== "ArrowFunctionExpression" && handler?.type !== "FunctionExpression") break;
    const [param] = handler.params;
    if (!param) break;
    const name = property(param);
    if (parsed) {
      for (const key of patternKeys(param)) fields.add(key);
      if (name) reads(handler.body, (x) => x.type === "Identifier" && x.name === name);
      break;
    }
    if (axios) {
      if (name)
        reads(
          handler.body,
          (x) => x.type === "MemberExpression" && member(x) === "data" && property(x.object) === name,
        );
      break;
    }
    parsed = handler.body.type === "CallExpression" && member(handler.body.callee) === "json";
  }
  return [...fields].filter((f) => safe(f) && !incidental.test(f)).slice(0, 10);
}
/** Keys a caller sends as JSON. */
function sentKeys(n: Node | undefined) {
  if (n?.type === "CallExpression" && member(n.callee) === "stringify") return objectKeys(n.arguments[0]);
  return objectKeys(n);
}
/** Keys a handler reads from the request body. */
function receivedKeys(handler: Node | undefined) {
  const names = new Set<string>(),
    keys = new Set<string>();
  if (!handler) return [];
  const isBody = (n: Node | undefined | null) => {
    const value = unwrap(n);
    if (value?.type === "CallExpression")
      return member(value.callee) === "json" && value.callee.type === "MemberExpression"
        ? /^(?:req|request)$/.test(property(value.callee.object))
        : false;
    return (
      value?.type === "MemberExpression" && member(value) === "body" && /^(?:req|request)$/.test(property(value.object))
    );
  };
  walk(handler, (n) => {
    if (n.type !== "VariableDeclarator" || !isBody(n.init)) return;
    if (n.id.type === "Identifier") names.add(n.id.name);
    for (const key of patternKeys(n.id)) keys.add(key);
  });
  walk(handler, (n) => {
    if (n.type !== "MemberExpression" && n.type !== "OptionalMemberExpression") return;
    if (isBody(n.object) || (n.object.type === "Identifier" && names.has(n.object.name))) keys.add(member(n));
  });
  return [...keys].filter(safe).slice(0, 10);
}
/** Methods a Next.js pages/api handler checks for. */
function handledMethods(tree: Node) {
  const methods = new Set<string>();
  walk(tree, (n) => {
    if (n.type === "BinaryExpression" && member(n.left) === "method") methods.add(literal(n.right));
    if (n.type === "SwitchStatement" && member(n.discriminant) === "method")
      for (const c of n.cases) methods.add(literal(c.test ?? undefined));
  });
  return [...methods].filter((m) => /^(?:GET|POST|PUT|PATCH|DELETE)$/.test(m));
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
const queries = /^(?:find\w+|create|update|upsert|delete)$/;
/** Columns named in a Prisma query. Combined filters and nested relations are skipped. */
function prismaColumns(n: Node | undefined) {
  if (n?.type !== "ObjectExpression") return [];
  return n.properties.flatMap((p) =>
    p.type === "ObjectProperty" &&
    p.value.type === "ObjectExpression" &&
    /^(?:select|where|data|create|update|orderBy)$/.test(property(p.key))
      ? p.value.properties.flatMap((c) =>
          c.type === "ObjectProperty" && !c.computed && !/^(?:AND|OR|NOT)$|_/.test(property(c.key))
            ? [property(c.key)]
            : [],
        )
      : [],
  );
}
const call = (n: Node | undefined | null) => (n?.type === "CallExpression" ? n : undefined);
/** Axios instances created here, with the path their baseURL adds. */
function axiosBase(n: Node | undefined | null, bases: Map<string, Node>) {
  const created = call(n);
  if (!created || member(created.callee) !== "create" || created.callee.type !== "MemberExpression") return;
  if (property(created.callee.object) !== "axios") return;
  const [options] = created.arguments;
  if (options?.type !== "ObjectExpression") return "";
  for (const p of options.properties)
    if (p.type === "ObjectProperty" && property(p.key) === "baseURL") return basePath(p.value, bases);
  return "";
}
function parseSource(file: string, source: string) {
  return parse(source, {
    sourceType: "unambiguous",
    plugins: ["typescript", ...(/(?:\.[jt]sx|\.[cm]?js)$/.test(file) ? ["jsx" as const] : [])],
  });
}
function constants(tree: Node) {
  const found = new Map<string, Node>();
  walk(tree, (n) => {
    if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init) found.set(n.id.name, n.init);
  });
  return found;
}
/** Base path of an axios instance another file exports. */
function importedBase(specifier: string, near: Neighbors) {
  const source = near.read(specifier);
  if (!source?.includes("axios")) return;
  const bases = constants(parseSource("shared.ts", source));
  for (const value of bases.values()) {
    const base = axiosBase(value, bases);
    if (base !== undefined) return base;
  }
  return;
}
export function analyze(file: string, source: string, near: Neighbors = alone): Outline {
  const out: Outline = { api: [], db: [], symbols: [], environment: [], auth: false, style: /\.s?css$/i.test(file) };
  const table = (ref: TableReference) => {
    const next = { ...ref, columns: [...new Set(ref.columns.filter(safe))] };
    if ((out.tables?.length ?? 0) < 6 && signals.safeParse({ api: [], db: [], tables: [next] }).success)
      (out.tables ??= []).push(next);
  };
  const record = (ref: DatabaseReference) => {
    if (out.db.length < 6 && signals.safeParse({ api: [], db: [ref] }).success) out.db.push(ref);
  };
  if (file.endsWith(".sql")) {
    sql(file, source, record);
    sqlTables(file, source).forEach(table);
    return out;
  }
  if (file.endsWith(".prisma")) {
    prismaTables(file, source).forEach(table);
    return out;
  }
  if (out.style) {
    out.symbols = [...source.matchAll(/(?:^|[;{\s])(--[\w-]{1,45})\s*:/g)].map((m) => m[1] ?? "").slice(0, 15);
    return out;
  }
  const route = file.match(/(?:^|\/)app\/(?:\([^)/]+\)\/)*(api\/.+)\/route\.[cm]?[jt]s$/)?.[1];
  const add = (
    method: string,
    path: string,
    role: ContractReference["role"],
    fields: string[],
    request: string[] = [],
  ) => {
    if (out.api.length >= 6 || !path.startsWith("/")) return;
    const route = path.replace(/(?<=.)\/$/, "").replace(/\/(?::\w+|\[\w+\])(?=\/|$)/g, "/[id]");
    if (route.split("/").some((x) => x.length > 30 || /\d{3}|[A-Z].*[A-Z].*\d/.test(x))) return;
    const ref: ContractReference = {
      method: method.toUpperCase(),
      route,
      service: "project",
      role,
      impact: "unknown",
      fields: fields.filter(safe).slice(0, 10),
      ...(request.some(safe) ? { request: request.filter(safe).slice(0, 10) } : {}),
      evidenceFile: file,
    };
    if (signals.safeParse({ api: [ref], db: [] }).success) out.api.push(ref);
  };
  if (file.endsWith(".py")) {
    for (const h of pythonHandlers(source)) {
      const { own, included, isRouter } = pythonPrefix(source, h.router);
      add(h.method, (included ?? (isRouter ? near.mount() : "")) + own + h.path, "provider", h.fields, h.request);
    }
    for (const m of source.matchAll(/\.(?:table|from_)\(\s*["'](\w+)["']\s*\)\s*\.select\(\s*["']([\w, ]+)["']/g))
      if (m[1] && m[2])
        table({ role: "uses", table: m[1], columns: m[2].split(",").map((c) => c.trim()), evidenceFile: file });
    return out;
  }
  const page = file.match(/(?:^|\/)pages\/(api\/.+?)(?:\/index)?\.[cm]?[jt]sx?$/)?.[1];
  try {
    const tree = parseSource(file, source);
    const bases = constants(tree);
    const clients = new Map([["axios", ""]]);
    const servers = new Set(["app", "server"]);
    const routers = new Map<string, string | undefined>();
    for (const [name, value] of bases) {
      const base = axiosBase(value, bases);
      if (base !== undefined) clients.set(name, base);
      const made = call(value);
      const maker = made && (property(made.callee) || member(made.callee));
      if (maker === "Router") routers.set(name, undefined);
      if (value.type === "NewExpression" && property(value.callee) === "Hono") routers.set(name, undefined);
    }
    walk(tree, (n) => {
      if (n.type === "ImportDeclaration" && /(?:api|axios|http|client|request)/i.test(n.source.value))
        for (const s of n.specifiers) {
          const base = n.source.value === "axios" ? undefined : importedBase(n.source.value, near);
          if (base !== undefined) clients.set(s.local.name, base);
        }
      if (n.type === "CallExpression" && (member(n.callee) === "use" || member(n.callee) === "route")) {
        const mounted = property(n.arguments.at(-1));
        if (routers.has(mounted)) routers.set(mounted, literal(n.arguments[0]));
      }
    });
    if (page) {
      const methods = handledMethods(tree);
      const route = "/" + page.replace(/\[(?:\.\.\.)?\w+\]/g, "[id]");
      for (const method of methods.length ? methods : ["GET", "POST"])
        add(
          method,
          route,
          "provider",
          methods.length > 1 ? [] : response(tree),
          methods.length > 1 ? [] : receivedKeys(tree),
        );
    }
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
        add(n.declaration.id.name, "/" + route, "provider", response(n.declaration), receivedKeys(n.declaration));
      if (route && n.type === "ExportNamedDeclaration" && n.declaration?.type === "VariableDeclaration")
        for (const d of n.declaration.declarations)
          if (d.id.type === "Identifier" && d.init && /Function/.test(d.init.type))
            add(d.id.name, "/" + route, "provider", response(d.init), receivedKeys(d.init));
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
      if (
        parent?.type === "MemberExpression" &&
        /^(?:prisma|db)$/.test(property(parent.object)) &&
        queries.test(method)
      ) {
        const columns = prismaColumns(n.arguments[0]);
        if (columns.length)
          table({ role: "uses", table: "prisma_" + member(parent).toLowerCase(), columns, evidenceFile: file });
      }
      if (out.api.length >= 6) return;
      const verb = /^(get|post|put|delete|patch)$/.test(method);
      const path = endpoint(n.arguments[0], bases);
      if (path.includes("#")) return;
      const name = property(parent);
      const client = clients.get(name);
      if (verb && client !== undefined) {
        const sends = /^(post|put|patch)$/.test(method) ? sentKeys(n.arguments[1]) : [];
        // Axios accepts paths without a leading slash when a base URL is set.
        const relative = literal(n.arguments[0]);
        const full =
          path || (name !== "axios" && /^[A-Za-z]/.test(relative) && !relative.includes(":") ? "/" + relative : "");
        if (full) add(method, client + full, "consumer", usage(tree, n, true), sends);
        return;
      }
      if (!path.startsWith("/")) return;
      if (verb && (servers.has(name) || name === "router" || routers.has(name))) {
        const router = name === "router" || routers.has(name);
        const prefix = router ? (routers.get(name) ?? near.mount()) : "";
        const handler = n.arguments.at(-1);
        add(method, prefix.replace(/\/$/, "") + path, "provider", response(handler), receivedKeys(handler));
      } else if (property(n.callee) === "fetch") {
        const options = n.arguments[1];
        if (options && options.type !== "ObjectExpression") return;
        let sent = "GET",
          body: string[] = [];
        if (options)
          for (const p of options.properties) {
            if (p.type !== "ObjectProperty" || p.computed) return;
            if (property(p.key) === "method") sent = literal(p.value);
            if (property(p.key) === "body") body = sentKeys(p.value);
          }
        if (sent) add(sent, path, "consumer", usage(tree, n), body);
      }
    });
  } catch {
    // Incomplete syntax during typing must not stop the editor.
    return { ...out, api: [], db: [], tables: undefined };
  }
  return out;
}
