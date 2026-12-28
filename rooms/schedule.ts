import {
  currentObservations,
  databaseNote,
  duplicates,
  missingColumns,
  routeFix,
  routeHint,
  sharedEndpoints,
} from "./integration.ts";
import { reactHints } from "./react-observations.ts";
import { duplicateFix, reactFix, withFix } from "./resolutions.ts";
import { holdsFile } from "./work.ts";
import type { Order } from "./types.ts";

export function prerequisites(o: Order) {
  return [...(o.after ? [o.after] : []), ...(o.additional ?? [])];
}

/** One finding for an order. A clash breaks the app if nobody acts, other notes are for planning. */
export type Note = { text: string; owner: string | null; clash: boolean };

export function schedule(orders: Order[], now: number) {
  const open = orders.filter((o) => !o.done);
  const live = (o: Order) => (o.intent && o.intent.until > now ? o.intent : undefined);
  const byId = new Map(orders.map((o) => [o.id, o]));
  const parents = new Map<string, Set<string>>();
  const warnings = new Map<string, string[]>();
  const reservations = new Map<string, Map<string, string>>();
  for (const o of orders) {
    const ids = new Set(prerequisites(o));
    parents.set(o.id, ids);
    if (o.done) continue;
    const hints = new Set<string>();
    for (const p of open) {
      if (o === p) continue;
      const contract = p.intent?.provides.find((key) => o.intent?.needs.includes(key));
      if (contract) ids.add(p.id);
      const topic = p.intent?.topics.find((key) => o.intent?.topics.includes(key));
      if (topic && !contract && p.owner !== o.owner) hints.add("Review " + topic + " with " + p.title);
    }
    warnings.set(o.id, [...hints]);
  }
  function ancestors(o: Order) {
    const found = new Set<string>(),
      queue = [...(parents.get(o.id) ?? [])];
    while (queue.length) {
      const id = queue.pop();
      if (!id || found.has(id)) continue;
      found.add(id);
      for (const p of parents.get(id) ?? []) queue.push(p);
    }
    return found;
  }
  const cyclic = () => open.some((o) => ancestors(o).has(o.id));
  const cycle = cyclic();
  // Honor fixed prerequisites before resolving file reservations in server arrival order.
  const paths = new Map<string, Order[]>();
  for (const o of open)
    for (const f of new Set([...(live(o)?.files ?? []), ...(o.work?.files ?? [])])) {
      if (!holdsFile(o, f, now)) continue;
      const list = paths.get(f) ?? [];
      list.push(o);
      paths.set(f, list);
    }
  for (const [file, list] of paths) {
    const rank = (o: Order) =>
      o.work?.files.includes(file)
        ? (o.work.firstEdits[file] ?? 0) - Number.MAX_SAFE_INTEGER
        : (live(o)?.priority[file] ?? Infinity);
    list.sort((a, b) => rank(a) - rank(b));
    for (const [index, o] of list.entries()) {
      for (const p of list.slice(0, index)) {
        if (
          o.override?.some((x) => x.file === file && x.id === p.id && x.until > now) ||
          o.owner === p.owner ||
          (!live(o)?.files.includes(file) && !live(p)?.files.includes(file)) ||
          ancestors(p).has(o.id)
        )
          continue;
        parents.get(o.id)?.add(p.id);
        const holds = reservations.get(o.id) ?? new Map<string, string>();
        holds.set(p.id, file);
        reservations.set(o.id, holds);
      }
    }
  }
  // A link read from code only warns and informs the time estimate, because a wrong match must not hold anyone.
  const likely = new Map<string, Order[]>();
  function expect(step: Order, provider: Order, what: string) {
    likely.set(provider.id, [...(likely.get(provider.id) ?? []), step]);
    return provider.title + " is still in progress and " + what + " may change. Check it again before finishing.";
  }
  for (const consumer of open) {
    const needed = live(consumer)?.needs.filter((n) => n.startsWith("import:"));
    if (!needed?.length) continue;
    for (const provider of open) {
      if (!provider.owner || provider.owner === consumer.owner) continue;
      const path = [...(live(provider)?.files ?? []), ...(provider.work?.files ?? [])].find((f) =>
        needed.includes("import:" + f.toLowerCase()),
      );
      if (!path) continue;
      const review = ancestors(provider).has(consumer.id);
      warnings
        .get(consumer.id)
        ?.push(
          review
            ? "Check mutual dependency on " + path + " from " + provider.title
            : "Imports " + path + ". " + expect(consumer, provider, "this file"),
        );
    }
  }
  const integration = new Map<string, Note[]>();
  /** A fix makes the note a clash. Both owners get the same evidence and advice, even when one has finished. */
  function note(o: Order, message: string, other: Order, fix = "") {
    const clash = !!fix;
    const text = clash ? withFix(message, fix) : message;
    const notes = integration.get(o.id) ?? [];
    if (!notes.some((n) => n.text === text)) {
      const entry = { text, owner: other.owner, clash };
      // Clashes come first, so the limit never hides one behind planning notes.
      if (clash) notes.splice(notes.filter((n) => n.clash).length, 0, entry);
      else notes.push(entry);
    }
    integration.set(o.id, notes.slice(0, 5));
  }
  // The next integration step may have no file of its own yet.
  const integrationStep = /^(?:integrate|connect|wire|deploy|publish|release|test|record)\b/i;
  const following = new Map<string, Order[]>();
  for (const step of open.filter((o) => integrationStep.test(o.title))) {
    for (const id of prerequisites(step)) {
      const children = following.get(id) ?? [];
      children.push(step);
      following.set(id, children);
    }
  }
  const active = currentObservations(orders, now);
  for (const { order: consumer, signals: reads } of active)
    for (const { order: provider, signals: writes } of active) {
      if (provider.owner === consumer.owner || (provider.done && consumer.done)) continue;
      for (const hint of reactHints(reads.react, writes.react)) {
        note(consumer, hint + " Check the props against " + provider.title + ".", provider, reactFix);
        note(provider, hint + " Check the caller in " + consumer.title + ".", consumer, reactFix);
      }
      for (const pair of sharedEndpoints(reads, writes)) {
        const hint = routeHint(pair);
        const fix = routeFix(pair);
        if (!provider.done) {
          for (const next of following.get(consumer.id) ?? []) {
            if (provider.id === next.id || ancestors(provider).has(next.id)) continue;
            note(
              next,
              hint + " " + consumer.title + " uses this endpoint. " + expect(next, provider, "its endpoint"),
              provider,
            );
          }
        }
        if (provider.done || consumer.done) {
          if (fix) {
            const finished = provider.done ? provider : consumer;
            const text = hint + " " + finished.title + " is already finished.";
            note(consumer, text, provider, fix);
            note(provider, text, consumer, fix);
          }
          continue;
        }
        const final = integrationStep.test(consumer.title);
        const mutual = ancestors(provider).has(consumer.id);
        const action = mutual
          ? "Review the existing prerequisite together."
          : final
            ? expect(consumer, provider, "its endpoint")
            : "Build with sample data while " + provider.title + " is in progress.";
        note(consumer, hint + " " + action, provider, fix);
        note(provider, hint + " Coordinate with " + consumer.title + ".", consumer, fix);
      }
      for (const read of reads.db)
        for (const write of writes.db) {
          const found = databaseNote(read, write, reads, provider.done);
          if (!found) continue;
          const { hint, fix } = found;
          note(
            consumer,
            hint +
              (provider.done
                ? ". Already changed in " + provider.title + "."
                : ". Verify against " + provider.title + " before integration."),
            provider,
            fix,
          );
          note(
            provider,
            hint +
              (provider.done
                ? ". Affects " + consumer.title + "."
                : ". Check " + consumer.title + " before migration."),
            consumer,
            fix,
          );
        }
      const everyone = active.map((a) => a.signals);
      for (const { hint, fix } of missingColumns(reads, writes, everyone)) {
        note(consumer, hint + ". Agree on the column with " + provider.title + ".", provider, fix);
        note(provider, hint + ". Agree on the column with " + consumer.title + ".", consumer, fix);
      }
      for (const text of duplicates(reads, writes))
        note(consumer, text + ". Keep one with " + provider.title + ".", provider, duplicateFix);
    }
  const children = new Map<string, Order[]>();
  for (const o of open)
    for (const id of parents.get(o.id) ?? []) {
      const list = children.get(id) ?? [];
      list.push(o);
      children.set(id, list);
    }
  const lengths = new Map<string, number>();
  function duration(o: Order): number {
    const saved = lengths.get(o.id);
    if (saved !== undefined) return saved;
    lengths.set(o.id, 0);
    const next = [...(children.get(o.id) ?? []), ...(likely.get(o.id) ?? [])];
    const value = (o.minutes ?? 0) + Math.max(0, ...next.map(duration));
    lengths.set(o.id, value);
    return value;
  }
  const missing = open.filter((o) => !o.minutes).length;
  const minutes = Math.max(0, ...open.map(duration));
  const pending = (o: Order) => [...(parents.get(o.id) ?? [])].filter((id) => !byId.get(id)?.done);
  return {
    integration,
    cycle,
    parents,
    ancestors,
    reservations,
    warnings,
    children,
    pending,
    minutes,
    missing,
    duration,
  };
}
