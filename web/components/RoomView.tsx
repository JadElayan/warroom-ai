"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { replay, type Stored } from "../../src/events.ts";
import type { RoomInfo } from "../../src/supabase.ts";
import { backend } from "../lib/backend";
import { colorsFor } from "../lib/seats";
import { useRoom } from "../lib/useRoom";
import { leaveViewer, rejoinViewer, savedViewer } from "../lib/viewer";
import { Mark } from "./Mark";
import { RoomFeed } from "./RoomFeed";
import { RoomPanels } from "./RoomPanels";
import { Workflow } from "./Workflow";

const TABS = { workflow: "Workflow", record: "Plan & feed" } as const;
type Tab = keyof typeof TABS;

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
      <Mark className="size-12 text-fg" />
      <h1 className="font-head text-3xl font-bold">{title}</h1>
      <p className="text-muted">{body}</p>
      <Link href="/about#watch" className="text-sm underline underline-offset-4">
        Open another room
      </Link>
    </main>
  );
}

const REJOIN_MS = 6 * 60 * 60_000;

/** Who this browser watches as, if it joined as a viewer. Says hello again on a visit after a long gap. */
function useViewer(code: string, events: readonly Stored[] | undefined) {
  // Read on the client only; the first render is the loading screen, so server and client markup match.
  const [viewer, setViewer] = useState(() => (typeof window === "undefined" ? undefined : savedViewer(code)));
  const greeted = useRef(false);
  useEffect(() => {
    if (!viewer || !events || greeted.current) return;
    greeted.current = true;
    const last = events.findLast((e) => e.member === viewer.member);
    const gone = !last || (last.type === "activity" && last.kind === "leave");
    if (gone || Date.now() - Date.parse(last.ts) > REJOIN_MS) void rejoinViewer(backend, viewer).catch(() => undefined);
  }, [viewer, events]);
  const leave = () => {
    if (!viewer) return;
    setViewer(undefined);
    void leaveViewer(backend, viewer).catch(() => undefined);
  };
  return { viewer, leave };
}

const pill =
  "inline-flex h-11 items-center rounded-control border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg";

/** The live dashboard for one room. Agents write through the War Room tools; people can join to watch. */
export function RoomView({ code }: { code: string }) {
  const feed = useRoom(code);
  const ready = feed.state === "ready" ? feed : undefined;
  const { viewer, leave } = useViewer(code, ready?.events);

  if (feed.state === "loading") return <Message title="Opening the room…" body={`Looking for room ${code}.`} />;
  if (feed.state === "missing")
    return (
      <Message
        title={`No room ${code}`}
        body="Check the code with whoever created it. Rooms nobody touches for 90 days are deleted."
      />
    );
  if (feed.state === "unreachable")
    return <Message title="Can't reach War Room" body="Check your connection. This page retries on its own." />;

  return (
    <RoomScreen
      room={feed.room}
      events={feed.events}
      online={feed.online}
      now={feed.at}
      actions={
        viewer ? (
          <span className="flex items-center gap-2 text-[13px] text-muted">
            Watching as <b className="font-medium text-fg">{viewer.name}</b>
            <button type="button" onClick={leave} className={`${pill} cursor-pointer border-line hover:border-line-2`}>
              Stop watching
            </button>
          </span>
        ) : (
          <Link href={`/r/${feed.room.code}/join`} className={`${pill} border-fg bg-fg text-bg hover:bg-neutral-200`}>
            Join this room
          </Link>
        )
      }
    />
  );
}

function RoomScreen({
  room,
  events,
  online,
  now,
  actions,
}: {
  room: RoomInfo;
  events: Stored[];
  online: boolean;
  now: number;
  actions: ReactNode;
}) {
  const members = room.members;
  const state = useMemo(() => replay(events), [events]);
  const colors = useMemo(() => colorsFor(members.map((m) => m.id)), [members]);
  const [tab, setTab] = useState<Tab>("workflow");

  const open = state.openConflicts.at(-1);
  const conflict = open
    ? `CONFLICT ${open.id}: "${state.decisions.get(open.decision_a)?.text ?? ""}" vs "${state.decisions.get(open.decision_b)?.text ?? ""}". Settle it from any agent: /warroom:resolve ${open.id} A|B|other`
    : undefined;
  const stats = [
    ["Members", members.length],
    ["Decisions", state.active.length],
    ["Open tasks", [...state.tasks.values()].filter((t) => t.status !== "done").length],
    ["Conflicts", state.openConflicts.length],
  ] as const;

  return (
    <main className="mx-auto w-[min(89%,1200px)] max-sm:w-[calc(100%-36px)]">
      <header className="room-head">
        <div>
          <h1>{room.name}</h1>
          <p>
            <code>{room.code}</code> · {online ? "Live" : "Reconnecting"} ·{" "}
            {stats.map(([label, value]) => (
              <span className="mr-3" key={label}>
                {label} {value}
              </span>
            ))}
          </p>
        </div>
        {actions}
      </header>
      <nav role="tablist" aria-label="Room views" className="room-tabs">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`panel-${t}`}
            onClick={() => {
              setTab(t);
            }}
          >
            {TABS[t]}
          </button>
        ))}
      </nav>
      {conflict && (
        <p role="alert" className="border-b border-alert/40 bg-[#170b0b] px-5 py-2.5 font-mono text-xs text-alert">
          {conflict}
        </p>
      )}
      {tab === "workflow" ? (
        <div role="tabpanel" id="panel-workflow" aria-labelledby="tab-workflow">
          <Workflow state={state} members={members} events={events} code={room.code} now={now} />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="panel-record"
          aria-labelledby="tab-record"
          className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_440px]"
        >
          <div className="min-w-0 border-line lg:border-r">
            <RoomPanels state={state} people={members.map((m) => m.name)} />
          </div>
          <div className="flex max-h-[calc(100svh-64px)] min-h-[60vh] flex-col lg:sticky lg:top-16">
            <RoomFeed events={events} colors={colors} />

            <p className="border-t border-line px-4 py-2.5 font-mono text-[11px] text-dim">
              Join from your agent: /warroom:join {room.code} · Codex: $war-room join {room.code}
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
