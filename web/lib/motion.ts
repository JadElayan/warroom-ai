// When each part of the Workflow's opening animation starts, in ms after the page shows the room. The
// circle draws first, then the line runs down step by step: at each step it reaches the number, branches
// out to both sides, and that step's work appears. Pure, so it is unit-tested.

/** The circle: spokes reach each member, and the line leaves the mark downwards. */
export const ORBIT = { spoke: 0, spokeGap: 50, node: 220, trunk: 150, trunkEnd: 750 } as const;

/** Time for the line to pass one step: shorter when there are many, so the whole run stays near 4 s at most. */
export function stepPeriod(steps: number): number {
  return Math.round(Math.min(600, Math.max(240, 3000 / Math.max(1, steps))));
}

export type StepTimes = { top: number; node: number; arms: number; work: number; bottom: number; period: number };

/** Start times for step `i` (from 0) of `steps`. The line through a step is two halves, end to end. */
export function stepTimes(i: number, steps: number): StepTimes {
  const p = stepPeriod(steps);
  const start = ORBIT.trunkEnd + i * p;
  return {
    top: start,
    node: start + Math.round(p * 0.4),
    arms: start + Math.round(p * 0.5),
    work: start + Math.round(p * 0.65),
    bottom: start + Math.round(p * 0.5),
    period: p,
  };
}

/** When the line reaches the goal at the end, and when everything has finished moving. */
export function endTimes(steps: number): { line: number; goal: number; done: number } {
  const line = ORBIT.trunkEnd + steps * stepPeriod(steps);
  return { line, goal: line + 300, done: line + 1000 };
}
