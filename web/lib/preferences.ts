import type { DesktopAgent } from "../../rooms/bridge.ts";

/** This browser's or app's own choices. They are never sent to a room as they are. */
type Preferences = {
  person?: string;
  /** The room open last, so the app can return to it. */
  room?: string;
  agent?: DesktopAgent;
  integration?: boolean;
  react?: boolean;
  steps?: boolean;
  resume?: boolean;
};
const key = "warroom.preferences";

export const preferences = () => JSON.parse(localStorage.getItem(key) || "{}") as Preferences;

export function prefer(next: Preferences) {
  localStorage.setItem(key, JSON.stringify({ ...preferences(), ...next }));
}
