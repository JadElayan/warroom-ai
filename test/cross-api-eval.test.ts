import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import { readFileSync } from "node:fs";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { apiTypeRelation, crossContractAdvisories } from "../rooms/cross-contracts.ts";
import { contractReferences } from "../rooms/contracts.ts";
import { typeReferences } from "../rooms/type-contracts.ts";
import type { Order, Room } from "../rooms/types.ts";

const apiCases = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        description: z.string(),
        expected: z.enum(["inconclusive", "nonmatch", "missing"]),
        setup: z.record(z.string(), z.unknown()),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./cross-api-cases.json", import.meta.url), "utf8")) as unknown).cases;

const caller = { id: "caller", name: "Caller", synced: null, credential: "caller", agentKey: null };
const provider = { ...caller, id: "provider", name: "Provider", credential: "provider" };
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
  members: [caller, provider],
  events: [],
  orders: [order("caller"), order("provider")],
});
const setupSchema = z.object({
  impact: z.enum(["breaking", "additive", "unchanged", "unknown"]).optional(),
  fields: z.array(z.string()).optional(),
  relation: z.enum(["direct", "transformed", "unknown"]).optional(),
  useComplete: z.boolean().optional(),
  fieldsComplete: z.boolean().optional(),
  mappingComplete: z.boolean().optional(),
  mode: z.enum(["read", "construct", "type-level", "unknown"]).optional(),
  properties: z.array(z.string()).optional(),
  providerMethod: z.string().optional(),
  providerRoute: z.string().optional(),
  providerStatus: z.number().optional(),
  noLink: z.boolean().optional(),
  noProviderRevision: z.boolean().optional(),
  providerRevision: z.string().optional(),
  noTypeRevision: z.boolean().optional(),
  unresolved: z.boolean().optional(),
  noProviderService: z.boolean().optional(),
  providerService: z.string().optional(),
  noProviderStatus: z.boolean().optional(),
  linkRevision: z.string().optional(),
});
function refs(input: Record<string, unknown>) {
  const s = setupSchema.parse(input);
  const link = {
    method: "GET",
    route: "/users/:id",
    service: "accounts",
    responseStatus: 200,
    revision: s.linkRevision ?? "abcdef1",
    mappings: [{ response: "profile.name", property: "name", relation: s.relation ?? "direct" }],
    complete: s.mappingComplete ?? true,
    evidenceFile: "src/client.ts",
  };
  const use = {
    role: "uses",
    identity: s.unresolved
      ? { resolution: "unresolved", symbol: "User" }
      : {
          resolution: "resolved",
          declaration: "src/User.ts",
          symbol: "User",
          ...(s.noTypeRevision ? {} : { revision: "abcdef1" }),
        },
    mode: s.mode ?? "read",
    properties: s.properties ?? ["name"],
    complete: s.useComplete ?? true,
    evidenceFile: "src/view.ts",
    ...(s.noLink ? {} : { responseLinks: [link] }),
  };
  const api = {
    role: "provider",
    method: s.providerMethod ?? "GET",
    route: s.providerRoute ?? "/users/:id",
    ...(!s.noProviderService ? { service: s.providerService ?? "accounts" } : {}),
    ...(!s.noProviderRevision ? { revision: s.providerRevision ?? "abcdef1" } : {}),
    ...(!s.noProviderStatus ? { responseStatus: s.providerStatus ?? 200 } : {}),
    impact: s.impact ?? "breaking",
    fields: s.fields ?? ["profile.name"],
    fieldsComplete: s.fieldsComplete ?? true,
    evidenceFile: "server/users.ts",
  };
  const validatedUse = typeReferences.parse([use])?.[0];
  const validatedApi = contractReferences.parse([api])?.[0];
  assert.ok(validatedUse?.role === "uses" && validatedApi);
  return { use: validatedUse, api: validatedApi };
}

test("36 API-to-type baseline scenarios through room operations", async (t) => {
  const counts = { inconclusive: 0, nonmatch: 0, missing: 0 };
  for (const item of apiCases)
    await t.test(item.id + " " + item.description, () => {
      const r = room(),
        { use, api } = refs(item.setup);
      act(r, caller, { action: "intent", id: "caller", files: ["src/view.ts"] }, 1);
      act(r, provider, { action: "intent", id: "provider", files: ["server/users.ts"] }, 1);
      const before = preflight(r, caller.id, "caller", 2),
        graph = schedule(r.orders, 2);
      act(r, caller, { action: "intent", id: "caller", typeContracts: [use] }, 3);
      act(r, provider, { action: "intent", id: "provider", contracts: [api] }, 3);
      const result = preflight(r, caller.id, "caller", 4);
      assert.equal(result.mayStart, before.mayStart);
      assert.deepEqual(result.waitsFor, before.waitsFor);
      assert.deepEqual([...schedule(r.orders, 4).reservations], [...graph.reservations]);
      const classification = apiTypeRelation(use, api, use.responseLinks?.[0]);
      assert.equal(classification, item.expected);
      counts[classification]++;
      assert.equal(result.crossContractAdvisories.length, classification === "inconclusive" ? 1 : 0);
      assert.equal(result.crossContractApiEvidence.missing, classification === "missing" ? 1 : 0);
      assert.equal(result.crossContractApiEvidence.nonmatch, classification === "nonmatch" ? 1 : 0);
    });
  assert.deepEqual(counts, { inconclusive: 18, nonmatch: 7, missing: 11 });
});

test("API mappings validate bounds and privacy without affecting older clients", () => {
  const { use, api } = refs({});
  assert.ok(typeReferences.safeParse([{ ...use, responseLinks: undefined }]).success);
  assert.ok(contractReferences.safeParse([{ ...api, revision: undefined, responseStatus: undefined }]).success);
  const link = use.responseLinks?.[0];
  assert.ok(link);
  for (const invalid of [
    { ...link, evidenceFile: "../secret.env" },
    { ...link, route: "https://example.com" },
    { ...link, responseStatus: 600 },
    { ...link, revision: "HEAD" },
    { ...link, mappings: [{ response: "profile..name", property: "name", relation: "direct" }] },
    { ...link, mappings: Array.from({ length: 11 }, () => link.mappings[0]) },
    { ...link, source: "raw source" },
    { ...link, service: "token=secret" },
  ])
    assert.equal(typeReferences.safeParse([{ ...use, responseLinks: [invalid] }]).success, false);
});

test("API mappings follow replacement, clearing, completion and reservation-independent lifecycle", () => {
  const r = room(),
    { use, api } = refs({});
  act(r, caller, { action: "intent", id: "caller", files: ["src/view.ts"], typeContracts: [use] }, 1);
  act(r, provider, { action: "intent", id: "provider", files: ["server/users.ts"], contracts: [api] }, 1);
  const check = () => preflight(r, caller.id, "caller", 2);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, caller, { action: "intent", id: "caller", topics: ["legacy"] }, 3);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, provider, { action: "intent", id: "provider", contracts: [] }, 4);
  assert.equal(check().crossContractAdvisories.length, 0);
  act(r, provider, { action: "intent", id: "provider", contracts: [api] }, 5);
  act(r, caller, { action: "intent", id: "caller", typeContracts: [{ ...use, responseLinks: [] }] }, 6);
  assert.equal(check().crossContractAdvisories.length, 0);
  assert.equal(check().crossContractApiEvidence.missing, 1);
  act(r, caller, { action: "intent", id: "caller", typeContracts: [use] }, 7);
  act(r, provider, { action: "finish", id: "provider", message: "done" }, 8);
  assert.equal(check().crossContractAdvisories.length, 0);
});

test("API cross findings preserve category warnings and deduplicate", () => {
  const r = room(),
    { use, api } = refs({});
  const consumer = { ...api, role: "consumer", impact: "unknown" };
  act(
    r,
    caller,
    { action: "intent", id: "caller", files: ["src/view.ts"], typeContracts: [use, use], contracts: [consumer] },
    1,
  );
  act(r, provider, { action: "intent", id: "provider", files: ["server/users.ts"], contracts: [api, api] }, 1);
  const check = preflight(r, caller.id, "caller", 2);
  assert.equal(check.crossContractAdvisories.length, 1);
  assert.equal(check.contractAdvisories.length, 1);
});

test("shared cross matcher comparison limit includes API-to-type comparisons", () => {
  const { use, api } = refs({});
  const intent = { files: [], topics: [], needs: [], provides: [], priority: {}, until: 100 };
  const current: Order = {
    ...order("caller"),
    intent: { ...intent, typeContracts: Array.from({ length: 10 }, () => use) },
  };
  const others: Order[] = Array.from({ length: 201 }, (_, i) => ({
    ...order(`other${i}`),
    intent: { ...intent, contracts: Array.from({ length: 10 }, () => api) },
  }));
  const result = crossContractAdvisories([current, ...others], current);
  assert.equal(result.truncated, true);
  assert.equal(result.findings.length, 20);
});

test("unknown impact and transformed disjoint mappings cannot prove compatibility", () => {
  for (const setup of [
    { impact: "unknown", fields: ["profile.age"] },
    { relation: "transformed", fields: ["profile.age"] },
    { relation: "unknown", fields: ["profile.age"] },
  ]) {
    const { use, api } = refs(setup);
    assert.equal(apiTypeRelation(use, api, use.responseLinks?.[0]), "inconclusive");
  }
});

test("phase one and phase two share the comparison budget", () => {
  const { use, api } = refs({ fields: ["profile.age"] });
  const intent = { files: [], topics: [], needs: [], provides: [], priority: {}, until: 100 };
  const identity = {
    resolution: "resolved" as const,
    declaration: "src/Props.ts",
    symbol: "Props",
    revision: "abcdef1",
  };
  const component = {
    role: "uses" as const,
    identity,
    propsType: identity,
    equivalentTypeUse: true,
    site: { line: 1, column: 1 },
    language: "typescript" as const,
    props: [{ name: "name", state: "present" as const }],
    spread: "none" as const,
    children: "absent" as const,
    ref: "absent" as const,
    complete: true,
    evidenceFile: "src/view.ts",
  };
  const change = {
    role: "changes" as const,
    identity,
    changes: [{ kind: "remove" as const, property: "name" }],
    complete: true,
    evidenceFile: "src/Props.ts",
  };
  const current: Order = {
    ...order("caller"),
    intent: {
      ...intent,
      componentContracts: Array.from({ length: 10 }, () => component),
      typeContracts: Array.from({ length: 10 }, () => use),
    },
  };
  const others: Order[] = Array.from({ length: 101 }, (_, i) => ({
    ...order(`other${i}`),
    intent: {
      ...intent,
      typeContracts: Array.from({ length: 10 }, () => change),
      contracts: Array.from({ length: 10 }, () => api),
    },
  }));
  const both = crossContractAdvisories([current, ...others], current);
  const onlyApi = crossContractAdvisories(
    [{ ...current, intent: { ...intent, typeContracts: Array.from({ length: 10 }, () => use) } }, ...others],
    { ...current, intent: { ...intent, typeContracts: Array.from({ length: 10 }, () => use) } },
  );
  assert.equal(both.truncated, true);
  assert.ok(both.findings.some((finding) => "component" in finding));
  assert.equal(both.apiEvidence.nonmatch, 10000);
  assert.equal(onlyApi.apiEvidence.nonmatch, 10100);
  assert.equal(onlyApi.truncated, false);
});

test("response-to-type links reject HTTP responses that cannot have a content body", () => {
  const { use } = refs({});
  const link = use.responseLinks?.[0];
  assert.ok(link);
  for (const variant of [
    { method: "HEAD", responseStatus: 200 },
    { method: "GET", responseStatus: 101 },
    { method: "GET", responseStatus: 204 },
    { method: "GET", responseStatus: 205 },
    { method: "GET", responseStatus: 304 },
  ])
    assert.equal(typeReferences.safeParse([{ ...use, responseLinks: [{ ...link, ...variant }] }]).success, false);
  assert.equal(typeReferences.safeParse([{ ...use, responseLinks: [{ ...link, responseStatus: 404 }] }]).success, true);
});

test("invalid no-body response links are rejected by real intent operations without changing the plan", () => {
  const r = room();
  const { use } = refs({});
  const link = use.responseLinks?.[0];
  assert.ok(link);
  act(r, caller, { action: "intent", id: "caller", files: ["src/view.ts"] }, 1);
  const before = structuredClone(r.orders);
  assert.throws(() => {
    act(
      r,
      caller,
      {
        action: "intent",
        id: "caller",
        typeContracts: [{ ...use, responseLinks: [{ ...link, responseStatus: 204 }] }],
      },
      2,
    );
  });
  assert.deepEqual(r.orders, before);
});

test("transformed mappings remain potential for nullable and uncertain changes, while unchanged response is compatible", () => {
  for (const impact of ["breaking", "unknown", "unchanged"] as const) {
    const r = room();
    const { use, api } = refs({ relation: "transformed", impact });
    act(r, caller, { action: "intent", id: "caller", files: ["src/view.ts"], typeContracts: [use] }, 1);
    act(r, provider, { action: "intent", id: "provider", files: ["server/users.ts"], contracts: [api] }, 1);
    const check = preflight(r, caller.id, "caller", 2);
    assert.equal(check.crossContractAdvisories.length, impact === "unchanged" ? 0 : 1);
    assert.deepEqual(
      check.crossContractAdvisories.map((finding) => finding.result),
      impact === "unchanged" ? [] : ["inconclusive"],
    );
  }
});
