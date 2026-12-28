import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
const fixture = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        description: z.string(),
        expected: z.enum(["inconclusive", "none", "missing"]),
        setup: z.record(z.string(), z.unknown()),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./cross-contract-cases.json", import.meta.url), "utf8")) as unknown);
const member = { id: "caller", name: "Caller", synced: null, credential: "caller", agentKey: null };
const provider = { ...member, id: "provider", credential: "provider" };
const order = (id: string): Order => ({
  id,
  owner: id,
  title: id,
  acceptance: "",
  after: "",
  done: false,
  artifact: "",
});
test("28 cross-contract labels: current exact-label scheduler baseline", () => {
  assert.equal(fixture.cases.length, 28);
  assert.equal(new Set(fixture.cases.map((item) => item.id)).size, 28);
  const counts = { inconclusive: 0, none: 0, missing: 0, schedulerWarnings: 0 };
  for (const item of fixture.cases) {
    const room: Room = {
      id: "room",
      name: "room",
      goal: "",
      deadline: "",
      repo: "",
      invite: "",
      members: [member, provider],
      events: [],
      orders: [order("caller"), order("provider")],
    };
    act(room, member, { action: "intent", id: "caller", files: ["src/View.tsx"] }, 1);
    act(room, provider, { action: "intent", id: "provider", files: ["src/Props.ts"] }, 1);
    const check = preflight(room, member.id, "caller", 2);
    counts[item.expected]++;
    if (check.waitsFor.length) counts.schedulerWarnings++;
  }
  assert.deepEqual(counts, { inconclusive: 14, none: 9, missing: 5, schedulerWarnings: 0 });
});
