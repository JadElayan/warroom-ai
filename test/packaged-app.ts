// Opens a packaged desktop app and checks what only a real computer can show: that it finds the installed
// agents, and that Start lets an agent build in the project folder and push. Not part of `npm test`:
//   WARROOM_ORIGIN=http://127.0.0.1:7421 node test/packaged-app.ts "path/to/War Room.exe"
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createConnection } from "../desktop/connection.ts";
import type { DesktopState } from "../rooms/bridge.ts";
import { change, request } from "../src/connection.ts";
import { connect } from "../src/room.ts";

const [app] = process.argv.slice(2);
const origin = process.env.WARROOM_ORIGIN;
if (!app || !origin) throw Error("Pass the app's program and set WARROOM_ORIGIN");
const work = join(homedir(), "warroom-app-check-" + String(Date.now()));
mkdirSync(work, { recursive: true });

/** A stand-in for Claude Code that builds one file per step, so no account or usage is needed. */
function standIn() {
  const bin = join(work, "bin");
  mkdirSync(bin);
  if (process.platform !== "win32") {
    const file = join(bin, "claude");
    writeFileSync(
      file,
      `#!/bin/sh
case "$*" in
  "auth status") echo '{ "loggedIn": true }'; exit;;
esac
cat > /dev/null
echo built > built.txt
echo "DONE: Built it."
`,
    );
    chmodSync(file, 0o755);
    return bin;
  }
  const source = join(bin, "claude.cs");
  writeFileSync(
    source,
    `using System; using System.IO;
class Agent { static void Main(string[] args) {
  if (string.Join(" ", args) == "auth status") { Console.WriteLine("{ \\"loggedIn\\": true }"); return; }
  Console.In.ReadToEnd(); File.WriteAllText("built.txt", "built"); Console.WriteLine("DONE: Built it.");
} }`,
  );
  const compiler = join(process.env.WINDIR ?? "C:/Windows", "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  execFileSync(compiler, ["/nologo", "/out:" + join(bin, "claude.exe"), source]);
  return bin;
}

/** Opens the app and runs JavaScript in its page, as the page itself would. */
async function open(program: string, profile: string, path: string) {
  const port = 9300 + Math.floor(Math.random() * 500);
  const args = ["--remote-debugging-port=" + String(port), "--user-data-dir=" + profile];
  if (process.platform === "linux") args.push("--no-sandbox");
  const child = spawn(program, args, { env: { ...process.env, PATH: path }, stdio: "ignore" });
  let page: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 60 && !page; i++) {
    await pause(1000);
    const pages = await fetch("http://127.0.0.1:" + String(port) + "/json").then(
      (r) => r.json() as Promise<{ type: string; url: string; webSocketDebuggerUrl: string }[]>,
      () => [],
    );
    page = pages.find((p) => p.type === "page" && p.url.startsWith(origin ?? ""));
  }
  assert.ok(page, "The app did not open the War Room page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => {
    socket.addEventListener("open", resolve);
  });
  let id = 0;
  const run = <T>(expression: string) =>
    new Promise<T>((resolve, reject) => {
      const mine = ++id;
      const listen = (event: MessageEvent) => {
        const message = JSON.parse(String(event.data)) as {
          id?: number;
          result?: { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
        };
        if (message.id !== mine || !message.result) return;
        socket.removeEventListener("message", listen);
        const failure = message.result.exceptionDetails;
        if (failure) reject(Error(failure.exception?.description ?? "The page failed"));
        else resolve(message.result.result.value);
      };
      socket.addEventListener("message", listen);
      const params = { expression, awaitPromise: true, returnByValue: true };
      socket.send(JSON.stringify({ id: mine, method: "Runtime.evaluate", params }));
    });
  // The page can still be loading when it first shows up.
  await until(() => run<boolean>("!!window.warroomDesktop"), 30, "The page has no connection to the app");
  return {
    run,
    async close() {
      socket.close();
      child.kill();
      await pause(3000);
    },
  };
}
async function until(check: () => Promise<boolean>, seconds: number, what: string) {
  for (let i = 0; i < seconds; i++) {
    if (await check()) return;
    await pause(1000);
  }
  throw Error(what);
}

const path = process.env.PATH ?? "";
const first = await open(app, join(work, "first"), path);
await until(() => first.run<boolean>('document.body.innerText.includes("Sign in with your agent")'), 30, "No sign-in");
assert.equal(await first.run<boolean>('document.body.innerText.includes("Explore the demo")'), false);
console.log("Installed agents:", JSON.stringify(await first.run("window.warroomDesktop.accounts()")));
await first.close();

// A room this computer is already paired with, and a folder cloned from a git remote.
const git = (folder: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Check", "-c", "user.email=check@example.com", ...args], {
    cwd: folder,
    encoding: "utf8",
  });
const remote = join(work, "remote.git");
const folder = join(work, "my project");
git(work, "init", "--quiet", "--bare", remote);
git(work, "clone", "--quiet", remote, folder);
git(folder, "config", "user.name", "Check");
git(folder, "config", "user.email", "check@example.com");
const seat = join(work, "seat");
mkdirSync(seat);
const browser = await connect(seat, { goal: "Ship", name: "Check" }, undefined, origin);
await change(browser, "act", { action: "add", title: "Build the page", acceptance: "It opens" });
const bin = standIn();
const profile = join(work, "second");
const pairing = createConnection({
  file: join(profile, "rooms.json"),
  origin,
  command: process.execPath,
  args: [fileURLToPath(new URL("../dist/desktop.js", import.meta.url))],
  env: { ...process.env, PATH: bin + delimiter + path },
  agents: () => ["claude"],
  choose: () => Promise.resolve(""),
  approve: () => Promise.resolve(false),
  hold: () => undefined,
  changed: () => undefined,
});
const { code } = await request<{ code: string }>(origin, "/" + browser.room + "/link", {}, browser);
const choices = { integration: false, react: false, steps: false, resume: false };
const paired = await pairing.connect({ room: browser.room, code, agent: "claude", ...choices }, folder);
assert.equal(paired.status, "connected", paired.message);
await pairing.stop();

const second = await open(app, profile, bin + delimiter + path);
const state = () => second.run<DesktopState>(`window.warroomDesktop.open(${JSON.stringify(browser.room)})`);
await until(async () => (await state()).status === "connected", 30, "The app did not reconnect the room");
await second.run("window.warroomDesktop.start()");
await until(async () => (await state()).run?.status === "ended", 90, "The run did not end");
const done = await state();
assert.equal(done.run?.finished, 1, done.run?.note);
await second.close();
assert.ok(existsSync(join(folder, "built.txt")), "The agent's file is not in the project folder");
assert.match(git(remote, "log", "--all", "--name-only"), /built\.txt/);
console.log("Built and pushed on", done.branch);
process.exit(0);
