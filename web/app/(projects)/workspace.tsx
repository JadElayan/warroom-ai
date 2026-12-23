import { Chat, Files } from "./extras.tsx";
import { joinCommands } from "../../lib/joinCommands.ts";
import { prerequisites, schedule } from "../../../rooms/schedule.ts";
import { needsResult, workflow } from "../../../rooms/workflow.ts";
import { activeSubagents } from "../../../rooms/subagents.ts";
import { useEffect, useState, useCallback, useRef } from "react";
import { Workflow } from "./workflow.tsx";
import { DesktopLink } from "../../components/DesktopLink";
import { RoomHeader } from "./room-header.tsx";
import { RoomMemory } from "./memory.tsx";
import { Copy, Form, Modal, api, Details } from "./ui.tsx";
import { subscribe } from "../../../rooms/realtime.ts";
import { advise, plan } from "../../../rooms/coordinator.ts";
import { kinds, type Board, type Session, type Order } from "../../../rooms/types.ts";
import type { RoomEvent } from "../../../src/room.ts";
function dependencies(values: Record<string, string>) {
  const selected = Object.keys(values)
    .filter((k) => k.startsWith("requires-"))
    .map((k) => k.slice(9));
  return {
    after: selected[0] ?? "",
    additional: selected.slice(1),
    minutes: values.minutes ? Number(values.minutes) : undefined,
  };
}
function PlanFields({ orders, current }: { orders: Order[]; current?: Order }) {
  return (
    <>
      <label>
        Remaining minutes · optional
        <input type="number" min="1" max="43200" name="minutes" defaultValue={current?.minutes} />
      </label>
      <fieldset>
        <legend>Must follow · select all that apply</legend>
        <div className="max-h-44 overflow-auto">
          {orders
            .filter((p) => p.id !== current?.id)
            .map((p) => (
              <label key={p.id} className="flex gap-2 py-1">
                <input
                  style={{ width: "auto" }}
                  type="checkbox"
                  name={"requires-" + p.id}
                  defaultChecked={!!current && prerequisites(current).includes(p.id)}
                />
                {p.title}
              </label>
            ))}
        </div>
      </fieldset>
    </>
  );
}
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
export function Workspace({ session, update }: { session: Session; update: (title?: string, group?: string) => void }) {
  const [now, tick] = useState(() => Date.now());
  const [room, set] = useState<Board>(),
    [error, fail] = useState(""),
    [modal, open] = useState(""),
    [tab, select] = useState("Workflow"),
    [pair, link] = useState(""),
    [coordinate, setCoordinate] = useState(false),
    [integration, setIntegration] = useState<boolean>(),
    [images, setImages] = useState(false),
    [codexImages, setCodexImages] = useState(false),
    [draft, draftRequest] = useState(""),
    [target, send] = useState(""),
    [prompt, ask] = useState(""),
    [history, log] = useState<string[]>([]);
  const path = "/" + session.room,
    me = session.member,
    token = session.token;
  useEffect(() => {
    const key = "prompt-guide-" + session.member;
    if (sessionStorage.getItem(key)) {
      open("Connect agent");
      sessionStorage.removeItem(key);
    }
  }, [session.member]);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++version.current;
    try {
      const next = await api<Board>(path, undefined, token);
      if (sequence === version.current) {
        set(next);
        tick(Date.now());
        fail("");
      }
    } catch (e) {
      if (sequence === version.current) fail((e as Error).message);
    }
  }, [path, token]);
  useEffect(() => {
    void refresh();
    const resume = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    const timer = setInterval(resume, 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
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
  // Only agents that reported their setting count. Older plugins say nothing.
  const uncovered = room.members.some((m) => m.detects)
    ? room.members.filter((m) => m.agent && m.detects === false)
    : [];
  const roles = (id: string) => activeSubagents(room.feed ?? [], id, now).join(", ");
  const { state, split } = plan(room);
  const finish = room.orders.find((o) => o.id === modal);
  const requiresLink = finish && needsResult(room.orders, finish);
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
  const card = (o: Order, dismiss: () => void) => {
    const graph = schedule(room.orders, now),
      parents = room.orders.filter((p) => graph.parents.get(o.id)?.has(p.id)),
      step = workflow(room, now).find((i) => i.order === o),
      blocked = step?.status === "On hold" || step?.status === "Up next";
    return (
      <article className="stack" key={o.id}>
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
        {!o.done && !o.preview && (owner || o.owner === me) && (
          <Form
            label="Update order"
            submit={async (data) => {
              await act({ action: "reorder", id: o.id, ...dependencies(data) });
              dismiss();
            }}
          >
            <PlanFields orders={room.orders} current={o} />
          </Form>
        )}
        {parents.map((prev) => (
          <div key={prev.id}>
            {prev.done ? prev.title + " ready" : "Waiting on " + prev.title}{" "}
            <Link url={prev.artifact} label="Open handoff" />
          </div>
        ))}
        {o.owner === me && !o.done && !o.preview && (
          <>
            <details>
              <summary>Plan work before editing</summary>
              <Form
                label="Share plan and reserve files"
                submit={async (data) => {
                  const list = (v?: string) =>
                    v
                      ?.split(",")
                      .map((t) => t.trim())
                      .filter(Boolean) ?? [];
                  await act({
                    action: "intent",
                    id: o.id,
                    topics: list(data.topics),
                    files: list(data.files),
                    needs: list(data.needs),
                    provides: list(data.provides),
                  });
                  dismiss();
                }}
              >
                <small>
                  Comma-separated values. Share only approved paths and interface names. File reservations last 30
                  minutes.
                </small>
                {(["topics", "files", "needs", "provides"] as const).map((field, i) => (
                  <label key={field}>
                    {["Features", "Relative files", "Needs", "Provides"][i]}
                    <input name={field} defaultValue={o.intent?.[field].join(", ")} />
                  </label>
                ))}
              </Form>
            </details>
            {!!o.intent?.files.length && (
              <Form
                label="Release files"
                submit={async () => {
                  await act({ action: "release", id: o.id });
                  dismiss();
                }}
              />
            )}
            {step?.file && (
              <Form
                label="Override file hold"
                submit={async () => {
                  await act({ action: "override", id: o.id });
                  dismiss();
                }}
              />
            )}
          </>
        )}
        <div className="row">
          <Link url={o.preview?.pr} label="Pull request" />
          <Link url={o.artifact} label="Open result" />
          {o.owner === me &&
            !o.done &&
            room.orders.filter((item) => item.owner === me && !item.done).length > 1 &&
            (o.focus ? (
              <small>Receiving agent updates</small>
            ) : (
              <Form
                label="Link my agent updates here"
                submit={async () => {
                  await act({ action: "focus", id: o.id });
                  dismiss();
                }}
              />
            ))}
          {!o.owner && <Form label="Claim order" submit={() => act({ action: "claim", id: o.id })} />}
          {o.owner === me && (!o.done || (!o.artifact && needsResult(room.orders, o))) && !blocked && (
            <button
              onClick={() => {
                dismiss();
                open(o.id);
              }}
            >
              {o.done ? "Attach preview ↗" : "Hand off ↗"}
            </button>
          )}
          {o.owner && o.owner !== me && (
            <button
              onClick={() => {
                dismiss();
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
      <RoomHeader
        room={room}
        now={now}
        tab={tab === "Resources" ? "Memory" : tab === "Activity" || tab === "Coordinator" ? "Team" : tab}
        select={select}
        tabs={["Workflow", "Memory", "Team", "Chat"]}
        actions={
          <>
            {" "}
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
              Invite
            </button>
            <button
              onClick={() => {
                open("New order");
              }}
            >
              ＋ Order
            </button>
          </>
        }
      />
      {error && <p role="alert">Sync paused · {error}</p>}
      {tab === "Workflow" ? (
        <Workflow
          room={room}
          me={me}
          now={now}
          details={card}
          actions={{
            save: act,
            message,
            wait: async (to, text) => {
              await act({ action: "message", kind: "dependency", to, message: text });
            },
            open,
          }}
          team={() => {
            select("Team");
          }}
          warnings={
            <>
              {uncovered.length > 0 && (
                <article className="notice">
                  <strong>Conflicts can be missed</strong>
                  <p>
                    API and table conflicts are not checked for{" "}
                    {uncovered.map((m) => (m.id === me ? "you" : m.name)).join(", ")}. Each person turns this on for
                    their own checkout.
                  </p>
                  {uncovered.some((m) => m.id === me) && (
                    <button
                      onClick={() => {
                        open("Connect agent");
                      }}
                    >
                      Turn on for my agent
                    </button>
                  )}
                </article>
              )}
              {room.integrationNotes?.map((note) => (
                <article key={note} className="notice">
                  <strong>Integration check</strong>
                  <p>{note}</p>
                </article>
              ))}
              {state.openConflicts.map((c) => (
                <article key={c.id} className="notice">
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
                <article key={b.id} className="notice">
                  <span className="text-ember">{b.author} is blocked</span>
                  <p>{b.text}</p>
                </article>
              ))}
            </>
          }
        />
      ) : (
        <div className={"tool-view stack " + (tab === "Memory" ? "memory-view" : "")}>
          {tab !== "Chat" && (
            <nav className="subnav" aria-label="Explore">
              {(tab === "Memory" || tab === "Resources"
                ? ["Memory", "Resources"]
                : ["Team", "Coordinator", "Activity"]
              ).map((t) => (
                <button
                  key={t}
                  aria-current={tab === t ? "page" : undefined}
                  onClick={() => {
                    select(t);
                  }}
                >
                  {t === "Memory" ? "Map & notes" : t === "Team" ? "People" : t}
                </button>
              ))}
            </nav>
          )}
          {tab === "Chat" && <Chat key={me} draft={draft} room={room} session={session} refresh={refresh} />}
          {tab === "Team" && (
            <>
              {owner && (
                <div className="row">
                  <button
                    onClick={() => {
                      open("Project settings");
                    }}
                  >
                    Edit project
                  </button>
                </div>
              )}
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
                    {m.agent && m.detects !== undefined && " · Conflict detection " + (m.detects ? "on" : "off")}
                  </p>
                  {room.orders
                    .filter((o) => o.owner === m.id && o.artifact)
                    .slice(-3)
                    .reverse()
                    .map((o) => (
                      <div className="row" key={o.id}>
                        <Link url={o.artifact} label={o.title} />
                        {m.id !== me && (
                          <button
                            onClick={() => {
                              message(m.id, "Change request for " + o.title + ": ");
                            }}
                          >
                            Request change
                          </button>
                        )}
                      </div>
                    ))}
                  {roles(m.id) && <p>Active subagents · {roles(m.id)}</p>}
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
                    {m.to === me && m.kind === "review" && (
                      <button
                        onClick={() => {
                          draftRequest(m.text);
                          select("Chat");
                        }}
                      >
                        Review in private chat
                      </button>
                    )}
                  </article>
                ))}
            </>
          )}
          {tab === "Resources" && (
            <>
              <Files room={room} session={session} refresh={refresh} />
              <div className="panel stack">
                <h2>Shared links</h2>
                <div className="row">
                  <Link url={room.repo} label="Repository" />
                  {Object.entries(room.resources ?? {}).map(([kind, url]) => (
                    <Link key={kind} url={url} label={kind} />
                  ))}
                </div>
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
          {tab === "Memory" && (
            <>
              <div className="sky orbit-field atlas">
                <RoomMemory room={room} me={me} save={act} expanded />
              </div>
              <div className="panel stack">
                <small>Project goal</small>
                <h2>{room.goal || room.name}</h2>
                {room.deadline && <p>{room.deadline}</p>}
                <Link url={room.repo} label="Repository" />
                <details>
                  <summary className="cursor-pointer">＋ Add to memory</summary>
                  <Form label="Save to room" submit={(data) => act({ action: "remember", ...data })}>
                    <label>
                      Topic
                      <input name="area" placeholder="Style, About page, notes…" maxLength={64} required />
                    </label>
                    <label>
                      What should the team remember?
                      <textarea name="text" maxLength={180} required />
                    </label>
                  </Form>
                </details>
              </div>
              {state.owners.size > 0 && <h2>Ownership</h2>}
              {[...state.owners.values()].map((o) => (
                <p key={o.id}>
                  {o.area} · {o.person}
                </p>
              ))}
              <h2>Decisions & notes</h2>
              {!state.active.length && <p>Decisions your agents record will appear here.</p>}
              {state.active.map((d) => (
                <article key={d.id} className="panel">
                  <small>{[d.area || "Decision", d.author, d.agent].filter(Boolean).join(" · ")}</small>
                  <p>{d.text}</p>
                </article>
              ))}
              <Files room={room} session={session} refresh={refresh} />
              {room.orders.length > 0 && (
                <div className="panel stack">
                  <h2>Pages & work</h2>
                  {room.orders.map((o) => (
                    <div key={o.id}>
                      <strong>{o.title}</strong>
                      <p>{o.done ? "Complete" : name(o.owner) || "Planned"}</p>
                      <Link url={o.artifact} label="Open result" />
                    </div>
                  ))}
                </div>
              )}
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
              <div className="rows activity-list">
                {logItems.reverse().map((e, i) => (
                  <article key={i}>
                    <small>
                      {e.by} · {e.kind} · {new Date(e.at).toLocaleString()}
                    </small>
                    <p>{e.message}</p>
                    <Link url={e.artifact} label="Open result" />
                  </article>
                ))}
                {!logItems.length && <p>No shared activity yet.</p>}
              </div>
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
              <p>
                Ask teammates to open the link in their browser once, then choose Connect agent. Never paste this invite
                into an already joined agent. Anyone who joins can read room activity.
              </p>
              {room.invite?.length === 6 && (
                <p>Anyone with this short code can also view the team feed without joining.</p>
              )}
              <Copy value={location.origin + "/#join=" + (room.invite ?? "")} />
              <details>
                <summary>Show the standalone join code</summary>
                <p>
                  For teammates who have never joined this room. Joining again from an agent can create another seat.
                </p>
                <Copy value={room.invite ?? ""} />
              </details>
            </div>
          )}
          {modal === "Connect agent" && (
            <div className="stack">
              <DesktopLink />
              <p>
                For desktop chat, select your project folder and paste a private link below. To share work as you type,
                install the plugin too.
              </p>
              <strong>1. Install the plugin for live activity</strong>
              {(["codex", "claude"] as const).map((a) => (
                <details key={a}>
                  <summary>{a === "codex" ? "Codex · terminal" : "Claude Code · chat"}</summary>
                  {joinCommands(a, "", "").install.map((cmd) => (
                    <Copy key={cmd} value={cmd} />
                  ))}
                  <p>
                    Restart {a === "codex" ? "Codex and review War Room in /hooks" : "Claude Code"}. No editor required.
                  </p>
                </details>
              ))}
              <strong>2. Pair as {name(session.member)}</strong>
              <p>
                Paste in your agent chat. This private link expires in five minutes and replaces your previous pairing.
                Do not join again.
              </p>
              <fieldset className="stack rounded-lg border border-edge p-4">
                <legend>Catch conflicts with teammates?</legend>
                <label className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="detection"
                    className="mt-1 !w-auto shrink-0"
                    checked={integration === true}
                    onChange={() => {
                      setIntegration(true);
                    }}
                  />
                  Yes, compare our APIs and tables · recommended
                </label>
                <small>
                  Shares route, table and field names from files your agent edits, and starts a step for unclaimed
                  edits. Source and values stay on your computer.
                </small>
                <label className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="detection"
                    className="mt-1 !w-auto shrink-0"
                    checked={integration === false}
                    onChange={() => {
                      setIntegration(false);
                    }}
                  />
                  No, only warn about the same file
                </label>
              </fieldset>
              <details className="stack rounded-lg border border-edge p-4">
                <summary className="cursor-pointer">
                  {coordinate || images ? "Also sharing prompts or images" : "Also share prompts or images · off"}
                </summary>
                <small>File paths are shared by default. Choose whether to also share short prompts or images.</small>
                <label className="row">
                  <input
                    type="checkbox"
                    className="!w-auto"
                    checked={coordinate}
                    onChange={(e) => {
                      setCoordinate(e.target.checked);
                    }}
                  />
                  Share prompts, plan steps and explicit decisions
                </label>
                <small>
                  Up to 180 characters per prompt plus short plan titles. Clear requests become orders. Keep sensitive
                  information out.
                </small>
                <label className="row">
                  <input
                    type="checkbox"
                    className="!w-auto"
                    checked={images}
                    onChange={(e) => {
                      setImages(e.target.checked);
                      if (!e.target.checked) setCodexImages(false);
                    }}
                  />
                  Save future image attachments to Resources
                </label>
                <small>All teammates can download supported images up to 2 MiB, including photos.</small>
                {images && (
                  <div className="stack pl-4">
                    <label className="row">
                      <input
                        type="checkbox"
                        className="!w-auto"
                        checked={codexImages}
                        onChange={(e) => {
                          setCodexImages(e.target.checked);
                        }}
                      />
                      Also share images from local Codex sessions
                    </label>
                    <small>
                      Allow War Room to read the current turn in the local Codex session file for images you attach.
                      Uploads run after a tool call or when the turn ends. Earlier chats and generated images stay
                      private.
                    </small>
                  </div>
                )}
                <small>
                  These choices apply to this checkout until you change them with the live tool or pair again.
                </small>
              </details>
              {integration !== undefined && room.members.find((m) => m.id === me)?.agent && (
                <details>
                  <summary className="cursor-pointer text-sm">Already paired? Apply these choices</summary>
                  <Copy
                    key={String(coordinate) + String(integration) + String(images) + String(codexImages)}
                    value={[
                      "In my current checkout use the War Room live tool with expected_room",
                      session.room,
                      "and share_prompts",
                      String(coordinate),
                      "and share_steps",
                      String(coordinate),
                      "share_integration",
                      String(integration),
                      "share_attachments",
                      String(images),
                      "and share_codex_images",
                      String(codexImages),
                    ].join(" ")}
                  />
                </details>
              )}
              {pair && integration !== undefined && (
                <>
                  <strong>Desktop pairing link · keep private</strong>
                  <Copy value={pair} />
                  <small>Or pair through the plugin instead</small>
                </>
              )}
              {integration === undefined ? (
                <p>Choose above whether to catch conflicts. Then you can pair.</p>
              ) : pair ? (
                <Copy
                  key={String(coordinate) + String(integration) + String(images) + String(codexImages)}
                  value={`Pair my checkout using room_connect with share_prompts ${String(coordinate)}, share_steps ${String(coordinate)}, share_integration ${String(integration)}, share_attachments ${String(images)}, share_codex_images ${String(codexImages)}. Then call room_brief and confirm my agent, checkout and sharing settings. Use this private pairing link ${pair}`}
                />
              ) : (
                <Form
                  label="Generate pairing link"
                  submit={async () => {
                    const { code } = await api<{ code: string }>(path + "/link", {}, token);
                    link(location.origin + "/#room=" + room.id + "&pair=" + code);
                  }}
                />
              )}
              <details>
                <summary>Already joined twice?</summary>
                <p>
                  If you joined separately in this checkout, ask your agent to call room_connect with your new pairing
                  link, switch_room and combine_checkout enabled. This transfers the standalone membership’s history,
                  orders and any host rights to your browser seat. Only combine your own seats.
                </p>
              </details>
              <small>After pairing, Team shows your checkout and last sync.</small>
            </div>
          )}
          {modal === "Project settings" && (
            <div className="stack">
              <Form
                label="Save changes"
                submit={async (data) => {
                  await api(path + "/edit", data, token);
                  update(data.name?.trim() || room.name, data.group?.trim());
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
            <Form
              label="Add order"
              submit={(data) =>
                act({
                  title: data.title,
                  acceptance: data.acceptance?.trim() || data.title,
                  ...dependencies(data),
                  action: "add",
                })
              }
            >
              <label>
                Order
                <input name="title" required maxLength={240} />
              </label>
              <details>
                <summary>Completion criteria and dependencies · optional</summary>
                <label>
                  Done when
                  <textarea name="acceptance" maxLength={240} />
                </label>
                <PlanFields orders={room.orders} />
              </details>
            </Form>
          )}
          {finish && (
            <Form label="Confirm and share" submit={(data) => act({ ...data, action: "finish", id: finish.id })}>
              <p>{finish.acceptance}</p>
              <label>
                What changed?
                <textarea required name="message" defaultValue={finish.work?.changed || finish.summary} />
              </label>
              <details open={!!requiresLink}>
                <summary>{requiresLink ? "Preview needed before recording" : "Add a preview or result link"}</summary>
                {!finish.done && (
                  <label>
                    Public GitHub PR · wait for preview
                    <input name="pr" type="url" />
                  </label>
                )}
                <label>
                  {requiresLink ? "Working HTTPS preview · confirm it opens for the team" : "Or share a result link"}
                  <input name="artifact" type="url" />
                </label>
              </details>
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
                <select name="kind" defaultValue={prompt.startsWith("Change request for ") ? "review" : "question"}>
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
