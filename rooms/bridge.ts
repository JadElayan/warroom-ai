// What the room page and the desktop app say to each other. The app exposes this as window.warroomDesktop.
import type { Plan } from "./plan.ts";
export type DesktopAgent = "claude" | "codex";
export type DesktopAccount = { agent: DesktopAgent; status: "ready" | "signed-out" | "missing" };
type DesktopStatus = "idle" | "connecting" | "connected" | "retrying" | "error";
export type DesktopRun = {
  /** "waiting" costs nothing: no agent runs until a step opens up. */
  status: "working" | "waiting" | "ended";
  finished: number;
  step?: string;
  note?: string;
};
export type DesktopState = {
  /** Agents installed on this computer. */
  agents: DesktopAgent[];
  status: DesktopStatus;
  /** The room this computer is connected to, or tried last. */
  room?: string;
  agent?: DesktopAgent;
  /** Folder name only. The page never learns the full path. */
  folder?: string;
  /** The room's shared git branch. Unset when the folder has no git remote. */
  branch?: string;
  message?: string;
  /** Set when the agent's War Room plugin could not be added. */
  plugin?: string;
  /** Set after Start, until the person presses Stop. */
  run?: DesktopRun;
};
export type DesktopRequest = {
  room: string;
  /** One-time pairing code, passed straight to the app so nobody copies a link. */
  code: string;
  agent: DesktopAgent;
  /** Compare routes, tables and fields with teammates. */
  integration: boolean;
  /** Compare React component props with teammates. */
  react: boolean;
  /** Share short prompts and plan steps. */
  steps: boolean;
  /** Let private chat follow up on the latest conversation in this folder. */
  resume: boolean;
};
export type DesktopBridge = {
  /** The agent names the project and splits the goal into steps. It has no tools. Apps before 2.19 don't have this. */
  plan?: (agent: DesktopAgent, goal: string) => Promise<Plan>;
  /** Which agents are installed and signed in. Apps before 2.18 don't have this. */
  accounts?: () => Promise<DesktopAccount[]>;
  /** Opens the agent's own sign-in page in the browser and resolves when it is finished or abandoned. */
  signIn?: (agent: DesktopAgent) => Promise<DesktopAccount[]>;
  /** Reconnects this room if this computer was connected to it before. */
  open: (room: string) => Promise<DesktopState>;
  connect: (request: DesktopRequest) => Promise<DesktopState>;
  /** Lets the agent work through this person's steps. */
  start: () => Promise<DesktopState>;
  stop: () => Promise<DesktopState>;
  disconnect: () => Promise<DesktopState>;
  onChange: (listener: (state: DesktopState) => void) => () => void;
};
