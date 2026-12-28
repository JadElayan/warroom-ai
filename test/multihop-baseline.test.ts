import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cases, makeRoom } from "./multihop-fixtures.ts";
import { schedule } from "../rooms/schedule.ts";

test("48 frozen Phase 5 cases through room operations", async (t) => {
  assert.equal(cases.length, 48);
  assert.equal(
    createHash("sha256")
      .update(readFileSync(new URL("./multihop-cases.json", import.meta.url)))
      .digest("hex"),
    "cf3bfb7c20da63f69a0a34b950213fbd64d742ee0f1a4411bb67e6205eb4a126",
  );
  const counts = { tp: 0, fp: 0, fn: 0, nonmatch: 0, missing: 0, truncated: 0 };
  for (const item of cases)
    await t.test(item.id + " " + item.scenario, () => {
      const baseline = makeRoom(item, false),
        actual = makeRoom(item, true);
      const before = baseline.check(),
        result = actual.check();
      assert.equal(result.mayStart, before.mayStart);
      assert.deepEqual(result.waitsFor, before.waitsFor);
      assert.deepEqual(
        [...schedule(actual.room.orders, 3).reservations],
        [...schedule(baseline.room.orders, 3).reservations],
      );
      const direct = (x: typeof result) => x.crossContractAdvisories;
      assert.deepEqual(direct(result), direct(before));
      const destination = item.path.endsWith("react") ? "react" : "type";
      const hits = result.multiHopAdvisories.filter((f) => f.destination === destination);
      if (item.expected === "truncated") {
        counts.truncated++;
        assert.equal(result.crossContractAdvisoriesTruncated, true);
        return;
      }
      if (item.expected === "finding") {
        if (hits.length) counts.tp++;
        else counts.fn++;
        assert.ok(hits.length > 0);
      } else {
        if (hits.length) counts.fp++;
        assert.equal(hits.length, 0);
      }
      if (item.expected === "missing") {
        counts.missing++;
        assert.ok(result.crossContractPropagationEvidence.missing > 0);
      }
      if (item.expected === "nonmatch") {
        counts.nonmatch++;
        assert.ok(result.crossContractPropagationEvidence.nonmatch > 0);
      }
      for (const hit of hits) assert.equal(hit.result, "inconclusive");
      if (["p08", "p09", "p10", "p11", "p12", "p13", "p14", "p17", "p18"].includes(item.id))
        for (const hit of hits) {
          assert.ok("fieldScope" in hit);
          assert.equal(hit.fieldScope, "unknown");
        }
      if (item.id === "p19" || item.id === "p20") assert.equal(hits.length, 2);
      if (item.id === "p45") assert.equal(hits.length, 1);
    });
  t.diagnostic(JSON.stringify(counts));
  assert.deepEqual(counts, { tp: 22, fp: 0, fn: 0, nonmatch: 11, missing: 13, truncated: 2 });
});
