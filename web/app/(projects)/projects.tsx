import { useEffect, useRef, useState } from "react";
import { TableScene } from "../../components/TableScene";
import { since } from "../../lib/seats";
import { type ProjectSummary } from "../../../rooms/project-summary.ts";
import type { Session } from "../../../rooms/types.ts";
import { AgentSetup, canSetUp } from "./agent-setup.tsx";
import { api } from "./ui.tsx";

function ProjectRow({ session }: { session: Session }) {
  const row = useRef<HTMLAnchorElement>(null);
  const [result, set] = useState<{ summary: ProjectSummary; at: number } | "error">();
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    let visible = false,
      busy = false;
    const controller = new AbortController();
    async function refresh() {
      if (!visible || document.hidden || busy) return;
      busy = true;
      try {
        const summary = await api<Partial<ProjectSummary> | null>(
          "/" + session.room + "/summary?progress=1",
          undefined,
          session.token,
          controller.signal,
        );
        if (
          typeof summary?.name !== "string" ||
          typeof summary.repo !== "string" ||
          !summary.progress ||
          typeof summary.progress.status !== "string" ||
          !Number.isFinite(summary.progress.last) ||
          !Array.isArray(summary.progress.members) ||
          !summary.progress.members.every((m) => typeof m.name === "string" && typeof m.online === "boolean")
        )
          throw Error("Missing progress");
        if (!controller.signal.aborted)
          set({ summary: { name: summary.name, repo: summary.repo, progress: summary.progress }, at: Date.now() });
      } catch {
        if (!controller.signal.aborted) set("error");
      } finally {
        busy = false;
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) void refresh();
    });
    observer.observe(element);
    const resume = () => void refresh();
    const timer = setInterval(resume, 60000);
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      observer.disconnect();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [session.room, session.token]);
  const summary = result && result !== "error" ? result.summary : undefined;
  const progress = summary?.progress;
  const members = progress?.members ?? [];
  const online = members.filter((m) => m.online).length;
  const ago =
    progress?.last && result && result !== "error"
      ? result.at - progress.last < 60000
        ? "Just now"
        : since(new Date(progress.last).toISOString(), result.at) + " ago"
      : "";
  return (
    <a className="project-row" ref={row} href={"#room=" + session.room}>
      <span className="stamp" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="23"
          height="23"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinejoin="round"
        >
          <path d="m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5" />
        </svg>
      </span>
      <span className="project-name">
        <strong>{summary?.name || session.name || "Untitled project"}</strong>
        <span>
          {summary?.repo.replace(/^https?:\/\/(?:www\.)?github\.com\//i, "") ||
            (progress ? String(online) + " of " + String(members.length) + " agents connected" : "")}
        </span>
      </span>
      <span className={"project-status" + (progress?.attention ? " attention" : "")}>
        {progress?.status ?? (result === "error" ? "Status unavailable" : "Checking status…")}
      </span>
      <span className="crew" aria-label={summary?.repo ? String(online) + " agents connected" : undefined}>
        {members.slice(0, 4).map((m, i) => (
          <i key={i} className={m.online ? "online" : ""} title={m.name + (m.online ? " · Connected" : "")}>
            {m.name.slice(0, 1).toUpperCase()}
          </i>
        ))}
        {members.length > 4 && <small>+{members.length - 4}</small>}
      </span>
      <small className="last-update">{ago}</small>
      <span className="arrow" aria-hidden="true">
        ↗
      </span>
    </a>
  );
}

export function Projects({
  sessions,
  open,
  recovery,
  enter,
}: {
  sessions: Session[];
  open: (dialog: string) => void;
  recovery: () => string;
  enter: (session: Session) => Promise<void>;
}) {
  const helped = canSetUp();
  return (
    <>
      <section className="project-intro">
        <div>
          <h1>Your war rooms.</h1>
          <p>
            {sessions.length
              ? "Pick up where your team left off."
              : "Start a project or join your team with an invite."}
          </p>
          {helped && <AgentSetup recovery={recovery} enter={enter} />}
          <div className="row">
            <button
              className={helped ? "text-action" : "primary"}
              onClick={() => {
                open("New War Room");
              }}
            >
              ＋ New room
            </button>
            <button
              className="text-action"
              onClick={() => {
                open("Join room");
              }}
            >
              Join room →
            </button>
          </div>
        </div>
        <TableScene compact />
      </section>
      <div className="row project-heading">
        <h2>Projects</h2>
        <small>{String(sessions.length).padStart(2, "0")}</small>
        <a className="web-only text-action ml-auto" href="/demo">
          Explore the demo →
        </a>
      </div>
      {[...new Set(sessions.map((s) => s.group || ""))].sort().map((group) => (
        <section key={group}>
          {group && <h3 className="mt-5 mb-3">{group}</h3>}
          <div className="rows">
            {sessions
              .filter((s) => (s.group || "") === group)
              .map((session) => (
                <ProjectRow key={session.room} session={session} />
              ))}
          </div>
        </section>
      ))}
      {!sessions.length && (
        <div className="panel row justify-between">
          <p>No projects on this device yet.</p>
          <a className="web-only text-action" href="/about#install">
            Install War Room ↗
          </a>
        </div>
      )}
      <footer className="row project-footer">
        <a href="#settings">Restore projects</a>
        <a href="/privacy">Privacy and rules</a>
        <a href="/privacy#report">Report a problem</a>
        <a className="web-only" href="/about#watch">
          Watch a public room ↗
        </a>
      </footer>
    </>
  );
}
