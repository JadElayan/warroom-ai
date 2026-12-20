"use client";
import { useState } from "react";
import { who, type DecisionEvent, type Stored } from "../../src/events.ts";
import { describe } from "../../src/feed.ts";

const FILTERS = {
  all: () => true,
  decisions: (e: Stored) => ["decision", "resolution", "supersede", "goal"].includes(e.type),
  conflicts: (e: Stored) => e.type === "conflict" || e.type === "resolution",
  activity: (e: Stored) => e.type === "activity",
} as const;
type Filter = keyof typeof FILTERS;

const tone = (e: Stored) =>
  e.type === "conflict"
    ? "border border-alert/35 bg-alert/8"
    : e.type === "blocker"
      ? "border-l-2 border-warn"
      : e.type === "activity"
        ? "text-muted"
        : "";

/** The room's history, newest first, with filters. */
export function RoomFeed({ events, colors }: { events: Stored[]; colors: Map<string, string> }) {
  const [filter, setFilter] = useState<Filter>("all");
  const decisions = new Map<string, DecisionEvent>(
    events.flatMap((e) => (e.type === "decision" ? [[e.id, e] as const] : [])),
  );
  const shown = events
    .filter((e) => e.type !== "check" && FILTERS[filter](e))
    .slice(-150)
    .reverse();
  return (
    <section aria-label="Feed" className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3.5 py-3">
        <h2 className="mr-auto ml-1 font-mono text-[11px] tracking-[0.14em] text-muted uppercase">Feed</h2>
        {(Object.keys(FILTERS) as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
            }}
            className={`cursor-pointer rounded-control border px-2.5 py-1.5 font-mono text-[11px] capitalize ${
              filter === f ? "border-fg bg-fg text-bg" : "border-line text-muted hover:border-line-2 hover:text-fg"
            }`}
          >
            {f}
          </button>
        ))}
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {shown.length === 0 && <li className="px-3 py-6 text-sm text-muted">Nothing here yet.</li>}
        {shown.map((e) => (
          <li key={e.id} className={`my-1 rounded-lg px-3 py-2 text-[13.5px] ${tone(e)}`}>
            <div className="flex items-baseline gap-2">
              <span
                className="size-2 flex-none rounded-full"
                style={{ background: (e.member && colors.get(e.member)) ?? "#5c5c5c" }}
              />
              <span className="font-medium text-fg">{who(e)}</span>
              <span className="font-mono text-[10px] tracking-wider text-dim uppercase">
                {e.type === "activity" ? e.kind : e.type.replace("_", " ")}
              </span>
              <time className="ml-auto font-mono text-[11px] text-dim" dateTime={e.ts}>
                {new Date(e.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </time>
            </div>
            <p className="mt-0.5 break-words">{describe(e, decisions).replace(`${who(e)} `, "")}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
