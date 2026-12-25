// The plan an agent makes from a goal, and how it becomes steps in a room.
import * as z from "zod/v4";
import { scrub } from "../src/privacy.ts";
import type { Board } from "./types.ts";

const planned = z.object({
  name: z.string().trim().max(80).default(""),
  steps: z
    .array(
      z.object({
        title: z.string().trim().min(3).max(120),
        acceptance: z.string().trim().min(3).max(180),
        after: z.array(z.number().int().min(0)).max(6).default([]),
      }),
    )
    .min(1)
    .max(8),
});
export type Plan = z.infer<typeof planned>;

/** Reads the agent's answer, which can have words around the JSON. */
export function parsePlan(answer: string): Plan {
  const { name, steps } = planned.parse(JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)));
  return {
    name: scrub(name),
    steps: steps.map((step, index) => ({
      title: scrub(step.title),
      acceptance: scrub(step.acceptance),
      // A step can only follow earlier ones, so a plan never contains a loop.
      after: [...new Set(step.after)].filter((i) => i < index),
    })),
  };
}

export async function addSteps(
  steps: Plan["steps"],
  act: (body: object) => Promise<unknown>,
  board: () => Promise<Board>,
) {
  const ids: string[] = [];
  for (const { title, acceptance, after: earlier } of steps) {
    const [after = "", ...additional] = earlier.flatMap((i) => ids[i] ?? []);
    await act({ action: "add", title, acceptance, after, additional });
    ids.push((await board()).orders.findLast((o) => o.title === title)?.id ?? "");
  }
}
