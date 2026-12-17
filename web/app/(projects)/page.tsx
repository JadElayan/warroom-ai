"use client";
import { entry } from "../../lib/tour";
import { useEffect, useState } from "react";
import { Orbit } from "./orbit.tsx";
import { api, Form, Modal, Copy, Details } from "./ui.tsx";
import { Workspace } from "./workspace.tsx";
import type { Session, Board } from "../../../rooms/types.ts";
const get = (): Record<string, Session> =>
  JSON.parse(localStorage.getItem("warroom.projects") || "{}") as Record<string, Session>;
function recovery() {
  let key = localStorage.getItem("warroom.recovery");
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("warroom.recovery", key);
  }
  return key;
}
export default function Page() {
  const [sessions, set] = useState<Record<string, Session>>({}),
    [route, go] = useState(""),
    [dialog, open] = useState(""),
    [person, name] = useState(""),
    [key, reveal] = useState("");
  useEffect(() => {
    function load() {
      const hash = location.hash.slice(1) || "projects";
      const saved = get();
      const target = entry(location.hash, Object.keys(saved).length > 0);
      if (target === "guide") {
        location.replace("/about");
        return;
      }
      set(saved);
      go(target === "join" || target === "create" ? "projects" : hash);
      open(target === "join" ? "Join room" : target === "create" ? "New War Room" : "");
      reveal("");
      name((JSON.parse(localStorage.getItem("warroom.preferences") || "{}") as { person?: string }).person || "");
    }
    load();
    window.addEventListener("hashchange", load);
    return () => {
      window.removeEventListener("hashchange", load);
    };
  }, []);
  if (!route) return null;
  const remember = (list: Session[], forget?: string) => {
    const all = get();
    if (forget) Reflect.deleteProperty(all, forget);
    for (const s of list) all[s.room] = s;
    localStorage.setItem("warroom.projects", JSON.stringify(all));
    set(all);
  };
  const id = new URLSearchParams(route).get("room") || "",
    settings = route === "settings";
  const close = () => {
    open("");
    if (location.hash === "#create" || location.hash.includes("join=") || location.hash.includes("invite="))
      location.hash = "projects";
  };
  const params = typeof window === "undefined" ? null : new URLSearchParams(location.hash.slice(1));
  const current = sessions[id];
  return (
    <>
      {!current && (
        <header className="border-b border-edge">
          <nav className="row mx-auto h-16 max-w-[1230px] px-5 sm:gap-8">
            <a className="flex items-center gap-2 font-bold text-lg tracking-tight mr-auto" href="#projects">
              <img src="/mark.svg" alt="" width="30" />
              War Room
            </a>
            <a href="/demo" className="text-muted hover:text-white">
              Demo
            </a>
            <a href="/about" className="text-muted hover:text-white">
              Guide
            </a>
            {["Projects", "Settings"].map((n) => (
              <a
                key={n}
                className={
                  "text-sm leading-[62px] " +
                  (settings === (n === "Settings") ? "border-b-2 border-ember" : "text-muted hover:text-white")
                }
                href={"#" + n.toLowerCase()}
              >
                {n}
              </a>
            ))}
          </nav>
        </header>
      )}
      <main className="max-w-[1230px] mx-auto px-5 py-5">
        {settings ? (
          <section className="max-w-xl stack mx-auto">
            <h1>Settings</h1>
            <div className="panel">
              <Form
                label="Save preferences"
                submit={(data) => {
                  name(data.person ?? "");
                  localStorage.setItem("warroom.preferences", JSON.stringify(data));
                  location.hash = "projects";
                }}
              >
                <label>
                  Display name for new rooms
                  <input name="person" defaultValue={person} required maxLength={60} />
                </label>
              </Form>
            </div>
            <div className="panel stack">
              <h2>Membership recovery</h2>
              <p>Store this private key in your password manager. Anyone with it can access your rooms.</p>
              <Form
                label="Show recovery key"
                submit={async () => {
                  const code = recovery();
                  for (const s of Object.values(sessions)) await api("/" + s.room + "/protect", { code }, s.token);
                  reveal(code);
                }}
              />
              {key && <Copy value={key} />}
              <Form
                label="Restore memberships"
                submit={async ({ code = "" }) => {
                  if (Object.keys(sessions).length && recovery() !== code)
                    throw Error("Restore in an empty browser profile to protect your current memberships.");
                  const list = await api<Session[]>("/recover", { code });
                  localStorage.setItem("warroom.recovery", code);
                  remember(list);
                  location.hash = "projects";
                }}
              >
                <label>
                  Private key
                  <input type="password" name="code" required minLength={64} maxLength={64} />
                </label>
              </Form>
            </div>
          </section>
        ) : current ? (
          <Workspace
            key={id}
            session={current}
            update={(title, group) => {
              remember(title ? [{ ...current, name: title, group }] : [], title ? undefined : id);
              if (!title) location.hash = "projects";
            }}
          />
        ) : (
          <>
            <section className="rounded-2xl border border-edge bg-[#101010] grid items-center lg:grid-cols-[1.1fr_1fr] p-6 md:px-14 md:py-3">
              <div className="stack lg:py-12 pt-6">
                <div className="kicker flex gap-2 items-center">
                  <span className="bg-ember rounded-full size-2" />
                  Agent collaboration
                </div>
                <h1 className="text-[clamp(42px,5.4vw,74px)] tracking-[-.065em] font-bold leading-[1.03] mb-1">
                  Your war rooms.
                </h1>
                <p className="max-w-[420px] text-base">
                  Bring your team and their coding agents to one table. Set a goal, divide the work, and follow each
                  handoff.
                </p>
                <div className="row mt-3">
                  <button
                    className="primary"
                    onClick={() => {
                      open("New War Room");
                    }}
                  >
                    ＋ New War Room
                  </button>
                  <button
                    onClick={() => {
                      open("Join room");
                    }}
                  >
                    Join room
                  </button>
                </div>
              </div>
              <Orbit />
            </section>
            <div className="row my-7">
              <h2>Projects</h2>
              <small>{Object.keys(sessions).length}</small>
            </div>
            {[...new Set(Object.values(sessions).map((s) => s.group || ""))].sort().map((group) => (
              <section key={group}>
                {group && <h3 className="mt-5 mb-3">{group}</h3>}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.values(sessions)
                    .filter((s) => (s.group || "") === group)
                    .map((s) => (
                      <a href={"#room=" + s.room} key={s.room} className="panel hover:border-zinc-500">
                        <span className="kicker">War Room ↗</span>
                        <h3 className="mt-3">{s.name || s.room}</h3>
                      </a>
                    ))}
                </div>
              </section>
            ))}
            {!Object.keys(sessions).length && (
              <div className="panel row justify-between">
                <p>Start with one goal or enter a teammate’s invite code.</p>
                <button
                  onClick={() => {
                    open("Agent setup");
                  }}
                >
                  Connect your agent ↗
                </button>
              </div>
            )}
            <footer className="row mt-10 text-sm text-muted">
              <a href="https://github.com/JadElayan/warroom-ai">GitHub ↗</a>
              <a href="#settings">Restore projects</a>
              <button
                className="ml-auto"
                onClick={() => {
                  open("Agent setup");
                }}
              >
                Setup guide
              </button>
            </footer>
          </>
        )}
        {dialog && (
          <Modal title={dialog} close={close}>
            {dialog === "Agent setup" ? (
              <div className="stack">
                <p>Use the agent you already have. War Room doesn’t ask for a model API key.</p>
                <h3>Claude Code</h3>
                <Copy value="/plugin marketplace add JadElayan/warroom-ai" />
                <Copy value="/plugin install warroom@warroom-ai" />
                <h3>Codex</h3>
                <Copy value="npx -y github:JadElayan/warroom-ai codex" />
                <h3>Gemini, OpenCode or other MCP clients</h3>
                <Copy value="npx -y github:JadElayan/warroom-ai serve" />
                <p>Restart your agent. Use Connect agent in the room to pair your checkout.</p>
              </div>
            ) : (
              <Form
                label={dialog === "Join room" ? "Join room" : "Create room"}
                submit={async (data) => {
                  const joining = dialog === "Join room";
                  if (joining) {
                    const raw = (data.invite ?? "").trim();
                    const q = new URLSearchParams(raw.split("#")[1] || "");
                    const publicLink = /^https?:\/\/[^/]+\/r\/([A-Z0-9]{6})(?:\/join)?\/?$/i.exec(raw);
                    data.invite = q.get("join") || q.get("invite") || publicLink?.[1] || raw;
                    if (data.invite.length !== 48) data.invite = data.invite.toUpperCase().replace(/[^A-Z0-9]/g, "");
                  }
                  const { prompts, ...fields } = data;
                  const session = await api<Session>(joining ? "/join" : "", { ...fields, recovery: recovery() });
                  const result = await api<Board>("/" + session.room, undefined, session.token);
                  if (prompts) sessionStorage.setItem("prompt-guide-" + session.member, "yes");
                  remember([{ ...session, name: result.name, group: result.group }]);
                  open("");
                  location.hash = "room=" + session.room;
                }}
              >
                <label>
                  Your name
                  <input name="person" defaultValue={person} maxLength={60} required />
                </label>
                {dialog === "Join room" ? (
                  <label>
                    Code or invite link
                    <input name="invite" required defaultValue={params?.get("join") || params?.get("invite") || ""} />
                  </label>
                ) : (
                  <>
                    <Details />
                    <label>
                      Starting plan
                      <select name="template">
                        <option value="empty">Empty room</option>
                        <option value="demo">Hackathon · build, plan and record</option>
                        <option value="goal">One goal, one order</option>
                      </select>
                    </label>
                  </>
                )}
                <label>
                  <span>
                    <input type="checkbox" name="prompts" style={{ width: "auto" }} /> Include setup for sharing prompt
                    summaries
                  </span>
                  <small>
                    Off by default. Opt in locally after pairing to share up to 180 characters from future prompts with
                    the room. Code blocks and detected credentials are filtered. Keep sensitive text out.
                  </small>
                </label>
              </Form>
            )}
          </Modal>
        )}
      </main>
    </>
  );
}
