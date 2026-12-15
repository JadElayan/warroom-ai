import type { ReactNode } from "react";
import { JoinForm } from "./JoinForm";

const CODE = "K7Q2XM";

/** A step's big number, title and one-line explanation. */
function Step({
  n,
  where,
  title,
  children,
  id,
}: {
  n: number;
  where: string;
  title: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <li
      id={id}
      className="relative flex min-w-0 scroll-mt-8 flex-col rounded-2xl border border-line-2 bg-panel p-7 sm:p-8"
    >
      <div className="flex items-center gap-4">
        <span
          aria-hidden
          className="grid size-14 flex-none place-items-center rounded-full bg-fg font-head text-3xl font-bold text-bg"
        >
          {n}
        </span>
        <span className="rounded-full border border-line-2 px-3 py-1 font-mono text-xs tracking-[0.08em] text-muted uppercase">
          {where}
        </span>
      </div>
      <h3 className="mt-6 mb-5 font-head text-[clamp(24px,2.4vw,30px)] leading-tight font-bold tracking-tight">
        <span className="sr-only">Step {n}: </span>
        {title}
      </h3>
      {children}
    </li>
  );
}

/** A tiny terminal showing what the user types and what comes back. */
function Prompt({ typed, reply }: { typed: string; reply: string[] }) {
  return (
    <div className="mb-5 rounded-xl border border-line bg-bg px-5 py-4 font-mono text-[15px] leading-7 break-words max-sm:text-sm">
      <div>
        <span className="text-muted select-none">&gt; </span>
        <b className="font-semibold">{typed}</b>
      </div>
      {reply.map((r) => (
        <div key={r} className="text-muted">
          {r}
        </div>
      ))}
    </div>
  );
}

const STRIP = [
  ["Create", "/warroom:create", "in your agent"],
  ["Join", `/warroom:join ${CODE}`, "in each teammate's agent"],
  ["Watch", "Open the room", "on this website"],
] as const;

/** The three steps as one slim bar under the header, so they show before any scrolling. */
export function StepStrip() {
  return (
    <div className="mx-auto mt-2 max-w-6xl px-6">
      <a
        href="#how"
        aria-label="How it works: 1 create a room in your agent, 2 teammates join with the code, 3 watch the room on this website"
        className="grid gap-px overflow-hidden rounded-xl border border-line-2 bg-line-2 hover:border-muted sm:grid-cols-3"
      >
        {STRIP.map(([verb, what, where], i) => (
          <span key={verb} className="flex items-center gap-3.5 bg-panel px-5 py-3.5">
            <span className="grid size-8 flex-none place-items-center rounded-full bg-fg font-head text-base font-bold text-bg">
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="block font-mono text-sm font-semibold whitespace-nowrap">{what}</span>
              <span className="block text-xs text-muted">
                {verb} {where}
              </span>
            </span>
          </span>
        ))}
      </a>
    </div>
  );
}

/** The three steps from install to watching the room, shown big right under the hero. */
export function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-4 border-t border-line py-24">
      <div className="mx-auto max-w-6xl px-6">
        <span className="inline-flex items-center gap-2 font-mono text-xs tracking-[0.08em] text-muted uppercase">
          <span className="size-1.5 rounded-full bg-fg" />
          How it works · 3 steps
        </span>
        <h2 className="mt-4 mb-5 font-head text-[clamp(36px,5vw,60px)] leading-[1.04] font-bold tracking-tight">
          Create. Join. Watch.
        </h2>
        <p className="max-w-[40em] text-lg text-muted">
          <b className="font-medium text-fg">The plugin does the work.</b> Everyone keeps talking to their own agent in
          Claude Code or Codex. This website is only a screen for watching the room.
        </p>

        <ol className="mt-12 grid gap-5 lg:grid-cols-3">
          <Step n={1} where="In your agent" title="Create a room, get a code">
            <Prompt typed="/warroom:create" reply={[`✓ room ${CODE} created`, "send this code to your team"]} />
            <p className="text-[15px] text-muted">
              One person runs it in Claude Code or Codex and gets a 6-letter code.
            </p>
          </Step>

          <Step n={2} where="In their agents" title="Teammates join with the code">
            <Prompt
              typed={`/warroom:join ${CODE}`}
              reply={["✓ joined · 3 in the room", "sharing prompts, edits, tasks"]}
            />
            <p className="text-[15px] text-muted">
              From then on the plugin sends what every agent is doing (prompts, edits, tasks, decisions, conflicts) to
              the shared room. In Codex: <code className="font-mono text-xs text-fg">$war-room join {CODE}</code>.
            </p>
          </Step>

          <Step n={3} id="watch" where="On this website" title="Anyone opens the room to watch">
            <div className="mb-5 rounded-xl border border-line bg-bg p-4">
              <JoinForm />
            </div>
            <p className="text-[15px] text-muted">
              Type the same code to open a live, read-only view: the Workflow, the plan and the feed. Put it on a
              projector.
            </p>
          </Step>
        </ol>

        <p className="mt-6 rounded-xl border border-line px-5 py-4 text-[15px] text-muted">
          <b className="font-medium text-fg">You can&apos;t join or change anything from the website.</b> Joining and
          working happen through the plugin. Not installed yet? Paste the two lines at the top of this page into Claude
          Code first.
        </p>
      </div>
    </section>
  );
}
