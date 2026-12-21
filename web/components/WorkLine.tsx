"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { endTimes, stepTimes } from "../lib/motion";
import type { Step, WorkItem, WorkStatus } from "../lib/workflow";

/** Start an animation after `ms`, lasting `dur` where it takes one (see animate-* in globals.css). */
const after = (ms: number | undefined, dur?: number): CSSProperties | undefined =>
  ms === undefined ? undefined : ({ "--d": `${ms}ms`, ...(dur ? { "--dur": `${dur}ms` } : {}) } as CSSProperties);

const time = (ts: string) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Status always as a word, never by color alone. */
function statusWord(item: WorkItem): string {
  if (item.status === "merged") return `${item.commits.length ? "Committed" : "Done"} ${time(item.updatedAt)}`;
  if (item.status === "working") return "Working now";
  if (item.status === "hold") return "On hold";
  return "Up next";
}

function changedLabel(item: WorkItem): string {
  if (item.waitingOn) return "Waiting for";
  if (item.status === "merged") return "Changed";
  if (item.status === "working") return "Changing";
  if (item.status === "hold") return "Ready to commit";
  return "Done when";
}

const BORDER: Record<WorkStatus, string> = {
  merged: "border-line-2",
  working: "border-fg",
  hold: "border-alert",
  next: "border-dashed border-line-2",
};

/** Everything behind one bubble: each prompt, the task it belongs to and its commits. */
function History({ item }: { item: WorkItem }) {
  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3 text-[13px]">
      {item.task && (
        <p>
          <span className="text-muted">Task:</span> {item.task}
        </p>
      )}
      {item.prompts.length > 0 ? (
        <ol className="list-decimal space-y-1 pl-5 marker:text-dim">
          {item.prompts.map((p, i) => (
            <li key={i} className="break-words">
              {p}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted">No prompts shared for this work.</p>
      )}
      {item.commits.length > 0 && (
        <p className="font-mono text-[11.5px] text-muted">Commits: {item.commits.join(", ")}</p>
      )}
      {item.files.length > 3 && (
        <p className="font-mono text-[11.5px] break-words text-muted">{item.files.join(", ")}</p>
      )}
    </div>
  );
}

function Bubble({ item, side, delay }: { item: WorkItem; side: "left" | "right"; delay?: number }) {
  const [open, setOpen] = useState(false);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    <article
      aria-label={`Step ${item.step}: ${item.member}, ${statusWord(item)}`}
      style={after(delay)}
      className={`flex gap-3.5 rounded-panel border bg-panel p-5 sm:gap-4 sm:p-6 ${BORDER[item.status]} ${side === "left" ? "max-sm:animate-slide-r sm:animate-slide-l" : "animate-slide-r"}`}
    >
      <span
        aria-hidden
        className={`flex size-10 flex-none items-center justify-center rounded-full border-2 font-head font-bold max-sm:hidden ${item.status === "hold" ? "border-alert" : "border-fg"}`}
      >
        {item.member.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-3 text-[13px]">
          <span className="font-semibold">
            {item.member}
            {item.agent && `, ${item.agent}`}
          </span>
          <span className={`ml-auto flex-none text-xs ${item.status === "hold" ? "text-alert" : "text-muted"}`}>
            {statusWord(item)}
          </span>
        </p>
        <p className="mt-1.5 font-head text-lg leading-snug font-medium break-words sm:text-xl">
          &ldquo;{item.asked}&rdquo;
        </p>
        {item.changed && (
          <p className="mt-2 text-[13px] break-words">
            <span className="text-muted">{changedLabel(item)}:</span> {item.changed}
          </p>
        )}
        {item.files.length > 0 && (
          <p className="mt-1.5 truncate font-mono text-[11.5px] text-muted">
            {item.files.slice(0, 3).join(", ")}
            {item.files.length > 3 && ` +${item.files.length - 3}`}
          </p>
        )}
        {item.prompts.length + item.commits.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
            className="mt-2.5 cursor-pointer rounded-control border border-line px-3 py-1 text-xs text-muted hover:border-line-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
          >
            {open ? "Hide" : "Show"} {plural(item.prompts.length, "prompt")}
            {item.commits.length > 0 && `, ${plural(item.commits.length, "commit")}`}
          </button>
        )}
        {open && <History item={item} />}
      </div>
    </article>
  );
}

const started = (s: Step | undefined) => Boolean(s?.items.some((i) => i.status === "merged" || i.status === "working"));
const segment = (solid: boolean) => `w-0 border-l-[1.5px] ${solid ? "border-fg" : "border-dashed border-dim"}`;

function StepNode({ step, delay }: { step: Step; delay?: number }) {
  const status = step.items.some((i) => i.status === "hold")
    ? "hold"
    : step.items.some((i) => i.status === "working")
      ? "working"
      : step.items.every((i) => i.status === "merged")
        ? "merged"
        : "next";
  const look = {
    merged: "border-fg bg-fg text-bg",
    working: "border-fg bg-bg text-fg ring-2 ring-fg ring-offset-4 ring-offset-bg",
    hold: "border-alert bg-bg text-alert",
    next: "border-dashed border-muted bg-bg text-muted",
  }[status];
  return (
    <span
      style={after(delay)}
      className={`animate-pop z-10 flex size-9 flex-none items-center justify-center rounded-full border-[1.5px] font-head text-sm font-bold ${look}`}
    >
      {step.step}
    </span>
  );
}

/**
 * Holds a step's drawing until it scrolls into view, so scrolling down plays the line on to each step
 * instead of it having finished out of sight. Returns how far to pull the step's opening times forward
 * (ms), so a step seen late starts drawing at once, or null while it is out of view.
 */
function useSeen<T extends Element>(start: number) {
  const ref = useRef<T>(null);
  const [shift, setShift] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    const mounted = performance.now();
    const show = () => {
      setShift(Math.min(start, performance.now() - mounted));
    };
    if (!el || typeof IntersectionObserver === "undefined") {
      show();
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        show();
        io.disconnect();
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, [start]);
  return { ref, shift };
}

/**
 * One step: its number on the line, and its work branching off to the sides. On phones the line runs
 * down the left edge and every bubble sits to its right. `at` times the opening animation; without it
 * (after the opening) new work just slides in.
 */
function StepRow({ step, next, at: opening }: { step: Step; next?: Step; at?: ReturnType<typeof stepTimes> }) {
  // The times it mounted with: a step still out of view when the opening ends keeps its order.
  const [planned] = useState(opening);
  const { ref, shift } = useSeen<HTMLLIElement>(planned?.top ?? 0);
  const at = planned && {
    ...planned,
    top: planned.top - (shift ?? 0),
    node: planned.node - (shift ?? 0),
    arms: planned.arms - (shift ?? 0),
    work: planned.work - (shift ?? 0),
    bottom: planned.bottom - (shift ?? 0),
  };
  const left = step.items.filter((_, i) => (step.step % 2 === 1 ? i % 2 === 0 : i % 2 === 1));
  const right = step.items.filter((i) => !left.includes(i));
  const arm = "absolute top-1/2 h-0 border-t-[1.5px] border-line-2";
  const work = (i: number) => (at ? at.work + i * 90 : undefined);
  return (
    <li
      ref={ref}
      className={`grid grid-cols-[40px_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_80px_minmax(0,1fr)] ${shift === null ? "wait-in-view" : ""}`}
    >
      <h3 className="sr-only">Step {step.step}</h3>
      <div className="col-start-1 row-span-2 row-start-1 flex flex-col items-center sm:col-start-2 sm:row-span-1">
        <span
          style={after(at?.top, at && at.period / 2)}
          className={`animate-draw-y h-7 flex-none sm:h-auto sm:flex-1 ${segment(started(step))}`}
        />
        <div className="relative flex w-full justify-center">
          {left.length > 0 && (
            <span
              aria-hidden
              style={after(at?.arms)}
              className={`${arm} animate-draw-x-l right-1/2 left-0 max-sm:hidden`}
            />
          )}
          <span
            aria-hidden
            style={after(at?.arms)}
            className={`${arm} animate-draw-x-r right-0 left-1/2 ${right.length ? "" : "sm:hidden"}`}
          />
          <StepNode step={step} delay={at?.node} />
        </div>
        <span
          style={after(at?.bottom, at && at.period / 2)}
          className={`animate-draw-y flex-1 ${segment(started(next))}`}
        />
      </div>
      <div className="col-start-2 row-start-1 flex flex-col justify-center gap-3 py-3 max-sm:pl-2 sm:col-start-1">
        {left.map((item, i) => (
          <Bubble key={item.id} item={item} side="left" delay={work(i)} />
        ))}
      </div>
      <div className="col-start-2 row-start-2 flex flex-col justify-center gap-3 py-3 max-sm:pl-2 max-sm:empty:hidden sm:col-start-3 sm:row-start-1">
        {right.map((item, i) => (
          <Bubble key={item.id} item={item} side="right" delay={work(left.length + i)} />
        ))}
      </div>
    </li>
  );
}

/** True until the opening animation has played, so work that arrives later doesn't wait its turn. */
function useOpening(steps: number): boolean {
  const [opening, setOpening] = useState(true);
  const [total] = useState(() => endTimes(steps).done);
  useEffect(() => {
    const timer = setTimeout(() => {
      setOpening(false);
    }, total);
    return () => {
      clearTimeout(timer);
    };
  }, [total]);
  return opening;
}

/** The work line: one line down the page, numbered steps, ending at the goal. */
export function WorkLine({ steps, goal }: { steps: Step[]; goal?: string }) {
  const opening = useOpening(steps.length);
  const end = opening ? endTimes(steps.length) : undefined;
  return (
    <section aria-label="Order of work">
      {steps.length === 0 && (
        <p className="mx-auto max-w-md py-8 text-center text-sm text-muted">
          No work on the line yet. Ask your agent to split the goal into tasks; each task becomes a bubble here.
        </p>
      )}
      <ol>
        {steps.map((step, i) => (
          <StepRow
            key={step.step}
            step={step}
            next={steps[i + 1]}
            at={opening ? stepTimes(i, steps.length) : undefined}
          />
        ))}
      </ol>
      <div className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-2 sm:flex sm:flex-col sm:items-center">
        <span style={after(end?.line)} className={`animate-draw-y h-8 justify-self-center sm:h-10 ${segment(false)}`} />
        <div style={after(end?.goal)} className="animate-pop col-span-2 flex items-center gap-3 sm:flex-col">
          <span
            aria-hidden
            className="flex size-10 flex-none items-center justify-center rounded-full border-[1.5px] border-dashed border-muted font-mono text-[10px] text-muted sm:hidden"
          >
            End
          </span>
          <p className="max-w-60 text-sm text-muted sm:flex sm:size-40 sm:items-center sm:justify-center sm:rounded-full sm:border-[1.5px] sm:border-dashed sm:border-muted sm:p-5 sm:text-center sm:font-head sm:text-fg">
            <span className="line-clamp-4">{goal ?? "Set a goal so the line has an end"}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
