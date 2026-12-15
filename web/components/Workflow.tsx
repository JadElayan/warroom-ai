"use client";
import { useState } from "react";
import type { State, Stored } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";
import { seats } from "../lib/seats";
import { steps, workItems } from "../lib/workflow";
import { Orbit } from "./Orbit";
import { DrawStart, WorkLine } from "./WorkLine";

/** The Workflow tab: who is connected, what each person is doing, and the order the work should go in. */
export function Workflow({
  state,
  members,
  events,
  code,
  now,
}: {
  state: State;
  members: RoomInfo["members"];
  events: readonly Stored[];
  code: string;
  now: number;
}) {
  const everyone = seats(members, events, now);
  const items = workItems(state, members, events, now);
  const connected = everyone.filter((s) => s.active).length;
  const line = steps(items);
  // The page draws itself once, in order, from when it opened.
  const [t0] = useState(() => performance.now());
  return (
    <DrawStart value={t0}>
      <div className="mx-auto w-full max-w-5xl px-4 pt-6 pb-16 sm:px-8">
        <header className="mb-2">
          <p className="text-[13px] text-muted">
            {state.goal ? `${state.goal.text}. ` : ""}
            {connected} of {everyone.length} {everyone.length === 1 ? "person" : "people"} connected.
          </p>
          <p className="mt-1 font-mono text-[11px] text-dim">
            Join from your agent: /warroom:join {code} · Codex: $war-room join {code}
          </p>
        </header>
        <Orbit seats={everyone} alert={state.openConflicts.length > 0} now={now} />
        <WorkLine steps={line} goal={state.goal?.text} />
      </div>
    </DrawStart>
  );
}
