// What the room page and the desktop app say to each other. The app exposes this as window.warroomDesktop.
export type DesktopAgent = "claude" | "codex";
type DesktopStatus = "idle" | "connecting" | "connected" | "retrying" | "error";
export type DesktopState = {
  /** Agents installed on this computer. */
  agents: DesktopAgent[];
  status: DesktopStatus;
  /** The room this computer is connected to, or tried last. */
  room?: string;
  agent?: DesktopAgent;
  /** Folder name only. The page never learns the full path. */
  folder?: string;
  message?: string;
  /** Set when the agent's War Room plugin could not be added. */
  plugin?: string;
};
export type DesktopRequest = {
  room: string;
  /** One-time pairing code, passed straight to the app so nobody copies a link. */
  code: string;
  agent: DesktopAgent;
  /** Compare routes, tables and fields with teammates. */
  integration: boolean;
  /** Share short prompts and plan steps. */
  steps: boolean;
  /** Let private chat follow up on the latest conversation in this folder. */
  resume: boolean;
};
export type DesktopBridge = {
  /** Reconnects this room if this computer was connected to it before. */
  open: (room: string) => Promise<DesktopState>;
  connect: (request: DesktopRequest) => Promise<DesktopState>;
  disconnect: () => Promise<DesktopState>;
  onChange: (listener: (state: DesktopState) => void) => () => void;
};
