import { useEffect, useState } from "react";
import type { DesktopAgent, DesktopBridge, DesktopState } from "../../../rooms/bridge.ts";
import type { Session } from "../../../rooms/types.ts";
import { DetectionChoice } from "./detection.tsx";
import { api } from "./ui.tsx";

declare global {
  interface Window {
    /** Present only inside the War Room desktop app. */
    warroomDesktop?: DesktopBridge;
  }
}
const label = (agent?: DesktopAgent) => (agent === "codex" ? "Codex" : "Claude Code");

/** Undefined in a browser. In the app, opening a known room reconnects it. */
export function useDesktop(room: string) {
  const [state, set] = useState<DesktopState>();
  useEffect(() => {
    const bridge = window.warroomDesktop;
    if (!bridge) return;
    const stop = bridge.onChange(set);
    void bridge.open(room).then(set, () => undefined);
    return stop;
  }, [room]);
  return state;
}

const here = (state: DesktopState, room: string) =>
  state.room === room && (state.status === "connected" || state.status === "retrying");

/** One line under the room title saying what this computer is doing. */
export function DesktopBar({ state, room, connect }: { state: DesktopState; room: string; connect: () => void }) {
  const mine = state.room === room;
  const linked = here(state, room);
  return (
    <div className="desktop-bar" role="status">
      <i className={mine ? state.status : ""} aria-hidden="true" />
      <span>
        {linked
          ? label(state.agent) + " is connected in " + (state.folder ?? "your folder")
          : mine && state.status === "connecting"
            ? "Connecting " + label(state.agent) + "…"
            : "Your agent isn’t in this room yet"}
        {mine && (state.message || state.plugin) && <small>{state.message || state.plugin}</small>}
      </span>
      {linked ? (
        <button onClick={() => void window.warroomDesktop?.disconnect()}>Disconnect</button>
      ) : (
        !(mine && state.status === "connecting") && (
          <button className="primary" onClick={connect}>
            Connect
          </button>
        )
      )}
    </div>
  );
}

export function DesktopConnect({ state, session, done }: { state: DesktopState; session: Session; done: () => void }) {
  const [picked, pick] = useState<DesktopAgent>(),
    [integration, detect] = useState<boolean>(),
    [steps, share] = useState(false),
    [resume, follow] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const agent = picked ?? state.agents[0];
  if (!agent)
    return (
      <div className="stack">
        <p>War Room uses the Claude Code or Codex you already have. Neither was found on this computer.</p>
        <p>
          Install{" "}
          <a className="accent" target="_blank" rel="noreferrer" href="https://code.claude.com/docs/en/setup">
            Claude Code ↗
          </a>{" "}
          or{" "}
          <a className="accent" target="_blank" rel="noreferrer" href="https://developers.openai.com/codex/cli">
            Codex ↗
          </a>
          , sign in, then reopen War Room.
        </p>
      </div>
    );
  async function submit(using: DesktopAgent, detection: boolean) {
    const bridge = window.warroomDesktop;
    if (!bridge) return;
    wait(true);
    fail("");
    try {
      const { code } = await api<{ code: string }>("/" + session.room + "/link", {}, session.token);
      const next = await bridge.connect({
        room: session.room,
        code,
        agent: using,
        integration: detection,
        steps,
        resume,
      });
      if (here(next, session.room)) done();
      else if (next.room === session.room && next.message) fail(next.message);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      {here(state, session.room) && (
        <p>
          {label(state.agent)} is connected in {state.folder}. Connecting again replaces it.
        </p>
      )}
      {state.agents.length > 1 ? (
        <div className="row" role="group" aria-label="Your agent">
          {state.agents.map((option) => (
            <button
              key={option}
              aria-pressed={agent === option}
              className={agent === option ? "primary" : ""}
              onClick={() => {
                pick(option);
              }}
            >
              {label(option)}
            </button>
          ))}
        </div>
      ) : (
        <p>Uses the {label(agent)} on this computer and the plan you’re signed in to.</p>
      )}
      <DetectionChoice value={integration} choose={detect} />
      <details className="rounded-lg border border-edge p-4">
        <summary className="cursor-pointer">More options</summary>
        <div className="stack mt-4">
          <label className="row">
            <input
              type="checkbox"
              className="!w-auto"
              checked={steps}
              onChange={(e) => {
                share(e.target.checked);
              }}
            />
            Share prompts, plan steps and explicit decisions
          </label>
          <small>Up to 180 characters per prompt plus short plan titles. Keep sensitive information out.</small>
          <label className="row">
            <input
              type="checkbox"
              className="!w-auto"
              checked={resume}
              onChange={(e) => {
                follow(e.target.checked);
              }}
            />
            Let my private chat continue my latest conversation in this folder
          </label>
        </div>
      </details>
      {error && (
        <p role="alert" className="text-ember">
          {error}
        </p>
      )}
      <button
        className="primary"
        disabled={busy || integration === undefined}
        onClick={() => {
          if (integration !== undefined) void submit(agent, integration);
        }}
      >
        {busy ? "Connecting…" : "Choose folder and connect"}
      </button>
      <small>
        File paths are shared with the room. This also adds the War Room plugin to {label(agent)}, so clashing edits can
        be stopped before they happen.
      </small>
    </div>
  );
}
