import { createInterface } from "node:readline";
import { randomBytes, createHash } from "node:crypto";
import { basename, isAbsolute } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { statSync, realpathSync } from "node:fs";
import * as z from "zod/v4";
import { listenChat } from "./chat.ts";
import { connect, activity, leave, sync } from "./room.ts";
import { sharedObservations } from "./project-map.ts";
import { board, change, readRoom, writeRoom, request } from "./connection.ts";
import { codexReply, claudeReply, executable } from "./adapters.ts";
import { latestSession, validThread } from "./session-choice.ts";
import { runSteps } from "./desktop-run.ts";
import { sharedBranch, shareWork } from "./share-work.ts";
import { reviewEdit } from "./desktop-edit.ts";
import { observeCheckout } from "./desktop-watch.ts";
import type { DesktopRun } from "../rooms/bridge.ts";
import type { Desktop } from "../rooms/types.ts";

const origin = process.env.WARROOM_ORIGIN || "https://warroom-ai-flax.vercel.app";
const input = z.object({
  folder: z.string().max(1024),
  agent: z.enum(["claude", "codex"]),
  link: z.string().max(1024),
  thread: z.string().max(64),
  remembered: z.string().max(64),
  steps: z.boolean(),
  integration: z.boolean().optional(),
  react: z.boolean().optional(),
  watch: z.boolean().default(false),
});
const send = (body: object) => process.stdout.write(JSON.stringify(body) + "\n");
let pending: ((value: string) => void) | undefined;
let promptId = "";
function confirm(body: object) {
  return new Promise<string>((resolve) => {
    const timer = setTimeout(() => {
      pending = undefined;
      resolve("");
    }, 240000);
    pending = (value) => {
      clearTimeout(timer);
      pending = undefined;
      resolve(value);
    };
    promptId = randomBytes(16).toString("hex");
    send({ ...body, promptId });
  });
}
let close: ((unlink: boolean) => Promise<void>) | undefined;
let work: (() => void) | undefined;
let running: AbortController | undefined;
/** Settles when the last run has let go of the folder. */
let released = Promise.resolve();
let connecting = false;
async function start(data: z.infer<typeof input>) {
  const { agent, thread, remembered, steps } = data;
  try {
    executable(agent);
  } catch {
    send({ type: "missing" });
    return;
  }
  if (!isAbsolute(data.folder) || !statSync(data.folder).isDirectory()) throw Error();
  const folder = realpathSync(data.folder);
  if (thread && !validThread(thread)) throw Error();
  const existing = readRoom(folder);
  const pairing = data.link.startsWith(origin + "/") ? data.link.slice(origin.length) : "";
  if (data.link && (remembered || !/^\/#room=[0-9a-f]{16}&pair=[0-9a-f]{48}$/.test(pairing))) throw Error();
  const b = data.link
    ? await connect(
        folder,
        {
          invite: data.link,
          switch_room: true,
          share_steps: steps,
          share_prompts: steps,
          share_integration: data.integration,
          share_react: data.react,
        },
        agent,
      )
    : existing;
  if (!b?.paired || b.origin !== origin) throw Error();
  const consent = createHash("sha256")
    .update(
      JSON.stringify([
        b.token,
        agent,
        folder,
        thread,
        data.watch,
        ...(data.integration ? [true] : []),
        ...(data.react ? ["react"] : []),
      ]),
    )
    .digest("hex");
  if (remembered && remembered !== consent) throw Error();
  const id = randomBytes(16).toString("hex");
  const local = () => {
    if (stopping || readRoom(folder)?.token !== b.token) throw Error("Pairing changed");
  };
  const check = async () => {
    local();
    const status = await request<{ desktop?: Desktop }>(origin, "/" + b.room + "/chat?status=1", undefined, b);
    if (status.desktop?.id !== id) throw Error("Desktop changed");
  };
  const branch = await sharedBranch(folder, b.room);
  const pulse = async (replace = false) => {
    local();
    await change(b, "chat", {
      action: "desktop",
      agent,
      desktop: id,
      resume: !!thread,
      replace,
      checkout: basename(folder),
    });
    send({ type: "ready", consent, room: b.room, branch });
  };
  await pulse(!remembered);
  const current = readRoom(folder);
  if (
    !remembered &&
    current?.token === b.token &&
    ((data.integration !== undefined && current.share.integration !== data.integration) ||
      (data.react !== undefined && current.share.react !== data.react))
  ) {
    if (data.integration !== undefined) current.share.integration = data.integration;
    if (data.react !== undefined) current.share.react = data.react;
    writeRoom(folder, current);
  }
  const warn = () => send({ type: "hold" });
  let stopWatching: (() => void) | undefined;
  if (data.watch) {
    try {
      if (b.share.files) stopWatching = observeCheckout(folder, b, agent, check, warn);
      else warn();
    } catch {
      warn();
    }
  }
  const model = agent === "codex" ? codexReply : claudeReply;
  const stop = listenChat(
    folder,
    b,
    agent,
    async (prompt) => {
      await check();
      return model(prompt);
    },
    {
      id,
      run: async (turn, verify) => {
        await check();
        if (turn.mode === "continue") {
          if (!thread) throw Error("Select a conversation");
          return model(turn.text, { kind: "continue", id: thread, folder });
        }
        if (!readRoom(folder)?.share.files)
          return "Enable file path sharing for this checkout before requesting edits.";
        return reviewEdit(folder, turn.text, {
          choose: (message) => confirm({ type: "choose", message }),
          propose: async (prompt) => {
            await check();
            return model(prompt, { kind: "edit" });
          },
          approve: async (path, before, after) => (await confirm({ type: "approve", path, before, after })) === "yes",
          check: async (file, imports) => {
            await check();
            const current = readRoom(folder);
            if (!current?.share.files) return false;
            const result = await change(b, "act", {
              action: "precheck",
              files: [file],
              imports,
              observed: sharedObservations(folder, [file], current.share),
              capture:
                current.share.steps === true ||
                !!current.share.integration ||
                (!!current.share.react && file.endsWith(".tsx")),
            });
            return typeof result === "object" && result !== null && "mayStart" in result && result.mayStart === true;
          },
          verify: () => {
            local();
            verify();
          },
          changed: async (file) => {
            activity(folder, "edit", { files: [file] }, agent);
            await sync(folder);
          },
        });
      },
    },
  );
  work = () => {
    if (running) return;
    const controller = new AbortController();
    const { signal } = controller;
    running = controller;
    send({ type: "run", run: { status: "working", finished: 0 } });
    const steps = {
      member: b.member,
      folder,
      signal,
      board: async () => {
        local();
        return board(b);
      },
      act: (body: object) => {
        local();
        return change(b, "act", body);
      },
      plan: (prompt: string) => model(prompt, { kind: "plan", signal }),
      build: async (prompt: string) => {
        await check();
        return model(prompt, { kind: "build", folder, signal });
      },
      share: () => shareWork(folder, b.room),
      committed: async (commit: string, files: string[]) => {
        if (!readRoom(folder)?.share.files) return;
        activity(folder, "commit", { commit, files }, agent);
        await sync(folder);
      },
      report: (run: DesktopRun) => {
        send({ type: "run", run });
      },
      pause: (ms: number) => pause(ms, undefined, { signal }).catch(() => undefined),
    };
    released = released
      .then(() => runSteps(steps))
      .catch(() => {
        if (!signal.aborted)
          send({
            type: "run",
            run: {
              status: "ended",
              finished: 0,
              note: "Your agent stopped. Check that it is signed in and within its usage limit, then press Start.",
            },
          });
      })
      .finally(() => {
        if (running === controller) running = undefined;
      });
  };
  const timer = setInterval(() => {
    void pulse().catch(() => send({ type: "retry" }));
  }, 60000);
  close = async (unlink) => {
    running?.abort();
    stopWatching?.();
    stop();
    clearInterval(timer);
    await change(b, "chat", { action: "desktop", desktop: id, agent, offline: true }).catch(() => undefined);
    // Unlinking the folder also stops the plugin from sharing work from it.
    if (unlink && readRoom(folder)?.token === b.token) await leave(folder, agent);
  };
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  try {
    const message = z.looseObject({ type: z.string(), value: z.string().optional() }).parse(JSON.parse(line));
    if (message.type === "answer") {
      if (message.promptId === promptId) pending?.(message.value ?? "");
      return;
    }
    if (message.type === "stop" || message.type === "disconnect") {
      void shutdown(message.type === "disconnect");
      return;
    }
    if (message.type === "work") {
      work?.();
      return;
    }
    if (message.type === "rest") {
      running?.abort();
      running = undefined;
      send({ type: "run" });
      return;
    }
    if (connecting || close) return;
    const opts = input.parse(message);
    if (message.type === "latest") {
      send({ type: "thread", value: latestSession(realpathSync(opts.folder), opts.agent) });
      return;
    }
    if (message.type !== "connect") throw Error();
    connecting = true;
    void start(opts)
      .catch(() => send({ type: "error" }))
      .finally(() => {
        connecting = false;
      });
  } catch {
    send({ type: "error" });
  }
});
let stopping = false;
async function shutdown(unlink = false) {
  if (stopping) return;
  stopping = true;
  pending?.("");
  await close?.(unlink);
  process.exit(0);
}
lines.on("close", () => void shutdown());
