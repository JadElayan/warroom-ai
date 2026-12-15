import type { ReactNode } from "react";
import { advise } from "../../src/coordinator.ts";
import { who, type State } from "../../src/events.ts";

function Panel({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-line bg-panel p-4">
      <h2 className="mb-3 flex items-baseline justify-between font-mono text-[11px] tracking-[0.14em] text-muted uppercase">
        {title}
        <span className="text-dim">{count}</span>
      </h2>
      <ul className="space-y-2 text-[13.5px] break-words">{children}</ul>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <li className="text-muted">{children}</li>;
const STATUS = { todo: "text-muted", active: "text-info", done: "text-ok" } as const;

const ADVICE = {
  conflict: "text-alert",
  blocker: "text-warn",
  order: "text-muted",
  assign: "text-info",
  proof: "text-warn",
  start: "text-muted",
} as const;

/** The room's plan and record: coordinator advice, tasks, decisions, owners and blockers. */
export function RoomPanels({ state, people }: { state: State; people: readonly string[] }) {
  const tasks = [...state.tasks.values()];
  const decisions = state.active.slice(-12).reverse();
  const advice = advise(state, people);
  return (
    <div className="grid gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
      <section className="min-w-0 rounded-xl border border-info/35 bg-panel p-4 md:col-span-2 xl:col-span-4">
        <h2 className="mb-3 flex items-baseline justify-between font-mono text-[11px] tracking-[0.14em] text-info uppercase">
          Coordinator · what should happen next
          <span className="text-dim">{advice.length}</span>
        </h2>
        <ul className="space-y-1.5 text-[13.5px]">
          {advice.length === 0 && (
            <Empty>Nothing to coordinate: no conflicts, blockers, unassigned or unproven tasks.</Empty>
          )}
          {advice.map((a) => (
            <li key={`${a.kind}-${a.ref ?? a.text}`}>
              <span className={`mr-2 font-mono text-[10px] uppercase ${ADVICE[a.kind]}`}>{a.kind}</span>
              {a.text}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">
          Suggestions only. Any agent can send them to the people concerned with the War Room <code>coordinate</code>{" "}
          tool.
        </p>
      </section>
      <Panel title="Tasks" count={tasks.length}>
        {tasks.length === 0 && <Empty>No tasks yet. Ask your agent to split the goal into tasks.</Empty>}
        {tasks.map((t) => (
          <li key={t.id}>
            <span className={`mr-2 font-mono text-[10px] uppercase ${STATUS[t.status]}`}>{t.status}</span>
            {t.title}
            <div className="text-xs text-muted">
              {t.assignee ?? "unassigned"}
              {t.after && ` · after ${state.tasks.get(t.after)?.title ?? t.after}`}
              {t.acceptance && ` · done when ${t.acceptance}`}
              {t.preview?.startsWith("https://") ? (
                <>
                  {" · "}
                  <a href={t.preview} className="underline underline-offset-2" target="_blank" rel="noreferrer">
                    preview
                  </a>
                </>
              ) : (
                t.proof && ` · proof: ${t.proof}`
              )}
            </div>
          </li>
        ))}
      </Panel>
      <Panel title="Decisions" count={state.active.length}>
        {decisions.length === 0 && <Empty>No decisions yet.</Empty>}
        {decisions.map((d) => (
          <li key={d.id}>
            {d.text}
            <div className="text-xs text-muted">
              {who(d)}
              {d.area && ` · ${d.area}`}
            </div>
          </li>
        ))}
      </Panel>
      <Panel title="Conflicts" count={state.openConflicts.length}>
        {state.openConflicts.length === 0 && <Empty>None open.</Empty>}
        {state.openConflicts.map((c) => (
          <li key={c.id} className="text-alert">
            <span className="font-mono text-xs">{c.id}</span> {state.decisions.get(c.decision_a)?.text ?? c.decision_a}
            <span className="text-muted"> vs </span>
            {state.decisions.get(c.decision_b)?.text ?? c.decision_b}
            <div className="text-xs text-muted">{c.reason}</div>
          </li>
        ))}
      </Panel>
      <Panel title="Owners & blockers" count={state.owners.size + state.openBlockers.length}>
        {state.owners.size + state.openBlockers.length === 0 && <Empty>No owners or blockers.</Empty>}
        {state.openBlockers.map((b) => (
          <li key={b.id} className="text-warn">
            Blocked: {b.text}
            <div className="text-xs text-muted">{who(b)}</div>
          </li>
        ))}
        {[...state.owners.values()].map((o) => (
          <li key={o.id}>
            <span className="font-mono text-xs text-muted">{o.area}</span> {o.person}
          </li>
        ))}
      </Panel>
    </div>
  );
}
