"use client";
import { useState, useSyncExternalStore } from "react";
import { replay } from "../../../../src/events.ts";
import { demoRoom } from "../../../lib/demo";
import { colorsFor } from "../../../lib/seats";
import { RoomPanels } from "../../../components/RoomPanels";
import { RoomFeed } from "../../../components/RoomFeed";
import { RoomHeader } from "../room-header";
import { Workflow, teamStatus } from "../workflow";
import { RoomMemory } from "../memory";
const noSubscribe = () => () => undefined;

export function DemoRoom() {
  const ready = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  return ready ? <Demo /> : null;
}
function Demo() {
  const [now] = useState(() => Date.now());
  const [play, replayScene] = useState(0);
  const [phase, advance] = useState<0 | 1 | 2>(0);
  const [registered, register] = useState(false);
  const [tab, select] = useState("Workflow");
  const { board, events } = demoRoom(now, phase);
  const state = replay(events);
  const members = board.members;
  const change = (stage: typeof phase) => {
    register(false);
    advance(stage);
    replayScene((p) => p + 1);
    select("Workflow");
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  return (
    <main className="workspace">
      <RoomHeader
        room={board}
        now={now}
        sample
        tab={tab}
        select={select}
        tabs={["Workflow", "Memory", "Team", "Plan & feed"]}
        actions={
          <>
            <button
              onClick={() => {
                change(0);
              }}
            >
              Replay
            </button>
            <a className="primary" href="/#create">
              Create a room
            </a>
          </>
        }
      />
      {tab === "Workflow" && (
        <>
          <div className="demo-cue">
            <p role="status">
              {phase === 0 ? (
                <>
                  <a className="jump-link" href="#alert-layout">
                    On hold ↓
                  </a>{" "}
                  Sam started editing <code>Signup.tsx</code> first.
                </>
              ) : phase === 1 ? (
                "Sam handed off validation. You can finish the layout now."
              ) : (
                <>
                  Signup is ready to record.{" "}
                  <a className="jump-link" href="#signup-preview">
                    Try the sample preview ↓
                  </a>
                </>
              )}
            </p>
            <button
              onClick={() => {
                change(phase === 0 ? 1 : phase === 1 ? 2 : 0);
              }}
            >
              {phase === 0 ? "Simulate Sam’s handoff →" : phase === 1 ? "Hand off the layout →" : "Play again ↻"}
            </button>
          </div>
          {phase === 2 && (
            <details className="panel mt-4" open>
              <summary>Sample preview · Campus Events</summary>
              <form
                className="stack mt-4"
                id="signup-preview"
                onSubmit={(e) => {
                  e.preventDefault();
                  register(true);
                }}
              >
                {registered ? (
                  <p role="status">You're on the guest list. Signup worked.</p>
                ) : (
                  <>
                    <label>
                      Demo email
                      <input type="email" required defaultValue="leo@example.org" />
                    </label>
                    <button>Try signup</button>
                  </>
                )}
                <small>Local simulation. No information is sent.</small>
              </form>
            </details>
          )}
          <Workflow
            key={play}
            room={board}
            now={now}
            me="you"
            team={() => {
              select("Team");
            }}
          />
        </>
      )}
      {tab === "Memory" && (
        <div className="tool-view memory-view stack">
          <div className="sky orbit-field atlas">
            <RoomMemory room={board} me="you" expanded />
          </div>
          <h2>Decisions & notes</h2>
          {state.active.map((d) => (
            <article key={d.id} className="panel">
              <small>
                {d.area} · {d.author}
              </small>
              <p>{d.text}</p>
            </article>
          ))}
        </div>
      )}
      {tab === "Team" && (
        <div className="tool-view rows">
          {teamStatus(board, now).map((m) => (
            <article key={m.id}>
              <h3>
                {m.name} · {m.agent}
              </h3>
              <p className={m.held ? "text-ember" : ""}>{m.status}</p>
            </article>
          ))}
        </div>
      )}
      {tab === "Plan & feed" && (
        <div className="grid gap-3 mt-5 lg:grid-cols-[minmax(0,1fr)_390px]">
          <RoomPanels state={state} people={members.map((m) => m.name)} />
          <div className="flex flex-col min-w-0 max-h-[70vh]">
            <RoomFeed events={events} colors={colorsFor(members.map((m) => m.id))} />
          </div>
        </div>
      )}
    </main>
  );
}
