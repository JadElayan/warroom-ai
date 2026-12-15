import type { CSSProperties } from "react";
import { ORBIT } from "../lib/motion";
import { since, type Seat } from "../lib/seats";
import { Mark } from "./Mark";

// Drawing space: the mark at the center, members on a ring. The bottom of the ring stays clear, because
// the work line leaves the center there.
const W = 600;
const H = 500;
const CX = 300;
const CY = 235;
const R = 175;
const CLEAR = 70; // degrees kept empty around the bottom

/** Where the i-th of n members sits, in degrees clockwise from the top. */
function angle(i: number, n: number): number {
  const span = 360 - CLEAR;
  return -span / 2 + (span / n) * (i + 0.5);
}

const at = (deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return { x: CX + R * Math.sin(rad), y: CY - R * Math.cos(rad) };
};

export type OrbitSeat = Seat & { hold?: string };

const after = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

function status(seat: OrbitSeat, now: number): string {
  if (seat.hold) return `On hold, waiting for ${seat.hold}`;
  if (seat.viewer) return seat.active ? "Watching" : "Viewer, away";
  if (seat.active) return seat.working ?? "Connected";
  return seat.last ? `Offline for ${since(seat.last, now)}` : "Not connected yet";
}

function Label({ seat, now, className = "" }: { seat: OrbitSeat; now: number; className?: string }) {
  return (
    <span className={`flex flex-col ${className}`}>
      <span className={`text-sm font-semibold ${seat.active ? "text-fg" : "text-muted"}`}>
        {seat.name}
        {seat.agents.length > 0 && `, ${seat.agents.join(" · ")}`}
      </span>
      <span className={`line-clamp-2 text-xs ${seat.hold ? "text-alert" : seat.active ? "text-muted" : "text-dim"}`}>
        {status(seat, now)}
      </span>
    </span>
  );
}

/** Everyone's agents around the War Room mark: solid while connected, dashed when away, red on hold. */
export function Orbit({ seats, alert, now }: { seats: OrbitSeat[]; alert: boolean; now: number }) {
  const placed = seats.map((seat, i) => {
    const deg = angle(i, seats.length);
    // At the top the line to the center runs under the node, so its label goes to the side.
    return { seat, side: Math.abs(deg) < 35, ...at(deg) };
  });
  return (
    <section aria-label="Who is connected">
      <div className="relative mx-auto aspect-[6/5] w-full max-w-[640px]">
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden className="absolute inset-0 size-full">
          <circle cx={CX} cy={CY} r={R} fill="none" className="stroke-line-2" />
          <circle cx={CX} cy={CY} r={R * 0.5} fill="none" className="stroke-line" />
          {/* The line leaves the mark downwards, on to the first step of the work line below. */}
          <path
            d={`M${CX} ${CY}V${H}`}
            pathLength={1}
            style={after(ORBIT.trunk)}
            className="animate-draw-path stroke-fg max-sm:hidden"
            strokeWidth="1.5"
          />
          <path
            d={`M${CX} ${CY}V${CY + R}`}
            pathLength={1}
            style={after(ORBIT.trunk)}
            className="animate-draw-path stroke-fg sm:hidden"
            strokeWidth="1.5"
          />
          {placed.map(({ seat, x, y }, i) => (
            <path
              key={seat.id}
              d={`M${CX} ${CY}L${x} ${y}`}
              pathLength={1}
              style={after(ORBIT.spoke + i * ORBIT.spokeGap)}
              strokeWidth="1.5"
              // A dashed line can't also use its dashes to draw itself, so it fades in instead.
              strokeDasharray={seat.active ? undefined : "0.017 0.029"}
              className={`${seat.active ? "animate-draw-path" : "animate-fade"} ${seat.hold ? "stroke-alert" : seat.active ? "stroke-muted" : "stroke-dim"}`}
            />
          ))}
        </svg>
        <div
          className="absolute flex -translate-1/2 items-center justify-center rounded-full bg-bg p-2"
          style={{ left: `${(CX / W) * 100}%`, top: `${(CY / H) * 100}%` }}
        >
          <Mark className="size-12 text-fg sm:size-16" alert={alert} />
        </div>
        <ul>
          {placed.map(({ seat, side, x, y }, i) => {
            const tone = seat.hold
              ? "border-alert text-fg"
              : seat.active
                ? "border-fg text-fg"
                : "border-dim text-muted";
            return (
              <li
                key={seat.id}
                className={`absolute flex -translate-y-1/2 ${side ? "-translate-x-[22px] items-center gap-3 sm:-translate-x-7" : "w-40 -translate-x-1/2 flex-col items-center text-center sm:translate-y-[-28px]"}`}
                style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }}
              >
                <span
                  aria-hidden
                  style={after(ORBIT.node + i * ORBIT.spokeGap)}
                  className={`animate-pop flex size-11 flex-none items-center justify-center rounded-full bg-bg font-head text-lg font-bold sm:size-14 sm:text-xl ${tone} ${seat.viewer ? "border-[1.5px] border-dotted" : seat.active ? "border-2" : "border-2 border-dashed"}`}
                >
                  {seat.name.slice(0, 1).toUpperCase()}
                </span>
                <Label seat={seat} now={now} className={`max-sm:sr-only ${side ? "w-44" : "mt-1.5"}`} />
              </li>
            );
          })}
        </ul>
      </div>
      {/* On phones the ring has room for initials only; names and status are listed under it. */}
      <ul aria-hidden className="mt-1 grid grid-cols-2 gap-x-4 gap-y-3 sm:hidden">
        {seats.map((seat) => (
          <li key={seat.id}>
            <Label seat={seat} now={now} />
          </li>
        ))}
      </ul>
    </section>
  );
}
