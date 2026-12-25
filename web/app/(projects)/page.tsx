"use client";
import { entry } from "../../lib/tour";
import { useEffect, useState } from "react";
import { Projects } from "./projects.tsx";
import { api, Form, Modal, Copy, Details } from "./ui.tsx";
import { Workspace } from "./workspace.tsx";
import { SignIn, signedIn, useAccounts } from "./sign-in.tsx";
import { prefer, preferences } from "../../lib/preferences.ts";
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
    [key, reveal] = useState(""),
    [app, inApp] = useState(false);
  const found = useAccounts();
  useEffect(() => {
    function load() {
      const saved = get();
      const desktop = !!window.warroomDesktop;
      const last = desktop ? preferences().room : undefined;
      if (!location.hash && last && saved[last]) {
        location.replace("#room=" + last);
        return;
      }
      const hash = location.hash.slice(1) || "projects";
      const target = entry(location.hash, Object.keys(saved).length > 0, desktop);
      if (target === "guide") {
        location.replace("/about");
        return;
      }
      window.scrollTo({ top: 0, behavior: "instant" });
      inApp(desktop);
      set(saved);
      go(target === "join" || target === "create" ? "projects" : hash);
      open(target === "join" ? "Join room" : target === "create" ? "New War Room" : "");
      reveal("");
      name(preferences().person ?? "");
      const opened = new URLSearchParams(hash).get("room");
      if (opened && saved[opened]) prefer({ room: opened });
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
  /** Opens a room this person just created or joined. */
  const enter = async (session: Session) => {
    const { name, group } = await api<Board>("/" + session.room, undefined, session.token);
    sessionStorage.setItem("prompt-guide-" + session.member, "yes");
    remember([{ ...session, name, group }]);
    open("");
    location.hash = "room=" + session.room;
  };
  if (app && !signedIn(found.accounts))
    return (
      <main className="workspace">
        <section className="sign-in stack">
          <h1>Sign in with your agent.</h1>
          <p>War Room runs on the Claude Code or Codex plan you already have. You only do this once.</p>
          <SignIn
            found={found}
            action="Open War Room"
            done={() => {
              window.scrollTo({ top: 0, behavior: "instant" });
              name(preferences().person ?? "");
            }}
          />
        </section>
      </main>
    );
  return (
    <main className="workspace">
      {settings ? (
        <section className="settings">
          <header className="room-head">
            <div>
              <h1>Settings</h1>
              <p>Manage your profile and access to your rooms.</p>
            </div>
          </header>
          <section className="setting">
            <div>
              <h2>{app ? "You and your agent" : "Profile"}</h2>
              <p>
                {app
                  ? "New rooms use these choices. To change a room you’re connected to, disconnect it and connect again."
                  : "Set how your teammates see you in new rooms."}
              </p>
            </div>
            <div className="panel">
              {app ? (
                <SignIn
                  found={found}
                  action="Save"
                  done={() => {
                    name(preferences().person ?? "");
                    location.hash = "projects";
                  }}
                />
              ) : (
                <Form
                  label="Save preferences"
                  submit={(data) => {
                    name(data.person ?? "");
                    prefer({ person: data.person });
                    location.hash = "projects";
                  }}
                >
                  <label>
                    Display name (optional)
                    <input name="person" defaultValue={person} maxLength={60} />
                  </label>
                </Form>
              )}
            </div>
          </section>
          <section className="setting">
            <div>
              <h2>Membership recovery</h2>
              <p>Use a private key to restore your rooms on another device.</p>
            </div>
            <div className="panel stack">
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
            </div>
          </section>
          <section className="setting">
            <div>
              <h2>Restore projects</h2>
              <p>Enter the key you saved on your other device.</p>
            </div>
            <div className="panel">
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
        <Projects sessions={Object.values(sessions)} open={open} recovery={recovery} enter={enter} />
      )}
      {dialog && (
        <Modal title={dialog} close={close}>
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
              await enter(await api<Session>(joining ? "/join" : "", { ...data, recovery: recovery() }));
            }}
          >
            <label>
              Your name (optional)
              <input name="person" defaultValue={person} maxLength={60} placeholder="Join as a guest" />
            </label>
            {dialog === "Join room" ? (
              <label>
                Code or invite link
                <input name="invite" required defaultValue={params?.get("join") || params?.get("invite") || ""} />
              </label>
            ) : (
              <Details>
                <label>
                  Starting plan
                  <select name="template">
                    <option value="auto">Suggest steps from my goal</option>
                    <option value="empty">Empty room</option>
                    <option value="demo">Hackathon · build, plan and record</option>
                    <option value="goal">Create an order if a goal is set</option>
                  </select>
                </label>
              </Details>
            )}
            <small>
              {app
                ? "Next, choose the project folder your agent should work in."
                : "Next, connect your agent to this membership. Prompt sharing is optional."}
            </small>
          </Form>
        </Modal>
      )}
    </main>
  );
}
