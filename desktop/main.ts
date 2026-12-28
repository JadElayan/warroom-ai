// The desktop app: the War Room website in its own window, plus the local work a website can't do
// (choosing a folder, running the signed-in agent, reviewing edits).
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, shell, Tray } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { existsSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import * as z from "zod/v4";
import type { DesktopRequest } from "../rooms/bridge.ts";
import { parsePlan } from "../rooms/plan.ts";
import { claudeReply, codexReply } from "../src/adapters.ts";
import { readRoom } from "../src/connection.ts";
import { accounts, addPlugin, cancelSignIn, installedAgents, searchPath, signIn, terminalPath } from "./agents.ts";
import { createConnection, requestSchema, type Edit } from "./connection.ts";

const origin = new URL(process.env.WARROOM_ORIGIN || "https://warroom-ai-flax.vercel.app").origin;
const files = import.meta.dirname;
const icon = nativeImage.createFromPath(join(files, "icon.png"));
const mac = process.platform === "darwin";
process.env.PATH = searchPath([mac && terminalPath(), process.env.PATH].filter(Boolean).join(delimiter));

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let quitting = false;

function show() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const node = { command: process.execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } };
const connection = createConnection({
  file: join(app.getPath("userData"), "rooms.json"),
  origin,
  command: node.command,
  args: [join(files, "dist", "desktop.js")],
  env: node.env,
  agents: installedAgents,
  choose: chooseFile,
  approve: reviewEdit,
  hold() {
    if (window?.isFocused()) return;
    const note = new Notification({
      title: "War Room",
      body: "A teammate's work may clash with yours. Open Workflow to check.",
    });
    note.on("click", show);
    note.show();
  },
  changed(state) {
    tray?.setToolTip("War Room · " + (state.status === "connected" ? "Connected" : "Not connected"));
    window?.webContents.send("desktop:changed", state);
  },
});

async function chooseFile(request: string, folder: string) {
  if (!window) return "";
  show();
  const { response } = await dialog.showMessageBox(window, {
    type: "question",
    message: "Edit a file from your private chat?",
    detail: request + "\n\nChoose one file to send to your agent. You review the change before it is saved.",
    buttons: ["Choose file…", "Decline"],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return "";
  const picked = await dialog.showOpenDialog(window, { defaultPath: folder, properties: ["openFile"] });
  return picked.filePaths[0] ?? "";
}

function reviewEdit(edit: Edit) {
  return new Promise<boolean>((resolve) => {
    show();
    const review = new BrowserWindow({
      parent: window,
      modal: true,
      width: 1040,
      height: 720,
      title: "Review the change to " + edit.path,
      backgroundColor: "#0d0e11",
      webPreferences: { preload: join(files, "review-preload.cjs"), sandbox: true, contextIsolation: true },
    });
    review.removeMenu();
    const { ipc } = review.webContents;
    ipc.handle("review:edit", () => edit);
    ipc.on("review:answer", (_event, yes: unknown) => {
      resolve(yes === true);
      review.close();
    });
    review.on("closed", () => {
      resolve(false);
    });
    void review.loadFile(join(files, "review.html"));
  });
}

/** Asks for the project folder, unless this room already has one. */
async function pickFolder(room: string) {
  const known = connection.folder(room);
  if (known && existsSync(known)) return known;
  if (!window) return undefined;
  const picked = await dialog.showOpenDialog(window, {
    title: "Choose your project folder",
    buttonLabel: "Use this folder",
    properties: ["openDirectory", "createDirectory"],
  });
  const folder = picked.filePaths[0];
  if (!folder) return undefined;
  const linked = readRoom(folder);
  if (linked && linked.room !== room) {
    const { response } = await dialog.showMessageBox(window, {
      type: "question",
      message: basename(folder) + " is connected to another room",
      detail: "Switching moves this folder to the room you have open. The other room keeps its history.",
      buttons: ["Switch rooms", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return undefined;
  }
  return folder;
}

/** Only the War Room page itself may use the bridge, never a frame or another site. */
function trusted(event: IpcMainInvokeEvent) {
  if (event.senderFrame !== window?.webContents.mainFrame || event.senderFrame.origin !== origin)
    throw Error("Not allowed");
}

let picking = false;
async function connect(request: DesktopRequest) {
  if (picking) return connection.state();
  picking = true;
  try {
    const folder = await pickFolder(request.room);
    if (!folder) return connection.state();
    const state = await connection.connect(request, folder);
    if (state.status === "connected")
      void addPlugin(request.agent, {
        command: node.command,
        script: join(files, "scripts", "warroom-ai.js"),
      }).then((todo) => {
        if (connection.state().room === request.room) connection.plugin(todo);
      });
    return state;
  } finally {
    picking = false;
  }
}

ipcMain.handle("desktop:accounts", (event) => {
  trusted(event);
  return accounts();
});
ipcMain.handle("desktop:sign-in", async (event, agent: unknown) => {
  trusted(event);
  const result = await signIn(requestSchema.shape.agent.parse(agent));
  show();
  return result;
});
let planning: AbortController | undefined;
ipcMain.handle("desktop:plan", async (event, agent: unknown, goal: unknown) => {
  trusted(event);
  const using = requestSchema.shape.agent.parse(agent);
  const prompt = JSON.stringify({ goal: z.string().trim().min(1).max(600).parse(goal) });
  planning?.abort();
  planning = new AbortController();
  const mode = { kind: "plan" as const, signal: planning.signal };
  return parsePlan(await (using === "codex" ? codexReply(prompt, mode) : claudeReply(prompt, mode)));
});
ipcMain.handle("desktop:open", (event, room: unknown) => {
  trusted(event);
  return connection.open(requestSchema.shape.room.parse(room));
});
ipcMain.handle("desktop:connect", (event, request: unknown) => {
  trusted(event);
  return connect(requestSchema.parse(request));
});
ipcMain.handle("desktop:start", (event) => {
  trusted(event);
  return connection.work(true);
});
ipcMain.handle("desktop:stop", (event) => {
  trusted(event);
  return connection.work(false);
});
ipcMain.handle("desktop:disconnect", (event) => {
  trusted(event);
  return connection.disconnect();
});

function openExternally(url: string) {
  if (/^https?:\/\//.test(url)) void shell.openExternal(url);
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 420,
    minHeight: 560,
    title: "War Room",
    icon,
    backgroundColor: "#0d0e11",
    webPreferences: { preload: join(files, "preload.cjs"), sandbox: true, contextIsolation: true },
  });
  const { webContents } = window;
  webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });
  webContents.on("will-navigate", (event) => {
    if (new URL(event.url).origin === origin) return;
    event.preventDefault();
    openExternally(event.url);
  });
  webContents.session.setPermissionRequestHandler((_contents, permission, allow) => {
    allow(permission === "clipboard-sanitized-write");
  });
  webContents.on("did-fail-load", (_event, code, _description, url, mainFrame) => {
    // -3 is a load that another one replaced, as when a website page leads back into the app.
    if (code !== -3 && mainFrame && url.startsWith(origin))
      void window?.loadFile(join(files, "offline.html"), { query: { origin } });
  });
  // Closing the window keeps the room connected. Quit from the tray to disconnect.
  window.on("close", (event) => {
    if (quitting || connection.state().status === "idle") return;
    event.preventDefault();
    window?.hide();
  });
  window.on("closed", () => {
    window = undefined;
    app.quit();
  });
  void window.loadURL(origin + "/");
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("activate", show);
  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    cancelSignIn();
    planning?.abort();
    void connection.stop().finally(() => {
      app.quit();
    });
  });
  void app.whenReady().then(() => {
    // The Store gives its package an identity of its own.
    if (!process.windowsStore) app.setAppUserModelId("ai.warroom.desktop");
    // Mac shortcuts such as copy, paste and quit come from the menu bar.
    Menu.setApplicationMenu(
      mac
        ? Menu.buildFromTemplate([
            { role: "appMenu" },
            { role: "editMenu" },
            { role: "viewMenu" },
            { role: "windowMenu" },
          ])
        : null,
    );
    tray = new Tray(icon.resize({ width: 18, height: 18 }));
    tray.setToolTip("War Room");
    // On a Mac, clicking the icon opens its menu.
    if (!mac) tray.on("click", show);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open War Room", click: show },
        {
          label: "Quit",
          click: () => {
            app.quit();
          },
        },
      ]),
    );
    createWindow();
  });
}
