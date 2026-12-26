import { parse } from "@babel/parser";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { evidencePath } from "../rooms/contracts.ts";
import { scrub } from "./privacy.ts";

type Context = {
  root: string;
  room: string;
  member: string;
  session: string;
  order: string;
  componentRevision: number;
  roomRevision: number;
};
type Site = { line: number; column: number };
type Entry = Context & { path: string; head: string; digest: string; site: Site; expires: number };
type Candidate = { id: string; tag: string; site: Site; occurrence: number; enclosing?: string };
function safeHint(value: string, pattern: RegExp) {
  return (
    value.length <= 100 &&
    pattern.test(value) &&
    !/(?:secret|password|credential|token|api_?key)/i.test(value) &&
    scrub(value) === value
  );
}
function revision(root: string) {
  const value = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 3000,
  }).trim();
  if (!/^[a-f0-9]{40,64}$/.test(value)) throw Error("Cannot establish checkout revision.");
  return value;
}
export function readJsx(root: string, path: string) {
  return readSource(
    root,
    path,
    () => {},
    () => {},
    true,
  ).source;
}
function readSource(root: string, path: string, afterRead: () => void, beforeOpen: () => void, automatic = false) {
  if (
    !evidencePath.safeParse(path).success ||
    !(automatic ? /\.tsx?$/ : /\.(?:tsx|jsx)$/).test(path) ||
    path
      .split("/")
      .some((part) => [".git", ".aws", ".ssh", ".codex", ".agents", ".warroom", "node_modules"].includes(part))
  )
    throw Error("Choose an approved JSX source path.");
  const base = realpathSync(root),
    target = join(base, ...path.split("/"));
  const rel = relative(base, target);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw Error("Source path is outside checkout.");
  let current = base;
  const pathEntries = [lstatSync(base, { bigint: true })];
  for (const part of path.split("/")) {
    current = join(current, part);
    const entry = lstatSync(current, { bigint: true });
    if (entry.isSymbolicLink()) throw Error("Symlink paths are not supported.");
    pathEntries.push(entry);
  }
  if (realpathSync(target) !== target) throw Error("Symlink paths are not supported.");
  if (process.platform !== "win32" && (!constants.O_NOFOLLOW || !constants.O_NONBLOCK))
    throw Error("Safe JSX inspection is unavailable on this platform.");
  if (!lstatSync(target).isFile()) throw Error("Source must be a regular file.");
  beforeOpen();
  const flags =
    process.platform === "win32"
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const snapshot = () => {
    let bytes: Buffer;
    let after: import("node:fs").BigIntStats;
    const fd = openSync(target, flags);
    try {
      const before = fstatSync(fd, { bigint: true });
      // Windows has no O_NOFOLLOW. Verify the handle against the original entry
      // before reading any bytes, then recheck the entire path after reading.
      const expected = pathEntries.at(-1);
      if (
        !expected ||
        expected.isSymbolicLink() ||
        before.dev !== expected.dev ||
        before.ino !== expected.ino ||
        !before.ino
      )
        throw Error("Source path changed while opening.");
      if (!before.isFile() || before.nlink !== 1n || before.size > (automatic ? 98304n : 524288n))
        throw Error("Source must be a singly linked regular file no larger than 512 KiB.");
      const size = Number(before.size);
      bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const n = readSync(fd, bytes, offset, size - offset, offset);
        if (!n) throw Error("Source changed while reading.");
        offset += n;
      }
      after = fstatSync(fd, { bigint: true });
      const pathStat = lstatSync(target, { bigint: true });
      if (
        before.ino !== after.ino ||
        before.dev !== after.dev ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs ||
        before.nlink !== after.nlink ||
        pathStat.ino !== after.ino ||
        pathStat.dev !== after.dev ||
        pathStat.nlink !== after.nlink ||
        pathStat.isSymbolicLink()
      )
        throw Error("Source changed while reading.");
    } finally {
      closeSync(fd);
    }
    return { bytes, after };
  };
  const { bytes, after } = snapshot();
  afterRead();
  current = base;
  for (const [index, part] of ["", ...path.split("/")].entries()) {
    if (part) current = join(current, part);
    const entry = lstatSync(current, { bigint: true });
    const original = pathEntries[index];
    if (!original || entry.isSymbolicLink() || entry.dev !== original.dev || entry.ino !== original.ino)
      throw Error("Source path changed while reading.");
    if (
      index === pathEntries.length - 1 &&
      (entry.size !== after.size ||
        entry.mtimeNs !== after.mtimeNs ||
        entry.ctimeNs !== after.ctimeNs ||
        entry.nlink !== after.nlink)
    )
      throw Error("Source changed while reading.");
  }
  if (realpathSync(target) !== target) throw Error("Source path changed while reading.");
  // A same-size overwrite can share the same Windows timestamp.
  if (process.platform === "win32" && !snapshot().bytes.equals(bytes)) throw Error("Source changed while reading.");
  return {
    source: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    digest: createHash("sha256").update(bytes).digest("hex"),
  };
}
function sites(source: string, path: string): { tag: string; site: Site; enclosing?: string }[] {
  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(source, {
      sourceType: "unambiguous",
      plugins: path.endsWith(".tsx") ? ["jsx", "typescript"] : ["jsx"],
    });
  } catch {
    throw Error("JSX source cannot be parsed.");
  }
  const found: { tag: string; site: Site; enclosing?: string }[] = [],
    stack: { value: unknown; enclosing?: string }[] = [{ value: ast.program }];
  let visited = 0;
  while (stack.length) {
    const item = stack.pop();
    const value = item?.value;
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) stack.push({ value: value[i], enclosing: item.enclosing });
      continue;
    }
    if (++visited > 100000) throw Error("Source syntax exceeds inspection limits.");
    const node = value as Record<string, unknown>;
    let enclosing = item.enclosing;
    const namedFunction = node.type === "FunctionDeclaration" || node.type === "VariableDeclarator";
    if (
      namedFunction &&
      node.id &&
      typeof node.id === "object" &&
      "name" in node.id &&
      typeof node.id.name === "string"
    ) {
      const name = node.id.name;
      enclosing = safeHint(name, /^[A-Za-z_$][A-Za-z0-9_$]*$/) ? name : undefined;
    }
    if (node.type === "JSXOpeningElement") {
      const name = node.name;
      if (
        !name ||
        typeof name !== "object" ||
        !("start" in name) ||
        !("end" in name) ||
        typeof name.start !== "number" ||
        typeof name.end !== "number"
      )
        throw Error("Unsupported JSX name.");
      const tag = source.slice(name.start, name.end);
      if (!safeHint(tag, /^[A-Za-z_$][A-Za-z0-9_$.]*$/)) throw Error("Unsupported JSX name.");
      const loc = node.loc;
      if (
        !loc ||
        typeof loc !== "object" ||
        !("start" in loc) ||
        !loc.start ||
        typeof loc.start !== "object" ||
        !("line" in loc.start) ||
        !("column" in loc.start) ||
        typeof loc.start.line !== "number" ||
        typeof loc.start.column !== "number"
      )
        throw Error("Missing JSX location.");
      found.push({
        tag,
        site: { line: loc.start.line, column: loc.start.column + 1 },
        ...(enclosing ? { enclosing } : {}),
      });
      if (found.length > 20) throw Error("Too many JSX sites; select a smaller source file.");
    }
    for (const [key, child] of Object.entries(node))
      if (
        !["loc", "extra", "comments", "tokens", "leadingComments", "trailingComments", "innerComments"].includes(key) &&
        child &&
        typeof child === "object"
      )
        stack.push({ value: child, enclosing });
  }
  return found.sort((a, b) => a.site.line - b.site.line || a.site.column - b.site.column);
}
export class LocalJsxSites {
  private entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly nextId: () => string;
  private readonly head: (root: string) => string;
  private readonly afterRead: () => void;
  private readonly beforeOpen: () => void;
  constructor(
    now = () => Date.now(),
    nextId = () => randomBytes(32).toString("hex"),
    head = revision,
    afterRead = () => {},
    beforeOpen = () => {},
  ) {
    this.now = now;
    this.nextId = nextId;
    this.head = head;
    this.afterRead = afterRead;
    this.beforeOpen = beforeOpen;
  }
  discover(context: Context, path: string): { revision: string; candidates: Candidate[] } {
    const root = realpathSync(context.root),
      head = this.head(root),
      snapshot = readSource(root, path, this.afterRead, this.beforeOpen),
      found = sites(snapshot.source, path);
    for (const [id, entry] of this.entries) if (entry.expires <= this.now()) this.entries.delete(id);
    if (this.entries.size + found.length > 80) throw Error("Local JSX candidate capacity reached.");
    const seen = new Set<string>();
    const occurrences = new Map<string, number>();
    const candidates = found.map(({ tag, site, enclosing }) => {
      const id = this.nextId();
      if (!/^[a-f0-9]{64}$/.test(id) || this.entries.has(id) || seen.has(id))
        throw Error("Cannot create unique candidate.");
      seen.add(id);
      const group = JSON.stringify([tag, enclosing]);
      const occurrence = (occurrences.get(group) ?? 0) + 1;
      occurrences.set(group, occurrence);
      return { id, tag, site, occurrence, ...(enclosing ? { enclosing } : {}) };
    });
    for (const { id, site } of candidates) {
      this.entries.set(id, {
        ...context,
        root,
        path,
        head,
        digest: snapshot.digest,
        site,
        expires: this.now() + 300000,
      });
    }
    return { revision: head, candidates };
  }
  consume(context: Omit<Context, "componentRevision" | "roomRevision">, ids: string[]) {
    if (!ids.length || ids.length > 10 || new Set(ids).size !== ids.length)
      throw Error("Choose distinct JSX candidates.");
    const root = realpathSync(context.root),
      selected = ids.map((id) => this.entries.get(id));
    if (
      selected.some(
        (entry) =>
          !entry ||
          entry.root !== root ||
          entry.room !== context.room ||
          entry.member !== context.member ||
          entry.session !== context.session ||
          entry.order !== context.order ||
          entry.expires <= this.now(),
      )
    )
      throw Error("JSX candidate is stale or unavailable.");
    const entries = selected.filter((entry): entry is Entry => !!entry),
      first = entries[0];
    if (
      !first ||
      entries.some(
        (entry) =>
          entry.componentRevision !== first.componentRevision ||
          entry.roomRevision !== first.roomRevision ||
          entry.head !== first.head,
      )
    )
      throw Error("JSX candidates have ambiguous plan context.");
    if (this.head(root) !== first.head) throw Error("Checkout changed; rediscover JSX sites.");
    for (const entry of entries)
      if (readSource(root, entry.path, this.afterRead, this.beforeOpen).digest !== entry.digest)
        throw Error("Source changed; rediscover JSX sites.");
    for (const id of ids) this.entries.delete(id);
    return {
      revision: first.head,
      roomRevision: first.roomRevision,
      componentRevision: first.componentRevision,
      sites: entries.map(({ path, site }) => ({ path, site })),
    };
  }
}
