import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { crossContractAdvisories } from "../rooms/cross-contracts.ts";
import { functionCrossAdvisories } from "../rooms/cross-function.ts";
import { contractReferences } from "../rooms/contracts.ts";
import { componentReferences } from "../rooms/component-contracts.ts";
import { functionReferences } from "../rooms/function-contracts.ts";
import { typeReferences } from "../rooms/type-contracts.ts";
import type { Order, Room } from "../rooms/types.ts";

const cases = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        description: z.string(),
        target: z.enum(["api", "react"]),
        expected: z.enum(["inconclusive", "nonmatch", "missing", "none"]),
        setup: z.record(z.string(), z.unknown()),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./cross-function-cases.json", import.meta.url), "utf8")) as unknown).cases;
const setupSchema = z.object({
  change: z.string().optional(),
  mapping: z.enum(["direct", "transformed", "unknown"]).optional(),
  binding: z.enum(["direct", "wrapper", "unknown"]).optional(),
  nested: z.boolean().optional(),
  root: z.boolean().optional(),
  incomplete: z.boolean().optional(),
  unknownOverload: z.boolean().optional(),
  otherDeclaration: z.boolean().optional(),
  otherSymbol: z.boolean().optional(),
  otherRevision: z.boolean().optional(),
  noRevision: z.boolean().optional(),
  noLink: z.boolean().optional(),
  noApi: z.boolean().optional(),
  otherService: z.boolean().optional(),
  otherStatus: z.boolean().optional(),
  ignored: z.boolean().optional(),
  unresolvedComponent: z.boolean().optional(),
  completed: z.boolean().optional(),
  cleared: z.boolean().optional(),
});
const apiMember = { id: "api", name: "API", synced: null, credential: "api", agentKey: null };
const fnMember = { ...apiMember, id: "fn", name: "Function", credential: "fn" };
const order = (id: string): Order => ({
  id,
  owner: id,
  title: id,
  acceptance: "",
  after: "",
  done: false,
  artifact: "",
});
const room = (): Room => ({
  id: "room",
  name: "room",
  goal: "",
  deadline: "",
  repo: "",
  invite: "",
  members: [apiMember, fnMember],
  events: [],
  orders: [order("api"), order("fn")],
});
function references(input: Record<string, unknown>) {
  const s = setupSchema.parse(input);
  const identity = {
    resolution: "resolved",
    declaration: "shared/fn.ts",
    symbol: "compute",
    ...(s.noRevision ? {} : { revision: "abcdef1" }),
  };
  const changedIdentity = {
    resolution: "resolved",
    declaration: s.otherDeclaration ? "other/fn.ts" : "shared/fn.ts",
    symbol: s.otherSymbol ? "other" : "compute",
    revision: s.otherRevision ? "abcdef2" : "abcdef1",
  };
  const kind = s.change ?? "return-change";
  const change =
    kind === "rename"
      ? { kind: "rename", renamedTo: "renamed" }
      : kind === "parameter-add" || kind === "parameter-optional"
        ? { kind: "parameter-add", position: 0, requirement: kind === "parameter-add" ? "required" : "optional" }
        : kind === "parameter-type"
          ? { kind, position: 0 }
          : { kind };
  const fn = functionReferences.parse([
    {
      role: "changes",
      identity: changedIdentity,
      changes: [change],
      overload: { resolution: "single" },
      rest: "none",
      complete: true,
      evidenceFile: "shared/fn.ts",
    },
  ])?.[0];
  const link = {
    method: "GET",
    route: "/orders/:id",
    service: "orders",
    responseStatus: 200,
    revision: "abcdef1",
    mappings: [
      {
        ...(s.root ? {} : { returnPath: s.nested ? "data.amount" : "amount" }),
        response: s.nested ? "order.total" : "total",
        relation: s.mapping ?? "direct",
      },
    ],
    complete: !s.incomplete,
    evidenceFile: "server/mapper.ts",
  };
  const call = functionReferences.parse([
    {
      role: "calls",
      identity,
      site: { line: 5, column: 2 },
      language: "typescript",
      argumentCount: 0,
      spread: "none",
      arguments: [],
      returnUse: s.ignored ? "ignored" : "sync-value",
      overload: { resolution: s.unknownOverload ? "unknown" : "single" },
      complete: !s.incomplete,
      evidenceFile: "server/route.ts",
      ...(s.noLink ? {} : { returnLinks: [link] }),
    },
  ])?.[0];
  const api = contractReferences.parse([
    {
      role: "provider",
      method: "GET",
      route: "/orders/:id",
      service: s.otherService ? "other" : "orders",
      responseStatus: s.otherStatus ? 201 : 200,
      revision: "abcdef1",
      impact: "unchanged",
      fields: [],
      evidenceFile: "server/route.ts",
    },
  ])?.[0];
  const component = componentReferences.parse([
    {
      role: "uses",
      identity: s.unresolvedComponent
        ? { resolution: "unresolved", symbol: "Button" }
        : { resolution: "resolved", declaration: "ui/Button.tsx", symbol: "Button", revision: "abcdef1" },
      site: { line: 8, column: 3 },
      language: "typescript",
      props: [{ name: "onClick", state: "present" }],
      spread: s.incomplete ? "unknown" : "none",
      children: "absent",
      ref: "absent",
      complete: !s.incomplete,
      evidenceFile: "ui/Screen.tsx",
      ...(s.noLink
        ? {}
        : {
            callbackLinks: [
              { identity, property: "onClick", binding: s.binding ?? "direct", evidenceFile: "ui/Screen.tsx" },
            ],
          }),
    },
  ])?.[0];
  assert.ok(fn && call && api && component);
  return { s, fn, call, api, component };
}
test("43 function cross-contract scenarios through room operations", async (t) => {
  const totals = { inconclusive: 0, nonmatch: 0, missing: 0, none: 0 };
  for (const item of cases)
    await t.test(item.id + " " + item.description, () => {
      const r = room(),
        x = references(item.setup);
      act(r, apiMember, { action: "intent", id: "api", files: ["reserved/ui.ts"] }, 1);
      act(r, fnMember, { action: "intent", id: "fn", files: ["reserved/fn.ts"] }, 1);
      const before = preflight(r, apiMember.id, "api", 2),
        graph = schedule(r.orders, 2);
      if (!x.s.cleared)
        act(
          r,
          apiMember,
          item.target === "api"
            ? { action: "intent", id: "api", functionContracts: [x.call], ...(x.s.noApi ? {} : { contracts: [x.api] }) }
            : { action: "intent", id: "api", componentContracts: [x.component] },
          3,
        );
      act(r, fnMember, { action: "intent", id: "fn", functionContracts: [x.fn] }, 3);
      if (x.s.completed) {
        const target = r.orders.find((o) => o.id === "fn");
        assert.ok(target);
        target.done = true;
      }
      const after = preflight(r, apiMember.id, "api", 4);
      assert.equal(after.mayStart, before.mayStart);
      assert.deepEqual(after.waitsFor, before.waitsFor);
      assert.deepEqual([...schedule(r.orders, 4).reservations], [...graph.reservations]);
      const findings = after.crossContractAdvisories.filter(
        (f) => "kind" in f && ["function-api", "function-react"].includes(f.kind),
      );
      const actual = findings.length
        ? "inconclusive"
        : after.crossContractFunctionEvidence.missing
          ? "missing"
          : after.crossContractFunctionEvidence.nonmatch
            ? "nonmatch"
            : "none";
      assert.equal(actual, item.expected);
      if (findings.length) assert.equal(findings[0]?.result, "inconclusive");
      totals[actual]++;
    });
  assert.deepEqual(totals, { inconclusive: 24, nonmatch: 5, missing: 10, none: 4 });
});

test("new link metadata is bounded, private and rejects contradictory callback presence", () => {
  const { call, component } = references({});
  assert.equal(
    functionReferences.safeParse([
      {
        ...call,
        returnLinks: Array.from({ length: 11 }, () => (call.role === "calls" ? call.returnLinks?.[0] : undefined)),
      },
    ]).success,
    false,
  );
  assert.equal(
    functionReferences.safeParse([
      {
        ...call,
        returnLinks: [
          {
            method: "GET",
            route: "/x",
            service: "orders",
            responseStatus: 200,
            revision: "abcdef1",
            mappings: [{ response: "x", relation: "direct" }],
            complete: true,
            evidenceFile: "../secret.env",
          },
        ],
      },
    ]).success,
    false,
  );
  assert.equal(
    functionReferences.safeParse([
      {
        ...call,
        returnLinks: [
          {
            method: "GET",
            route: "/x",
            service: "orders",
            responseStatus: 200,
            revision: "abcdef1",
            mappings: [{ response: "x", relation: "direct", rawSource: "source" }],
            complete: true,
            evidenceFile: "server/map.ts",
          },
        ],
      },
    ]).success,
    false,
  );
  assert.equal(
    componentReferences.safeParse([{ ...component, props: [{ name: "onClick", state: "undefined" }] }]).success,
    false,
  );
  assert.equal(
    componentReferences.safeParse([{ ...component, props: [], complete: true, spread: "none" }]).success,
    false,
  );
  assert.equal(
    componentReferences.safeParse([
      {
        ...component,
        callbackLinks: Array.from({ length: 11 }, () =>
          component.role === "uses" ? component.callbackLinks?.[0] : undefined,
        ),
      },
    ]).success,
    false,
  );
});

test("function assessments remain caller-scoped and do not decide downstream compatibility", () => {
  const r = room(),
    x = references({});
  assert.equal(x.fn.role, "changes");
  const fn = functionReferences.parse([
    {
      ...x.fn,
      changes: [
        {
          kind: "return-change",
          compatibility: "compatible",
          assessmentFor: {
            order: "api",
            evidenceFile: "server/route.ts",
            line: 5,
            column: 2,
            revision: "abcdef1",
            call: {
              language: "typescript",
              argumentCount: 0,
              spread: "none",
              arguments: [],
              returnUse: "sync-value",
              overload: { resolution: "single" },
              complete: true,
            },
          },
        },
      ],
    },
  ])?.[0];
  assert.ok(fn);
  act(r, apiMember, { action: "intent", id: "api", functionContracts: [x.call], contracts: [x.api] }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [fn] }, 1);
  const check = preflight(r, apiMember.id, "api", 2);
  const cross = check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-api");
  assert.equal(cross.length, 1);
  assert.equal(cross[0]?.result, "inconclusive");
  assert.equal(JSON.stringify(cross).includes("compatibility"), false);
  assert.equal(JSON.stringify(cross).includes("assessmentFor"), false);
});

test("duplicate callback links deduplicate while independent sites and change positions remain distinct", () => {
  const r = room(),
    x = references({ change: "parameter-type" });
  assert.equal(x.component.role, "uses");
  assert.equal(x.fn.role, "changes");
  const cb = x.component.callbackLinks?.[0];
  assert.ok(cb);
  const uses = componentReferences.parse([
    { ...x.component, callbackLinks: [cb, cb] },
    { ...x.component, site: { line: 9, column: 3 } },
  ]);
  const changes = functionReferences.parse([
    { ...x.fn, changes: [{ kind: "parameter-type", position: 0 }] },
    { ...x.fn, changes: [{ kind: "parameter-type", position: 1 }] },
  ]);
  assert.ok(uses && changes);
  act(r, apiMember, { action: "intent", id: "api", componentContracts: uses }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: changes }, 1);
  const check = preflight(r, apiMember.id, "api", 2);
  assert.equal(check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-react").length, 4);
});

test("links follow omission, replacement, clearing and completion without reserving evidence", () => {
  const r = room(),
    x = references({});
  act(
    r,
    apiMember,
    { action: "intent", id: "api", files: ["reserved/ui.ts"], functionContracts: [x.call], contracts: [x.api] },
    1,
  );
  act(r, fnMember, { action: "intent", id: "fn", files: ["reserved/fn.ts"], functionContracts: [x.fn] }, 1);
  const count = () =>
    preflight(r, apiMember.id, "api", 2).crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-api")
      .length;
  assert.equal(count(), 1);
  act(r, apiMember, { action: "intent", id: "api", topics: ["refresh"] }, 3);
  assert.equal(count(), 1);
  const reservations = [...schedule(r.orders, 4).reservations.keys()];
  assert.equal(reservations.includes("server/mapper.ts"), false);
  assert.equal(reservations.includes("server/route.ts"), false);
  assert.equal(reservations.includes("shared/fn.ts"), false);
  assert.equal(x.call.role, "calls");
  const { returnLinks: _oldLinks, ...legacyCall } = x.call;
  act(r, apiMember, { action: "intent", id: "api", functionContracts: [legacyCall] }, 5);
  assert.equal(count(), 0);
  act(r, apiMember, { action: "intent", id: "api", functionContracts: [x.call] }, 5);
  assert.equal(count(), 1);
  act(r, apiMember, { action: "intent", id: "api", functionContracts: [] }, 5);
  assert.equal(count(), 0);
  act(r, apiMember, { action: "intent", id: "api", functionContracts: [x.call] }, 6);
  assert.equal(count(), 1);
  const provider = r.orders.find((item) => item.id === "fn");
  assert.ok(provider);
  provider.done = true;
  assert.equal(count(), 0);
});

test("function and cross-category findings remain separate while callback plans are replaced", () => {
  const r = room(),
    x = references({});
  act(
    r,
    apiMember,
    { action: "intent", id: "api", functionContracts: [x.call], contracts: [x.api], componentContracts: [x.component] },
    1,
  );
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [x.fn] }, 1);
  let check = preflight(r, apiMember.id, "api", 2);
  assert.equal(check.functionAdvisories.length, 1);
  assert.equal(check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-api").length, 1);
  assert.equal(check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-react").length, 1);
  act(r, apiMember, { action: "intent", id: "api", componentContracts: [] }, 3);
  check = preflight(r, apiMember.id, "api", 4);
  assert.equal(check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-react").length, 0);
  assert.equal(check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-api").length, 1);
});

test("function cross comparisons share the limit and report truncation", (t) => {
  const r = room(),
    x = references({});
  assert.equal(x.call.role, "calls");
  const link = x.call.returnLinks?.[0];
  assert.ok(link);
  const calls = functionReferences.parse(
    Array.from({ length: 10 }, () => ({ ...x.call, returnLinks: Array.from({ length: 10 }, () => link) })),
  );
  const changes = functionReferences.parse(Array.from({ length: 10 }, () => x.fn));
  assert.ok(calls && changes);
  act(r, apiMember, { action: "intent", id: "api", functionContracts: calls, contracts: [x.api] }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: changes }, 1);
  const caller = r.orders.find((item) => item.id === "api"),
    provider = r.orders.find((item) => item.id === "fn");
  assert.ok(caller && provider);
  const orders = [
    caller,
    ...Array.from({ length: 21 }, (_, index) => ({
      ...structuredClone(provider),
      id: "provider" + String(index).padStart(2, "0"),
    })),
  ];
  const bounded = functionCrossAdvisories(orders, caller, 20000);
  assert.equal(bounded.comparisons, 20000);
  assert.equal(bounded.truncated, true);
  const started = performance.now();
  const result = crossContractAdvisories(orders, caller);
  const elapsed = performance.now() - started;
  assert.equal(result.truncated, true);
  assert.ok(result.findings.length <= 20);
  t.diagnostic(`20,000 shared comparisons: ${elapsed.toFixed(1)} ms`);
});

test("one caller assessment cannot determine another call site or either downstream finding", () => {
  const r = room(),
    x = references({});
  assert.equal(x.call.role, "calls");
  assert.equal(x.fn.role, "changes");
  const fn = functionReferences.parse([
    {
      ...x.fn,
      changes: [
        {
          kind: "return-change",
          compatibility: "compatible",
          assessmentFor: {
            order: "api",
            evidenceFile: "server/route.ts",
            line: 5,
            column: 2,
            revision: "abcdef1",
            call: {
              language: "typescript",
              argumentCount: 0,
              spread: "none",
              arguments: [],
              returnUse: "sync-value",
              overload: { resolution: "single" },
              complete: true,
            },
          },
        },
      ],
    },
  ])?.[0];
  const calls = functionReferences.parse([x.call, { ...x.call, site: { line: 12, column: 4 } }]);
  assert.ok(fn && calls);
  act(r, apiMember, { action: "intent", id: "api", functionContracts: calls, contracts: [x.api] }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [fn] }, 1);
  const check = preflight(r, apiMember.id, "api", 2);
  assert.equal(check.functionAdvisories.length, 1);
  assert.equal(check.functionAdvisories[0]?.site.line, 12);
  const findings = check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "function-api");
  assert.equal(findings.length, 2);
  assert.deepEqual(
    findings.map((finding) => finding.result),
    ["inconclusive", "inconclusive"],
  );
});

test("older cross-category findings are retained when function findings hit the output cap", () => {
  const r = room(),
    x = references({});
  assert.equal(x.call.role, "calls");
  assert.equal(x.component.role, "uses");
  const link = x.call.returnLinks?.[0];
  assert.ok(link);
  const calls = functionReferences.parse(
    Array.from({ length: 10 }, (_, index) => ({
      ...x.call,
      site: { line: index + 1, column: 2 },
      returnLinks: [link, { ...link, mappings: [{ response: "other", relation: "direct" }] }],
    })),
  );
  const propsType = { resolution: "resolved", declaration: "ui/props.ts", symbol: "ButtonProps", revision: "abcdef1" };
  const component = componentReferences.parse([{ ...x.component, propsType, equivalentTypeUse: true }]);
  const types = typeReferences.parse([
    {
      role: "changes",
      identity: propsType,
      changes: [{ kind: "remove", property: "onClick" }],
      complete: true,
      evidenceFile: "ui/props.ts",
    },
  ]);
  assert.ok(calls && component && types);
  act(
    r,
    apiMember,
    { action: "intent", id: "api", functionContracts: calls, contracts: [x.api], componentContracts: component },
    1,
  );
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [x.fn], typeContracts: types }, 1);
  const check = preflight(r, apiMember.id, "api", 2);
  assert.equal(check.crossContractAdvisoriesTruncated, true);
  assert.equal(check.crossContractAdvisories.length, 20);
  assert.ok(check.crossContractAdvisories.some((entry) => !("kind" in entry)));
  assert.equal(
    check.crossContractAdvisories.filter((entry) => "kind" in entry && entry.kind === "function-api").length,
    19,
  );
});

test("callback links respect dedicated children and ref presence", () => {
  const { component } = references({});
  assert.equal(component.role, "uses");
  const link = component.callbackLinks?.[0];
  assert.ok(link);
  assert.equal(
    componentReferences.safeParse([
      { ...component, children: "present", callbackLinks: [{ ...link, property: "children" }] },
    ]).success,
    true,
  );
  assert.equal(
    componentReferences.safeParse([
      { ...component, children: "absent", callbackLinks: [{ ...link, property: "children" }] },
    ]).success,
    false,
  );
  assert.equal(
    componentReferences.safeParse([{ ...component, ref: "present", callbackLinks: [{ ...link, property: "ref" }] }])
      .success,
    true,
  );
  assert.equal(
    componentReferences.safeParse([{ ...component, ref: "absent", callbackLinks: [{ ...link, property: "ref" }] }])
      .success,
    false,
  );
});

test("stale link revisions are missing evidence even for different function declarations", () => {
  const apiRoom = room(),
    apiCase = references({ otherDeclaration: true });
  assert.equal(apiCase.call.role, "calls");
  const returnLink = apiCase.call.returnLinks?.[0];
  assert.ok(returnLink);
  const staleCall = functionReferences.parse([
    { ...apiCase.call, returnLinks: [{ ...returnLink, revision: "abcdef2" }] },
  ]);
  assert.ok(staleCall);
  act(apiRoom, apiMember, { action: "intent", id: "api", functionContracts: staleCall, contracts: [apiCase.api] }, 1);
  act(apiRoom, fnMember, { action: "intent", id: "fn", functionContracts: [apiCase.fn] }, 1);
  assert.deepEqual(preflight(apiRoom, apiMember.id, "api", 2).crossContractFunctionEvidence, {
    missing: 1,
    nonmatch: 0,
  });

  const componentRoom = room(),
    componentCase = references({ otherDeclaration: true });
  assert.equal(componentCase.component.role, "uses");
  const staleComponent = componentReferences.parse([
    {
      ...componentCase.component,
      identity: { resolution: "resolved", declaration: "ui/Button.tsx", symbol: "Button", revision: "abcdef2" },
    },
  ]);
  assert.ok(staleComponent);
  act(componentRoom, apiMember, { action: "intent", id: "api", componentContracts: staleComponent }, 1);
  act(componentRoom, fnMember, { action: "intent", id: "fn", functionContracts: [componentCase.fn] }, 1);
  assert.deepEqual(preflight(componentRoom, apiMember.id, "api", 2).crossContractFunctionEvidence, {
    missing: 1,
    nonmatch: 0,
  });
});

test("missing API target identity is not classified as a proven different function", () => {
  const r = room(),
    x = references({ otherDeclaration: true });
  act(r, apiMember, { action: "intent", id: "api", functionContracts: [x.call] }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [x.fn] }, 1);
  assert.deepEqual(preflight(r, apiMember.id, "api", 2).crossContractFunctionEvidence, { missing: 1, nonmatch: 0 });
});

test("preserved direct callback binds a function without inventing a function call", () => {
  const r = room(),
    x = references({});
  act(r, apiMember, { action: "intent", id: "api", componentContracts: [x.component] }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [x.fn] }, 1);
  const result = preflight(r, apiMember.id, "api", 2);
  assert.equal(result.functionAdvisories.length, 0);
  assert.equal(
    result.crossContractAdvisories.filter((entry) => "kind" in entry && entry.kind === "function-react").length,
    1,
  );
  assert.deepEqual(r.orders.find((item) => item.id === "api")?.intent?.functionContracts, undefined);
});

test("ambiguous callback identity remains missing evidence, never an inferred match", () => {
  const r = room(),
    x = references({});
  assert.equal(x.component.role, "uses");
  const link = x.component.callbackLinks?.[0];
  assert.ok(link);
  const ambiguous = componentReferences.parse([
    { ...x.component, callbackLinks: [{ ...link, identity: { resolution: "unresolved" }, binding: "unknown" }] },
  ]);
  assert.ok(ambiguous);
  act(r, apiMember, { action: "intent", id: "api", componentContracts: ambiguous }, 1);
  act(r, fnMember, { action: "intent", id: "fn", functionContracts: [x.fn] }, 1);
  const result = preflight(r, apiMember.id, "api", 2);
  assert.equal(result.crossContractFunctionEvidence.missing, 1);
  assert.equal(
    result.crossContractAdvisories.filter((entry) => "kind" in entry && entry.kind === "function-react").length,
    0,
  );
});

test("all agent surfaces distinguish preserved callback bindings from calls", () => {
  for (const path of [
    "../rooms/agent.ts",
    "../src/rooms.ts",
    "../codex/AGENTS-section.md",
    "../skills/war-room/SKILL.md",
  ]) {
    const guidance = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(guidance, /even when the JSX and component contract are unchanged/);
    assert.match(guidance, /Passing an identified function as a prop is a direct binding, not a function invocation/);
    assert.match(guidance, /Do not report unrelated contextual JSX or callbacks/);
  }
});

test("automatic coordination request metadata survives alongside cross-contract links", () => {
  const r = room(),
    x = references({});
  const api = contractReferences.parse([{ ...x.api, request: ["customer.email"] }])?.[0];
  assert.ok(api);
  act(
    r,
    apiMember,
    { action: "intent", id: "api", files: ["reserved/ui.ts"], contracts: [api], functionContracts: [x.call] },
    1,
  );
  act(r, fnMember, { action: "intent", id: "fn", files: ["reserved/fn.ts"], functionContracts: [x.fn] }, 1);
  const saved = r.orders.find((item) => item.id === "api")?.intent?.contracts?.[0];
  assert.deepEqual(saved?.request, ["customer.email"]);
  const check = preflight(r, apiMember.id, "api", 2);
  assert.equal(
    check.crossContractAdvisories.filter((entry) => "kind" in entry && entry.kind === "function-api").length,
    1,
  );
  assert.equal(check.mayStart, true);
});
