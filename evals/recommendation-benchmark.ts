import { performance } from "node:perf_hooks";
import { cases, makeRoom } from "../test/multihop-fixtures.ts";
import { contractAdvisories } from "../rooms/contracts.ts";
import { typeAdvisories } from "../rooms/type-contracts.ts";
import { databaseAdvisories } from "../rooms/database-contracts.ts";
import { functionAdvisories } from "../rooms/function-contracts.ts";
import { componentAdvisories, uniqueComponentAdvisories } from "../rooms/component-contracts.ts";
import { crossContractAdvisories } from "../rooms/cross-contracts.ts";
import { resolutionRecommendations } from "../rooms/recommendations.ts";
import { act } from "../rooms/model.ts";

const item = cases.find((entry) => entry.id === "p19");
if (!item) throw Error("Missing branching fixture.");
const { room } = makeRoom(item, true);
const current = room.orders.find((order) => order.id === "type");
if (!current) throw Error("Missing order.");
const large = process.argv.includes("--large");
if (large) {
  const owner = room.members.find((member) => member.id === "type");
  if (!owner) throw Error("Missing member.");
  const consumer = Array.from({ length: 10 }, (_, i) => ({
    method: "GET",
    route: `/items${i}`,
    service: "app",
    role: "consumer",
    impact: "unknown",
    fields: ["name"],
    fieldsComplete: true,
    evidenceFile: "src/client.ts",
  }));
  act(room, owner, { action: "intent", id: current.id, contracts: consumer }, 2);
  for (let i = 0; i < 200; i++) {
    const id = `load${i}`;
    const member = { id, name: id, synced: null, credential: id, agentKey: null };
    room.members.push(member);
    room.orders.push({ id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" });
    act(
      room,
      member,
      {
        action: "intent",
        id,
        contracts: consumer.map((ref) => ({
          ...ref,
          role: "provider",
          impact: "breaking",
          evidenceFile: "src/server.ts",
        })),
      },
      2,
    );
  }
}
function compare() {
  if (!current) throw Error("Missing order.");
  const contracts = contractAdvisories(room.orders, current),
    types = typeAdvisories(room.orders, current),
    databases = databaseAdvisories(room.orders, current),
    functions = functionAdvisories(room.orders, current),
    components = componentAdvisories(room.orders, current),
    crossContracts = crossContractAdvisories(room.orders, current);
  return {
    contracts,
    types,
    databases,
    functions,
    components: {
      ...components,
      findings: uniqueComponentAdvisories(components.findings, current, room.orders, types.findings),
    },
    crossContracts,
  };
}
const warmups = large ? 10 : 200;
const runs = large ? 100 : 1000;
for (let i = 0; i < warmups; i++) resolutionRecommendations(room.orders, current, compare());
const direct: number[] = [],
  combined: number[] = [],
  incremental: number[] = [];
for (let i = 0; i < runs; i++) {
  let start = performance.now();
  const baseline = compare();
  direct.push(performance.now() - start);
  start = performance.now();
  resolutionRecommendations(room.orders, current, baseline);
  incremental.push(performance.now() - start);
  start = performance.now();
  resolutionRecommendations(room.orders, current, compare());
  combined.push(performance.now() - start);
}
const summary = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
};
process.stdout.write(
  JSON.stringify({
    fixture: large ? "p19 plus 200 provider orders with 10 references each" : "p19",
    orders: room.orders.length,
    runs,
    sourcesTruncated: resolutionRecommendations(room.orders, current, compare()).sourceTruncated,
    recommendationsTruncated: resolutionRecommendations(room.orders, current, compare()).truncated,
    unit: "ms",
    direct: summary(direct),
    combined: summary(combined),
    incremental: summary(incremental),
  }) + "\n",
);
