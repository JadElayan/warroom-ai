import { readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "./analyze.ts";
import { readJsx } from "./jsx-sites.ts";
import { reactScan } from "./react-scan.ts";
import type { Connection } from "./connection.ts";
import { projectFiles, sourcePath, importsFor } from "./discovery.ts";
import {
  apiName,
  currentObservations,
  observed,
  routeHint,
  sharedEndpoints,
  type Signals,
} from "../rooms/integration.ts";
import type { Board } from "../rooms/types.ts";
import { scrub } from "./privacy.ts";

function outline(root: string, path: string, budget: number) {
  try {
    const file = sourcePath(root, path);
    if (!file || /(credential|password|secret|\.min\.|\.bundle\.|\.generated\.)/i.test(file)) return;
    const full = join(root, file),
      bytes = lstatSync(full).size;
    if (bytes > Math.min(98304, budget)) return;
    return { file, bytes, ...analyze(file, readFileSync(full, "utf8")) };
  } catch {
    return;
  }
}
export function observations(root: string, files: string[]): Signals {
  const out: Signals = { api: [], db: [] };
  let budget = 384 * 1024;
  for (const path of new Set(files.slice(0, 10))) {
    const result = outline(root, path, budget);
    if (!result) continue;
    budget -= result.bytes;
    out.api.push(...result.api.slice(0, 6 - out.api.length));
    out.db.push(...result.db.slice(0, 6 - out.db.length));
  }
  return out;
}
export function sharedObservations(root: string, files: string[], share: Connection["share"]): Signals | undefined {
  if (!share.files) return;
  const tsx = share.react ? files.filter((f) => f.endsWith(".tsx")).slice(0, 4) : [];
  if (!share.integration && !tsx.length) return;
  const out: Signals = share.integration ? observations(root, files) : { api: [], db: [] };
  if (tsx.length) {
    const react: NonNullable<Signals["react"]> = [];
    for (const f of tsx) {
      try {
        if (!sourcePath(root, f) || /(?:\.generated\.|\.min\.|\.bundle\.)/i.test(f)) continue;
        react.push(...reactScan(root, f, readJsx(root, f)).slice(0, 8 - react.length));
      } catch {
        /* A deletion or unsupported file must still clear old evidence. */
      }
      if (react.length >= 8) break;
    }
    out.react = react;
  }
  return out;
}
export function checkoutMap(root: string, query = "") {
  const words = query
    .toLowerCase()
    .split(/\W+/)
    .filter((x) => x.length >= 3);
  let budget = 2 * 1024 * 1024;
  const map = [];
  for (const file of projectFiles(root)) {
    if (budget <= 0) break;
    const item = outline(root, file, budget);
    if (!item) continue;
    budget -= item.bytes;
    const { symbols, environment, api, db, auth, style } = item;
    const info = {
      file,
      symbols,
      environment,
      api: api.map(apiName),
      tables: db.map((d) => d.identity.table),
      auth,
      style,
    };
    const text = scrub(
      [file, ...symbols, ...environment, ...info.api, ...info.tables, auth ? "auth" : "", style ? "style" : ""].join(
        " ",
      ),
    ).toLowerCase();
    const rank = words.filter((w) => text.includes(w)).length;
    if (!words.length || rank) map.push({ ...info, rank });
  }
  return map
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 12)
    .map((i) => ({ ...i, imports: importsFor(root, [i.file]) }));
}

function mock(keys: string[]) {
  return Object.fromEntries(
    keys
      .filter((k) => /^[A-Za-z_]\w{0,48}$/.test(k) && !/^(__|constructor|prototype)/.test(k))
      .map((key) => [key, /^(is|has)[A-Z]/.test(key) ? false : /count|total|amount/i.test(key) ? 0 : "sample-" + key]),
  );
}
export function integrationBrief(room: Pick<Board, "orders" | "members">, member: string, query: string, now: number) {
  const mine = room.orders.filter((o) => o.owner === member && !o.done).map((o) => observed(o, now));
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (w) =>
        w.length >= 4 &&
        !["post", "with", "from", "user", "this", "make", "build", "create", "update", "using", "page"].includes(w),
    );
  const results = [];
  for (const { order: o, signals } of currentObservations(room.orders, now)) {
    if (o.owner === member) continue;
    for (const p of signals.api) {
      if (p.role !== "provider") continue;
      const use = mine.flatMap((local) => sharedEndpoints(local, signals)).find((pair) => pair.source === p);
      if (!use && !terms.some((t) => p.route.toLowerCase().includes(t))) continue;
      results.push({
        owner: room.members.find((m) => m.id === o.owner)?.name,
        endpoint: apiName(p),
        status: !o.done
          ? "in progress, read from code only"
          : o.preview?.state === "Ready"
            ? "preview deployed, behavior unverified"
            : "handed off, behavior unverified",
        file: p.evidenceFile,
        check: use ? routeHint(use.use, p, use.missing) : "Verify the response before integrating.",
        placeholderOnly: mock(p.fields.length ? p.fields : (use?.use.fields ?? [])),
        preview: o.artifact || undefined,
      });
      if (results.length >= 3) return results;
    }
  }
  return results;
}

// Compare keys the developer already saw locally. War Room never calls the endpoint itself.
export function checkShape(room: Pick<Board, "orders">, endpoint: string, keys: string[], now: number) {
  const name = endpoint.trim().replace(/^\w+/, (method) => method.toUpperCase());
  const refs = currentObservations(room.orders, now)
    .flatMap(({ signals }) => signals.api)
    .filter((ref) => apiName(ref) === name);
  const expected = [...new Set(refs.flatMap((ref) => (ref.role === "consumer" ? ref.fields : [])))];
  return {
    endpoint: name,
    known: refs.length > 0,
    expected,
    missing: expected.filter((field) => !keys.includes(field)),
    evidence: "Keys supplied from a local response. Values and behavior are not verified.",
  };
}
