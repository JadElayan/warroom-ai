import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { teammate, tmp, runHook } from "./helpers.ts";
import { startRelay } from "./host.ts";
import { board, change, type Connection } from "../src/connection.ts";
import { connect } from "../src/room.ts";
import { claudeReply } from "../src/adapters.ts";
import { parsePlan } from "../rooms/plan.ts";
import { outcome, runSteps } from "../src/desktop-run.ts";
import type { Sharing } from "../src/share-work.ts";
import { nextStep } from "../rooms/next.ts";
import type { DesktopRun } from "../rooms/bridge.ts";

const add = (c: Connection, title: string, after = "") =>
  change(c, "act", { action: "add", title, acceptance: "Check it", after });
const titled = async (c: Connection, title: string) => (await board(c)).orders.find((o) => o.title === title)!;

/** Runs one person's agent. `build` stands in for the model. */
function agent(
  c: Connection,
  build: (step: string) => Promise<string>,
  {
    plan = "[]",
    pause = () => Promise.resolve(),
    share,
    committed = () => undefined,
  }: { plan?: string; pause?: () => Promise<void>; share?: Sharing; committed?: (files: string[]) => void } = {},
) {
  const seen: DesktopRun[] = [];
  const controller = new AbortController();
  const finished = runSteps({
    member: c.member,
    folder: tmp("empty"),
    signal: controller.signal,
    board: () => board(c),
    act: (body) => change(c, "act", body),
    plan: () => Promise.resolve(plan),
    build: (prompt) => build((JSON.parse(prompt) as { step: string }).step),
    share: () => Promise.resolve(share),
    committed: (_, files) => {
      committed(files);
      return Promise.resolve();
    },
    report: (run) => seen.push(run),
    pause,
  });
  return {
    seen,
    finished,
    stop: () => {
      controller.abort();
    },
  };
}

test("two people press Start: the goal is split once, each step is built once and in order", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const jad = await connect(teammate("Jad"), { goal: "A place to swap food" }, "Claude", relay.url);
  const sam = await connect(teammate("Sam"), { invite: jad.code }, "Codex", relay.url);
  assert.equal((await board(jad)).orders.length, 0);
  const plan = JSON.stringify({
    steps: [
      { title: "Write the listing API", acceptance: "It returns listings", after: [] },
      { title: "Style the header", acceptance: "It matches", after: [] },
      { title: "Connect listings", acceptance: "They show", after: [0, 1] },
    ],
  });
  const built: string[] = [];
  const build = (who: string) => async (step: string) => {
    if (step === "Connect listings") assert.equal(built.length, 2, "integration waits for both parts");
    await new Promise((r) => setTimeout(r, 60));
    built.push(who + " " + step);
    return "Working on it.\nDONE: " + step + ". Open the page to check.";
  };
  const pause = () => new Promise<void>((r) => setTimeout(r, 15));
  const first = agent(jad, build("Jad"), { plan, pause });
  while (!(await board(jad)).orders.length) await pause();
  while ((await board(jad)).orders.length < 3) await pause();
  const second = agent(sam, build("Sam"), { plan, pause });
  await Promise.all([first.finished, second.finished]);
  const { orders } = await board(jad);
  assert.equal(orders.length, 3);
  assert.ok(orders.every((o) => o.done));
  assert.equal(built.length, 3);
  assert.equal(new Set(built.map((b) => b.split(" ")[0])).size, 2, "both agents got work");
  assert.equal(first.seen.at(-1)?.status, "ended");
});

test("a blocked step is reported once, kept open and does not stop independent work", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const jad = await connect(teammate("Jad"), { goal: "Ship", template: "empty" }, "Claude", relay.url);
  await add(jad, "Pick a payment provider");
  await add(jad, "Write the footer");
  const steps: string[] = [];
  const run = agent(jad, (step) => {
    steps.push(step);
    return Promise.resolve(step.startsWith("Pick") ? "BLOCKED: No account exists yet." : "DONE: Footer added.");
  });
  await run.finished;
  assert.deepEqual([...steps].sort(), ["Pick a payment provider", "Write the footer"]);
  assert.equal((await titled(jad, "Pick a payment provider")).done, false);
  assert.equal((await titled(jad, "Write the footer")).done, true);
  assert.match(run.seen.at(-1)?.note ?? "", /Pick a payment provider: No account exists yet/);
});

test("Stop leaves the step unfinished, and a step named for a teammate is never taken", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const jad = await connect(teammate("Jad"), { goal: "Ship", template: "empty" }, "Claude", relay.url);
  const sam = await connect(teammate("Sam"), { invite: jad.code }, "Codex", relay.url);
  await add(jad, "Write the footer");
  const run = agent(jad, () => {
    run.stop();
    return Promise.resolve("DONE: Footer added.");
  });
  await run.finished;
  assert.equal((await titled(jad, "Write the footer")).done, false);
  const room = await board(sam);
  assert.equal(nextStep(room, sam.member).kind, "done", "Jad already owns the only step");
  room.orders[0]!.owner = null;
  room.orders[0]!.assignee = "jad";
  assert.equal(nextStep(room, sam.member).kind, "done");
  assert.equal(nextStep(room, jad.member).kind, "work");
});

test("plans and answers from the agent are checked before they are used", () => {
  const step = { title: "Build it", acceptance: "It opens" };
  const answer = (steps: object[], name?: string) => "Here:\n" + JSON.stringify({ name, steps });
  const plan = parsePlan(answer([{ ...step, after: [0, 5] }], "Meal swap"));
  assert.equal(plan.name, "Meal swap");
  assert.deepEqual(plan.steps[0]?.after, []);
  for (const bad of ["", "{}", answer([]), answer([{ title: "x" }]), answer(Array<object>(9).fill(step))])
    assert.throws(() => parsePlan(bad));
  assert.equal(outcome("DONE: first\nBLOCKED: tests fail").done, false);
  assert.equal(outcome("I think it works").done, false);
  assert.deepEqual(outcome("**DONE: Added the page.").done, true);
});

test(
  "Claude may edit only while building, and Stop ends the process",
  { skip: process.platform === "win32" },
  async (t) => {
    const bin = tmp("bin"),
      folder = tmp("project"),
      log = join(bin, "args");
    const path = process.env.PATH;
    t.after(() => {
      process.env.PATH = path;
    });
    const script = (body: string) => {
      writeFileSync(join(bin, "claude"), "#!/bin/sh\n" + body);
      chmodSync(join(bin, "claude"), 0o755);
    };
    process.env.PATH = bin + ":" + String(path);
    const { signal } = new AbortController();
    script(`cat > /dev/null; echo "$PWD $WARROOM_RUN $WARROOM_PRIVATE_TURN|$*" > ${log}; echo ok`);
    await claudeReply("x", { kind: "build", folder, signal });
    assert.match(readFileSync(log, "utf8"), new RegExp("^" + folder + " 1 \\|.*Edit,Write.*acceptEdits"));
    assert.doesNotMatch(readFileSync(log, "utf8"), /Bash/);
    await claudeReply("x", { kind: "plan", signal });
    assert.match(readFileSync(log, "utf8"), / 1\|/);
    assert.doesNotMatch(readFileSync(log, "utf8"), /acceptEdits|Edit,Write/);
    script(`exec sleep 20`);
    const controller = new AbortController();
    const slow = claudeReply("x", { kind: "build", folder, signal: controller.signal });
    setTimeout(() => {
      controller.abort();
    }, 100);
    await assert.rejects(slow, /abort/i);
    assert.ok(existsSync(folder));
  },
);

test("a build turn never becomes a shared prompt or a new step", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const dir = teammate("Jad");
  const jad = await connect(
    dir,
    { goal: "Ship", template: "empty", share_prompts: true, share_steps: true },
    "Claude",
    relay.url,
  );
  t.after(() => {
    delete process.env.WARROOM_RUN;
  });
  process.env.WARROOM_RUN = "1";
  await runHook(dir, "UserPromptSubmit", { prompt: "Build the signup page and then write the footer" });
  assert.equal((await board(jad)).orders.length, 0);
  delete process.env.WARROOM_RUN;
  await runHook(dir, "UserPromptSubmit", { prompt: "Build the signup page and then write the footer" });
  assert.ok((await board(jad)).orders.length > 0);
});

test("a step is pushed before teammates see it as done, and git trouble ends the run with what to do", async (t) => {
  const relay = await startRelay();
  t.after(relay.close);
  const jad = await connect(teammate("Jad"), { goal: "Ship", template: "empty" }, "Claude", relay.url);
  await add(jad, "Write the footer");
  await add(jad, "Write the header");
  const log: string[] = [];
  const share: Sharing = {
    update: () => Promise.resolve(void log.push("update")),
    begin: () => Promise.resolve(void log.push("begin")),
    save: async (_, title) => {
      assert.equal((await titled(jad, title)).done, false);
      log.push("save");
      if (title === "Write the header") throw Error("Check that git push works.");
      return { commit: "a".repeat(40), files: ["footer.js"], withheld: [".env"] };
    },
  };
  const run = agent(jad, () => Promise.resolve("DONE: Added."), {
    share,
    committed: (files) => log.push("commit " + files.join()),
  });
  await run.finished;
  assert.deepEqual(log, ["update", "begin", "save", "commit footer.js", "update", "begin", "save"]);
  assert.equal((await titled(jad, "Write the footer")).done, true);
  assert.equal((await titled(jad, "Write the header")).done, false);
  assert.equal(run.seen.at(-1)?.status, "ended");
  assert.match(run.seen.at(-1)?.note ?? "", /git push works/);
});
