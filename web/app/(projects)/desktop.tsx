import { useCallback, useEffect, useState } from "react";
import type { DesktopAgent, DesktopBridge, DesktopState } from "../../../rooms/bridge.ts";
import { nextStep } from "../../../rooms/next.ts";
import type { Board, Session } from "../../../rooms/types.ts";
import { preferences } from "../../lib/preferences.ts";
import { api } from "./ui.tsx";

declare global {
  interface Window {
    /** Present only inside the War Room desktop app. */
    warroomDesktop?: DesktopBridge;
  }
}
export const label = (agent?: DesktopAgent) => (agent === "codex" ? "Codex" : "Claude Code");

/** State is undefined in a browser. In the app, opening a known room reconnects it. */
export function useDesktop(session: Session) {
  const [state, set] = useState<DesktopState>(),
    [error, fail] = useState("");
  const { room, token } = session;
  useEffect(() => {
    const bridge = window.warroomDesktop;
    if (!bridge) return;
    const stop = bridge.onChange(set);
    void bridge.open(room).then(set, () => undefined);
    return stop;
  }, [room]);
  /** Uses the agent and sharing choices from the app's sign-in screen. Only the folder is asked for. */
  const connect = useCallback(async () => {
    const { agent, integration, react = false, steps = false, resume = false } = preferences();
    if (!window.warroomDesktop || !agent || integration === undefined) return;
    fail("");
    try {
      const { code } = await api<{ code: string }>("/" + room + "/link", {}, token);
      set(await window.warroomDesktop.connect({ room, code, agent, integration, react, steps, resume }));
    } catch (e) {
      fail((e as Error).message);
    }
  }, [room, token]);
  return { state, connect, error };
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
      : [
          "Your agent isn’t in this room yet",
          (state.room === room.id && state.message) || "Choose the project folder it should work in.",
        ];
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
  error,
  connect,
}: {
  state: DesktopState;
  room: Board;
  me: string;
  error: string;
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
        {(error || note) && <small>{error || note}</small>}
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
            {mine && state.folder ? "Connect" : "Choose folder"}
          </button>
        )
      )}
    </div>
  );
}
