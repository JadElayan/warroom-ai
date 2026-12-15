import { useEffect, useState, useCallback, useRef } from "react";
import { Orbit } from "./orbit.tsx";
import { Copy, Form, Modal, api, Details } from "./ui.tsx";
import { subscribe } from "../../../rooms/realtime.ts";
import { advise, plan } from "../../../rooms/coordinator.ts";
import { kinds, type Board, type Session, type Order } from "../../../rooms/types.ts";
import type { RoomEvent } from "../../../src/room.ts";
function describe(e: RoomEvent) {
  if (e.type === "activity") return e.text || e.files?.join(", ") || e.kind;
  if ("text" in e) return e.text;
  if (e.type === "owner") return e.area + " → " + e.person;
  if (e.type === "conflict") return e.reason;
  if (e.type === "progress") return e.order_id + " · " + e.status;
  if (e.type === "resolution") return e.conflict_id + " · " + e.choice;
  if (e.type === "unblock") return e.blocker_id;
  return e.type;
}
function Link({ url, label }: { url?: string; label: string }) {
  return url ? (
    <a target="_blank" rel="noreferrer" className="accent" href={url}>
      {label} ↗
    </a>
  ) : null;
}
export function Workspace({ session, update }: { session: Session; update: (title?: string) => void }) {
  const [room, set] = useState<Board>(),
    [error, fail] = useState(""),
    [modal, open] = useState(""),
    [tab, select] = useState("Workflow"),
    [pair, link] = useState(""),
    [target, send] = useState(""),
    [prompt, ask] = useState(""),
    [history, log] = useState<string[]>([]);
  const path = "/" + session.room,
    me = session.member,
    token = session.token;
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++version.current;
    try {
      const next = await api<Board>(path, undefined, token);
      if (sequence === version.current) {
        set(next);
        fail("");
      }
    } catch (e) {
      if (sequence === version.current) fail((e as Error).message);
    }
  }, [path, token]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => {
      clearInterval(timer);
    };
  }, [refresh]);
  const { url, key, topic } = room?.realtime ?? {};
  useEffect(() => {
    if (url && key && topic) return subscribe({ url, key, topic }, () => void refresh());
  }, [url, key, topic, refresh]);
  if (!room)
    return (
      <div className="panel stack">
        <p>{error || "Connecting…"}</p>
        {error && (
          <button
            onClick={() => {
              update();
            }}
          >
            Forget on this device
          </button>
        )}
        <a href="#projects">← Projects</a>
      </div>
    );
  const host = room.members[0]?.id ?? "";
  const owner = host === me;
  const name = (id?: string | null) => room.members.find((m) => m.id === id)?.name;
  const { state, split } = plan(room);
  const finish = room.orders.find((o) => o.id === modal);
  const close = () => {
    open("");
    link("");
    send("");
    ask("");
  };
  const act = async (body: object) => {
    await api(path + "/act", body, token);
    await refresh();
    close();
  };
  const message = (to: string, text = "") => {
    send(to);
    ask(text);
    open("Send message");
  };
  const logItems = [
    ...room.events.map((e) => ({ ...e, kind: "Update", by: name(e.member) })),
    ...(room.feed ?? [])
      .filter((e) => e.type !== "check")
      .map((e) => ({
        by: e.author,
        kind: e.type === "activity" ? e.kind : e.type,
        message: describe(e),
        at: e.ts,
        artifact: "",
      })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const card = (o: Order) => {
    const prev = room.orders.find((p) => p.id === o.after),
      blocked = prev && !prev.done;
    return (
      <article className="step panel stack" key={o.id}>
        <div className="row justify-between">
          <small className={blocked ? "text-ember" : ""}>
            {o.done ? "Complete" : blocked ? "Waiting" : o.preview?.state || (o.owner ? "In progress" : "Ready")}
          </small>
          <small>{name(o.owner) || o.assignee || "Unassigned"}</small>
        </div>
        <div>
          <h3>{o.title}</h3>
          <p className="mt-1">{o.acceptance}</p>
        </div>
        {prev && (
          <div className="rounded-lg bg-black/40 p-3">
            {blocked
              ? "Waiting on " + prev.title
              : prev.title + " is ready" + (/record/i.test(o.title) ? " to record" : "")}{" "}
            <Link url={prev.artifact} label="Open handoff" />
          </div>
        )}
        <div className="row">
          <Link url={o.preview?.pr} label="Pull request" />
          <Link url={o.artifact} label="Open result" />
          {!o.owner && <Form label="Claim order" submit={() => act({ action: "claim", id: o.id })} />}
          {o.owner === me && !o.done && !blocked && (
            <button
              onClick={() => {
                open(o.id);
              }}
            >
              Hand off ↗
            </button>
          )}
          {o.owner && o.owner !== me && (
            <button
              onClick={() => {
                message(o.owner ?? "", "Can you review " + o.title + "?");
              }}
            >
              Ask owner
            </button>
          )}
        </div>
      </article>
    );
  };
  return (
    <>
      <div className="row justify-between">
        <div>
          <a className="kicker" href="#projects">
            ← Projects
          </a>
          <h1 className="mt-2">{room.name}</h1>
          <p className="max-w-xl mt-2">
            {room.goal} {room.deadline && " · " + room.deadline}
          </p>
        </div>
        <div className="row">
          {owner && (
            <button
              onClick={() => {
                open("Project settings");
              }}
            >
              Edit project
            </button>
          )}
          <button
            onClick={() => {
              open("Connect agent");
            }}
          >
            Connect agent
          </button>
          <button
            className="primary"
            onClick={() => {
              open("Invite people");
            }}
          >
            ＋ Invite
          </button>
        </div>
      </div>
      {error && (
        <p className="text-ember" role="alert">
          Sync paused · {error}
        </p>
      )}
      <div className="row mt-7 border-b border-edge pb-3">
        {["Workflow", "Coordinator", "Team", "Decisions", "Activity", "Resources"].map((n) => (
          <button
            className={tab === n ? "bg-[#303030]" : "bg-transparent border-transparent text-muted"}
            key={n}
            onClick={() => {
              select(n);
            }}
          >
            {n}
            {n === "Team" ? " · " + String(room.members.length) : ""}
          </button>
        ))}
        <button
          className="ml-auto"
          onClick={() => {
            open("New order");
          }}
        >
          ＋ Order
        </button>
      </div>
      {tab === "Workflow" ? (
        <>
          <Orbit members={room.members} />
          <div className="stream stack relative max-w-[990px] mx-auto pt-6 pb-12">
            {state.openConflicts.map((c) => (
              <article key={c.id} className="step panel">
                <span className="text-ember">Conflict</span>
                <p>{c.reason}</p>
                <button
                  onClick={() => {
                    select("Coordinator");
                  }}
                >
                  Review
                </button>
              </article>
            ))}
            {state.openBlockers.map((b) => (
              <article key={b.id} className="step panel">
                <span className="text-ember">{b.author} is blocked</span>
                <p>{b.text}</p>
              </article>
            ))}
            {room.orders.map(card)}
            {!room.orders.length && (
              <article className="step panel stack">
                <h3>What needs to happen first?</h3>
                <p>Give the team a task and a way to tell when it’s done.</p>
                <button
                  onClick={() => {
                    open("New order");
                  }}
                >
                  Add first order
                </button>
              </article>
            )}
            {logItems.slice(-8).map((e, i) => (
              <article className="step panel" key={i}>
                <small>
                  {e.by} · {e.kind} · {new Date(e.at).toLocaleTimeString()}
                </small>
                <p className="mt-2">{e.message}</p>
                <Link url={e.artifact} label="Open preview" />
              </article>
            ))}
          </div>
        </>
      ) : (
        <div className="max-w-3xl mx-auto stack pt-8">
          {tab === "Team" && (
            <>
              {room.members.map((m) => (
                <article className="panel stack" key={m.id}>
                  <div className="row">
                    <h3>
                      {m.name}
                      {m.id === me ? " · You" : ""}
                    </h3>
                    <small>{m.id}</small>
                  </div>
                  <p>
                    {m.agent || "No agent paired"} {m.checkout}{" "}
                    {m.synced && " · Last sync " + new Date(m.synced).toLocaleString()}
                  </p>
                  {m.id !== me && (
                    <div className="row">
                      <button
                        onClick={() => {
                          message(m.id);
                        }}
                      >
                        Message
                      </button>
                      <Form label="Test handoff" submit={() => act({ action: "probe", to: m.id })} />
                    </div>
                  )}
                  {room.probes
                    ?.filter((p) => p.from === me && p.to === m.id)
                    .map((p) => (
                      <small key={p.id}>
                        {p.received
                          ? "Agent received · " + new Date(p.received).toLocaleTimeString()
                          : "Awaiting agent receipt"}
                      </small>
                    ))}
                </article>
              ))}
              <h2>Agent messages</h2>
              {room.messages
                ?.slice()
                .reverse()
                .map((m) => (
                  <article className="panel" key={m.id}>
                    <small>
                      {name(m.from)} → {name(m.to)} · {m.kind}
                    </small>
                    <p>{m.text}</p>
                  </article>
                ))}
            </>
          )}
          {tab === "Resources" && (
            <>
              <Link url={room.repo} label="Repository" />
              {Object.entries(room.resources ?? {}).map(([kind, url]) => (
                <Link key={kind} url={url} label={kind} />
              ))}
              <div className="panel stack">
                <h2>Shared links</h2>
                <p>
                  For environment secrets, link to the access-controlled vault page. Never paste values or access links.
                </p>
                <Form label="Save link" submit={(data) => act({ ...data, action: "resource" })}>
                  <label>
                    Resource
                    <select name="kind">
                      {["PRD", "Environment", "Deployment", "Slides", "Demo", "Pitch"].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    URL
                    <input name="url" required type="url" placeholder="https://…" />
                  </label>
                </Form>
              </div>
            </>
          )}
          {tab === "Decisions" && (
            <>
              <h2>Ownership</h2>
              {[...state.owners.values()].map((o) => (
                <p key={o.id}>
                  {o.area} · {o.person}
                </p>
              ))}
              <h2>Current decisions</h2>
              {!state.active.length && <p>Decisions your agents record will appear here.</p>}
              {state.active.map((d) => (
                <article key={d.id} className="panel">
                  <small>
                    {d.author} · {d.agent} · {d.area} · {d.id}
                  </small>
                  <p>{d.text}</p>
                </article>
              ))}
            </>
          )}
          {tab === "Activity" && (
            <>
              <Form label="Post update" submit={(data) => act({ ...data, action: "note" })}>
                <label>
                  Milestone
                  <input required name="message" maxLength={600} />
                </label>
              </Form>
              {logItems.reverse().map((e, i) => (
                <article className="panel" key={i}>
                  <small>
                    {e.by} · {e.kind} · {new Date(e.at).toLocaleString()}
                  </small>
                  <p>{e.message}</p>
                  <Link url={e.artifact} label="Open result" />
                </article>
              ))}
            </>
          )}
          {tab === "Coordinator" && (
            <>
              <h2>Coordinator</h2>
              <p>Rule-based suggestions from this room. No model calls. Review a suggestion before sending it.</p>
              {history.map((h, i) => (
                <article key={i} className={"panel whitespace-pre-line " + (i % 2 ? "" : "ml-12")}>
                  {h}
                </article>
              ))}
              <Form
                label="Ask coordinator"
                submit={({ question = "" }) => {
                  log([...history, question, advise(room, question)]);
                }}
              >
                <label>
                  Question
                  <input required name="question" placeholder="What’s blocked? How should we split the work?" />
                </label>
              </Form>
              <details className="panel">
                <summary className="cursor-pointer">Ask the host’s agent</summary>
                <p className="my-3">
                  Optional. Visible to everyone. The host must start a trusted coordinator. A reply uses their agent
                  allowance.
                </p>
                <Form
                  label="Send for review"
                  submit={({ question }) => act({ action: "message", kind: "coordinate", message: question, to: host })}
                >
                  <label>
                    Question for the host
                    <input name="question" required maxLength={600} />
                  </label>
                </Form>
              </details>
              {room.messages
                ?.filter((m) => m.kind === "coordinate")
                .slice(-8)
                .reverse()
                .map((m) => {
                  const reply = room.messages?.find((r) => r.parent === m.id && r.kind === "reply");
                  return (
                    <article key={m.id} className="panel stack">
                      <small>{name(m.from)} · Host review</small>
                      {m.text}
                      <p>{reply?.text ?? "No reply yet. The host can also answer in person."}</p>
                    </article>
                  );
                })}
              {split.map(({ order, owner, count }) => (
                <div key={order.id} className="panel row justify-between">
                  <div>
                    <h3>{order.title}</h3>
                    <p>
                      {owner.name} · Unlocks {count} {count === 1 ? "order" : "orders"}
                    </p>
                  </div>
                  {owner.id !== me ? (
                    <button
                      onClick={() => {
                        message(owner.id, "Could you take " + order.title + "? Done when " + order.acceptance);
                      }}
                    >
                      Propose assignment
                    </button>
                  ) : !order.owner ? (
                    <Form label="Claim" submit={() => act({ action: "claim", id: order.id })} />
                  ) : null}
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {modal && (
        <Modal title={finish ? "Hand off · " + finish.title : modal} close={close}>
          {modal === "Invite people" && (
            <div className="stack">
              <p>Share the code or link with trusted teammates. Anyone who joins can read room activity.</p>
              {room.invite?.length === 6 && (
                <p>Anyone with this short code can also view the team feed without joining.</p>
              )}
              <Copy value={room.invite ?? ""} />
              <Copy value={location.origin + "/#join=" + (room.invite ?? "")} />
            </div>
          )}
          {modal === "Connect agent" && (
            <div className="stack">
              <p>
                Use the War Room skill in your checkout. A pairing link signs the agent into your seat once and expires
                in five minutes.
              </p>
              {pair ? (
                <Copy value={"Pair my checkout using room_connect with this private link " + pair} />
              ) : (
                <Form
                  label="Generate pairing link"
                  submit={async () => {
                    const { code } = await api<{ code: string }>(path + "/link", {}, token);
                    link(location.origin + "/#room=" + room.id + "&pair=" + code);
                  }}
                />
              )}
              <small>After pairing, ask the agent for a room brief. Check the Team tab for the receipt.</small>
            </div>
          )}
          {modal === "Project settings" && (
            <div className="stack">
              <Form
                label="Save changes"
                submit={async (data) => {
                  await api(path + "/edit", data, token);
                  update(data.name);
                  await refresh();
                  close();
                }}
              >
                <Details room={room} />
              </Form>
              <button
                className="text-ember"
                onClick={() => {
                  open("Delete project");
                }}
              >
                Delete project
              </button>
            </div>
          )}
          {modal === "Delete project" && (
            <Form
              label="Permanently delete"
              submit={async (data) => {
                await api(path + "/delete", data, token);
                update();
              }}
            >
              <label>
                Type {room.name} to delete the room for everyone
                <input name="confirmName" required />
              </label>
            </Form>
          )}
          {modal === "New order" && (
            <Form label="Add order" submit={(data) => act({ ...data, action: "add" })}>
              <label>
                Order
                <input name="title" required maxLength={240} />
              </label>
              <label>
                Done when
                <textarea name="acceptance" required maxLength={240} />
              </label>
              <label>
                Starts after
                <select name="after">
                  <option value="">No prerequisite</option>
                  {room.orders.map((o) => (
                    <option value={o.id} key={o.id}>
                      {o.title}
                    </option>
                  ))}
                </select>
              </label>
            </Form>
          )}
          {finish && (
            <Form label="Confirm and share" submit={(data) => act({ ...data, action: "finish", id: finish.id })}>
              <p>{finish.acceptance}</p>
              <label>
                How did you verify this?
                <textarea required name="message" />
              </label>
              <label>
                Public GitHub PR · wait for preview
                <input name="pr" type="url" />
              </label>
              <label>
                Or share a result link
                <input name="artifact" type="url" />
              </label>
            </Form>
          )}
          {modal === "Send message" && (
            <Form
              label={"Send to " + (name(target) ?? "teammate")}
              submit={(data) => act({ ...data, action: "message", to: target })}
            >
              <p>Visible in the room. May wake a trusted agent.</p>
              <label>
                Type
                <select name="kind">
                  {kinds
                    .filter((k) => k !== "reply" && k !== "coordinate")
                    .map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                </select>
              </label>
              <label>
                Message
                <textarea name="message" defaultValue={prompt} required maxLength={600} />
              </label>
            </Form>
          )}
        </Modal>
      )}
    </>
  );
}
