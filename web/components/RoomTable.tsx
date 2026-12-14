import type { Seat } from "../lib/seats";
import { hash } from "../lib/seats";
import { Mark } from "./Mark";
import { Mascot } from "./Mascot";

/** Members seated around the War Room table, with the mark in the middle, red while a conflict is open. */
export function RoomTable({ seats, goal, conflict }: { seats: Seat[]; goal?: string; conflict: boolean }) {
  const n = Math.max(seats.length, 1);
  return (
    <section
      aria-label="The table"
      className="relative h-[clamp(360px,56vh,600px)] overflow-hidden border-b border-line bg-[radial-gradient(ellipse_at_50%_50%,#121212_0%,#0a0a0a_65%)]"
    >
      <div
        aria-hidden
        className="grid-bg absolute inset-0 opacity-20 [mask-image:radial-gradient(circle_at_50%_50%,#000_0%,transparent_70%)]"
      />
      {goal && (
        <p className="absolute top-4 right-5 left-5 flex items-baseline gap-2.5 text-[13px] text-muted">
          <b className="font-mono text-[10px] font-medium tracking-[0.14em] text-dim uppercase">Goal</b>
          <span className="truncate text-fg">{goal}</span>
        </p>
      )}
      <div
        aria-hidden
        className="absolute top-[56%] left-1/2 aspect-square h-[58%] -translate-1/2 rounded-full border border-line"
      />
      <div className="absolute top-[56%] left-1/2 flex -translate-1/2 flex-col items-center gap-3">
        <Mark className={`size-20 text-fg sm:size-28 ${conflict ? "animate-pulse" : ""}`} alert={conflict} />
        <span className="font-mono text-[10px] tracking-[0.18em] text-dim uppercase">
          {conflict ? "Conflict open" : "War Room"}
        </span>
      </div>
      {seats.map((seat, i) => {
        const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
        return (
          <div
            key={seat.id}
            className={`absolute flex w-24 -translate-1/2 flex-col items-center gap-1 text-center transition-opacity sm:w-40 ${seat.active ? "" : "opacity-45"}`}
            style={{ left: `${50 + 34 * Math.cos(angle)}%`, top: `${57 + 31 * Math.sin(angle)}%` }}
          >
            <Mascot
              color={seat.color}
              agent={seat.agents.length > 0}
              seed={hash(seat.id)}
              className="size-10 sm:size-14"
            />
            <span className="text-xs font-medium">
              {seat.name}
              {seat.role === "host" && (
                <span className="ml-1.5 font-mono text-[9px] tracking-wider text-dim uppercase">host</span>
              )}
            </span>
            {seat.agents.length > 0 && (
              <span
                className="rounded border px-1.5 py-0.5 font-mono text-[9.5px] tracking-wider uppercase"
                style={{ color: seat.color, borderColor: `${seat.color}66` }}
              >
                {seat.agents.join(" · ")}
              </span>
            )}
            {seat.working && <span className="line-clamp-2 w-full text-[11px] text-muted">{seat.working}</span>}
            {seat.files.length > 0 && (
              <span className="w-full truncate font-mono text-[10px] text-dim max-sm:hidden">
                {seat.files.join(", ")}
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
}
