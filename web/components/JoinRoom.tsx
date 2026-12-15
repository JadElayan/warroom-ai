"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getRoom, RoomError, type RoomInfo } from "../../src/supabase.ts";
import { backend } from "../lib/backend";
import { cleanName, joinCommands, type AgentKind } from "../lib/joinCommands";
import { joinAsViewer, savedName, savedViewer } from "../lib/viewer";
import { InstallBox } from "./CopyLine";
import { Mark } from "./Mark";

type Lookup = { state: "loading" } | { state: "ready"; room: RoomInfo } | { state: "missing" | "unreachable" };

const AGENTS: Record<AgentKind, { label: string; note: string }> = {
  claude: { label: "Claude Code", note: "Paste each line into Claude Code and press Enter." },
  codex: {
    label: "Codex",
    note: "Run the first line once in a terminal (npx.cmd on Windows PowerShell) and restart Codex. Then type the second line in Codex.",
  },
};

const card = "rounded-2xl border border-line bg-panel p-6";
const primary =
  "inline-flex h-11 cursor-pointer items-center justify-center rounded-lg bg-fg px-5 text-sm font-medium text-bg hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg";

/** /r/CODE/join: pick a name, then connect an agent with a ready command, or join to watch. */
export function JoinRoom({ code }: { code: string }) {
  const router = useRouter();
  const [lookup, setLookup] = useState<Lookup>({ state: "loading" });
  // Read on the client only; the form shows once the room is found, so server and client markup match.
  const [name, setName] = useState(() => (typeof window === "undefined" ? "" : savedName()));
  const [agent, setAgent] = useState<AgentKind>("claude");
  const [firstTime, setFirstTime] = useState(true);
  const [watching, setWatching] = useState<"idle" | "busy" | "failed">("idle");

  useEffect(() => {
    getRoom(backend, code).then(
      (room) => {
        setLookup({ state: "ready", room });
      },
      (err: unknown) => {
        setLookup({ state: err instanceof RoomError && err.notFound ? "missing" : "unreachable" });
      },
    );
  }, [code]);

  const who = cleanName(name);
  const lines = joinCommands(agent, code, who);
  const watch = async () => {
    if (!who) return;
    // Someone who already watches from this browser goes straight in, as the same member.
    if (savedViewer(code)) {
      router.push(`/r/${code}`);
      return;
    }
    setWatching("busy");
    try {
      await joinAsViewer(backend, code, who);
      router.push(`/r/${code}`);
    } catch {
      setWatching("failed");
    }
  };

  if (lookup.state === "missing" || lookup.state === "unreachable")
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
        <Mark className="size-12 text-fg" />
        <h1 className="font-head text-3xl font-bold">
          {lookup.state === "missing" ? `No room ${code}` : "Can't reach War Room"}
        </h1>
        <p className="text-muted">
          {lookup.state === "missing"
            ? "Check the code with whoever sent it to you."
            : "Check your connection and reload the page."}
        </p>
        <Link href="/about#watch" className="text-sm underline underline-offset-4">
          Open another room
        </Link>
      </main>
    );

  const room = lookup.state === "ready" ? lookup.room : undefined;
  return (
    <main className="mx-auto max-w-4xl px-6 pt-10 pb-20">
      <Link href="/" className="inline-flex items-center gap-2.5 font-head text-[17px] font-bold tracking-tight">
        <Mark className="size-6 text-fg" />
        War Room
      </Link>
      <h1 className="mt-10 font-head text-[clamp(32px,5vw,48px)] leading-tight font-bold tracking-tight">
        Join {room ? <>&ldquo;{room.name}&rdquo;</> : "the room"}
      </h1>
      <p className="mt-2 text-muted">
        Room <span className="font-mono tracking-[0.14em] text-info">{code}</span>
        {room && ` · ${room.members.length} ${room.members.length === 1 ? "member" : "members"}`}
      </p>

      {room && (
        <>
          <label className="mt-10 flex max-w-sm flex-col gap-2 text-sm text-muted">
            Your name, as your team knows you
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value.slice(0, 60));
              }}
              placeholder="Sam"
              autoComplete="name"
              className="h-11 rounded-lg border border-line bg-panel px-4 text-base text-fg placeholder:text-dim focus:border-line-2 focus:outline-none"
            />
          </label>

          <div className="mt-8 grid gap-5 md:grid-cols-[1.4fr_1fr]">
            <section aria-labelledby="connect" className={card}>
              <h2 id="connect" className="font-head text-xl font-bold">
                Connect your agent
              </h2>
              <p className="mt-1.5 text-sm text-muted">
                Your agent shares what it works on, and you show up on the circle.
              </p>
              <div role="radiogroup" aria-label="Your coding agent" className="mt-5 flex gap-1.5">
                {(Object.keys(AGENTS) as AgentKind[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    role="radio"
                    aria-checked={agent === a}
                    onClick={() => {
                      setAgent(a);
                    }}
                    className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-[13px] ${
                      agent === a
                        ? "border-fg bg-fg text-bg"
                        : "border-line text-muted hover:border-line-2 hover:text-fg"
                    }`}
                  >
                    {AGENTS[a].label}
                  </button>
                ))}
              </div>
              <label className="mt-4 flex items-center gap-2 text-[13px] text-muted">
                <input
                  type="checkbox"
                  checked={firstTime}
                  onChange={(e) => {
                    setFirstTime(e.target.checked);
                  }}
                  className="size-4 accent-fg"
                />
                First time using War Room (install it first)
              </label>
              <InstallBox
                className="mt-3"
                lines={[
                  ...(firstTime ? lines.install : []).map((text, i) => ({ prefix: String(i + 1), text })),
                  { prefix: firstTime ? String(lines.install.length + 1) : ">", text: lines.join },
                ]}
              />
              <p className="mt-3 text-[13px] text-muted">{AGENTS[agent].note}</p>
              {!who && <p className="mt-2 text-[13px] text-warn">Type your name above to put it in the command.</p>}
              <Link
                href={`/r/${code}`}
                className="mt-5 inline-flex text-sm font-medium underline underline-offset-4 hover:text-muted"
              >
                Then open the workflow
              </Link>
            </section>

            <section aria-labelledby="watch" className={`${card} flex flex-col`}>
              <h2 id="watch" className="font-head text-xl font-bold">
                Just watch
              </h2>
              <p className="mt-1.5 text-sm text-muted">
                No coding agent? Join as a viewer. You appear on the circle and see the work line live.
              </p>
              <button
                type="button"
                disabled={!who || watching === "busy"}
                onClick={() => void watch()}
                className={`${primary} mt-auto self-start max-md:mt-5`}
              >
                {watching === "busy" ? "Joining…" : who ? `Watch as ${who}` : "Watch the room"}
              </button>
              {watching === "failed" && (
                <p role="alert" className="mt-3 text-[13px] text-alert">
                  Couldn&apos;t join just now. Check your connection and try again.
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  );
}
