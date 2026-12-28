import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { crossContractAdvisories } from "../rooms/cross-contracts.ts";
import type { Order, Room } from "../rooms/types.ts";
const data = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        expected: z.enum(["inconclusive", "none", "missing"]),
        setup: z.looseObject({
          props: z.array(z.unknown()).optional(),
          change: z.unknown().optional(),
          spread: z.string().optional(),
          complete: z.boolean().optional(),
          typeComplete: z.boolean().optional(),
          typeDeclaration: z.string().optional(),
          typeSymbol: z.string().optional(),
          typeRevision: z.string().optional(),
          equivalent: z.boolean().optional(),
          noPropsType: z.boolean().optional(),
          unresolvedProps: z.boolean().optional(),
          noTypeRevision: z.boolean().optional(),
          unresolvedComponent: z.boolean().optional(),
          state: z.string().optional(),
        }),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./cross-contract-cases.json", import.meta.url), "utf8")) as unknown);
const caller = { id: "caller", name: "Caller", synced: null, credential: "caller", agentKey: null };
const provider = { ...caller, id: "provider", credential: "provider" };
const order = (id: string): Order => ({
  id,
  owner: id,
  title: id,
  acceptance: "",
  after: "",
  done: false,
  artifact: "",
});
function room(): Room {
  return {
    id: "room",
    name: "room",
    goal: "",
    deadline: "",
    repo: "",
    invite: "",
    members: [caller, provider],
    events: [],
    orders: [order("caller"), order("provider")],
  };
}
const propsType = { resolution: "resolved", declaration: "src/Props.ts", symbol: "Props", revision: "abcdef1" };
function refs(item: (typeof data.cases)[number]) {
  const s = item.setup;
  const use = {
    role: "uses",
    identity: s.unresolvedComponent
      ? { resolution: "unresolved", symbol: "Button" }
      : { resolution: "resolved", declaration: "src/Button.tsx", symbol: "Button", revision: "abcdef1" },
    ...(s.noPropsType
      ? {}
      : { propsType: s.unresolvedProps ? { resolution: "unresolved", symbol: "Props" } : propsType }),
    equivalentTypeUse: s.equivalent ?? true,
    site: { line: 2, column: 3 },
    language: "typescript",
    props: s.props ?? [{ name: "label", state: "present" }],
    spread: s.spread ?? "none",
    children: "absent",
    ref: "absent",
    complete: s.complete ?? true,
    evidenceFile: "src/View.tsx",
  };
  const type = {
    role: "changes",
    identity: {
      resolution: "resolved",
      declaration: s.typeDeclaration ?? "src/Props.ts",
      symbol: s.typeSymbol ?? "Props",
      ...(s.noTypeRevision ? {} : { revision: s.typeRevision ?? "abcdef1" }),
    },
    changes: [s.change ?? { kind: "remove", property: "label" }],
    complete: s.typeComplete ?? true,
    evidenceFile: "src/Props.ts",
  };
  return { use, type };
}
test("28 cross-contract scenarios through real room operations", async (t) => {
  const counts = { correct: 0, falsePositive: 0, falseNegative: 0, inconclusive: 0, missing: 0 };
  for (const item of data.cases)
    await t.test(item.id, () => {
      const r = room(),
        { use, type } = refs(item);
      act(r, caller, { action: "intent", id: "caller", files: ["src/View.tsx"] }, 1);
      act(r, provider, { action: "intent", id: "provider", files: ["src/Props.ts"] }, 1);
      const before = preflight(r, caller.id, "caller", 2),
        beforeSchedule = schedule(r.orders, 2);
      act(
        r,
        caller,
        {
          action: "intent",
          id: "caller",
          componentContracts: [use],
          ...(item.setup.state === "same-order" ? { typeContracts: [type] } : {}),
        },
        3,
      );
      if (item.setup.state !== "same-order")
        act(r, provider, { action: "intent", id: "provider", typeContracts: [type] }, 3);
      const check = preflight(r, caller.id, "caller", 4);
      assert.equal(check.mayStart, before.mayStart);
      assert.deepEqual(check.waitsFor, before.waitsFor);
      assert.deepEqual([...schedule(r.orders, 4).reservations], [...beforeSchedule.reservations]);
      if (item.setup.state === "caller-done")
        act(r, caller, { action: "finish", id: "caller", message: "verified" }, 5);
      if (item.setup.state === "provider-done")
        act(r, provider, { action: "finish", id: "provider", message: "verified" }, 5);
      const selected = r.orders.find(
        (o) => !o.done && o.id === (item.setup.state === "caller-done" ? "provider" : "caller"),
      );
      assert.ok(selected);
      const findings = crossContractAdvisories(r.orders, selected).findings;
      const actual = findings.length ? "inconclusive" : "none";
      if (item.expected === "missing") {
        counts.missing++;
        assert.equal(actual, "none");
      } else {
        if (actual === item.expected) counts.correct++;
        else if (actual === "inconclusive") counts.falsePositive++;
        else counts.falseNegative++;
        assert.equal(actual, item.expected);
      }
      if (actual === "inconclusive") counts.inconclusive++;
      assert.deepEqual(
        findings.map((finding) => finding.result),
        Array.from({ length: findings.length }, () => "inconclusive"),
      );
    });
  assert.deepEqual(counts, { correct: 23, falsePositive: 0, falseNegative: 0, inconclusive: 14, missing: 5 });
});

test("clearing, replacing and releasing references recomputes without changing reservations", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  act(r, caller, { action: "intent", id: "caller", files: ["src/View.tsx"], componentContracts: [use] }, 1);
  act(r, provider, { action: "intent", id: "provider", files: ["src/Props.ts"], typeContracts: [type] }, 1);
  const check = () => preflight(r, caller.id, "caller", 2);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, provider, { action: "intent", id: "provider", topics: ["unrelated"] }, 3);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, provider, { action: "intent", id: "provider", typeContracts: [] }, 4);
  assert.equal(check().crossContractAdvisories.length, 0);
  act(r, provider, { action: "intent", id: "provider", typeContracts: [type] }, 5);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, caller, { action: "intent", id: "caller", componentContracts: [] }, 6);
  assert.equal(check().crossContractAdvisories.length, 0);
});

test("cross findings deduplicate exact repeats but retain distinct changes and category findings", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  const typeUse = {
    role: "uses",
    identity: propsType,
    mode: "construct",
    properties: ["label"],
    complete: true,
    evidenceFile: "src/View.tsx",
  };
  const componentChange = {
    role: "changes",
    identity: use.identity,
    changes: [{ kind: "callback-change", property: "label" }],
    acceptsExtra: "unknown",
    complete: true,
    evidenceFile: "src/Button.tsx",
  };
  const another = { ...type, changes: [{ kind: "type-change", property: "label" }] };
  act(r, caller, { action: "intent", id: "caller", componentContracts: [use, use], typeContracts: [typeUse] }, 1);
  act(
    r,
    provider,
    { action: "intent", id: "provider", typeContracts: [type, type, another], componentContracts: [componentChange] },
    1,
  );
  const check = preflight(r, caller.id, "caller", 2);
  assert.equal(check.crossContractAdvisories.length, 2);
  assert.ok(check.typeAdvisories.length > 0);
  assert.ok(check.componentAdvisories.length > 0);
});

test("invalid evidence paths and source content are rejected at the existing intent boundary", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use } = refs(item);
  assert.throws(() => {
    act(r, caller, { action: "intent", id: "caller", componentContracts: [{ ...use, evidenceFile: ".env" }] }, 1);
  });
  assert.throws(() => {
    act(r, caller, { action: "intent", id: "caller", componentContracts: [{ ...use, source: "private source" }] }, 1);
  });
});

test("comparison and output limits report truncation", (t) => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  act(
    r,
    caller,
    {
      action: "intent",
      id: "caller",
      componentContracts: Array.from({ length: 10 }, (_, index) => ({ ...use, site: { line: index + 1, column: 1 } })),
    },
    1,
  );
  act(r, provider, { action: "intent", id: "provider", typeContracts: Array.from({ length: 10 }, () => type) }, 1);
  const template = r.orders.find((entry) => entry.id === "provider"),
    current = r.orders.find((entry) => entry.id === "caller");
  assert.ok(template && current);
  const others = Array.from({ length: 201 }, (_, index) => ({
    ...structuredClone(template),
    id: `p${String(index).padStart(3, "0")}`,
  }));
  const started = performance.now();
  const result = crossContractAdvisories([current, ...others], current);
  t.diagnostic(`20,000 bounded comparisons: ${(performance.now() - started).toFixed(2)} ms`);
  assert.equal(result.truncated, true);
  assert.equal(result.findings.length, 20);
});

test("replacing a type plan with another revision or unrelated property removes stale findings", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  act(r, caller, { action: "intent", id: "caller", files: ["src/View.tsx"], componentContracts: [use] }, 1);
  act(r, provider, { action: "intent", id: "provider", files: ["src/Props.ts"], typeContracts: [type] }, 1);
  assert.equal(preflight(r, caller.id, "caller", 2).crossContractAdvisories.length, 1);
  const before = [...schedule(r.orders, 2).reservations];
  act(
    r,
    provider,
    {
      action: "intent",
      id: "provider",
      typeContracts: [{ ...type, identity: { ...type.identity, revision: "1234567" } }],
    },
    3,
  );
  assert.equal(preflight(r, caller.id, "caller", 4).crossContractAdvisories.length, 0);
  assert.deepEqual([...schedule(r.orders, 4).reservations], before);
  act(
    r,
    provider,
    {
      action: "intent",
      id: "provider",
      typeContracts: [{ ...type, changes: [{ kind: "remove", property: "other" }] }],
    },
    5,
  );
  assert.equal(preflight(r, caller.id, "caller", 6).crossContractAdvisories.length, 0);
  act(r, provider, { action: "intent", id: "provider", typeContracts: [type] }, 7);
  act(r, provider, { action: "release", id: "provider" }, 8);
  assert.equal(preflight(r, caller.id, "caller", 9).crossContractAdvisories.length, 1);
});

test("an explicitly linked wrapper with unresolved spread remains inconclusive", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  const wrapper = {
    ...use,
    identity: { resolution: "resolved", declaration: "src/Wrapper.tsx", symbol: "Wrapper", revision: "abcdef1" },
    spread: "unknown",
    complete: false,
  };
  act(r, caller, { action: "intent", id: "caller", componentContracts: [wrapper] }, 1);
  act(r, provider, { action: "intent", id: "provider", typeContracts: [type] }, 1);
  const result = preflight(r, caller.id, "caller", 2).crossContractAdvisories;
  assert.equal(result.length, 1);
  assert.equal(result[0]?.result, "inconclusive");
});

test("shared evidence paths never become file reservations", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  act(
    r,
    caller,
    {
      action: "intent",
      id: "caller",
      files: ["src/View.tsx"],
      componentContracts: [{ ...use, evidenceFile: "src/Shared.ts" }],
    },
    1,
  );
  act(
    r,
    provider,
    {
      action: "intent",
      id: "provider",
      files: ["src/Props.ts"],
      typeContracts: [{ ...type, evidenceFile: "src/Shared.ts" }],
    },
    1,
  );
  const check = preflight(r, caller.id, "caller", 2);
  assert.equal(check.crossContractAdvisories.length, 1);
  assert.equal(check.mayStart, true);
  assert.deepEqual(check.waitsFor, []);
  assert.equal(schedule(r.orders, 2).reservations.has("src/Shared.ts"), false);
});

test("component and linked type must share the exact checkout revision", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  const component = { resolution: "resolved", declaration: "src/Button.tsx", symbol: "Button", revision: "1234567" };
  act(r, caller, { action: "intent", id: "caller", componentContracts: [{ ...use, identity: component }] }, 1);
  act(r, provider, { action: "intent", id: "provider", typeContracts: [type] }, 1);
  assert.deepEqual(preflight(r, caller.id, "caller", 2).crossContractAdvisories, []);
});

test("omission preserves cross links for older clients and explicit replacement clears them", () => {
  const r = room(),
    item = data.cases[0];
  assert.ok(item);
  const { use, type } = refs(item);
  act(r, caller, { action: "intent", id: "caller", files: ["src/View.tsx"], componentContracts: [use] }, 1);
  act(r, provider, { action: "intent", id: "provider", files: ["src/Props.ts"], typeContracts: [type] }, 1);
  act(r, caller, { action: "intent", id: "caller", files: ["src/View.tsx"], needs: ["existing"] }, 2);
  assert.equal(preflight(r, caller.id, "caller", 3).crossContractAdvisories.length, 1);
  act(r, caller, { action: "intent", id: "caller", componentContracts: [{ ...use, equivalentTypeUse: false }] }, 4);
  assert.equal(preflight(r, caller.id, "caller", 5).crossContractAdvisories.length, 0);
});
