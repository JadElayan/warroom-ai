import Link from "next/link";
import type { ReactNode } from "react";
import { InstallBox } from "../components/CopyLine";
import { JoinForm } from "../components/JoinForm";

const REPO = "https://github.com/JadElayan/warroom-ai";
const GUIDE = `${REPO}/blob/main/docs/HOW-IT-WORKS.md`;
const CLAUDE_INSTALL = [
  { prefix: "1", text: "/plugin marketplace add JadElayan/warroom-ai" },
  { prefix: "2", text: "/plugin install warroom@warroom-ai" },
];

const STEPS = [
  ["Everyone installs it once", "One command in Claude Code or Codex. No account, no server, no API key."],
  ["One person creates a room", "/warroom:create gives a 6-character code. Teammates type /warroom:join K7Q2XM."],
  [
    "Agents share as they work",
    "What each agent is on, which files it edits, and every decision reach everyone, live.",
  ],
  ["Clashes get stopped", "A choice that contradicts an earlier one is flagged before any file changes."],
] as const;

const COMMANDS = [
  ["/warroom:create", "Create a room and get the code your team joins with"],
  ['/warroom:decide "…"', "Log a decision and check it against everything the team already decided"],
  ['/warroom:task "…" for Ana', "Add a task with an acceptance check"],
  ["/warroom:brief", "Blockers, goal, tasks, owners, conflicts, recent decisions, and who is on what"],
  ["/warroom:resolve <id> A|B", "Settle a conflict. The outcome replaces both sides"],
  ["/warroom:room", "The live feed, and exactly what you share"],
] as const;

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 font-mono text-xs tracking-[0.08em] text-muted uppercase">
      <span className="size-1.5 rounded-full bg-fg" />
      {children}
    </span>
  );
}

function Section({ id, children, className = "" }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={`border-t border-line py-24 ${className}`}>
      <div className="mx-auto max-w-6xl px-6">{children}</div>
    </section>
  );
}

const h2 = "font-head text-[clamp(32px,4vw,48px)] leading-[1.08] font-bold tracking-tight mt-4 mb-5";
const sub = "max-w-[40em] text-lg text-muted";
const btn =
  "inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm font-medium hover:border-line-2 hover:bg-panel-2";
const primary = "inline-flex h-10 items-center rounded-lg bg-fg px-4 text-sm font-medium text-bg hover:bg-neutral-200";

function Terminal({ title, lines }: { title: string; lines: { text: string; tone?: "muted" | "alert" }[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel font-mono text-sm leading-7 [&+&]:mt-4">
      <div className="flex justify-between border-b border-line px-3.5 py-2.5 text-xs text-muted">{title}</div>
      <pre className="px-5 py-4 whitespace-pre-wrap">
        {lines.map((l) => (
          <span
            key={l.text}
            className={`block ${l.tone === "muted" ? "text-muted" : l.tone === "alert" ? "text-alert" : ""}`}
          >
            {l.text}
          </span>
        ))}
      </pre>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <div
        aria-hidden
        className="grid-bg pointer-events-none fixed inset-0 -z-10 opacity-25 [mask-image:radial-gradient(ellipse_at_50%_0%,#000_0%,transparent_70%)]"
      />
      <header className="mx-auto flex h-18 max-w-6xl items-center justify-between px-6">
        <Link href="/" aria-label="War Room home">
          <img src="/media/warroom-logo-dark.svg" alt="War Room" className="h-7" />
        </Link>
        <nav className="flex items-center gap-6 text-sm text-muted">
          <a href="#how" className="hover:text-fg max-sm:hidden">
            How it works
          </a>
          <a href="#open" className="hover:text-fg max-sm:hidden">
            Open a room
          </a>
          <Link href="/demo" className="hover:text-fg">
            Demo
          </Link>
          <a href={REPO} className={btn}>
            GitHub
          </a>
        </nav>
      </header>

      <main>
        <div className="mx-auto grid max-w-6xl items-center gap-16 px-6 pt-16 pb-24 lg:grid-cols-[1.15fr_.85fr]">
          <div className="min-w-0">
            <Eyebrow>Claude Code · Codex · any MCP agent · free and open source</Eyebrow>
            <h1 className="mt-5 mb-6 font-head text-[clamp(44px,6.2vw,76px)] leading-[1.02] font-bold tracking-[-0.035em]">
              One room for your team&apos;s AI agents.
            </h1>
            <p className="mb-9 max-w-[34em] text-[19px] text-muted">
              Every teammate&apos;s agent forgets what the others were told.{" "}
              <b className="font-medium text-fg">War Room puts them in one room</b> with a shared goal, decisions, tasks
              and a live feed, and stops two agents before they build opposite things.
            </p>
            <InstallBox lines={CLAUDE_INSTALL} />
            <p className="mt-3 mb-7 text-[13px] text-muted">
              Paste each line into Claude Code and press Enter, in order. Then{" "}
              <code className="font-mono text-xs text-fg">/warroom:create</code> and send your team the code.
            </p>
            <div className="flex flex-wrap gap-3">
              <a className={primary} href={REPO}>
                View on GitHub
              </a>
              <a className={btn} href={GUIDE}>
                Read the 2-minute guide
              </a>
            </div>
          </div>
          <div className="relative aspect-[9/16] w-[min(340px,100%)] justify-self-center overflow-hidden rounded-[28px] border border-line bg-black shadow-[0_0_0_8px_#0f0f0f,0_40px_120px_rgba(255,255,255,.06)]">
            <video
              src="/media/warroom-demo.mp4"
              poster="/media/poster.jpg"
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              aria-label="30-second War Room demo: Ana's agent picks a blue button, Ben's picks green, War Room flags the conflict and Ben settles it"
              className="block size-full object-cover"
            />
          </div>
        </div>

        <Section>
          <div className="grid items-center gap-14 lg:grid-cols-2">
            <div>
              <Eyebrow>The problem</Eyebrow>
              <h2 className={h2}>Zero shared memory.</h2>
              <p className={sub}>
                You talk to your agent. Your teammate talks to theirs. Neither agent hears the other. Ana says the
                signup button is blue, Ben says green, and both agents happily ship it. You find out when the code
                collides.
              </p>
            </div>
            <div>
              <Terminal
                title="ana · claude"
                lines={[
                  { text: "> make the signup button blue" },
                  { text: "● warroom · decide", tone: "muted" },
                  { text: "✓ logged d-7c21e0aa · ui" },
                  { text: "  0 conflicts · editing Button.tsx", tone: "muted" },
                ]}
              />
              <Terminal
                title="ben · codex"
                lines={[
                  { text: "> make the signup button green" },
                  { text: "● warroom · decide", tone: "muted" },
                  { text: "● CONFLICT c-91e4b2f0 with Ana's d-7c21e0aa", tone: "alert" },
                  { text: "  stopped before any file changed", tone: "muted" },
                ]}
              />
            </div>
          </div>
        </Section>

        <Section id="how">
          <Eyebrow>How it works</Eyebrow>
          <h2 className={h2}>One code. Every agent in the room.</h2>
          <p className={sub}>No new app to live in. You keep talking to your agent the way you already do.</p>
          <ol className="mt-12 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(([title, body], i) => (
              <li key={title} className="bg-bg px-6 pt-7 pb-8">
                <span className="font-mono text-xs text-muted">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="mt-4 mb-2.5 font-head text-xl font-bold">{title}</h3>
                <p className="text-[15px] text-muted">{body}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section>
          <Eyebrow>Built to stay out of the way</Eyebrow>
          <h2 className={h2}>Free, and nothing to run.</h2>
          <div className="mt-12 grid gap-6 lg:grid-cols-3">
            {[
              ["No server to run", "Rooms live in a free hosted database. Your code stays in your repo."],
              ["No API key", "Each teammate's own agent runs the conflict checks. Nobody shares a secret."],
              ["Any agent", "Claude Code, Codex, Cursor, Gemini CLI: anything that speaks MCP joins the same room."],
            ].map(([big, body]) => (
              <div key={big} className="rounded-xl border border-line p-7">
                <div className="font-head text-[28px] leading-none font-bold tracking-tight">{big}</div>
                <p className="mt-3 text-[15px] text-muted">{body}</p>
              </div>
            ))}
          </div>
          <table className="mt-10 w-full border-collapse text-[15px]">
            <tbody>
              {COMMANDS.map(([cmd, what]) => (
                <tr key={cmd} className="border-b border-line align-top">
                  <td className="w-px py-3.5 pr-8 font-mono text-sm whitespace-nowrap max-sm:whitespace-normal">
                    {cmd}
                  </td>
                  <td className="py-3.5 text-muted">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section>
          <div className="grid items-center gap-14 lg:grid-cols-2">
            <div>
              <Eyebrow>Claude Code + Codex</Eyebrow>
              <h2 className={h2}>Claude and Codex in one room.</h2>
              <p className={sub}>
                Every entry says which agent wrote it, and if your Claude and your Codex decide opposite things, War
                Room stops them the same way it stops two teammates.
              </p>
            </div>
            <div>
              <InstallBox lines={[{ prefix: "$", text: "npx -y github:JadElayan/warroom-ai codex" }]} />
              <p className="mt-3 text-[13px] text-muted">
                Run it once in a terminal, then restart Codex. On Windows PowerShell, type{" "}
                <code className="font-mono text-xs text-fg">npx.cmd</code> instead of{" "}
                <code className="font-mono text-xs text-fg">npx</code>. In Codex, type{" "}
                <code className="font-mono text-xs text-fg">$war-room join K7Q2XM</code>.
              </p>
            </div>
          </div>
        </Section>

        <Section id="open">
          <div className="grid items-center gap-14 lg:grid-cols-2">
            <div>
              <Eyebrow>The room, on a screen</Eyebrow>
              <h2 className={h2}>Watch your team at the table.</h2>
              <p className={sub}>
                Every member and their agent at one table: what each is working on, the plan, every decision, and
                conflicts in red. Put it on a projector during the hackathon.
              </p>
            </div>
            <JoinForm />
          </div>
        </Section>

        <Section className="text-center">
          <h2 className={h2}>Get your team in one room.</h2>
          <p className={`${sub} mx-auto`}>Install it, create a room, and send your teammates the code.</p>
          <InstallBox lines={CLAUDE_INSTALL} className="mx-auto mt-8 mb-5 text-left" />
          <div className="flex flex-wrap justify-center gap-3">
            <a className={primary} href={REPO}>
              Star on GitHub
            </a>
            <a className={btn} href={GUIDE}>
              Read the guide
            </a>
          </div>
        </Section>
      </main>

      <footer className="border-t border-line pt-8 pb-12 text-[13px] text-muted">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-4 px-6">
          <span>War Room · MIT licensed</span>
          <span className="flex gap-2">
            <a href={REPO} className="hover:text-fg">
              GitHub
            </a>
            ·
            <a href={GUIDE} className="hover:text-fg">
              Guide
            </a>
            ·
            <a href={`${REPO}/issues`} className="hover:text-fg">
              Report a problem
            </a>
          </span>
        </div>
      </footer>
    </>
  );
}
