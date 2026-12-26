import { existsSync, readdirSync, readFileSync, realpathSync, lstatSync } from "node:fs";
import { dirname, resolve, relative, isAbsolute } from "node:path";
import { scrub } from "./privacy.ts";

export const sourceFile = /\.(?:[cm]?[jt]sx?|css|scss|sql|py|prisma)$/i;
const ignored = (s: string) =>
  s.startsWith(".") || /^(?:node_modules|vendor|dist|coverage|build|out|target|__pycache__|venv)$/i.test(s);
export function projectFiles(dir: string) {
  const root = realpathSync(dir),
    files: string[] = [];
  const queue = [root];
  let remaining = 2400;
  for (const folder of queue) {
    try {
      for (const item of readdirSync(folder, { withFileTypes: true })) {
        if (--remaining < 0 || files.length >= 160) return files;
        if (ignored(item.name) || item.isSymbolicLink()) continue;
        const path = resolve(folder, item.name);
        if (item.isDirectory() && realpathSync(path) === path) queue.push(path);
        else if (item.isFile() && sourceFile.test(item.name)) files.push(relative(root, path).replaceAll("\\", "/"));
      }
    } catch {
      continue;
    }
  }
  return files;
}
function inside(dir: string, file: string) {
  const path = relative(dir, file).replaceAll("\\", "/");
  return path && !isAbsolute(path) && !path.split("/").some(ignored) && sourceFile.test(path) && scrub(path) === path
    ? path
    : "";
}
function candidate(root: string, file: string) {
  if (!inside(root, file) || !existsSync(file)) return "";
  const real = realpathSync(file);
  const stat = lstatSync(real);
  return real === file && stat.isFile() && stat.nlink === 1 ? inside(root, real) : "";
}
export function sourcePath(dir: string, file: string) {
  const root = realpathSync(dir);
  const path = candidate(root, resolve(root, file));
  return path.length <= 100 ? path : "";
}
function targets(full: string, specifier: string) {
  const base = resolve(dirname(full), specifier);
  return sourceFile.test(base)
    ? [base, ...(/\.js$/.test(base) ? [base.slice(0, -3) + ".ts", base.slice(0, -3) + ".tsx"] : [])]
    : [".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"].map((ext) =>
        resolve(base + ext),
      );
}
export function relativeModule(root: string, file: string, specifier: string) {
  if (!/^\.{1,2}\/[a-zA-Z0-9_./-]{1,140}$/.test(specifier)) return;
  for (const path of targets(resolve(root, file), specifier)) {
    const found = candidate(root, path);
    if (found) return found;
  }
}
// Bounded static relative imports only. Source stays in the checkout.
export function importsFor(dir: string, files: string[]) {
  const paths = new Set<string>();
  let remaining = 80;
  try {
    const root = realpathSync(dir);
    const queue = new Set(files.slice(0, 10));
    for (const file of queue) {
      const full = resolve(root, file);
      if (!candidate(root, full) || lstatSync(full).size > 192 * 1024) continue;
      const code = readFileSync(full, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, "");
      for (const m of code.matchAll(
        /(?:^\s*(?:import|export)\s+(?:[^;'"()]{1,320}?\sfrom\s*)?|\b(?:require|import)\s*\(\s*|^\s*@(?:use|import)\s*)["'](\.{1,2}\/[a-zA-Z0-9_./-]{1,140})["']/gm,
      )) {
        if (!m[1]) continue;
        const candidates = targets(full, m[1]);
        for (const path of candidates) {
          if (--remaining < 0) return [...paths];
          const resolved = candidate(root, path);
          if (!resolved) continue;
          if (resolved.length <= 90 && !files.includes(resolved)) {
            paths.add(resolved);
            queue.add(resolved);
          }
          break;
        }
        if (paths.size >= 10) return [...paths];
      }
    }
  } catch {
    /* A file can disappear between the hook and the read. */
  }
  return [...paths];
}
