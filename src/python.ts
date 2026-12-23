// FastAPI and Flask handlers read as text. Only decorators, literal keys and model field names are used.
type Handler = { method: string; path: string; router: string; fields: string[]; request: string[] };

const closing: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
/** The text between a bracket and its match, or undefined when the source is incomplete. */
export function enclosed(source: string, start: number) {
  const stack: string[] = [];
  let quote = "";
  for (let i = start; i < source.length; i++) {
    const c = source.charAt(i);
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (closing[c]) stack.push(closing[c]);
    else if (c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return source.slice(start + 1, i);
    }
  }
  return undefined;
}
/** Split on commas that are not inside brackets or strings. */
export function topLevel(text: string) {
  const parts: string[] = [];
  let depth = 0,
    quote = "",
    from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && !depth) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}
// Any key that is not a plain string leaves the shape unknown.
function dictKeys(body: string | undefined) {
  if (body === undefined) return [];
  const keys = topLevel(body).map((part) => /^(["'])(\w+)\1\s*:/.exec(part)?.[2]);
  return keys.length <= 10 && keys.every((k) => k !== undefined) ? keys : [];
}
function models(source: string) {
  const found = new Map<string, string[]>();
  for (const m of source.matchAll(/^class (\w+)\(([^)\n]*)\):[^\n]*\n((?:[ \t]+[^\n]*\n|\s*\n)*)/gm)) {
    // An inherited model has fields this class does not show.
    if (m[1] && /^\s*(?:pydantic\.)?BaseModel\s*$/.test(m[2] ?? ""))
      found.set(
        m[1],
        [...(m[3] ?? "").matchAll(/^(?: {2,4}|\t)(\w+)\s*:/gm)].map((f) => f[1] ?? ""),
      );
  }
  return found;
}
function responseKeys(body: string) {
  const shapes: string[][] = [];
  for (const m of body.matchAll(/\breturn\b[ \t]*([^\n]*)/g)) {
    const start = m.index + m[0].length - (m[1] ?? "").length;
    const value = body.slice(start);
    const call = /^(?:jsonify|JSONResponse)\s*\(/.exec(value);
    const inner = call ? enclosed(value, call[0].length - 1) : undefined;
    const dict = call ? (inner ?? "").trim() : value;
    const literal = dict.startsWith("{") ? enclosed(dict, 0) : undefined;
    const after = call
      ? value.slice(call[0].length + (inner?.length ?? 0) + 1)
      : value.slice((literal?.length ?? -2) + 2);
    if (/^\s*,\s*[45]\d\d\b/.test(after) || /status_code\s*=\s*[45]\d\d/.test(inner ?? "")) continue;
    shapes.push(dictKeys(literal));
  }
  return shapes.length === 1 ? (shapes[0] ?? []) : [];
}

export function pythonHandlers(text: string) {
  const source = (text + "\n").replace(/("""|''')[\s\S]*?\1/g, '""').replace(/^[ \t]*#[^\n]*/gm, "");
  const classes = models(source);
  const handlers: Handler[] = [];
  for (const m of source.matchAll(/^@(\w+)\.(get|post|put|patch|delete|route)\(/gm)) {
    const args = enclosed(source, m.index + m[0].length - 1);
    const path = /^\s*(?:path\s*=\s*|rule\s*=\s*)?(["'])([^"'\n]*)\1/.exec(args ?? "")?.[2];
    if (args === undefined || path === undefined) continue;
    const rest = source.slice(m.index + m[0].length + args.length + 1);
    const def = /^\s*(?:@[^\n]*\n\s*)*(?:async )?def \w+\(/.exec(rest);
    if (!def) continue;
    const params = enclosed(rest, def[0].length - 1);
    if (params === undefined) continue;
    const tail = rest.slice(def[0].length + params.length + 1);
    const body = /^[^\n]*\n((?:[ \t]+[^\n]*\n|\s*\n)*)/.exec(tail)?.[1] ?? "";
    const declared = /response_model\s*=\s*(\w+)\s*(?:,|$)/.exec(args)?.[1];
    const typed = topLevel(params).flatMap((p) => classes.get(/:\s*(\w+)/.exec(p)?.[1] ?? "") ?? []);
    const json = /^[ \t]+(\w+)\s*=\s*(?:await\s+)?request\.(?:get_json\([^)\n]*\)|json(?:\(\))?)\s*$/m.exec(body)?.[1];
    const read = json
      ? [...body.matchAll(new RegExp("\\b" + json + "(?:\\.get\\(\\s*|\\[)[\"'](\\w+)[\"']", "g"))].map(
          (k) => k[1] ?? "",
        )
      : [];
    const verbs =
      m[2] === "route"
        ? [
            ...(/methods\s*=\s*[[(]([^\])]*)/.exec(args)?.[1] ?? '"GET"').matchAll(
              /["'](GET|POST|PUT|PATCH|DELETE)["']/gi,
            ),
          ].map((v) => v[1] ?? "")
        : [m[2] ?? ""];
    for (const method of verbs)
      handlers.push({
        method,
        path: path.replace(/<(?:\w+:)?(\w+)>|\{(\w+)(?::\w+)?\}/g, "[id]"),
        router: m[1] ?? "",
        fields: verbs.length > 1 ? [] : declared ? (classes.get(declared) ?? []) : responseKeys(body),
        request: verbs.length > 1 ? [] : [...new Set([...typed, ...read])],
      });
  }
  return handlers;
}
/** Prefixes set where a router is created or included in this same file. */
export function pythonPrefix(source: string, router: string) {
  const created = new RegExp("^" + router + "\\s*(?::[^=\\n]*)?=\\s*(?:APIRouter|Blueprint)\\(", "m").exec(source);
  const args = created ? enclosed(source, created.index + created[0].length - 1) : undefined;
  const own = /(?:url_)?prefix\s*=\s*["']([^"'\n]*)["']/.exec(args ?? "")?.[1] ?? "";
  const include = new RegExp("\\.(?:include_router|register_blueprint)\\(\\s*" + router + "\\b([^)\\n]*)").exec(source);
  const included = include ? (/prefix\s*=\s*["']([^"'\n]*)["']/.exec(include[1] ?? "")?.[1] ?? "") : undefined;
  return { own, included, isRouter: !!created };
}
