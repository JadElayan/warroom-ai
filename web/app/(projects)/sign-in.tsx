import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopAccount, DesktopAgent } from "../../../rooms/bridge.ts";
import { prefer, preferences } from "../../lib/preferences.ts";
import { DetectionChoice } from "./detection.tsx";
import { label } from "./desktop.tsx";

const install = {
  claude: "https://code.claude.com/docs/en/setup",
  codex: "https://developers.openai.com/codex/cli",
};
// Apps before 2.18 can't tell. Connecting a room still explains what is missing.
const unknown: DesktopAccount[] = [
  { agent: "claude", status: "ready" },
  { agent: "codex", status: "ready" },
];

/** The agents on this computer. Undefined while checking, and always in a browser. */
export function useAccounts() {
  const [accounts, set] = useState<DesktopAccount[]>();
  const check = useCallback(() => {
    const bridge = window.warroomDesktop;
    if (bridge) void (bridge.accounts?.() ?? Promise.resolve(unknown)).then(set, () => undefined);
  }, []);
  useEffect(check, [check]);
  return { accounts, set, check };
}

/** Whether the app can skip the sign-in screen. While accounts are being checked, trust the last launch. */
export function signedIn(accounts?: DesktopAccount[]) {
  const { agent, integration } = preferences();
  if (!agent || integration === undefined) return false;
  return !accounts || accounts.some((a) => a.agent === agent && a.status === "ready");
}

/** One sign-in for the whole app. Every room uses these choices when its folder is connected. */
export function SignIn({
  found,
  action,
  done,
}: {
  found: ReturnType<typeof useAccounts>;
  action: string;
  done: () => void;
}) {
  const { accounts, set, check } = found;
  const [saved] = useState(preferences);
  const [picked, pick] = useState(saved.agent),
    [integration, detect] = useState(saved.integration),
    [react, detectReact] = useState(saved.react ?? false),
    [waiting, wait] = useState<DesktopAgent>(),
    [error, fail] = useState("");
  const latest = useRef(0);
  const ready = accounts?.filter((a) => a.status === "ready") ?? [];
  const agent = (ready.find((a) => a.agent === picked) ?? ready[0])?.agent;
  async function signIn(using: DesktopAgent) {
    const attempt = ++latest.current;
    wait(using);
    fail("");
    const next = await window.warroomDesktop?.signIn?.(using).catch(() => undefined);
    if (attempt !== latest.current) return;
    wait(undefined);
    if (next) set(next);
    if (next?.some((a) => a.agent === using && a.status === "ready")) pick(using);
    else fail(label(using) + " isn’t signed in yet. Try again and finish in your browser.");
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!agent || integration === undefined) return;
        const data = new FormData(e.currentTarget);
        prefer({
          person: (data.get("person") as string).trim(),
          agent,
          integration,
          react,
          steps: data.has("steps"),
          resume: data.has("resume"),
        });
        done();
      }}
    >
      <div className="rows agents" role="group" aria-label="Your agent">
        {(accounts ?? unknown).map(({ agent: option, status }) => (
          <div key={option} className="row">
            <span>
              <strong>{label(option)}</strong>
              <small role="status">
                {!accounts
                  ? "Checking…"
                  : waiting === option
                    ? "Finish signing in in your browser"
                    : { ready: "Signed in", "signed-out": "Signed out", missing: "Not on this computer" }[status]}
              </small>
            </span>
            {accounts &&
              (status === "ready" ? (
                <button
                  type="button"
                  aria-pressed={agent === option}
                  onClick={() => {
                    pick(option);
                  }}
                >
                  {agent === option ? "✓ Using this" : "Use this"}
                </button>
              ) : status === "missing" ? (
                <a className="text-action" target="_blank" rel="noreferrer" href={install[option]}>
                  Install ↗
                </a>
              ) : (
                <button type="button" className={agent ? "" : "primary"} onClick={() => void signIn(option)}>
                  {waiting === option ? "Open browser again" : "Sign in"}
                </button>
              ))}
          </div>
        ))}
      </div>
      {accounts?.some((a) => a.status === "missing") && (
        <button type="button" className="text-action self-start" onClick={check}>
          Check again
        </button>
      )}
      {error && (
        <p role="alert" className="text-ember">
          {error}
        </p>
      )}
      <label>
        Your name (optional)
        <input name="person" defaultValue={saved.person} maxLength={60} placeholder="How teammates see you" />
      </label>
      <DetectionChoice value={integration} choose={detect} react={react} chooseReact={detectReact} />
      <details className="rounded-lg border border-edge p-4">
        <summary className="cursor-pointer">More options</summary>
        <div className="stack mt-4">
          <label className="row">
            <input type="checkbox" name="steps" className="!w-auto" defaultChecked={saved.steps} />
            Share prompts, plan steps and explicit decisions
          </label>
          <small>Up to 180 characters per prompt plus short plan titles. Keep sensitive information out.</small>
          <label className="row">
            <input type="checkbox" name="resume" className="!w-auto" defaultChecked={saved.resume} />
            Let my private chat continue my latest conversation in each folder
          </label>
        </div>
      </details>
      <button className="primary" disabled={!agent || integration === undefined}>
        {action}
      </button>
      <small>
        These choices apply to each folder you connect. File paths are shared with that room, and the War Room plugin is
        added to your agent so clashing edits can be stopped before they happen.
      </small>
    </form>
  );
}
