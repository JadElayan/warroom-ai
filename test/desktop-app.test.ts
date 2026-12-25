import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { teammate, tmp } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { createConnection, requestSchema } from "../desktop/connection.ts";
import { accounts, addPlugin, searchPath, signIn, terminalPath } from "../desktop/agents.ts";
import { executable } from "../src/adapters.ts";
import { board, change, readRoom, request } from "../src/connection.ts";
import { connect } from "../src/room.ts";
import type { DesktopState } from "../rooms/bridge.ts";

const listener = fileURLToPath(new URL("../dist/desktop.js", import.meta.url));

/** A computer with one agent installed, running the app's connection against a local room server. */
async function computer(t: TestContext, agents: ("claude" | "codex")[] = ["claude"]) {
  const relay = await startRelay();
  t.after(relay.close);
  const bin = tmp("bin");
  for (const agent of agents) {
    const file = join(bin, process.platform === "win32" ? agent + ".exe" : agent);
    writeFileSync(file, "");
    chmodSync(file, 0o755);
  }
  const file = join(tmp("app"), "nested", "rooms.json");
  const seen: DesktopState[] = [];
  const launch = () => {
    const app = createConnection({
      file,
      origin: relay.url,
      command: process.execPath,
      args: [listener],
      env: { ...process.env, PATH: bin },
      agents: () => agents,
      choose: () => Promise.resolve(""),
      approve: () => Promise.resolve(false),
      hold: () => undefined,
      changed: (state) => seen.push(state),
    });
    t.after(() => app.stop());
    return app;
  };
  const browser = await connect(teammate("Jad"), { goal: "Ship" }, undefined, relay.url);
  const pairing = async () => {
    const { code } = await request<{ code: string }>(relay.url, "/" + browser.room + "/link", {}, browser);
    return {
      room: browser.room,
      code,
      agent: "claude" as const,
      integration: true,
      react: true,
      steps: false,
      resume: false,
    };
  };
  return { relay, launch, browser, pairing, file, seen };
}

test("one Connect links the folder to the browser seat, then reopening the room reconnects without a code", async (t) => {
  const { launch, browser, pairing, seen, file } = await computer(t);
  const folder = teammate("Project");
  const app = launch();
  const state = await app.connect(await pairing(), folder);
  assert.equal(state.status, "connected");
  assert.deepEqual(
    seen.map((s) => s.status),
    ["connecting", "connected"],
  );
  assert.ok(!JSON.stringify(state).includes(folder), "the page only learns the folder name");
  const linked = readRoom(folder);
  assert.ok(linked);
  assert.equal(linked.member, browser.member);
  assert.equal(linked.share.integration, true);
  assert.equal(linked.share.react, true);
  assert.equal(linked.share.prompts, false);
  assert.equal((await board(browser)).members.length, 1, "connecting never adds a second seat");
  await app.stop();

  const reopened = launch();
  assert.equal((await reopened.open("f".repeat(16))).status, "idle");
  assert.equal((await reopened.open(browser.room)).status, "connected");
  assert.equal(readRoom(folder)?.token, linked.token);
  assert.doesNotMatch(readFileSync(file, "utf8"), new RegExp(linked.token));
});

test("Disconnect unlinks the folder, tells the room and forgets the choice", async (t) => {
  const { launch, browser, pairing } = await computer(t);
  const folder = teammate("Project");
  const app = launch();
  await app.connect(await pairing(), folder);
  assert.equal((await app.disconnect()).status, "idle");
  assert.equal(readRoom(folder), null);
  assert.equal(app.folder(browser.room), undefined);
  assert.equal((await app.open(browser.room)).status, "idle");
  assert.match(JSON.stringify((await board(browser)).feed), /left the room/);
});

test("a used code, a replaced pairing and a missing agent each explain themselves", async (t) => {
  const { launch, browser, pairing } = await computer(t);
  const folder = teammate("Project");
  const app = launch();
  const once = await pairing();
  assert.equal((await app.connect(once, folder)).status, "connected");
  const reused = await app.connect(once, folder);
  assert.equal(reused.status, "error");
  assert.match(reused.message ?? "", /Could not connect/);
  // The seat moves to another computer, so the remembered pairing no longer works here.
  await change(browser, "pair", {});
  const stale = await launch().open(browser.room);
  assert.equal(stale.status, "error");
  assert.match(stale.message ?? "", /reconnect/);
  const missing = await app.connect({ ...(await pairing()), agent: "codex" }, folder);
  assert.match(missing.message ?? "", /Install Codex/);
});

test("the page can only send a well-formed request, never a path or a link", () => {
  const good = {
    room: "a".repeat(16),
    code: "b".repeat(48),
    agent: "claude",
    integration: false,
    steps: false,
    resume: false,
  };
  assert.ok(requestSchema.safeParse(good).success);
  for (const bad of [
    { ...good, folder: "/home" },
    { ...good, room: "../" + good.room },
    { ...good, code: good.code + "&x=1" },
    { ...good, agent: "sh" },
  ])
    assert.ok(!requestSchema.safeParse(bad).success);
});

test("agents installed outside the app's PATH are found", () => {
  const home = tmp("home");
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  const path = searchPath("/usr/bin" + delimiter + "/usr/bin", "darwin", home).split(delimiter);
  assert.equal(path[0], "/usr/bin");
  assert.equal(path.filter((d) => d === "/usr/bin").length, 1);
  assert.ok(path.includes("/opt/homebrew/bin"));
  assert.ok(path.some((d) => existsSync(d) && d.startsWith(home)));
});

test("a Mac app uses the folders the person's terminal adds, whatever else the shell prints", (t) => {
  if (process.platform === "win32") {
    t.skip("Mac and Linux shells only");
    return;
  }
  const shell = join(tmp("shell"), "sh");
  const script = (body: string) => {
    writeFileSync(shell, "#!/bin/sh\n" + body);
    chmodSync(shell, 0o755);
  };
  script('echo Welcome back\nexport PATH="/home/me/.nvm/bin:$PATH"\neval "$2"\necho bye\n');
  assert.equal(terminalPath(shell).split(delimiter)[0], "/home/me/.nvm/bin");
  assert.doesNotMatch(terminalPath(shell), /Welcome|bye/);
  script("exit 1\n");
  assert.equal(terminalPath(shell), "");
  assert.equal(terminalPath(join(shell, "missing")), "");
});

test("Claude Code and Codex installed through npm on Windows are found", () => {
  const home = tmp("home");
  const npm = join(home, "AppData", "Roaming", "npm");
  const saved = process.env.APPDATA;
  delete process.env.APPDATA;
  const path = searchPath("", "win32", home);
  if (saved) process.env.APPDATA = saved;
  assert.ok(path.split(delimiter).includes(npm));
  const install = (agent: "claude" | "codex", ...parts: string[]) => {
    mkdirSync(npm, { recursive: true });
    writeFileSync(join(npm, agent + ".cmd"), "");
    assert.throws(() => executable(agent, path, "win32"), /Install/, "a script alone can't be started");
    const file = join(npm, "node_modules", ...parts);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "");
    assert.equal(executable(agent, path, "win32"), file);
  };
  const claude = "@anthropic-ai/claude-code/node_modules/@anthropic-ai/claude-code-win32-x64";
  const codex = "@openai/codex/node_modules/@openai/codex-win32-arm64";
  install("claude", claude, "claude.exe");
  install("codex", codex, "vendor/aarch64-pc-windows-msvc/bin/codex.exe");
});

test(
  "sign-in uses the agent's own login and reports what each agent says",
  { skip: process.platform === "win32" },
  async (t) => {
    const bin = tmp("bin");
    const file = join(bin, "claude");
    const state = join(bin, "signed-in");
    const program = (login: string) => {
      writeFileSync(
        file,
        `#!/bin/sh
case "$*" in
  "auth status") if [ -f "${state}" ]; then echo '{ "loggedIn": true }'; else echo '{ "loggedIn": false }'; exit 1; fi;;
  "auth login") ${login};;
esac
`,
      );
      chmodSync(file, 0o755);
    };
    const saved = process.env.PATH;
    process.env.PATH = bin;
    t.after(() => (process.env.PATH = saved));
    const missing = { agent: "codex", status: "missing" };
    program("exit 1");
    assert.deepEqual(await accounts(), [{ agent: "claude", status: "signed-out" }, missing]);
    assert.deepEqual(await signIn("claude"), [{ agent: "claude", status: "signed-out" }, missing]);
    // A closed browser tab leaves the login waiting. Asking again replaces it.
    program("exec /bin/sleep 60");
    const abandoned = signIn("claude");
    program(`: > "${state}"`);
    assert.deepEqual(await signIn("claude"), [{ agent: "claude", status: "ready" }, missing]);
    await abandoned;
    // An agent too old to answer is not locked out.
    writeFileSync(file, "#!/bin/sh\necho unknown command >&2\nexit 2\n");
    assert.equal((await accounts())[0].status, "ready");
  },
);

test("connecting updates an older War Room plugin in Claude", { skip: process.platform === "win32" }, async (t) => {
  const bin = tmp("bin");
  const file = join(bin, "claude");
  const version = join(bin, "version");
  writeFileSync(version, "2.12.0");
  // Like the real one: install keeps a plugin that is already there, and only update replaces it.
  writeFileSync(
    file,
    `#!/bin/sh
case "$*" in
  "plugin update warroom@warroom-ai") [ -f "${version}" ] && printf new > "${version}";;
  "plugin install warroom@warroom-ai") [ -f "${version}" ] || printf new > "${version}";;
esac
`,
  );
  chmodSync(file, 0o755);
  const saved = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => (process.env.PATH = saved));
  assert.equal(await addPlugin("claude", { command: "", script: "" }), undefined);
  assert.equal(readFileSync(version, "utf8"), "new");
});
