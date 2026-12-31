import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act, view } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";

const bytes = readFileSync(new URL("./recommendation-cases.json", import.meta.url));
const cases = z
  .array(
    z.object({
      id: z.string(),
      description: z.string(),
      impact: z.enum(["breaking", "additive", "unchanged", "unknown"]),
      expected: z.enum(["coordinate-updates", "investigate", "none"]),
      method: z.string().optional(),
      route: z.string().optional(),
      service: z.string().optional(),
      missingService: z.boolean().optional(),
      field: z.string().optional(),
      consumerField: z.string().optional(),
      complete: z.boolean().optional(),
      completed: z.boolean().optional(),
      cleared: z.boolean().optional(),
      emptyFields: z.boolean().optional(),
    }),
  )
  .parse(JSON.parse(bytes.toString()) as unknown);

const member = (id: string) => ({ id, name: id, synced: null, credential: id, agentKey: null });
const order = (id: string): Order => ({
  id,
  owner: id,
  title: id,
  acceptance: "",
  after: "",
  done: false,
  artifact: "",
});

test("frozen recommendation scenarios use actual room operations", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "6cf9017676395f579616ca55b2133a8feffaddd1d8465ebe05d928c26b65a5b6",
  );
  const counts = { tp: 0, fp: 0, fn: 0, correctNone: 0, wrongOption: 0 };
  for (const item of cases)
    await t.test(item.id + " " + item.description, () => {
      const a = member("caller"),
        b = member("provider");
      const room: Room = {
        id: "r",
        name: "r",
        goal: "",
        deadline: "",
        repo: "",
        invite: "",
        members: [a, b],
        events: [],
        orders: [order(a.id), order(b.id)],
      };
      const consumer = {
        method: "GET",
        route: "/users",
        service: "accounts",
        role: "consumer",
        impact: "unknown",
        fields: [item.consumerField ?? "name"],
        fieldsComplete: true,
        evidenceFile: "src/client.ts",
      };
      const provider = {
        method: item.method ?? "GET",
        route: item.route ?? "/users",
        ...(item.missingService ? {} : { service: item.service ?? "accounts" }),
        role: "provider",
        impact: item.impact,
        fields: item.emptyFields ? [] : [item.field ?? "name"],
        fieldsComplete: item.complete ?? true,
        evidenceFile: "src/server.ts",
      };
      act(room, a, { action: "intent", id: "caller", contracts: [consumer] }, 1);
      act(room, b, { action: "intent", id: "provider", contracts: [provider] }, 1);
      if (item.cleared) act(room, b, { action: "intent", id: "provider", contracts: [] }, 2);
      if (item.completed) room.orders[1] = { ...order(b.id), done: true };
      const before = structuredClone(room);
      const check = preflight(view(room), a.id, "caller", 3);
      const found = check.resolutionRecommendations.filter((r) => r.sources.some((s) => s.kind === "api"));
      const predicted = found[0]?.options[0]?.kind ?? "none";
      if (item.expected === "none") {
        if (predicted === "none") counts.correctNone++;
        else counts.fp++;
      } else if (predicted === "none") counts.fn++;
      else if (predicted !== item.expected) counts.wrongOption++;
      else counts.tp++;
      assert.equal(predicted, item.expected);
      assert.deepEqual(
        found.flatMap((entry) => entry.options.map((option) => option.kind)),
        item.expected === "none" ? [] : [item.expected],
      );
      if (item.expected !== "none") {
        assert.deepEqual(found[0]?.evidence, ["src/client.ts", "src/server.ts"]);
        assert.deepEqual(
          found[0].participants.map((p) => [p.orderId, p.memberId]),
          [
            ["caller", "caller"],
            ["provider", "provider"],
          ],
        );
        assert.equal(
          found[0].confidence,
          item.expected === "investigate" ? "insufficient-evidence" : "potential-dependency",
        );
      }
      assert.deepEqual(room, before);
    });
  t.diagnostic(JSON.stringify(counts));
});

test("invalid evidence is rejected before it can appear in a recommendation", () => {
  const a = member("caller"),
    b = member("provider");
  const room: Room = {
    id: "r",
    name: "r",
    goal: "",
    deadline: "",
    repo: "",
    invite: "",
    members: [a, b],
    events: [],
    orders: [order(a.id), order(b.id)],
  };
  act(
    room,
    a,
    {
      action: "intent",
      id: a.id,
      contracts: [
        {
          method: "GET",
          route: "/users",
          service: "app",
          role: "consumer",
          impact: "unknown",
          fields: ["name"],
          evidenceFile: "src/client.ts",
        },
      ],
    },
    1,
  );
  const before = structuredClone(room);
  for (const path of ["../private.ts", ".env", "src/credentials.ts"]) {
    assert.throws(() => {
      act(
        room,
        b,
        {
          action: "intent",
          id: b.id,
          contracts: [
            {
              method: "GET",
              route: "/users",
              service: "app",
              role: "provider",
              impact: "breaking",
              fields: ["name"],
              evidenceFile: path,
            },
          ],
        },
        1,
      );
    });
    assert.deepEqual(room, before);
  }
  assert.deepEqual(preflight(view(room), a.id, a.id, 2).resolutionRecommendations, []);
});
