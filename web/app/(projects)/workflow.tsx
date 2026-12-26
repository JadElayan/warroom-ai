import { recentTurns } from "../../../rooms/activity.ts";
import { schedule } from "../../../rooms/schedule.ts";
import { RoomMemory, Satellites } from "./memory.tsx";
import { activeSubagents } from "../../../rooms/subagents.ts";
import { Fragment, useRef, useLayoutEffect, useState, type ReactNode } from "react";
import type { Board, Order } from "../../../rooms/types.ts";
import { presence, workflow, turnNotice } from "../../../rooms/workflow.ts";
import { Modal, Form } from "./ui.tsx";

export function teamStatus(room: Board, now: number, steps = workflow(room, now)) {
  return room.members.map((m) => {
    const p = presence(room, m, now);
    const hold = steps.find((i) => i.order.owner === m.id && i.status === "On hold");
    let status = p.status;
    if (hold)
      status = !p.online
        ? "On hold · " + status
        : hold.waitingOn
          ? "Waiting for " + (room.members.find((person) => person.id === hold.waitingOn?.owner)?.name ?? "Teammate")
          : "On hold · Review needed";
    return { ...m, ...p, roles: activeSubagents(room.feed ?? [], m.id, now), status, held: !!hold };
  });
}

type Props = {
  room: Board;
  me: string;
  now: number;
  details?: (order: Order, close: () => void) => ReactNode;
  team: () => void;
  actions?: {
    save: (body: object) => Promise<void>;
    open: (name: string) => void;
    message: (to: string, text?: string) => void;
    wait: (to: string, text: string) => Promise<void>;
  };
  warnings?: ReactNode;
};
export function Workflow({ room, actions, me, now, details, team, warnings }: Props) {
  const [shown, show] = useState("");
  const turns = recentTurns(room.feed ?? []);
  const steps = workflow(room, now);
  const graph = schedule(room.orders, now);
  const pending = steps.filter((s) => !s.order.done);
  const deadline = Date.parse(room.deadline);
  const critical = pending.find((i) => graph.duration(i.order) === graph.minutes);
  const positions = useRef(new Map<string, number>());
  const track = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    for (const button of track.current?.querySelectorAll<HTMLElement>("[data-order]") ?? []) {
      const id = button.dataset.order;
      if (!id) continue;
      const top = button.offsetTop + (button.offsetParent instanceof HTMLElement ? button.offsetParent.offsetTop : 0),
        old = positions.current.get(id);
      next.set(id, top);
      if (old !== undefined && old !== top && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        button.animate([{ transform: "translateY(" + String(old - top) + "px)" }, { transform: "translateY(0)" }], {
          duration: 380,
          easing: "ease-out",
        });
    }
    positions.current = next;
  }, [room]);
  const selected = steps.find((w) => w.order.id === shown);
  const name = (id?: string | null) => room.members.find((m) => m.id === id)?.name ?? "Teammate";
  const mine = steps.find((i) => i.order.owner === me && i.status === "On hold");
  const members = teamStatus(room, now, steps);
  const label = (id: string | null) => {
    const m = members.find((x) => x.id === id);
    return m ? [m.id === me ? "You" : m.name, m.agent].filter(Boolean).join(" · ") : "Unassigned";
  };
  const size = members.length;
  const groups = new Map<number, typeof steps>();
  for (const step of steps) groups.set(step.step, [...(groups.get(step.step) ?? []), step]);

  function alertFor(item: (typeof steps)[number]) {
    const { order, waitingOn, file } = item;
    if (order.owner !== me) return null;
    const notice = turnNotice(item, room.members);
    if (!notice || item.status === "Up next") return null;
    const to = waitingOn?.owner;
    if (!to || !file)
      return (
        <article
          key={order.id}
          role="status"
          id={"alert-" + order.id}
          tabIndex={-1}
          className={"notice" + (item.status === "On hold" ? " conflict" : "")}
        >
          <h3>{notice}</h3>
          <p>{order.title}</p>
        </article>
      );
    const alternative = steps.find(
      (i) => i.order !== order && (i.status === "Ready" || (i.status === "Working now" && i.order.owner === me)),
    );
    const previous = steps.find((i) => i.order === waitingOn);
    const next = steps.find((i) => graph.parents.get(i.order.id)?.has(order.id) && !i.order.done);
    const person = name(to);
    const confirmation = (
      "I’ll wait for your handoff on " +
      waitingOn.title +
      " before committing " +
      order.title
    ).slice(0, 600);
    const waiting = room.messages?.some(
      (m) => m.from === me && m.to === to && m.kind === "dependency" && m.text === confirmation,
    );
    return (
      <article
        key={order.id}
        id={"alert-" + order.id}
        tabIndex={-1}
        className="notice conflict"
        aria-label="Commit conflict"
      >
        <h2 role="alert">
          <span>{item.predictive ? "Hold before editing." : "Hold your commit."}</span> {person} has overlapping work.
        </h2>
        <p>
          Shared path <code>{file}</code>. Review {person}’s changes before committing yours.
        </p>
        {alternative && (
          <p>
            Available now ·{" "}
            <button
              onClick={() => {
                show(alternative.order.id);
              }}
            >
              {alternative.order.title} ↗
            </button>
          </p>
        )}
        <ol className="sequence">
          {previous && (
            <li>
              <strong>
                {previous.step}. {person} finishes
              </strong>
              {previous.order.title}
            </li>
          )}
          <li>
            <strong>
              {item.step}. {item.predictive ? "You start" : "You commit"}
            </strong>
            {order.title}
          </li>
          {next && (
            <li>
              <strong>
                {next.step}. {next.order.owner ? name(next.order.owner) : "Next order"} starts
              </strong>
              {next.order.title}
            </li>
          )}
        </ol>
        {actions && (
          <div className="row">
            {waiting ? (
              <span role="status">Waiting for {person} · Message sent</span>
            ) : (
              <Form label={"Wait for " + person} submit={() => actions.wait(to, confirmation)} />
            )}
            <button
              onClick={() => {
                actions.message(to);
              }}
            >
              Message {person}
            </button>
            <button
              onClick={() => {
                actions.message(
                  to,
                  ("Can I go first on " + file + "? I’ll let you know when my changes are ready.").slice(0, 600),
                );
              }}
            >
              Ask to go first
            </button>
          </div>
        )}
        {actions && !waiting && <small>Waiting sends {person} a room message. Your assignments stay the same.</small>}
      </article>
    );
  }
  return (
    <div className="flow">
      {mine && actions && (
        <button
          className="jump-hold"
          onClick={() => {
            const el = document.getElementById("alert-" + mine.order.id);
            el?.focus({ preventScroll: true });
            el?.scrollIntoView({ block: "center" });
          }}
        >
          On hold · View step {mine.step} ↓
        </button>
      )}
      <div className="sky orbit-field">
        <RoomMemory room={room} me={me} save={actions?.save} />
        <div
          className={"network" + (size > 7 ? " dense" : "")}
          style={{ "--count": size } as React.CSSProperties}
          aria-label="Team connections"
        >
          <svg viewBox="-300 -300 600 600" aria-hidden="true">
            <circle r="244" fill="none" stroke="#414550" strokeWidth="1.25" />
            <circle r="258" fill="none" stroke="#393b43" strokeDasharray="1 6" strokeWidth="1.5" />
            <circle r="118" fill="none" stroke="#262626" strokeWidth="1.4" />
            {steps.flatMap((item) => {
              if (item.order.done || !item.order.owner) return [];
              const point = (owner: string | null) => {
                const index = members.findIndex((m) => m.id === owner);
                const a = ((index + (size % 2 ? 0 : 0.5)) * 2 * Math.PI) / size;
                return [String(244 * Math.sin(a)), String(-244 * Math.cos(a))].join(" ");
              };
              return graph.pending(item.order).flatMap((id) => {
                const parent = room.orders.find((p) => p.id === id);
                if (!parent?.owner || parent.owner === item.order.owner) return [];
                return [
                  <path
                    key={item.order.id + ":" + id}
                    d={"M" + point(parent.owner) + " Q0 0 " + point(item.order.owner)}
                    stroke={item.predictive ? "#ff4d4d" : "#aaa"}
                    strokeDasharray={item.predictive ? undefined : "5 6"}
                    fill="none"
                  >
                    <title>
                      {item.order.title} waits for {parent.title}
                    </title>
                  </path>,
                ];
              });
            })}
            <path d="M0 54V300" stroke="#70747e" strokeWidth="1.4" />
            {members.map((m, i) => {
              const a = ((i + (size % 2 ? 0 : 0.5)) * 2 * Math.PI) / size;
              const path = "M" + String(244 * Math.sin(a)) + " " + String(-244 * Math.cos(a)) + " L0 0";
              return (
                <g key={m.id}>
                  <path
                    d={path}
                    stroke={m.held ? "#ff4d4d" : m.online ? "#888" : "#555"}
                    strokeDasharray={m.online ? undefined : "4 7"}
                    strokeWidth="1.35"
                  />
                  {m.online && (
                    <circle className="moving" r="2.5" fill={m.held ? "#ff4d4d" : "white"}>
                      <animateMotion path={path} dur="4s" begin={String(-i * 0.7) + "s"} repeatCount="indefinite" />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>
          <div className="orbit-core" aria-hidden="true">
            <img src="/mark.svg" alt="" />
          </div>
          {members.map((m, i) => {
            const a = ((i + (size % 2 ? 0 : 0.5)) * 2 * Math.PI) / size;
            return (
              <button
                key={m.id}
                onClick={team}
                title={[label(m.id), m.status, ...m.roles].join(" · ")}
                className={
                  "seat" +
                  (m.held ? " held" : "") +
                  (!m.online ? " offline" : "") +
                  (a === 0 ? " north" : Math.sin(a) < 0 ? " west" : " east") +
                  (Math.sin(a) < -0.83 ? " edge-west" : Math.sin(a) > 0.83 ? " edge-east" : "")
                }
                style={{ left: String(50 + 40.67 * Math.sin(a)) + "%", top: String(50 - 40.67 * Math.cos(a)) + "%" }}
              >
                <Satellites roles={m.roles} />
                <b>{label(m.id).charAt(0).toUpperCase()}</b>
                <span>
                  <strong>{label(m.id)}</strong>
                  <span>
                    {m.online && <span className="sr-only">Connected · </span>}
                    {m.status}
                    {m.roles.length > 0 && <span className="sr-only"> · Active subagents: {m.roles.join(", ")}</span>}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="track" ref={track}>
        {!!steps.length && (
          <details className="notice step-summary">
            <summary>
              {steps.length - pending.length} of {steps.length} complete ·{" "}
              {pending.filter((i) => i.status === "On hold").length} held{" "}
              {pending.length > 0 &&
                (graph.missing
                  ? " · " + String(graph.missing) + " without estimates"
                  : " · At least " + String(graph.minutes) + " min remaining") +
                  (graph.minutes && deadline < now + graph.minutes * 60000 ? " · Deadline at risk" : "")}
            </summary>
            {critical && !graph.missing && (
              <p>Longest chain starts with {critical.order.title}. Assumes independent work runs in parallel.</p>
            )}
            {members.map((m) => (
              <p key={m.id}>
                {m.name} · {steps.filter((i) => i.order.owner === m.id && i.order.done).length} completed ·{" "}
                {pending.filter((i) => i.order.owner === m.id).length} open
              </p>
            ))}
            {pending.map((i) => (
              <p key={i.order.id}>
                {i.order.title} · {i.reason} {graph.warnings.get(i.order.id)?.join(" · ")}
              </p>
            ))}
            {room.events
              .slice(-5)
              .reverse()
              .map((e, i) => (
                <small key={i} className="block">
                  {name(e.member)} · {e.message}
                </small>
              ))}
          </details>
        )}
        {warnings}
        {turns.map((t, i) => (
          <div key={t.id} className="stage">
            <article className={"bubble " + (i % 2 ? "right" : "left")}>
              <b>{t.author.charAt(0).toUpperCase()}</b>
              <span className="bubble-body">
                <span className="who">
                  <strong>{[t.author, t.agent].filter(Boolean).join(" · ")}</strong>
                  <small>
                    {t.ended ? "Turn ended" : "Activity"} · {new Date(t.ts).toLocaleTimeString()}
                  </small>
                </span>
                {t.prompt && <strong className="request">{t.prompt}</strong>}
                {t.update && <span>{t.update}</span>}
                {!!t.files.length && <code>{t.files.join(", ")}</code>}
              </span>
            </article>
          </div>
        ))}
        {actions && !turns.length && !steps.length && (
          <div className="notice">
            <h3>What needs to happen first?</h3>
            <p>Add an order or connect your agent to share progress.</p>
            <button
              onClick={() => {
                actions.open("New order");
              }}
            >
              Add first order
            </button>
          </div>
        )}
        {[...groups].map(([number, items]) => (
          <Fragment key={items[0]?.order.id}>
            {items.map(alertFor)}
            <div
              className={
                "stage" +
                (items.some((w) => w.status === "On hold") ? " held" : "") +
                (items.every((w) => w.order.done) ? " finished" : "") +
                (items.some((w) => w.status === "Working now") ? " current" : "")
              }
            >
              <span className="number">{number}</span>
              {items.map(({ order: o, status, reason }, i) => (
                <button
                  key={o.id}
                  data-order={o.id}
                  onClick={() => {
                    show(o.id);
                  }}
                  className={
                    "bubble " +
                    (status === "On hold" ? "held " : "") +
                    (items.length === 1 ? (number % 2 ? "left" : "right") : i % 2 ? "right" : "left") +
                    (status === "Working now" ? " active" : "") +
                    (status === "Up next" ? " pending" : "")
                  }
                >
                  <b>{label(o.owner).charAt(0).toUpperCase()}</b>
                  <span className="bubble-body">
                    <span className="who">
                      <strong>{o.owner ? label(o.owner) : o.assignee || "Unassigned"}</strong>
                      <span>
                        {status}
                        {o.finishedAt &&
                          " · " + new Date(o.finishedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </span>
                    <strong className="request">“{o.automatic ? o.title : o.work?.prompts.at(-1) || o.title}”</strong>
                    {o.summary || o.work?.changed || o.work?.commits.length || o.acceptance !== o.title ? (
                      <span>
                        {o.summary ||
                          o.work?.changed ||
                          (o.work?.commits.length
                            ? "Committed changes to " + String(o.work.files.length) + " files."
                            : o.acceptance)}
                      </span>
                    ) : null}
                    {o.work?.files.length ? (
                      <code>
                        {o.work.files.slice(0, 3).join(" · ")}
                        {o.work.files.length > 3 ? " …" : ""}
                      </code>
                    ) : null}
                    {!o.done && (
                      <small>
                        {reason} {o.minutes ? String(o.minutes) + " min · " : ""}Why this order? ↗
                      </small>
                    )}
                    {o.artifact && <code>View handoff ↗</code>}
                  </span>
                </button>
              ))}
            </div>
          </Fragment>
        ))}
      </div>
      <div className="destination">
        <strong>{room.deadline ? "Demo" : "Goal"}</strong>
        {room.deadline || room.goal || "Not set yet"}
      </div>
      {selected && (
        <Modal
          title="Work details"
          close={() => {
            show("");
          }}
        >
          <div className="stack wrap-anywhere">
            <h3>Why this order?</h3>
            <p>{selected.reason}</p>
            {graph.warnings.get(selected.order.id)?.map((w) => (
              <p key={w}>{w}</p>
            ))}
            {graph.integration.get(selected.order.id)?.map(({ text: note }) => (
              <p key={note}>{note}</p>
            ))}
            {selected.order.intent && (
              <p>
                {selected.order.intent.topics.join(" · ")}{" "}
                {selected.order.intent.files.length > 0 &&
                  (selected.order.done || selected.order.intent.until <= now
                    ? "Reservation ended"
                    : "Reserved until " + new Date(selected.order.intent.until).toLocaleTimeString())}{" "}
                {selected.order.intent.files.join(", ")}
              </p>
            )}
            <p>
              Unlocks{" "}
              {graph.children
                .get(selected.order.id)
                ?.map((p) => p.title)
                .join(", ") || "no further scheduled work"}
            </p>
            {selected.order.work && (
              <>
                <h3>Shared prompts</h3>
                {selected.order.work.prompts.length ? (
                  selected.order.work.prompts.map((p, i) => <p key={i}>{p}</p>)
                ) : (
                  <p>No prompts shared.</p>
                )}
                <h3>Commits</h3>
                {selected.order.work.commits.length ? (
                  selected.order.work.commits.map((c) => <code key={c}>{c}</code>)
                ) : (
                  <p>No commits reported.</p>
                )}
                {selected.order.work.files.map((f) => (
                  <code key={f}>{f}</code>
                ))}
              </>
            )}
            {details?.(selected.order, () => {
              show("");
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}
