import { useState } from "react";
import { roomMemory, searchMemory, type Memory } from "../../../rooms/memory.ts";
import type { Board } from "../../../rooms/types.ts";
import { Form, Modal } from "./ui.tsx";

type Props = { room: Board; me: string; expanded?: boolean; save?: (body: object) => Promise<void> };

// The outer fifths of the canvas leave the people, labels and workflow line unobstructed.
const positions = [
  [124, 211],
  [874, 364],
  [177, 345],
  [810, 217],
  [54, 308],
  [930, 199],
  [106, 466],
  [843, 498],
  [190, 537],
  [944, 440],
  [64, 148],
  [878, 110],
  [182, 85],
  [942, 560],
  [37, 420],
  [789, 76],
  [142, 404],
  [911, 291],
  [46, 548],
  [825, 418],
  [188, 152],
  [966, 99],
] as const;

function graph(nodes: Memory[], expanded: boolean) {
  // Keep a mix of sources visible even in rooms with hundreds of orders.
  const groups = new Map<string, Memory[]>();
  for (const node of nodes) {
    const group = groups.get(node.kind) ?? [];
    group.push(node);
    groups.set(node.kind, group);
  }
  const visible: Memory[] = [];
  for (let i = 0; visible.length < positions.length && i < positions.length; i++) {
    for (const group of groups.values()) {
      const n = group[i];
      if (n) visible.push(n);
    }
  }
  const available: (readonly [number, number])[] = expanded
    ? visible.map((_, i) => {
        if (i === 0) return [500, 300] as const;
        const outer = i > 8;
        const singleRing = visible.length <= 9;
        const angle =
          (2 * Math.PI * (i - (outer ? 9 : 1))) / Math.min(outer ? 13 : 8, visible.length - (outer ? 9 : 1)) +
          (outer ? 0.2 : 0);
        return [
          500 + (outer ? 408 : singleRing ? 320 : 229) * Math.sin(angle),
          300 - (outer ? 232 : singleRing ? 192 : 133) * Math.cos(angle),
        ] as const;
      })
    : positions.slice(0, visible.length);
  const placed: { node: Memory; x: number; y: number }[] = [];
  for (const node of visible) {
    const parent = placed.find((p) => p.node.kind !== "Goal" && node.links.includes(p.node.id));
    if (parent) {
      const distance = ([x, y]: readonly [number, number]) => Math.hypot(x - parent.x, y - parent.y);
      available.sort((a, b) => distance(a) - distance(b));
    }
    const point = available.shift();
    if (!point) break;
    placed.push({ node, x: point[0], y: point[1] });
  }
  return placed;
}

export function RoomMemory({ room, me, save, expanded = false }: Props) {
  const nodes = roomMemory(room);
  const points = graph(nodes, expanded);
  const [panel, setPanel] = useState<"list" | "detail" | "edit">();
  const [id, select] = useState("");
  const [limit, setLimit] = useState(40);
  const [query, search] = useState("");
  const [hover, highlight] = useState("");
  const current = nodes.find((n) => n.id === id);
  const related = nodes.find((n) => n.id === hover)?.links ?? [];
  const canReplace =
    save &&
    current?.kind === "Decision" &&
    (room.members[0]?.id === me || room.feed?.some((e) => e.id === id && e.member === me));
  function inspect(key: string) {
    select(key);
    setPanel("detail");
  }
  function close() {
    setPanel(undefined);
    highlight("");
    search("");
    setLimit(40);
    select("");
  }
  const matches = searchMemory(nodes, query);
  function row(n: Memory) {
    return (
      <button
        type="button"
        key={n.id}
        className="memory-row"
        onClick={() => {
          inspect(n.id);
        }}
      >
        <small>
          {n.kind}
          {n.author && " · " + n.author}
        </small>
        <strong>{n.title}</strong>
        <span>{n.text}</span>
      </button>
    );
  }
  return (
    <>
      {expanded && !points.length && (
        <p className="map-empty">Add a decision, goal or file to start your room’s memory.</p>
      )}
      <div className="memory-map" aria-label="Room memory graph">
        <svg viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
          {points.flatMap(({ node, x, y }, i) => {
            const links = points.slice(0, i).filter((p) => node.links.includes(p.node.id));
            return links.map((p) => (
              <line
                key={node.id + ":" + p.node.id}
                x1={x}
                y1={y}
                x2={p.x}
                y2={p.y}
                className={hover === node.id || hover === p.node.id ? "lit" : ""}
              />
            ));
          })}
          <g className="compact-nodes">
            {points.map(({ node, x, y }) => (
              <circle key={node.id} cx={x} cy={y} r="5" fill={node.kind === "Blocker" ? "#ff4d4d" : "white"} />
            ))}
          </g>
        </svg>
        {points.map(({ node, x, y }, i) => (
          <button
            type="button"
            key={node.id}
            aria-label={node.kind + " · " + node.title}
            className={
              "memory-dot" +
              (i < 2 ? " hub" : "") +
              (related.includes(node.id) ? " linked" : "") +
              (node.kind === "Blocker" ? " blocked" : "")
            }
            style={{ left: String(x / 10) + "%", top: String(y / 6) + "%" }}
            onMouseEnter={() => {
              highlight(node.id);
            }}
            onMouseLeave={() => {
              highlight("");
            }}
            onFocus={() => {
              highlight(node.id);
            }}
            onBlur={() => {
              highlight("");
            }}
            onClick={() => {
              inspect(node.id);
            }}
          >
            <span className={i < (expanded ? 9 : 2) ? "persistent" : ""}>{node.title}</span>
          </button>
        ))}
      </div>
      <button
        className="memory-open"
        onClick={() => {
          setPanel("list");
        }}
      >
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 20 20" fill="currentColor">
          <path d="M4 6L15 4 11 16 4 6" fill="none" stroke="currentColor" />
          <circle cx="4" cy="6" r="2.6" />
          <circle cx="15" cy="4" r="2.3" />
          <circle cx="11" cy="16" r="2.8" />
        </svg>
        {expanded ? "Search memory" : "Room memory"} <small>{nodes.length}</small>
      </button>
      {panel && (
        <Modal
          close={close}
          title={
            panel === "list"
              ? "Room memory"
              : panel === "edit"
                ? id
                  ? "Replace decision"
                  : "Add decision"
                : (current?.kind ?? "Memory updated")
          }
        >
          <div className="stack memory-body">
            {panel !== "list" && (
              <button
                className="self-start"
                onClick={() => {
                  setPanel("list");
                  select("");
                }}
              >
                ← All memories
              </button>
            )}
            {panel === "list" && (
              <>
                <p>Search this room’s current decisions, work, files and blockers.</p>
                <input
                  type="search"
                  aria-label="Search room memory"
                  value={query}
                  placeholder="Search a topic or file…"
                  maxLength={100}
                  onChange={(e) => {
                    setLimit(40);
                    search(e.target.value);
                  }}
                />
                {save && (
                  <button
                    className="primary"
                    onClick={() => {
                      select("");
                      setPanel("edit");
                    }}
                  >
                    ＋ Add decision
                  </button>
                )}
                <small role="status">
                  {matches.length} {matches.length === 1 ? "match" : "matches"}
                  {matches.length > limit ? " · Showing the first " + String(limit) : ""}
                </small>
                {matches.slice(0, limit).map(row)}
                {matches.length > limit && (
                  <button
                    onClick={() => {
                      setLimit(limit + 40);
                    }}
                  >
                    Show more
                  </button>
                )}
              </>
            )}
            {panel === "detail" &&
              (current ? (
                <>
                  <h3>{current.title}</h3>
                  <p>{current.text}</p>
                  {current.author && <small>Shared by {current.author}</small>}
                  {canReplace && (
                    <button
                      onClick={() => {
                        setPanel("edit");
                      }}
                    >
                      Replace decision
                    </button>
                  )}
                  {current.links.length > 0 && (
                    <>
                      <small>Connected · {current.links.length}</small>
                      {nodes.filter((n) => current.links.includes(n.id)).map(row)}
                    </>
                  )}
                </>
              ) : (
                <p>This item is no longer current.</p>
              ))}
            {panel === "edit" && save && (
              <Form
                label={id ? "Replace decision" : "Save decision"}
                submit={async (data) => {
                  await save({ action: "remember", area: data.area, text: data.text, replaces: id || undefined });
                  close();
                }}
              >
                <label>
                  Topic
                  <input required name="area" maxLength={64} placeholder="Color scheme" defaultValue={current?.title} />
                </label>
                <label>
                  What should the team remember?
                  <textarea
                    name="text"
                    required
                    maxLength={180}
                    rows={3}
                    placeholder="Use black backgrounds, white text and #ff4d4d for conflicts."
                    defaultValue={current?.text}
                  />
                </label>
                <p>
                  Shared with the whole room and its agents. Keep secrets out.{" "}
                  {id && "The previous decision stays in room history."}
                </p>
              </Form>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export function Satellites({ roles }: { roles: string[] }) {
  if (!roles.length) return null;
  return (
    <i className="satellites" aria-hidden="true">
      {roles.slice(0, 5).map((role, i) => {
        const angle = (i - (Math.min(5, roles.length) - 1) / 2) * 0.55;
        return (
          <i
            key={i}
            title={role}
            style={{ left: String(50 + 69 * Math.sin(angle)) + "%", top: String(50 - 69 * Math.cos(angle)) + "%" }}
          >
            {i === 4 && roles.length > 5 ? "+" + String(roles.length - 4) : role[0]}
          </i>
        );
      })}
    </i>
  );
}
