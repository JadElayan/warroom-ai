// After one Start, the signed-in agent works through this person's steps until none are left.
import { execFileSync } from "node:child_process";
import * as z from "zod/v4";
import type { DesktopRun } from "../rooms/bridge.ts";
import { roomMemory } from "../rooms/memory.ts";
import { nextStep } from "../rooms/next.ts";
import type { Board, Order } from "../rooms/types.ts";
import { scrub } from "./privacy.ts";
import type { Sharing } from "./share-work.ts";

const planned = z
  .array(
    z.object({
      title: z.string().trim().min(3).max(120),
      acceptance: z.string().trim().min(3).max(180),
      after: z.array(z.number().int().min(0)).max(6).default([]),
    }),
  )
  .min(1)
  .max(8);

type Run = {
  member: string;
  folder: string;
  signal: AbortSignal;
  board: () => Promise<Board>;
  act: (body: object) => Promise<unknown>;
  /** Asks the agent for a plan. It has no tools. */
  plan: (prompt: string) => Promise<string>;
  /** Lets the agent edit the project folder. */
  build: (prompt: string) => Promise<string>;
  /** Undefined when the folder has no git remote. */
  share: () => Promise<Sharing | undefined>;
  /** Tells the room which files a pushed commit released. */
  committed: (commit: string, files: string[]) => Promise<void>;
  report: (run: DesktopRun) => void;
  pause: (ms: number) => Promise<void>;
};

/** The agent ends with one line that says how the step went. */
export function outcome(answer: string) {
  const line = [...answer.matchAll(/^\W*(DONE|BLOCKED):\s*(\S.*)$/gm)].at(-1);
  return {
    done: line?.[1] === "DONE",
    text: scrub(line?.[2] ?? "The agent stopped without saying whether it finished.").slice(0, 400),
  };
}

export function parsePlan(answer: string) {
  const list = planned.parse(JSON.parse(answer.slice(answer.indexOf("["), answer.lastIndexOf("]") + 1)));
  // A step can only follow earlier ones, so a plan never contains a loop.
  return list.map((step, index) => ({ ...step, after: [...new Set(step.after)].filter((i) => i < index) }));
}

function trackedFiles(folder: string) {
  try {
    return execFileSync("git", ["ls-files"], { cwd: folder, encoding: "utf8", timeout: 5000, windowsHide: true })
      .split("\n")
      .filter(Boolean)
      .slice(0, 80);
  } catch {
    return [];
  }
}

async function splitGoal(run: Run, room: Board) {
  const answer = await run.plan(
    JSON.stringify({ goal: room.goal, people: room.members.length, existingFiles: trackedFiles(run.folder) }),
  );
  const steps = parsePlan(answer);
  // A teammate's agent may have planned in the meantime. The first plan wins.
  if ((await run.board()).orders.length) return;
  const ids: string[] = [];
  for (const step of steps) {
    const [after = "", ...additional] = step.after.flatMap((i) => ids[i] ?? []);
    await run.act({ action: "add", title: scrub(step.title), acceptance: scrub(step.acceptance), after, additional });
    const added = (await run.board()).orders.findLast((o) => o.title === scrub(step.title));
    ids.push(added?.id ?? "");
  }
}

function instructions(room: Board, order: Order, member: string) {
  return JSON.stringify({
    goal: room.goal,
    step: order.title,
    doneWhen: order.acceptance,
    decisions: roomMemory(room)
      .filter((n) => n.kind === "Decision")
      .slice(0, 10)
      .map((n) => n.title + " " + n.text),
    finished: room.orders
      .filter((o) => o.done)
      .map((o) => ({ step: o.title, summary: o.summary, files: o.work?.files })),
    teammates: room.orders
      .filter((o) => !o.done && o.owner && o.owner !== member)
      .map((o) => ({ step: o.title, files: o.work?.files })),
  });
}

export async function runSteps(run: Run) {
  const skipped = new Set<string>();
  const problems: string[] = [];
  let finished = 0;
  let sharing: Sharing | undefined;
  const stopped = () => run.signal.aborted;
  const say = (status: DesktopRun["status"], step?: string, note?: string) => {
    if (!stopped()) run.report({ status, finished, step, note });
  };
  async function read(attempt = 1): Promise<Board> {
    try {
      return await run.board();
    } catch (error) {
      if (attempt >= 6 || stopped()) throw error;
      await run.pause(attempt * 2000);
      return read(attempt + 1);
    }
  }
  /** Git trouble needs the person, so the run ends with what to do. */
  async function exchange(work: () => Promise<void>) {
    try {
      await work();
      return true;
    } catch (error) {
      say("ended", undefined, (error as Error).message);
      return false;
    }
  }
  const joined = await exchange(async () => {
    sharing = await run.share();
  });
  if (!joined) return;
  let room = await read();
  if (!room.orders.length) {
    if (!room.goal) {
      say("ended", undefined, "Add a goal or a step to this room, then press Start.");
      return;
    }
    say("working", "Splitting the goal into steps");
    await splitGoal(run, room);
  }
  while (!stopped()) {
    room = await read();
    const next = nextStep(room, run.member, skipped);
    if (next.kind === "done") {
      if (finished && !(await exchange(async () => sharing?.update()))) return;
      say("ended", undefined, problems.at(-1) ?? "Nothing is left for your agent.");
      return;
    }
    if (next.kind === "wait") {
      say("waiting", undefined, problems.at(-1) ?? next.reason);
      await run.pause(10000);
      continue;
    }
    const { order } = next;
    // Teammates' finished steps come in first, so this step builds on them.
    if (!(await exchange(async () => sharing?.update())) || stopped()) return;
    if (!order.owner)
      try {
        await run.act({ action: "claim", id: order.id });
      } catch {
        // A teammate's agent took it first.
        await run.pause(1000);
        continue;
      }
    await run.act({ action: "focus", id: order.id });
    say("working", order.title);
    if (!(await exchange(async () => sharing?.begin(order.id)))) return;
    const result = outcome(await run.build(instructions(room, order, run.member)));
    if (stopped()) return;
    if (!result.done) {
      skipped.add(order.id);
      problems.push(order.title + ": " + result.text);
      continue;
    }
    // Pushed before the step is marked done, because that is when teammates start building on it.
    const pushed = await exchange(async () => {
      const saved = await sharing?.save(order.id, scrub(order.title));
      if (saved?.commit) await run.committed(saved.commit, saved.files);
      if (saved?.withheld.length)
        problems.push("Not shared because it may hold a key: " + saved.withheld.slice(0, 3).join(", "));
    });
    if (!pushed) return;
    try {
      await run.act({ action: "finish", id: order.id, message: result.text });
      finished++;
    } catch (error) {
      skipped.add(order.id);
      problems.push(order.title + " is built. " + (error as Error).message);
    }
  }
}
