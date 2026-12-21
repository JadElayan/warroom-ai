import { apiName, currentObservations } from "./integration.ts";
import { schedule } from "./schedule.ts";
import { replay } from "./replay.ts";
import type { Board } from "./types.ts";

export type Memory = {
  id: string;
  kind: "Goal" | "Decision" | "Order" | "File" | "Blocker" | "API";
  title: string;
  text: string;
  author?: string;
  links: string[];
};

export function roomMemory(room: Pick<Board, "orders" | "members" | "feed" | "goal" | "files">) {
  const state = replay((room.feed ?? []).flatMap((e) => (e.type === "activity" ? [] : [e])));
  const nodes = new Map<string, Memory>();
  function add(node: Omit<Memory, "links">) {
    nodes.set(node.id, { ...node, links: [] });
  }
  function link(a: string, b: string) {
    const left = nodes.get(a),
      right = nodes.get(b);
    if (!left || !right || a === b || left.links.includes(b)) return;
    left.links.push(b);
    right.links.push(a);
  }
  if (room.goal) add({ id: "goal", kind: "Goal", title: "Project goal", text: room.goal });
  for (const file of room.files ?? []) {
    add({
      id: file.id,
      kind: "File",
      title: file.name,
      text:
        (file.image
          ? "Reference image · room_image " + file.id
          : file.readableText
            ? "Text · room_resources " + file.id
            : "Shared in Resources · " + String(file.size) + " bytes") +
        (file.description ? " · " + file.description : ""),
      author: room.members.find((m) => m.id === file.member)?.name,
    });
    link(file.id, "goal");
  }
  const areas = new Map<string, string>();
  for (const d of [...state.active].reverse()) {
    add({ id: d.id, kind: "Decision", title: d.area || "Decision", text: d.text, author: d.author });
    const topic = d.area?.toLowerCase();
    if (topic)
      for (const f of room.files ?? [])
        if ((f.name + " " + (f.description ?? "")).toLowerCase().includes(topic)) link(f.id, d.id);
    const related = topic && areas.get(topic);
    link(d.id, related || "goal");
    if (topic && !related) areas.set(topic, d.id);
  }
  for (const b of state.openBlockers) {
    add({ id: b.id, kind: "Blocker", title: b.area || "Blocker", text: b.text, author: b.author });
    link(b.id, areas.get(b.area?.toLowerCase() ?? "") ?? "goal");
  }
  for (const o of room.orders) {
    add({
      id: o.id,
      kind: "Order",
      title: o.title,
      text: o.summary || o.work?.changed || o.acceptance,
      author: room.members.find((m) => m.id === o.owner)?.name,
    });
  }
  const graph = schedule(room.orders, Date.now());
  for (const o of room.orders) {
    const parents = graph.parents.get(o.id);
    if (!parents?.size) link(o.id, "goal");
    else for (const id of parents) link(o.id, id);
    for (const tag of o.intent?.topics ?? []) link(o.id, areas.get(tag) ?? "goal");
    for (const file of new Set([...(o.work?.files ?? []), ...(o.intent?.files ?? [])])) {
      const id = "file:" + file;
      if (!nodes.has(id)) add({ id, kind: "File", title: file.split("/").pop() || file, text: file });
      link(o.id, id);
      for (const part of file.toLowerCase().split("/")) {
        const topic = areas.get(part);
        if (topic) link(id, topic);
      }
    }
  }
  for (const { order, signals } of currentObservations(room.orders, Date.now()))
    for (const ref of signals.api) {
      const id = "api:" + apiName(ref);
      const shape = (ref.role === "provider" ? "Returns " : "Reads ") + (ref.fields.join(", ") || "an unknown shape");
      const text = shape + " · " + ref.evidenceFile + " · Read from code, not tested";
      const existing = nodes.get(id);
      if (existing) existing.text += "\n" + text;
      else add({ id, kind: "API", title: apiName(ref), text });
      link(id, order.id);
      link(id, "file:" + ref.evidenceFile);
    }
  return Array.from(nodes.values());
}

export function searchMemory(nodes: Memory[], query: string) {
  const phrase = query.trim().toLowerCase();
  if (!phrase) return nodes;
  const terms = phrase.split(/\s+/);
  return nodes
    .map((node) => {
      const title = node.title.toLowerCase();
      const text = [title, node.text, node.kind, node.author].join(" ").toLowerCase();
      const score = terms.every((t) => text.includes(t))
        ? 1 + Number(text.includes(phrase)) + 2 * Number(title.includes(phrase)) + 4 * Number(title === phrase)
        : 0;
      return { node, score };
    })
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.node);
}

export function recall(room: Board, query: string | string[]) {
  const nodes = roomMemory(room);
  const queries = (typeof query === "string" ? [query] : query).filter((q) => q.trim());
  return [...new Set(queries.flatMap((q) => searchMemory(nodes, q)))].slice(0, 5).map((n) => ({
    kind: n.kind,
    title: n.title.slice(0, 90),
    text: n.text.slice(0, 240),
    author: n.author?.slice(0, 60),
  }));
}
