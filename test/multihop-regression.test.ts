import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, makeRoom } from "./multihop-fixtures.ts";
import { componentReferences } from "../rooms/component-contracts.ts";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { propagationAdvisories } from "../rooms/cross-propagation.ts";
import { databaseApiRelation } from "../rooms/cross-contracts.ts";

function setup(id = "p02") {
  const item = cases.find((c) => c.id === id);
  assert.ok(item);
  return makeRoom(item, true);
}
function reactCount(room: ReturnType<typeof setup>["room"]) {
  return preflight(room, "type", "type", 3).multiHopAdvisories.filter((f) => f.destination === "react").length;
}

test("value binding schema rejects sensitive paths, source, bad fields, impossible prop and excess entries", () => {
  const { room } = setup();
  const view = room.orders.find((o) => o.id === "view")?.intent?.componentContracts?.[0];
  assert.ok(view && view.role === "uses");
  const link = view.typeValueLinks?.[0];
  assert.ok(link);
  for (const invalid of [
    { ...link, evidenceFile: ".env" },
    { ...link, evidenceFile: "../secret.ts" },
    { ...link, property: "a[0]" },
    { ...link, source: "private source" },
    { ...link, prop: "absent" },
  ])
    assert.equal(componentReferences.safeParse([{ ...view, typeValueLinks: [invalid] }]).success, false);
  assert.equal(
    componentReferences.safeParse([{ ...view, typeValueLinks: Array.from({ length: 11 }, () => link) }]).success,
    false,
  );
  assert.equal(componentReferences.safeParse([{ ...view, typeValueLinks: undefined }]).success, true);
});

test("real intent replacement, omission, clearing and completion recompute without scheduling changes", () => {
  const { room } = setup();
  const view = room.orders.find((o) => o.id === "view")?.intent?.componentContracts?.[0];
  const member = room.members.find((m) => m.id === "view");
  assert.ok(view && view.role === "uses" && member);
  const before = preflight(room, "type", "type", 3);
  const reservations = [...schedule(room.orders, 3).reservations];
  assert.equal(reactCount(room), 1);
  act(room, member, { action: "intent", id: "view", topics: ["layout"] }, 4);
  assert.equal(reactCount(room), 1);
  act(room, member, { action: "intent", id: "view", componentContracts: [{ ...view, typeValueLinks: [] }] }, 5);
  assert.equal(reactCount(room), 0);
  act(room, member, { action: "intent", id: "view", componentContracts: [view] }, 6);
  assert.equal(reactCount(room), 1);
  act(room, member, { action: "finish", id: "view", message: "done" }, 7);
  assert.equal(reactCount(room), 0);
  assert.equal(preflight(room, "type", "type", 8).mayStart, before.mayStart);
  assert.deepEqual([...schedule(room.orders, 8).reservations], reservations);
});

test("unknown propagation scope is explicit for join dependencies", () => {
  const { check } = setup("p13");
  const hit = check().multiHopAdvisories[0];
  assert.ok(hit && "fieldScope" in hit);
  assert.equal(hit.fieldScope, "unknown");
  assert.equal(hit.result, "inconclusive");
});

test("uncertain impact must not connect an explicitly mapped response field to a different field", () => {
  for (const id of ["p03", "p11", "p12", "p17"]) {
    const { room, check } = setup(id);
    const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
    const member = room.members.find((entry) => entry.id === "type");
    assert.ok(use?.role === "uses" && member);
    const link = use.responseLinks?.[0];
    assert.ok(link);
    act(
      room,
      member,
      {
        action: "intent",
        id: "type",
        typeContracts: [
          {
            ...use,
            responseLinks: [
              {
                ...link,
                mappings: [{ response: "unrelated", property: use.properties[0] ?? "total", relation: "direct" }],
              },
            ],
          },
        ],
      },
      4,
    );
    assert.equal(check().multiHopAdvisories.length, 0, id);
  }
});

test("a disjoint response mapping is not a proven non-match when downstream coverage is incomplete", () => {
  const { room, check } = setup("p27");
  const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
  const member = room.members.find((entry) => entry.id === "type");
  assert.ok(use?.role === "uses" && member);
  const link = use.responseLinks?.[0];
  assert.ok(link);
  const variations = [
    { ...use, responseLinks: [{ ...link, complete: false }] },
    { ...use, complete: false },
    { ...use, mode: "unknown" },
    { ...use, mode: "type-level", properties: [] },
    { ...use, properties: [] },
  ];
  for (const variation of variations) {
    act(room, member, { action: "intent", id: "type", typeContracts: [variation] }, 4);
    const result = check();
    assert.equal(result.multiHopAdvisories.length, 0);
    assert.ok(result.crossContractPropagationEvidence.missing > 0);
    assert.equal(result.crossContractPropagationEvidence.nonmatch, 0);
  }
});

test("complete direct database mappings can establish a disjoint response non-match", () => {
  const result = setup("p27").check();
  assert.equal(result.multiHopAdvisories.length, 0);
  assert.ok(result.crossContractPropagationEvidence.nonmatch > 0);
  assert.equal(result.crossContractPropagationEvidence.missing, 0);
});

test("broad function changes stay uncertain for disjoint response fields", () => {
  for (const kind of ["return-change", "sync-to-async", "overload-change", "unknown"]) {
    const { room, check } = setup("p03");
    const source = room.orders.find((order) => order.id === "source")?.intent?.functionContracts?.[0];
    const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
    const sourceMember = room.members.find((entry) => entry.id === "source");
    const typeMember = room.members.find((entry) => entry.id === "type");
    assert.ok(source?.role === "changes" && use?.role === "uses" && sourceMember && typeMember);
    const link = use.responseLinks?.[0];
    assert.ok(link);
    act(
      room,
      sourceMember,
      { action: "intent", id: "source", functionContracts: [{ ...source, changes: [{ kind }] }] },
      4,
    );
    act(
      room,
      typeMember,
      {
        action: "intent",
        id: "type",
        typeContracts: [
          {
            ...use,
            responseLinks: [
              {
                ...link,
                mappings: [{ response: "unrelated", property: use.properties[0] ?? "total", relation: "direct" }],
              },
            ],
          },
        ],
      },
      5,
    );
    const result = check();
    assert.equal(result.multiHopAdvisories.length, 0, kind);
    assert.ok(result.crossContractPropagationEvidence.missing > 0, kind);
    assert.equal(result.crossContractPropagationEvidence.nonmatch, 0, kind);
  }
});

test("a disjoint JSX value binding with incomplete mapping is missing evidence, not a proven non-match", () => {
  const { room, check } = setup("p02");
  const type = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
  const view = room.orders.find((order) => order.id === "view")?.intent?.componentContracts?.[0];
  const typeMember = room.members.find((entry) => entry.id === "type");
  const viewMember = room.members.find((entry) => entry.id === "view");
  assert.ok(type?.role === "uses" && view?.role === "uses" && typeMember && viewMember);
  const mapping = type.responseLinks?.[0];
  const value = view.typeValueLinks?.[0];
  assert.ok(mapping && value);
  act(
    room,
    typeMember,
    { action: "intent", id: "type", typeContracts: [{ ...type, responseLinks: [{ ...mapping, complete: false }] }] },
    4,
  );
  act(
    room,
    viewMember,
    {
      action: "intent",
      id: "view",
      componentContracts: [{ ...view, typeValueLinks: [{ ...value, property: "other" }] }],
    },
    5,
  );
  const result = check();
  assert.equal(result.multiHopAdvisories.filter((finding) => finding.destination === "react").length, 0);
  assert.ok(result.crossContractPropagationEvidence.missing > 0);
});

test("a whole-type consumer with no specific property list has unknown affected scope", () => {
  const { room, check } = setup("p01");
  const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
  const member = room.members.find((entry) => entry.id === "type");
  assert.ok(use?.role === "uses" && member);
  act(
    room,
    member,
    { action: "intent", id: "type", typeContracts: [{ ...use, mode: "type-level", properties: [] }] },
    4,
  );
  const finding = check().multiHopAdvisories[0];
  assert.ok(finding);
  assert.equal(finding.fieldScope, "unknown");
});

test("unknown and type-level uses cannot prove a non-match from listed properties alone", () => {
  for (const mode of ["unknown", "type-level"]) {
    const { room, check } = setup("p01");
    const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
    const member = room.members.find((entry) => entry.id === "type");
    assert.ok(use?.role === "uses" && member);
    act(room, member, { action: "intent", id: "type", typeContracts: [{ ...use, mode, properties: ["other"] }] }, 4);
    const result = check();
    assert.equal(result.multiHopAdvisories.length, 0, mode);
    assert.ok(result.crossContractPropagationEvidence.missing > 0, mode);
    assert.equal(result.crossContractPropagationEvidence.nonmatch, 0, mode);
  }
});

test("a broad function change cannot prove a non-match from disjoint listed properties", () => {
  const { room, check } = setup("p03");
  const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
  const member = room.members.find((entry) => entry.id === "type");
  assert.ok(use?.role === "uses" && member);
  act(room, member, { action: "intent", id: "type", typeContracts: [{ ...use, properties: ["other"] }] }, 4);
  const result = check();
  assert.equal(result.multiHopAdvisories.length, 0);
  assert.ok(result.crossContractPropagationEvidence.missing > 0);
  assert.equal(result.crossContractPropagationEvidence.nonmatch, 0);
});

test("disjoint listed properties require direct evidence before establishing a non-match", () => {
  const { room, check } = setup("p01");
  const use = room.orders.find((order) => order.id === "type")?.intent?.typeContracts?.[0];
  const member = room.members.find((entry) => entry.id === "type");
  assert.ok(use?.role === "uses" && member);
  const link = use.responseLinks?.[0];
  const mapping = link?.mappings[0];
  assert.ok(link && mapping);
  act(room, member, { action: "intent", id: "type", typeContracts: [{ ...use, properties: ["other"] }] }, 4);
  assert.ok(check().crossContractPropagationEvidence.nonmatch > 0);
  act(
    room,
    member,
    {
      action: "intent",
      id: "type",
      typeContracts: [
        {
          ...use,
          properties: ["other"],
          responseLinks: [{ ...link, mappings: [{ ...mapping, relation: "transformed" }] }],
        },
      ],
    },
    5,
  );
  const result = check();
  assert.ok(result.crossContractPropagationEvidence.missing > 0);
  assert.equal(result.crossContractPropagationEvidence.nonmatch, 0);
});

test("a disjoint nullability change preserves the direct matcher's uncertainty", () => {
  const { room, check } = setup("p01");
  const source = room.orders.find((order) => order.id === "source")?.intent?.databaseContracts?.[0];
  const member = room.members.find((entry) => entry.id === "source");
  assert.ok(source?.role === "changes" && member);
  act(
    room,
    member,
    {
      action: "intent",
      id: "source",
      databaseContracts: [{ ...source, changes: [{ kind: "drop-not-null", column: "other" }] }],
    },
    4,
  );
  const finding = check().multiHopAdvisories[0];
  assert.ok(finding && "fieldScope" in finding);
  assert.equal(finding.fieldScope, "unknown");
});

test("a source and type use in one order still link through another order", () => {
  const { room, check } = setup("p01");
  const source = room.orders.find((order) => order.id === "source")?.intent?.databaseContracts?.[0];
  const sourceMember = room.members.find((entry) => entry.id === "source");
  const typeMember = room.members.find((entry) => entry.id === "type");
  assert.ok(source && sourceMember && typeMember);
  act(room, sourceMember, { action: "intent", id: "source", databaseContracts: [] }, 4);
  act(room, typeMember, { action: "intent", id: "type", databaseContracts: [source] }, 5);
  const finding = check().multiHopAdvisories[0];
  assert.ok(finding);
  assert.equal(finding.order, "api");
});

test("one response may reach distinct type properties and JSX props without merging the paths", () => {
  const { room } = setup();
  const typeMember = room.members.find((m) => m.id === "type");
  const viewMember = room.members.find((m) => m.id === "view");
  const use = room.orders.find((o) => o.id === "type")?.intent?.typeContracts?.[0];
  const view = room.orders.find((o) => o.id === "view")?.intent?.componentContracts?.[0];
  assert.ok(typeMember && viewMember && use?.role === "uses" && view?.role === "uses");
  const responseLink = use.responseLinks?.[0];
  const valueLink = view.typeValueLinks?.[0];
  assert.ok(responseLink && valueLink);
  act(
    room,
    typeMember,
    {
      action: "intent",
      id: "type",
      typeContracts: [
        {
          ...use,
          properties: ["total", "display"],
          responseLinks: [
            {
              ...responseLink,
              mappings: [
                ...responseLink.mappings,
                { response: "order.total", property: "display", relation: "direct" },
              ],
            },
          ],
        },
      ],
    },
    4,
  );
  act(
    room,
    viewMember,
    {
      action: "intent",
      id: "view",
      componentContracts: [
        {
          ...view,
          props: [...view.props, { name: "alt", state: "present" }],
          typeValueLinks: [valueLink, { ...valueLink, property: "display", prop: "alt" }],
        },
      ],
    },
    5,
  );
  const findings = preflight(room, "type", "type", 6).multiHopAdvisories.filter((f) => f.destination === "react");
  assert.equal(findings.length, 2);
  for (const finding of findings) {
    assert.ok("chain" in finding);
    assert.equal(finding.chain.length, 4);
  }
});

test("propagation itself stops at the shared comparison budget", () => {
  const { room } = setup("p01");
  const source = room.orders.find((order) => order.id === "source")?.intent?.databaseContracts?.[0];
  const api = room.orders.find((order) => order.id === "api")?.intent?.contracts?.[0];
  assert.ok(source && api);
  for (let i = 0; i < 12; i++) {
    for (const kind of ["source", "api"]) {
      const id = `${kind}Extra${i}`;
      const member = { id, name: id, synced: null, credential: id, agentKey: null };
      room.members.push(member);
      room.orders.push({ id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" });
      act(
        room,
        member,
        {
          action: "intent",
          id,
          ...(kind === "source"
            ? { databaseContracts: Array.from({ length: 10 }, () => source) }
            : { contracts: [api] }),
        },
        1,
      );
    }
  }
  const current = room.orders.find((order) => order.id === "type");
  assert.ok(current);
  const result = propagationAdvisories(room.orders, current, 20_000, databaseApiRelation);
  assert.equal(result.comparisons, 20_000);
  assert.equal(result.truncated, true);
  assert.ok(result.findings.length <= 20);
  assert.deepEqual(propagationAdvisories(room.orders, current, 20_000, databaseApiRelation), result);
});
