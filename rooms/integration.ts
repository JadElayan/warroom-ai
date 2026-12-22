import * as z from "zod/v4";
import { reactObservation } from "./react-observations.ts";
import { contractReferences, pathsOverlap, type ContractReference } from "./contracts.ts";
import { databaseReferences, type DatabaseReference } from "./database-contracts.ts";
import type { Order } from "./types.ts";

const safeName = (s: string) => !/password|secret|credential|token|api_?key|^__|^prototype$|^constructor$/i.test(s);
export const signals = z
  .strictObject({
    api: contractReferences.unwrap().max(6),
    db: databaseReferences.unwrap().max(6),
    react: z.array(reactObservation).max(8).optional(),
  })
  .refine(
    ({ api, db }) =>
      api.every(
        (a) =>
          a.service === "project" &&
          /^\/(?:[A-Za-z_][a-zA-Z0-9_-]{0,39}|\[id\])(?:\/(?:[A-Za-z_][a-zA-Z0-9_-]{0,39}|\[id\]))*$/.test(a.route) &&
          a.fields.every((f) => f.split(".").every(safeName)) &&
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

export function apiName(a: ContractReference) {
  return a.method.toUpperCase() + " " + a.route;
}
export function observed(o: Order, now: number) {
  return o.done || (o.intent && o.intent.until > now) ? o.observed : undefined;
}

type Observation = { order: Order; signals: Signals };
// Finished work keeps its last observed shape until someone changes that file again.
export function currentObservations(orders: Order[], now: number) {
  const evidence = (s: Signals | undefined) =>
    [...(s?.api ?? []), ...(s?.db ?? []), ...(s?.react ?? [])].map((r) => r.evidenceFile);
  const files = (o: Order) => [...(o.work?.files ?? []), ...(o.intent?.files ?? []), ...evidence(o.observed)];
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
    const kept = (r: { evidenceFile: string }) => !touched.has(r.evidenceFile);
    const api = order.observed?.api.filter(kept) ?? [],
      db = order.observed?.db.filter(kept) ?? [];
    const react = order.observed?.react?.filter(kept);
    if (api.length || db.length || react?.length)
      result.push({ order, signals: { api, db, ...(react?.length ? { react } : {}) } });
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
      pairs.push({ use, source, missing });
    }
  }
  return pairs;
}

export function routeHint(use: ContractReference, source: ContractReference, missing: string[]) {
  const check =
    !source.fields.length || !use.fields.length
      ? "Response shape unknown. Check it before integration."
      : missing.length
        ? "Check missing response fields: " + missing.join(", ") + "."
        : "Observed response keys match. Verify values and behavior.";
  return apiName(source) + " · " + use.evidenceFile + " ↔ " + source.evidenceFile + ". " + check;
}

export function databaseNote(use: DatabaseReference, change: DatabaseReference) {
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
  return (
    "Database · " +
    use.identity.table +
    ("column" in c && c.column ? "." + c.column : "") +
    " · " +
    c.kind.replaceAll("-", " ") +
    " · " +
    use.evidenceFile +
    " ↔ " +
    change.evidenceFile
  );
}
