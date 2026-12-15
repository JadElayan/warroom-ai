import type { CSSProperties } from "react";
import { since, type Seat } from "../lib/seats";
import { Mark } from "./Mark";
import { LINE_START_MS } from "./WorkLine";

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

/** Start an opening animation `ms` after the page draws. */
const after = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

export type OrbitSeat = Seat & { hold?: string };

function status(seat: OrbitSeat, now: number): string {
  if (seat.hold) return `On hold, waiting for ${seat.hold}`;
  if (seat.active) return seat.working ?? "Connected";
  return seat.last ? `Offline for ${since(seat.last, now)}` : "Not connected yet";
}

function Label({
  seat,
  now,
  className = "",
  style,
}: {
  seat: OrbitSeat;
  now: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span style={style} className={`flex flex-col ${className}`}>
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
          <circle cx={CX} cy={CY} r={R} fill="none" className="wf-fade stroke-line-2" />
          <circle cx={CX} cy={CY} r={R * 0.5} fill="none" className="wf-fade stroke-line" style={after(150)} />
          {/* The work line leaves the center, through the clear bottom of the ring, and runs on down the page. */}
          <line
            x1={CX}
            y1={CY}
            x2={CX}
            y2={H}
            pathLength={1}
            className="wf-draw stroke-fg max-sm:hidden"
            strokeWidth="1.5"
            style={after(LINE_START_MS - 450)}
          />
          <line
            x1={CX}
            y1={CY}
            x2={CX}
            y2={CY + R}
            pathLength={1}
            className="wf-draw stroke-fg sm:hidden"
            strokeWidth="1.5"
            style={after(LINE_START_MS - 450)}
          />
          {placed.map(({ seat, x, y }, i) => (
            <line
              key={seat.id}
              style={after(250 + i * 90)}
              {...(seat.active ? { pathLength: 1 } : {})}
              x1={CX}
              y1={CY}
              x2={x}
              y2={y}
              strokeWidth="1.5"
              strokeDasharray={seat.active ? undefined : "3 5"}
              className={`${seat.active ? "wf-draw" : "wf-fade"} ${seat.hold ? "stroke-alert" : seat.active ? "stroke-muted" : "stroke-dim"}`}
            />
          ))}
        </svg>
        <div
          className="absolute flex -translate-1/2 items-center justify-center rounded-full bg-bg p-2"
          style={{ left: `${(CX / W) * 100}%`, top: `${(CY / H) * 100}%` }}
        >
          <Mark className="wf-pop size-12 text-fg sm:size-16" alert={alert} />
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
                  style={after(450 + i * 90)}
                  className={`wf-pop flex size-11 flex-none items-center justify-center rounded-full border-2 bg-bg font-head text-lg font-bold sm:size-14 sm:text-xl ${tone} ${seat.active ? "" : "border-dashed"}`}
                >
                  {seat.name.slice(0, 1).toUpperCase()}
                </span>
                <Label
                  seat={seat}
                  now={now}
                  style={after(600 + i * 90)}
                  className={`wf-fade max-sm:sr-only ${side ? "w-44" : "mt-1.5"}`}
                />
              </li>
            );
          })}
        </ul>
      </div>
      {/* On phones the ring has room for initials only; names and status are listed under it. */}
      <ul aria-hidden className="mt-1 grid grid-cols-2 gap-x-4 gap-y-3 sm:hidden">
        {seats.map((seat, i) => (
          <li key={seat.id} className="wf-fade" style={after(600 + i * 90)}>
            <Label seat={seat} now={now} />
          </li>
        ))}
      </ul>
    </section>
  );
}
