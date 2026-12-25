import { useEffect, useState } from "react";
import type { DesktopAgent, DesktopBridge, DesktopState } from "../../../rooms/bridge.ts";
import { nextStep } from "../../../rooms/next.ts";
import type { Board, Session } from "../../../rooms/types.ts";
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

/** What pressing Start does to the folder and to GitHub. */
const effect = (branch?: string) =>
  branch
    ? "Start switches this folder to the " +
      branch +
      " branch and pushes finished steps there for teammates. Other branches aren’t touched."
    : "Finished steps stay in this folder. To share them with teammates, open a folder cloned from GitHub.";

/** What this computer's agent is doing, or would do after Start. */
function describe(state: DesktopState, room: Board, me: string): [string, string?] {
  if (!here(state, room.id))
    return state.room === room.id && state.status === "connecting"
      ? ["Connecting " + label(state.agent) + "…"]
      : ["Your agent isn’t in this room yet", state.room === room.id ? state.message : undefined];
  const { run } = state;
  const count = run?.finished ? " · " + String(run.finished) + " done" : "";
  if (run?.status === "working") return [(run.step ? "Building: " + run.step : "Getting started") + count, run.note];
  if (run?.status === "waiting") return ["Waiting for the next step" + count, run.note];
  if (run)
    return [
      "Your agent is done for now" + count,
      [run.note, run.finished && state.branch && "Finished work is on the " + state.branch + " branch."]
        .filter(Boolean)
        .join(" "),
    ];
  const next = nextStep(room, me);
  return [
    label(state.agent) + " is connected in " + (state.folder ?? "your folder"),
    state.message ??
      state.plugin ??
      (next.kind === "work"
        ? "Start with “" + next.order.title + "”, then keep going. " + effect(state.branch)
        : !room.orders.length && room.goal
          ? "Your agent splits the goal into steps and builds yours. " + effect(state.branch)
          : next.kind === "wait"
            ? next.reason
            : "No steps for you yet."),
  ];
}

/** One line under the room title with the only buttons most people need. */
export function DesktopBar({
  state,
  room,
  me,
  connect,
}: {
  state: DesktopState;
  room: Board;
  me: string;
  connect: () => void;
}) {
  const mine = state.room === room.id;
  const linked = here(state, room.id);
  const active = linked && (state.run?.status === "working" || state.run?.status === "waiting");
  const [title, note] = describe(state, room, me);
  const bridge = window.warroomDesktop;
  return (
    <div className="desktop-bar" role="status">
      <i className={mine ? (active ? "working" : state.status) : ""} aria-hidden="true" />
      <span>
        {title}
        {note && <small>{note}</small>}
      </span>
      {active ? (
        <button onClick={() => void bridge?.stop()}>Stop</button>
      ) : linked ? (
        <>
          <button onClick={() => void bridge?.disconnect()}>Disconnect</button>
          <button className="primary" onClick={() => void bridge?.start()}>
            Start
          </button>
        </>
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
    [react, detectReact] = useState(false),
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
        react,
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
      <DetectionChoice value={integration} choose={detect} react={react} chooseReact={detectReact} />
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
