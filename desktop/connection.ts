// Keeps one room connection alive by running the bundled listener (src/desktop.ts). No Electron imports,
// so it is tested with a plain Node process.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { createInterface } from "node:readline";
import * as z from "zod/v4";
import type { DesktopAgent, DesktopRequest, DesktopState } from "../rooms/bridge.ts";

const agentName = z.enum(["claude", "codex"]);
export const requestSchema = z.strictObject({
  room: z.string().regex(/^[0-9a-f]{16}$/),
  code: z.string().regex(/^[0-9a-f]{48}$/),
  agent: agentName,
  integration: z.boolean(),
  react: z.boolean().default(false),
  steps: z.boolean(),
  resume: z.boolean(),
});
const savedRoom = z.object({
  folder: z.string(),
  agent: agentName,
  thread: z.string(),
  integration: z.boolean(),
  react: z.boolean().default(false),
  /** Digest from the listener: reconnecting only works for exactly the choices the person made. */
  consent: z.string(),
});
type SavedRoom = z.infer<typeof savedRoom>;
const savedRooms = z.record(z.string(), savedRoom);
const runSchema = z.object({
  status: z.enum(["working", "waiting", "ended"]),
  finished: z.number(),
  step: z.string().optional(),
  note: z.string().optional(),
});
const workerMessage = z.object({
  run: runSchema.optional(),
  type: z.string(),
  promptId: z.string().optional(),
  consent: z.string().optional(),
  branch: z.string().optional(),
  value: z.string().optional(),
  message: z.string().optional(),
  path: z.string().optional(),
  before: z.string().optional(),
  after: z.string().optional(),
});
export type Edit = { path: string; before: string; after: string };
type Options = {
  /** Where remembered rooms are kept. */
  file: string;
  origin: string;
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  agents: () => DesktopAgent[];
  /** Asks the person for a file to edit. Resolves to "" when they decline. */
  choose: (request: string, folder: string) => Promise<string>;
  approve: (edit: Edit) => Promise<boolean>;
  hold: () => void;
  changed: (state: DesktopState) => void;
};
type Start = Pick<SavedRoom, "folder" | "agent" | "thread" | "integration" | "react"> & {
  room: string;
  link: string;
  remembered: string;
  steps: boolean;
  resume: boolean;
};

const label = (agent: DesktopAgent) => (agent === "claude" ? "Claude Code" : "Codex");

export function createConnection(options: Options) {
  let worker: ChildProcess | undefined;
  let state: Omit<DesktopState, "agents"> = { status: "idle" };

  const current = (): DesktopState => ({ ...state, agents: options.agents() });
  function update(next: Partial<typeof state>) {
    state = { ...state, ...next };
    options.changed(current());
  }

  function saved(): Record<string, SavedRoom> {
    try {
      return savedRooms.parse(JSON.parse(readFileSync(options.file, "utf8")));
    } catch {
      return {};
    }
  }
  function save(room: string, value?: SavedRoom) {
    const { [room]: _previous, ...rest } = saved();
    const next = value ? { ...rest, [room]: value } : rest;
    mkdirSync(dirname(options.file), { recursive: true });
    writeFileSync(options.file + ".tmp", JSON.stringify(next), { mode: 0o600 });
    renameSync(options.file + ".tmp", options.file);
  }

  /** Ends the listener and waits for it, so two never serve the same seat. */
  async function stop(type: "stop" | "disconnect" = "stop") {
    const child = worker;
    worker = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => child.kill(), 12000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.stdin?.end(JSON.stringify({ type }) + "\n");
    });
  }

  async function start(data: Start): Promise<DesktopState> {
    const { room, folder, agent, integration, react } = data;
    let thread = data.thread;
    update({
      status: "connecting",
      room,
      agent,
      folder: basename(folder),
      message: undefined,
      plugin: undefined,
      branch: undefined,
      run: undefined,
    });
    await stop();
    const child = spawn(options.command, options.args, {
      env: { ...options.env, WARROOM_ORIGIN: options.origin },
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    worker = child;
    const send = (body: object) => {
      if (child.stdin.writable) child.stdin.write(JSON.stringify(body) + "\n");
    };
    // The listener can exit between our check and the write.
    child.stdin.on("error", () => undefined);
    const request = (type: "connect" | "latest") => {
      send({
        type,
        folder,
        agent,
        thread,
        link: data.link,
        remembered: data.remembered,
        steps: data.steps,
        integration,
        react,
        watch: integration || react,
      });
    };
    return new Promise<DesktopState>((resolve) => {
      const fail = (message: string) => {
        if (worker !== child) return;
        update({ status: "error", message, run: undefined });
        void stop();
        resolve(current());
      };
      child.once("error", () => {
        fail("War Room could not start its listener. Reinstall the app.");
      });
      child.once("exit", () => {
        fail("The connection stopped. Connect again.");
        resolve(current());
      });
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (worker !== child) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        const result = workerMessage.safeParse(parsed);
        if (!result.success) return;
        const message = result.data;
        const answer = (value: string) => {
          send({ type: "answer", promptId: message.promptId, value });
        };
        switch (message.type) {
          case "thread":
            thread = message.value ?? "";
            request("connect");
            break;
          case "ready":
            if (state.status !== "connected") {
              save(room, { folder, agent, thread, integration, react, consent: message.consent ?? "" });
              update({ status: "connected", message: undefined, branch: message.branch });
              resolve(current());
            }
            break;
          case "retry":
            update({ status: "retrying", message: "Lost the room. Trying again every minute." });
            break;
          case "run":
            update({ run: message.run });
            break;
          case "hold":
            options.hold();
            break;
          case "choose":
            void options.choose(message.message ?? "", folder).then(answer, () => {
              answer("");
            });
            break;
          case "approve":
            void options
              .approve({ path: message.path ?? "", before: message.before ?? "", after: message.after ?? "" })
              .then(
                (yes) => {
                  answer(yes ? "yes" : "");
                },
                () => {
                  answer("");
                },
              );
            break;
          case "missing":
            fail("Install " + label(agent) + " and sign in, then connect again.");
            break;
          default:
            fail(
              data.remembered
                ? "Could not reconnect. Check your network, or connect again."
                : "Could not connect this folder. Check your network and try again.",
            );
        }
      });
      request(data.resume ? "latest" : "connect");
    });
  }

  return {
    state: current,
    folder: (room: string) => saved()[room]?.folder,
    connect: (request: DesktopRequest, folder: string) =>
      start({
        ...request,
        folder,
        thread: "",
        remembered: "",
        link: options.origin + "/#room=" + request.room + "&pair=" + request.code,
      }),
    /** Opening a room this computer already knows picks up where it left off. */
    async open(room: string): Promise<DesktopState> {
      const known = saved()[room];
      if (!known || (state.room === room && state.status !== "idle")) return current();
      return start({ ...known, room, remembered: known.consent, link: "", steps: false, resume: false });
    },
    plugin(message: string | undefined) {
      update({ plugin: message });
    },
    /** Starts or stops the agent. The listener reports back through `changed`. */
    work(on: boolean) {
      if (worker?.stdin?.writable) worker.stdin.write(JSON.stringify({ type: on ? "work" : "rest" }) + "\n");
      return current();
    },
    /** Forgets the room on this computer and tells the listener to unlink the folder. */
    async disconnect(): Promise<DesktopState> {
      if (state.room) save(state.room);
      await stop("disconnect");
      state = { status: "idle" };
      options.changed(current());
      return current();
    },
    stop,
  };
}
