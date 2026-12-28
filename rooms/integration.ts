import * as z from "zod/v4";
import { contractReferences, evidencePath, pathsOverlap, type ContractReference } from "./contracts.ts";
import { reactObservation } from "./react-observations.ts";
import { databaseReferences, type DatabaseReference } from "./database-contracts.ts";
import { databaseFix, endpointFix, missingColumnFix } from "./resolutions.ts";
import type { Order } from "./types.ts";

const safeName = (s: string) => !/password|secret|credential|token|api_?key|^__|^prototype$|^constructor$/i.test(s);
const column = z
  .string()
  .max(63)
  .regex(/^[A-Za-z_]\w*$/)
  .refine(safeName);
// Names only. "defines" lists every column in a table, "extends" adds to one, "uses" reads or writes some.
const tableReference = z.strictObject({
  role: z.enum(["defines", "extends", "uses"]),
  table: column,
  columns: z.array(column).min(1).max(30),
  evidenceFile: evidencePath,
});
export type TableReference = z.infer<typeof tableReference>;
export const signals = z
  .strictObject({
    api: contractReferences.unwrap().max(6),
    db: databaseReferences.unwrap().max(6),
    tables: z.array(tableReference).max(6).optional(),
    react: z.array(reactObservation).max(8).optional(),
  })
  .refine(
    ({ api, db }) =>
      api.every(
        (a) =>
          a.service === "project" &&
          /^\/(?:[A-Za-z_][a-zA-Z0-9_-]{0,39}|\[id\])(?:\/(?:[A-Za-z_][a-zA-Z0-9_-]{0,39}|\[id\]))*$/.test(a.route) &&
          [...a.fields, ...(a.request ?? [])].every((f) => f.split(".").every(safeName)) &&
          !a.fieldsComplete &&
          a.impact === "unknown",
      ) &&
      db.every(
        (d) =>
          d.identity.resolution === "resolved" &&
          d.identity.database === "project" &&
          d.identity.schema === "public" &&
          safeName(d.identity.table) &&
          (d.role === "uses"
            ? d.columns.every(safeName)
            : d.changes.every((c) => !("column" in c) || !c.column || safeName(c.column))),
      ),
  );
export type Signals = z.infer<typeof signals>;
type Evidence = { evidenceFile: string };
/** Keep the references that pass, and drop the result entirely when nothing is left. */
export function keepSignals(s: Signals | undefined, keep: (r: Evidence) => boolean): Signals | undefined {
  const api = s?.api.filter(keep) ?? [],
    db = s?.db.filter(keep) ?? [],
    tables = s?.tables?.filter(keep) ?? [],
    react = s?.react?.filter(keep) ?? [];
  return api.length || db.length || tables.length || react.length
    ? { api, db, ...(tables.length ? { tables } : {}), ...(react.length ? { react } : {}) }
    : undefined;
}
/** Newer references first, within the per-order limit. */
export function mergeSignals(next: Signals, previous: Signals | undefined): Signals | undefined {
  const tables = [...(next.tables ?? []), ...(previous?.tables ?? [])].slice(0, 6);
  const react = [...(next.react ?? []), ...(previous?.react ?? [])].slice(0, 8);
  const merged = {
    api: [...next.api, ...(previous?.api ?? [])].slice(0, 6),
    db: [...next.db, ...(previous?.db ?? [])].slice(0, 6),
    ...(tables.length ? { tables } : {}),
    ...(react.length ? { react } : {}),
  };
  return keepSignals(merged, () => true);
}
export function evidenceOf(s: Signals | undefined): Evidence[] {
  return [...(s?.api ?? []), ...(s?.db ?? []), ...(s?.tables ?? []), ...(s?.react ?? [])];
}

export function apiName(a: ContractReference) {
  return a.method.toUpperCase() + " " + a.route;
}
export function observed(o: Order, now: number) {
  return o.done || (o.intent && o.intent.until > now) ? o.observed : undefined;
}

type Observation = { order: Order; signals: Signals };
// Finished work keeps its last observed shape until someone changes that file again.
export function currentObservations(orders: Order[], now: number) {
  const files = (o: Order) => [
    ...(o.work?.files ?? []),
    ...(o.intent?.files ?? []),
    ...evidenceOf(o.observed).map((r) => r.evidenceFile),
  ];
  const result: Observation[] = [];
  const open = orders.filter((o) => !o.done);
  for (const order of open) {
    const found = order.owner ? observed(order, now) : undefined;
    if (found) result.push({ order, signals: found });
  }
  const touched = new Set(open.flatMap(files));
  const finished = orders
    .filter((o) => o.done && o.owner)
    .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""))
    .slice(0, 40);
  for (const order of finished) {
    const signals = keepSignals(order.observed, (r) => !touched.has(r.evidenceFile));
    if (signals) result.push({ order, signals });
    for (const file of files(order)) touched.add(file);
  }
  return result;
}

// Open work that already calls an endpoint this order supplies.
export function endpointReaders(orders: Order[], provider: Order, now: number) {
  return orders.flatMap((order) => {
    if (order.done || !order.owner || order.owner === provider.owner) return [];
    const [pair] = sharedEndpoints(observed(order, now), provider.observed);
    return pair ? [{ order, ...pair }] : [];
  });
}

// An optional field looks unused, so report only keys that differ on both sides, such as mail and email.
function requestMismatch(use: ContractReference, source: ContractReference) {
  const sent = use.request ?? [],
    read = source.request ?? [];
  const extra = sent.filter((k) => !read.includes(k)),
    absent = read.filter((k) => !sent.includes(k));
  return sent.length && read.length && extra.length && absent.length ? { sends: extra, reads: absent } : undefined;
}

// Code observations can suggest a sequence, never override an explicit plan.
export function sharedEndpoints(consumer: Signals | undefined, provider: Signals | undefined) {
  const pairs = [];
  for (const use of consumer?.api ?? []) {
    if (use.role !== "consumer") continue;
    for (const source of provider?.api ?? []) {
      if (source.role !== "provider" || apiName(use) !== apiName(source)) continue;
      const missing = source.fields.length
        ? use.fields.filter((f) => !source.fields.some((field) => pathsOverlap(field, f)))
        : [];
      pairs.push({ use, source, missing, renamed: requestMismatch(use, source) });
    }
  }
  return pairs;
}

type Pair = ReturnType<typeof sharedEndpoints>[number];
export function routeHint({ use, source, missing, renamed }: Pair) {
  const request = renamed
    ? " Request fields differ. The caller sends " +
      renamed.sends.join(", ") +
      " and the handler reads " +
      renamed.reads.join(", ") +
      "."
    : "";
  const check =
    !source.fields.length || !use.fields.length
      ? "Response shape unknown. Check it before integration."
      : missing.length
        ? "Check missing response fields: " + missing.join(", ") + "."
        : "Observed response keys match. Verify values and behavior.";
  return apiName(source) + " · " + use.evidenceFile + " ↔ " + source.evidenceFile + ". " + check + request;
}

export function routeFix({ use, source, missing, renamed }: Pair) {
  return endpointFix(use.evidenceFile, source.evidenceFile, missing, renamed);
}

/** What changed in the database, who reads it, which endpoints that file serves, and a fix for either side. */
export function databaseNote(use: DatabaseReference, change: DatabaseReference, reader: Signals, applied: boolean) {
  if (
    use.role !== "uses" ||
    change.role !== "changes" ||
    !use.identity.table ||
    use.identity.table !== change.identity.table
  )
    return;
  const c = change.changes.find(
    (c) => !("column" in c) || !c.column || !use.columns.length || use.columns.includes(c.column),
  );
  if (!c) return;
  const served = reader.api.filter((a) => a.role === "provider" && a.evidenceFile === use.evidenceFile).map(apiName);
  const hint =
    "Database · " +
    use.identity.table +
    ("column" in c && c.column ? "." + c.column : "") +
    " · " +
    c.kind.replaceAll("-", " ") +
    " · " +
    use.evidenceFile +
    " ↔ " +
    change.evidenceFile +
    (served.length ? " · serves " + [...new Set(served)].slice(0, 3).join(", ") : "");
  const fix = databaseFix(c, shown(use.identity.table), use.evidenceFile, applied);
  // A query that names no columns may not use the changed one.
  return { hint, fix: use.columns.length ? fix : "Check whether " + use.evidenceFile + " uses it. If so: " + fix };
}

const shown = (table: string) => table.replace(/^prisma_/, "");
/** Columns one side names that no current definition of the table has. */
export function missingColumns(use: Signals, definition: Signals, everyone: Signals[]) {
  const tables = everyone.flatMap((s) => s.tables ?? []);
  const notes: { hint: string; fix: string }[] = [];
  for (const defined of definition.tables ?? []) {
    if (defined.role !== "defines") continue;
    const known = new Set(
      tables.filter((t) => t.table === defined.table && t.role !== "uses").flatMap((t) => t.columns),
    );
    const reads = [
      ...(use.tables ?? []).filter((t) => t.role === "uses"),
      ...use.db.flatMap((d) =>
        d.role === "uses" && d.identity.table
          ? [{ table: d.identity.table, columns: d.columns, evidenceFile: d.evidenceFile }]
          : [],
      ),
    ];
    for (const read of reads) {
      const absent = read.columns.filter((c) => !known.has(c));
      if (read.table === defined.table && absent.length)
        notes.push({
          hint:
            "Table " +
            shown(defined.table) +
            " has no " +
            absent.join(", ") +
            " · " +
            read.evidenceFile +
            " ↔ " +
            defined.evidenceFile,
          fix: missingColumnFix(shown(defined.table), absent, read.evidenceFile, defined.evidenceFile),
        });
    }
  }
  return notes;
}
/** The same endpoint or table built twice, in different files. */
export function duplicates(a: Signals, b: Signals) {
  const notes: string[] = [];
  for (const left of a.api)
    for (const right of b.api)
      if (
        left.role === "provider" &&
        right.role === "provider" &&
        apiName(left) === apiName(right) &&
        left.evidenceFile !== right.evidenceFile &&
        !/\/(?:health|healthz|status|ping)$/.test(left.route)
      )
        notes.push(apiName(left) + " is built twice · " + left.evidenceFile + " ↔ " + right.evidenceFile);
  for (const left of a.tables ?? [])
    for (const right of b.tables ?? [])
      if (
        left.role === "defines" &&
        right.role === "defines" &&
        left.table === right.table &&
        left.evidenceFile !== right.evidenceFile
      )
        notes.push(
          "Table " + shown(left.table) + " is defined twice · " + left.evidenceFile + " ↔ " + right.evidenceFile,
        );
  return notes;
}
