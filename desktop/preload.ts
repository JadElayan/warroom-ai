import { contextBridge, ipcRenderer } from "electron";
import type { DesktopAccount, DesktopBridge, DesktopState } from "../rooms/bridge.ts";

const call = (channel: string, value?: unknown) => ipcRenderer.invoke(channel, value) as Promise<DesktopState>;
const bridge: DesktopBridge = {
  accounts: () => ipcRenderer.invoke("desktop:accounts") as Promise<DesktopAccount[]>,
  signIn: (agent) => ipcRenderer.invoke("desktop:sign-in", agent) as Promise<DesktopAccount[]>,
  open: (room) => call("desktop:open", room),
  connect: (request) => call("desktop:connect", request),
  start: () => call("desktop:start"),
  stop: () => call("desktop:stop"),
  disconnect: () => call("desktop:disconnect"),
  onChange(listener) {
    const forward = (_event: unknown, state: DesktopState) => {
      listener(state);
    };
    ipcRenderer.on("desktop:changed", forward);
    return () => {
      ipcRenderer.off("desktop:changed", forward);
    };
  },
};
contextBridge.exposeInMainWorld("warroomDesktop", bridge);
