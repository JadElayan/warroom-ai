import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, makeRoom } from "./multihop-fixtures.ts";
import { schedule } from "../rooms/schedule.ts";
import { act } from "../rooms/model.ts";
import type { Order } from "../rooms/types.ts";

test("multi-hop recommendations retain full evidence chains and do not mutate coordination", () => {
  let checked = 0;
  for (const item of cases) {
    const { room, check } = makeRoom(item, true);
    const before = structuredClone(room);
    const target = room.orders[2];
    assert.ok(target);
    const pending = schedule(room.orders, 3).pending(target);
    const result = check();
    assert.deepEqual(room, before);
    assert.deepEqual(schedule(room.orders, 3).pending(target), pending);
    for (const finding of result.multiHopAdvisories) {
      const recommendation = result.resolutionRecommendations.find((entry) =>
        entry.sources.some(
          (source) => source.kind === "multi-hop" && JSON.stringify(source.finding) === JSON.stringify(finding),
        ),
      );
      if (!recommendation) {
        assert.equal(result.resolutionRecommendationsTruncated, true);
        continue;
      }
      assert.equal(recommendation.confidence, "insufficient-evidence");
      assert.deepEqual(
        recommendation.options.map((option) => option.kind),
        ["investigate"],
      );
      assert.deepEqual(recommendation.evidence, [...new Set(finding.chain.flatMap((step) => step.evidence))]);
      assert.ok(
        finding.chain.every((step) =>
          recommendation.participants.some((participant) => participant.orderId === step.order),
        ),
      );
      checked++;
    }
    assert.equal(
      result.resolutionRecommendationSourcesTruncated,
      result.contractAdvisoriesTruncated ||
        result.typeAdvisoriesTruncated ||
        result.databaseAdvisoriesTruncated ||
        result.functionAdvisoriesTruncated ||
        result.componentAdvisoriesTruncated ||
        result.crossContractAdvisoriesTruncated,
    );
  }
  assert.ok(checked >= 20);
});

test("recommendation cap is reported while preserving upstream findings", () => {
  const item = cases[0];
  assert.ok(item);
  const { room, check } = makeRoom(item, true);
  const owner = room.members.find((member) => member.id === "type");
  assert.ok(owner);
  const consumer = Array.from({ length: 10 }, (_, index) => ({
    method: "GET",
    route: `/api/item${index}`,
    service: "app",
    role: "consumer",
    impact: "unknown",
    fields: ["name"],
    fieldsComplete: true,
    evidenceFile: "app/client.ts",
  }));
  act(room, owner, { action: "intent", id: "type", contracts: consumer }, 2);
  for (let n = 0; n < 3; n++) {
    const id = `extra${n}`;
    const member = { id, name: id, synced: null, credential: id, agentKey: null };
    const order: Order = { id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" };
    room.members.push(member);
    room.orders.push(order);
    const provider = consumer.map((ref) => ({
      ...ref,
      role: "provider",
      impact: "breaking",
      evidenceFile: "app/server.ts",
    }));
    act(room, member, { action: "intent", id, contracts: provider }, 2);
  }
  const result = check();
  assert.equal(result.resolutionRecommendations.length, 20);
  assert.equal(result.resolutionRecommendationsTruncated, true);
  assert.ok(result.multiHopAdvisories.length > 0);
  assert.equal(result.resolutionRecommendationSourcesTruncated, true);
});

test("duplicate multi-hop evidence does not duplicate recommendations", () => {
  const item = cases.find((entry) => entry.id === "p45");
  assert.ok(item);
  const result = makeRoom(item, true).check();
  const chains = result.resolutionRecommendations.filter((entry) =>
    entry.sources.some(
      (source) =>
        source.kind === "multi-hop" && "destination" in source.finding && source.finding.destination === "react",
    ),
  );
  assert.equal(chains.length, 1);
  assert.deepEqual(
    chains[0]?.options.map((option) => option.kind),
    ["investigate"],
  );
  assert.ok(
    result.resolutionRecommendations.some((entry) =>
      entry.sources.some(
        (source) =>
          source.kind === "multi-hop" && "destination" in source.finding && source.finding.destination === "type",
      ),
    ),
  );
});
