import assert from "node:assert/strict";
import { test } from "node:test";
import { endTimes, ORBIT, stepPeriod, stepTimes } from "../web/lib/motion.ts";

test("the line runs down without gaps: each step starts where the one above ends", () => {
  for (const n of [1, 3, 8, 40]) {
    for (let i = 0; i + 1 < n; i++) {
      const a = stepTimes(i, n);
      const b = stepTimes(i + 1, n);
      assert.equal(b.top, a.top + a.period, `step ${i + 1} of ${n}`);
      assert.ok(a.top < a.node && a.node <= a.arms && a.arms < a.work, "node, then branches, then the work");
    }
  }
  assert.equal(stepTimes(0, 5).top, ORBIT.trunkEnd, "the first step starts when the line leaves the circle");
});

test("long lines speed up so the whole opening stays short, short ones don't rush", () => {
  assert.equal(stepPeriod(1), 600);
  assert.equal(stepPeriod(0), 600);
  assert.equal(stepPeriod(100), 240);
  assert.ok(endTimes(12).done < 5000);
  assert.ok(endTimes(3).goal > stepTimes(2, 3).work);
});
