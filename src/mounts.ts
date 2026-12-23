import { enclosed, topLevel } from "./python.ts";

const quoted = /^(["'])([^"'\n]*)\1$/;
const stem = (path: string) =>
  path
    .replace(/\.(?:[cm]?[jt]sx?|py)$/, "")
    .replace(/\/(?:index|__init__)$/, "")
    .split(/[/.]/)
    .filter(Boolean)
    .at(-1);

/** Where one file mounts another file's router, such as app.use("/api", authRoutes). */
export function mountPrefix(entry: string, file: string) {
  const name = stem(file);
  if (!name) return;
  const origin = new Map<string, string>();
  for (const m of entry.matchAll(/^\s*import\s+(?:\{([^}]*)\}|(\w+))[^"'\n]*from\s*["']([^"'\n]+)["']/gm))
    for (const local of m[2]
      ? [m[2]]
      : (m[1] ?? "").split(",").map(
          (s) =>
            s
              .trim()
              .split(/\s+as\s+/)
              .at(-1) ?? "",
        ))
      origin.set(local, stem(m[3] ?? "") ?? "");
  for (const m of entry.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*["']([^"'\n]+)["']/g))
    origin.set(m[1] ?? "", stem(m[2] ?? "") ?? "");
  // "from routes import auth" names the module itself, "from routes.auth import router" names something inside it.
  for (const m of entry.matchAll(/^\s*from\s+([\w.]+)\s+import\s+\(?([^)\n]+)/gm))
    for (const item of (m[2] ?? "").split(",")) {
      const [real = "", local = real] = item.trim().split(/\s+as\s+/);
      origin.set(local, real === name ? name : (stem(m[1] ?? "") ?? ""));
    }
  const refers = (value: string) => {
    const inline = /^require\(\s*["']([^"'\n]+)["']\s*\)$/.exec(value)?.[1];
    if (inline) return stem(inline) === name;
    return origin.get(value.split(".")[0] ?? "") === name;
  };
  for (const m of entry.matchAll(/\.(use|route|include_router|register_blueprint)\(/g)) {
    const args = topLevel(enclosed(entry, m.index + m[0].length - 1) ?? "");
    const python = m[1] === "include_router" || m[1] === "register_blueprint";
    if (!python) {
      const path = quoted.exec(args[0] ?? "")?.[2];
      if (path !== undefined && args.slice(1).some(refers)) return path;
    } else if (refers(args[0] ?? ""))
      return /(?:url_)?prefix\s*=\s*["']([^"'\n]*)["']/.exec(args.slice(1).join(","))?.[1] ?? "";
  }
  return;
}
