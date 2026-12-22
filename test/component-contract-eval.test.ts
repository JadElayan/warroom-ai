import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { componentReviewCandidates } from "../rooms/component-review.ts";
import type { Order, Room } from "../rooms/types.ts";
const data = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        description: z.string(),
        expected: z.enum(["advisory", "none", "inconclusive", "missing"]),
        caller: z.record(z.string(), z.unknown()),
        provider: z.record(z.string(), z.unknown()),
        state: z.string().optional(),
        assessmentSite: z.string().optional(),
        control: z.string().optional(),
        multiple: z.boolean().optional(),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./component-contract-cases.json", import.meta.url), "utf8")) as unknown);
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null },
  b = { ...a, id: "b", credential: "b" };
const order = (id: string, owner: string): Order => ({
  id,
  owner,
  title: id,
  acceptance: "",
  after: "",
  done: false,
  artifact: "",
});
test("40 component plans through intent and preflight", async (t) => {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0,
    inconclusive = 0,
    missing = 0;
  for (const item of data.cases)
    await t.test(item.id, () => {
      const room: Room = {
        id: "room",
        name: "room",
        goal: "",
        deadline: "",
        repo: "",
        invite: "",
        members: [a, b],
        events: [],
        orders: [order("caller", "a"), order("provider", "b")],
      };
      const caller = item.caller.role === "uses" ? { ...item.caller } : undefined;
      const provider = structuredClone(item.provider);
      const verdicts: unknown[] = [];
      if (Array.isArray(provider.changes))
        provider.changes = provider.changes.map((raw: unknown) => {
          const c = z.record(z.string(), z.unknown()).parse(raw),
            { compatibility, ...rest } = c;
          verdicts.push(compatibility);
          return rest;
        });
      const propsType = {
        resolution: "resolved",
        declaration: "src/ButtonProps.ts",
        symbol: "ButtonProps",
        revision: "abcdef1",
      };
      if (item.control === "type-duplicate" && caller) {
        caller.propsType = propsType;
        caller.equivalentTypeUse = true;
        provider.propsType = propsType;
      }
      const typeUse = {
        role: "uses",
        identity: propsType,
        mode: "construct",
        properties: ["label"],
        complete: true,
        evidenceFile: "src/pages/Home.tsx",
      };
      const typeChange = {
        role: "changes",
        identity: propsType,
        changes: [{ kind: "remove", property: "label" }],
        complete: true,
        evidenceFile: "src/components/Button.tsx",
      };
      const fnIdentity = { resolution: "resolved", declaration: "src/handler.ts", symbol: "save", revision: "abcdef1" };
      const fnCall = {
        role: "calls",
        identity: fnIdentity,
        site: { line: 1, column: 1 },
        language: "typescript",
        argumentCount: 0,
        spread: "none",
        arguments: [],
        returnUse: "ignored",
        overload: { resolution: "single" },
        complete: true,
        evidenceFile: "src/other.ts",
      };
      const fnChange = {
        role: "changes",
        identity: fnIdentity,
        changes: [{ kind: "remove" }],
        overload: { resolution: "single" },
        rest: "none",
        complete: true,
        evidenceFile: "src/handler.ts",
      };
      act(
        room,
        a,
        {
          action: "intent",
          id: "caller",
          files: ["src/pages/Home.tsx"],
          ...(caller ? { componentContracts: [caller] } : {}),
          ...(item.control === "type-duplicate" ? { typeContracts: [typeUse] } : {}),
          ...(item.control === "function-distinct" ? { functionContracts: [fnCall] } : {}),
        },
        1,
      );
      act(
        room,
        b,
        {
          action: "intent",
          id: "provider",
          files: ["src/components/Button.tsx"],
          componentContracts: [provider],
          ...(item.control === "type-duplicate" ? { typeContracts: [typeChange] } : {}),
          ...(item.control === "function-distinct" ? { functionContracts: [fnChange] } : {}),
        },
        1,
      );
      if (item.assessmentSite && caller) {
        const other = { ...a, id: "other-member", credential: "other-member" };
        room.members.push(other);
        room.orders.push(order("other", other.id));
        act(room, other, { action: "intent", id: "other", componentContracts: [caller] }, 1);
      }
      for (const [index, verdict] of verdicts.entries()) {
        if (!verdict) continue;
        const candidate = componentReviewCandidates(room, b).candidates.find(
          (entry) => entry.caller === (item.assessmentSite ? "other" : "caller") && entry.index === index,
        );
        assert.ok(candidate, item.id);
        act(room, b, { action: "component-assess", candidate: candidate.id, verdict }, 2);
      }
      if (item.state === "completed") act(room, b, { action: "finish", id: "provider", message: "verified" }, 2);
      if (item.state === "cleared") act(room, b, { action: "intent", id: "provider", componentContracts: [] }, 2);
      if (item.multiple && caller) {
        const second = { ...a, id: "c", credential: "c" };
        room.members.push(second);
        room.orders.push(order("second", "c"));
        act(
          room,
          second,
          {
            action: "intent",
            id: "second",
            componentContracts: [
              {
                ...caller,
                evidenceFile: "src/pages/Other.tsx",
                site: { line: 2, column: 1 },
                props: [{ name: "title", state: "present" }],
              },
            ],
          },
          2,
        );
        assert.deepEqual(preflight(room, "c", "second", 3).componentAdvisories, []);
      }
      const check = preflight(room, "a", "caller", 3);
      assert.equal(check.mayStart, true, item.id);
      if (item.control === "type-duplicate") {
        assert.equal(check.typeAdvisories.length, 1);
        assert.equal(check.componentAdvisories.length, 0);
      }
      if (item.control === "function-distinct") {
        assert.equal(check.functionAdvisories.length, 1);
        assert.equal(check.componentAdvisories.length, 1);
      }
      const actual = !caller
        ? "missing"
        : (check.componentAdvisories[0]?.result ??
          (item.control === "type-duplicate" ? check.typeAdvisories[0]?.result : undefined) ??
          "none");
      if (actual === "inconclusive") inconclusive++;
      if (actual === "missing") missing++;
      if (item.expected === "advisory" && actual === "advisory") tp++;
      else if (item.expected === "advisory") fn++;
      else if (actual === "advisory") fp++;
      else if (item.expected === "none" && actual === "none") tn++;
      assert.equal(actual, item.expected, item.description);
    });
  t.diagnostic(`TP ${tp}, FP ${fp}, FN ${fn}, TN ${tn}, inconclusive ${inconclusive}, missing ${missing}`);
});
