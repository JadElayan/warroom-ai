import type { Order } from "./types.ts";

export function prerequisites(o: Order) {
  return [...(o.after ? [o.after] : []), ...(o.additional ?? [])];
}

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
  // Explicit plans and file priority win over inferred imports. Never introduce a cycle.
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
      if (!review) parents.get(consumer.id)?.add(provider.id);
      warnings
        .get(consumer.id)
        ?.push((review ? "Check mutual dependency on " : "Imports ") + path + " from " + provider.title);
    }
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
    const value = (o.minutes ?? 0) + Math.max(0, ...(children.get(o.id) ?? []).map(duration));
    lengths.set(o.id, value);
    return value;
  }
  const missing = open.filter((o) => !o.minutes).length;
  const minutes = Math.max(0, ...open.map(duration));
  const pending = (o: Order) => [...(parents.get(o.id) ?? [])].filter((id) => !byId.get(id)?.done);
  return { cycle, parents, ancestors, reservations, warnings, children, pending, minutes, missing, duration };
}
