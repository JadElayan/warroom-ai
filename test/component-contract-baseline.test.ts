import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";

const data = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        description: z.string(),
        expected: z.enum(["advisory", "none", "inconclusive", "missing"]),
        labels: z.boolean(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./component-contract-cases.json", import.meta.url), "utf8")) as unknown);
const person = { id: "a", name: "A", synced: null, credential: "a", agentKey: null };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, after: "", acceptance: "", done: false, artifact: "" };
}
test("40 labeled component scenarios compared with the current exact-label scheduler", () => {
  assert.equal(data.cases.length, 40);
  assert.equal(new Set(data.cases.map((x) => x.id)).size, 40);
  const count = { tp: 0, fp: 0, fn: 0, tn: 0, inconclusive: 0, missing: 0 };
  for (const item of data.cases) {
    const other = { ...person, id: "b", credential: "b" };
    const room: Room = {
      id: "room",
      name: "room",
      goal: "",
      repo: "",
      deadline: "",
      invite: "",
      members: [person, other],
      orders: [order("caller", "a"), order("provider", "b")],
      events: [],
    };
    act(
      room,
      person,
      { action: "intent", id: "caller", files: ["src/pages/Home.tsx"], needs: item.labels ? ["button"] : [] },
      1,
    );
    act(
      room,
      other,
      {
        action: "intent",
        id: "provider",
        files: ["src/components/Button.tsx"],
        provides: item.labels ? ["button"] : [],
      },
      1,
    );
    const check = preflight(room, "a", "caller", 2);
    const edge = check.waitsFor.includes("provider");
    assert.equal(check.mayStart, !edge, item.id);
    if (item.expected === "inconclusive") count.inconclusive++;
    else if (item.expected === "missing") count.missing++;
    else if (item.expected === "advisory") {
      if (edge) count.tp++;
      else count.fn++;
    } else if (edge) count.fp++;
    else count.tn++;
  }
  assert.deepEqual(count, { tp: 1, fp: 0, fn: 12, tn: 11, inconclusive: 15, missing: 1 });
});
