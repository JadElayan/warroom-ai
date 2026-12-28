import { performance } from "node:perf_hooks";
import { act } from "../rooms/model.ts";
import { databaseApiRelation } from "../rooms/cross-contracts.ts";
import { propagationAdvisories } from "../rooms/cross-propagation.ts";
import { cases, makeRoom } from "../test/multihop-fixtures.ts";
for (const additionalOrders of [60, 196]) {
  const sample = cases.find((c) => c.id === "p02");
  const { room } = makeRoom(sample, true);
  const template = room.orders.find((o) => o.id === "view").intent.componentContracts[0];
  const typeOrder = room.orders.find((o) => o.id === "type");
  const use = typeOrder.intent.typeContracts[0];
  const typeMember = room.members.find((m) => m.id === "type");
  const link = use.responseLinks[0];
  act(
    room,
    typeMember,
    {
      action: "intent",
      id: "type",
      typeContracts: [{ ...use, responseLinks: [{ ...link, mappings: [...link.mappings, ...link.mappings] }] }],
    },
    1,
  );
  const props = Array.from({ length: 10 }, (_, i) => ({ name: "label" + i, state: "present" }));
  const bindings = props.map((p) => ({ ...template.typeValueLinks[0], prop: p.name }));
  for (let i = 0; i < additionalOrders; i++) {
    const id = "bench" + String(i).padStart(3, "0");
    const member = { id, name: id, synced: null, credential: id, agentKey: null };
    room.members.push(member);
    room.orders.push({ id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" });
    const refs = Array.from({ length: 10 }, (_, j) => ({
      ...template,
      site: { line: j + 10, column: 1 },
      props,
      typeValueLinks: bindings,
    }));
    act(room, member, { action: "intent", id, componentContracts: refs }, 1);
  }
  for (let i = 0; i < 3; i++) propagationAdvisories(room.orders, typeOrder, 20000, databaseApiRelation);
  const times = [];
  let last;
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    last = propagationAdvisories(room.orders, typeOrder, 20000, databaseApiRelation);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      orders: room.orders.length,
      runs: times.length,
      comparisons: last.comparisons,
      findings: last.findings.length,
      truncated: last.truncated,
      p50Ms: times[15],
      p95Ms: times[28],
    }),
  );
}
