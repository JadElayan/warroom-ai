"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { replay, type Stored } from "../../src/events.ts";
import { demoRoom } from "../lib/demo";
import { Mark } from "./Mark";
import { Workflow } from "./Workflow";

/** One run of the demo: the room as it stands, then live events arriving on a timer. */
function DemoRun() {
  const [demo] = useState(() => demoRoom(Date.now()));
  const [events, setEvents] = useState<Stored[]>(demo.events);
  const [at, setAt] = useState(() => Date.parse(demo.room.created_at) + 200 * 60_000);
  useEffect(() => {
    const timers = demo.live.map(([ms, fresh]) =>
      setTimeout(() => {
        setEvents((prev) => [...prev, ...fresh]);
        setAt((t) => Math.max(t, ...fresh.map((e) => Date.parse(e.ts))));
      }, ms),
    );
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [demo]);
  const state = useMemo(() => replay(events), [events]);
  return <Workflow state={state} members={demo.room.members} events={events} code="your code" now={at} />;
}

/** /demo: the Workflow tab with a made-up team, so it can be seen without a room. */
export function DemoView() {
  const [run, setRun] = useState(0);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex min-h-14 flex-wrap items-center gap-4 border-b border-line px-5 py-2">
        <Link href="/" className="flex items-center gap-2.5 font-head text-[17px] font-bold tracking-tight">
          <Mark className="size-6 text-fg" />
          War Room
        </Link>
        <span className="text-muted">Demo room: a made-up team, with new work arriving as you watch</span>
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={() => {
              setRun(run + 1);
            }}
            className="h-9 cursor-pointer rounded-full border border-line px-4 text-[13px] hover:border-line-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
          >
            Replay
          </button>
          <Link
            href="/#open"
            className="flex h-9 items-center rounded-full bg-fg px-4 text-[13px] font-medium text-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
          >
            Open your room
          </Link>
        </span>
      </header>
      <DemoRun key={run} />
    </div>
  );
}
