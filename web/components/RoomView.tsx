"use client";
import Link from "next/link";
import { useMemo } from "react";
import { replay } from "../../src/events.ts";
import { colorsFor, seats } from "../lib/seats";
import { useRoom } from "../lib/useRoom";
import { Mark } from "./Mark";
import { RoomFeed } from "./RoomFeed";
import { RoomPanels } from "./RoomPanels";
import { RoomTable } from "./RoomTable";

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
      <Mark className="size-12 text-fg" />
      <h1 className="font-head text-3xl font-bold">{title}</h1>
      <p className="text-muted">{body}</p>
      <Link href="/about#open" className="text-sm underline underline-offset-4">
        Open another room
      </Link>
    </main>
  );
}

/** The live dashboard for one room. Read-only: agents write through the War Room tools. */
export function RoomView({ code }: { code: string }) {
  const feed = useRoom(code);
  const ready = feed.state === "ready" ? feed : undefined;
  const events = useMemo(() => ready?.events ?? [], [ready]);
  const members = useMemo(() => ready?.room.members ?? [], [ready]);
  const state = useMemo(() => replay(events), [events]);
  const colors = useMemo(() => colorsFor(members.map((m) => m.id)), [members]);

  if (feed.state === "loading") return <Message title="Opening the room…" body={`Looking for room ${code}.`} />;
  if (feed.state === "missing")
    return <Message title={`No room ${code}`} body="Check the code with whoever created it." />;
  if (feed.state === "unreachable")
    return <Message title="Can't reach War Room" body="Check your connection. This page retries on its own." />;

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
    <div className="flex min-h-screen flex-col">
      <header className="flex min-h-14 flex-wrap items-center gap-4 border-b border-line px-5 py-2">
        <Link href="/" className="flex items-center gap-2.5 font-head text-[17px] font-bold tracking-tight">
          <Mark className="size-6 text-fg" alert={state.openConflicts.length > 0} />
          War Room
        </Link>
        <span className="truncate text-muted">{feed.room.name}</span>
        <span className="rounded-full border border-info/35 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.14em] text-info">
          {feed.room.code}
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
          <i className={`size-1.5 rounded-full ${feed.online ? "bg-ok" : "bg-alert"}`} />
          {feed.online ? "Live" : "Reconnecting"}
        </span>
        <a className="text-sm underline" href={"/#join=" + feed.room.code}>
          Join in Projects
        </a>
        <dl className="ml-auto flex gap-1.5">
          {stats.map(([label, value]) => (
            <div
              key={label}
              className={`flex items-baseline gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs max-sm:[&:nth-child(n+3)]:hidden ${
                label === "Conflicts" && value > 0 ? "border-alert/50 bg-alert/8 text-alert" : "border-line text-muted"
              }`}
            >
              <dt>{label}</dt>
              <dd className="text-[13px] text-fg">{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 border-line lg:border-r">
          <RoomTable seats={seats(members, events)} goal={state.goal?.text} conflict={Boolean(open)} />
          {conflict && (
            <p role="alert" className="border-b border-alert/40 bg-[#170b0b] px-5 py-2.5 font-mono text-xs text-alert">
              {conflict}
            </p>
          )}
          <RoomPanels state={state} people={members.map((m) => m.name)} />
        </div>
        <div className="flex max-h-screen min-h-[60vh] flex-col lg:sticky lg:top-0">
          <RoomFeed events={events} colors={colors} />
          <p className="border-t border-line px-4 py-2.5 font-mono text-[11px] text-dim">
            Join from your agent: /warroom:join {feed.room.code} · Codex: $war-room join {feed.room.code}
          </p>
        </div>
      </div>
    </div>
  );
}
