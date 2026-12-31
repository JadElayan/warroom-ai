import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight, integrationNotes } from "../rooms/preflight.ts";
import { functionReviewCandidates, visibleFunctionReviewCandidates } from "../rooms/function-review.ts";
import { schedule } from "../rooms/schedule.ts";
import type { Order, Room } from "../rooms/types.ts";
const now = 1000000;
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null },
  b = { ...a, id: "b", name: "B", credential: "b" },
  c = { ...a, id: "c", name: "C", credential: "c" };
function order(id: string, owner: string): Order {
  return { id, title: id, owner, acceptance: "verify", after: "", done: false, artifact: "" };
}
function room(): Room {
  return {
    id: "r",
    name: "R",
    goal: "",
    repo: "",
    deadline: "",
    invite: "i",
    events: [],
    members: [a, b, c],
    orders: [order("a1", "a"), order("b1", "b"), order("p1", "c")],
  };
}
const identity = { resolution: "resolved", declaration: "src/lib/format.ts", symbol: "format", revision: "abcdef1" };
const call = {
  role: "calls",
  identity,
  language: "typescript",
  site: { line: 1, column: 1 },
  argumentCount: 1,
  spread: "none",
  arguments: [{ position: 0, state: "present" }],
  returnUse: "sync-value",
  overload: { resolution: "single" },
  complete: true,
  evidenceFile: "src/evidence.ts",
};
const proof = {
  order: "a1",
  evidenceFile: "src/evidence.ts",
  line: 1,
  column: 1,
  revision: "abcdef1",
  call: {
    language: call.language,
    argumentCount: call.argumentCount,
    spread: call.spread,
    arguments: call.arguments,
    returnUse: call.returnUse,
    overload: call.overload,
    complete: call.complete,
  },
};
const changed = {
  role: "changes",
  identity,
  changes: [{ kind: "parameter-type", position: 0, compatibility: "compatible", assessmentFor: proof }],
  overload: { resolution: "single" },
  rest: "none",
  complete: true,
  evidenceFile: "src/lib/format.ts",
};
const api = {
  method: "GET",
  route: "/users",
  service: "users",
  role: "consumer",
  impact: "unknown",
  fields: ["name"],
  evidenceFile: "src/client.ts",
};
const typ = {
  role: "uses",
  identity: { resolution: "resolved", declaration: "src/user.ts", symbol: "User" },
  mode: "read",
  properties: ["name"],
  complete: true,
  evidenceFile: "src/client.ts",
};
const db = {
  role: "uses",
  identity: { resolution: "resolved", database: "app", schema: "public", table: "users" },
  operation: "select",
  columns: ["name"],
  coverage: "complete",
  evidenceFile: "src/client.ts",
};
test("compatibility assessments remain scoped to the named order, site and revision", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, b, { action: "intent", id: "b1", functionContracts: [call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed] }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
  assert.equal(preflight(r, "b", "b1", now).functionAdvisories[0]?.result, "inconclusive");
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [{ ...changed, changes: [{ ...changed.changes[0], compatibility: "incompatible" }] }],
    },
    now + 1,
  );
  assert.equal(preflight(r, "a", "a1", now + 1).functionAdvisories[0]?.result, "advisory");
  assert.equal(preflight(r, "b", "b1", now + 1).functionAdvisories[0]?.result, "inconclusive");
  act(r, a, { action: "intent", id: "a1", functionContracts: [{ ...call, site: { line: 2, column: 1 } }] }, now + 2);
  assert.equal(preflight(r, "a", "a1", now + 2).functionAdvisories[0]?.result, "inconclusive");
  act(
    r,
    a,
    { action: "intent", id: "a1", functionContracts: [{ ...call, identity: { ...identity, revision: "abcdef2" } }] },
    now + 3,
  );
  assert.equal(preflight(r, "a", "a1", now + 3).functionAdvisories[0]?.result, "inconclusive");
});
test("combined metadata updates preserve scheduling, reservations and all contract categories", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", files: ["src/client.ts"], needs: ["service"] }, now);
  act(r, c, { action: "intent", id: "p1", files: ["src/client.ts"], provides: ["service"] }, now);
  const before = preflight(r, "a", "a1", now + 1),
    graph = schedule(r.orders, now + 1),
    prior = r.orders[0]?.intent;
  act(
    r,
    a,
    {
      action: "intent",
      id: "a1",
      contracts: [api],
      typeContracts: [typ],
      databaseContracts: [db],
      functionContracts: [call],
    },
    now + 2,
  );
  const after = preflight(r, "a", "a1", now + 2);
  assert.deepEqual(r.orders[0]?.intent, {
    ...prior,
    contracts: [api],
    typeContracts: [typ],
    databaseContracts: [db],
    functionContracts: [call],
    functionRevision: 1,
  });
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, now + 2).parents], [...graph.parents]);
  assert.deepEqual([...schedule(r.orders, now + 2).reservations], [...graph.reservations]);
  assert.ok(!r.orders[0].intent.files.includes(call.evidenceFile));
  act(r, a, { action: "intent", id: "a1", files: ["src/client.ts"], needs: ["service"] }, now + 3);
  assert.equal(r.orders[0].intent.functionContracts.length, 1);
  act(r, a, { action: "intent", id: "a1", functionContracts: [] }, now + 4);
  assert.deepEqual(r.orders[0].intent.functionContracts, []);
  assert.equal(r.orders[0].intent.databaseContracts.length, 1);
  assert.equal(r.orders[0].intent.typeContracts.length, 1);
  assert.equal(r.orders[0].intent.contracts.length, 1);
});
test("function references survive file release, replace cleanly and stop after completion", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", files: ["src/client.ts"], functionContracts: [call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed] }, now);
  act(r, a, { action: "release", id: "a1" }, now + 1);
  assert.equal(r.orders[0]?.intent?.functionContracts?.length, 1);
  act(
    r,
    c,
    { action: "intent", id: "p1", functionContracts: [{ ...changed, changes: [{ kind: "remove" }] }] },
    now + 2,
  );
  assert.equal(preflight(r, "a", "a1", now + 2).functionAdvisories[0]?.result, "advisory");
  act(r, c, { action: "intent", id: "p1", functionContracts: [] }, now + 3);
  assert.deepEqual(preflight(r, "a", "a1", now + 3).functionAdvisories, []);
  act(
    r,
    c,
    { action: "intent", id: "p1", functionContracts: [{ ...changed, changes: [{ kind: "remove" }] }] },
    now + 4,
  );
  act(r, c, { action: "finish", id: "p1", message: "done" }, now + 5);
  assert.deepEqual(preflight(r, "a", "a1", now + 5).functionAdvisories, []);
});
test("rejects malformed, sensitive and contradictory references without mutation", () => {
  const bad = [
    { ...call, identity: { ...identity, declaration: "../secret" } },
    { ...call, evidenceFile: ".env" },
    { ...call, source: "function secret() {}" },
    { ...call, arguments: [{ position: 0, state: "present", value: "secret" }] },
    {
      ...call,
      arguments: [
        { position: 0, state: "present" },
        { position: 0, state: "unknown" },
      ],
    },
    { ...call, argumentCount: 0 },
    { ...changed, changes: [{ kind: "rename", renamedTo: "token=secret" }] },
    {
      ...changed,
      changes: [
        {
          kind: "parameter-type",
          position: 0,
          compatibility: "compatible",
          assessmentFor: { ...proof, evidenceFile: "../secret" },
        },
      ],
    },
  ];
  for (const ref of bad) {
    const r = room(),
      before = JSON.stringify(r);
    assert.throws(() => {
      act(r, a, { action: "intent", id: "a1", functionContracts: [ref] }, now);
    });
    assert.equal(JSON.stringify(r), before);
  }
  assert.throws(() => {
    act(room(), a, { action: "intent", id: "a1", functionContracts: Array(11).fill(call) }, now);
  });
});
test("findings deduplicate per call site and report truncation", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call, call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [{ ...changed, changes: [{ kind: "remove" }] }] }, now);
  assert.equal(preflight(r, "a", "a1", now).functionAdvisories.length, 1);
  const producer = r.orders[2];
  assert.ok(producer);
  r.orders = [
    r.orders[0] ?? order("a1", "a"),
    ...Array.from({ length: 25 }, (_, i) => ({ ...producer, id: `p${String(i).padStart(2, "0")}` })),
  ];
  const result = preflight(r, "a", "a1", now);
  assert.equal(result.functionAdvisories.length, 20);
  assert.equal(result.functionAdvisoriesTruncated, true);
});

test("an unknown signature change is inconclusive without fabricated details", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [{ ...changed, changes: [{ kind: "unknown" }], complete: false }],
    },
    now,
  );
  assert.equal(preflight(r, "a", "a1", now).functionAdvisories[0]?.result, "inconclusive");
});

test("a selected changed overload does not exclude other accepting overloads", () => {
  const r = room();
  const overload = { resolution: "resolved", line: 12, column: 1 };
  act(r, a, { action: "intent", id: "a1", functionContracts: [{ ...call, overload }] }, now);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [
        { ...changed, overload, changes: [{ kind: "parameter-add", position: 1, requirement: "required" }] },
      ],
    },
    now,
  );
  assert.equal(preflight(r, "a", "a1", now).functionAdvisories[0]?.result, "inconclusive");
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [
        { ...changed, overload, changes: [{ kind: "parameter-remove", position: 0, maxArguments: 0 }] },
      ],
    },
    now + 1,
  );
  assert.equal(preflight(r, "a", "a1", now + 1).functionAdvisories[0]?.result, "inconclusive");
  assert.ok(!preflight(r, "a", "a1", now + 1).resolutionRecommendations.some((entry) => entry.reviews?.length));
});

test("a scoped compatibility assessment becomes inconclusive when the planned call changes", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed] }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
  act(
    r,
    a,
    { action: "intent", id: "a1", functionContracts: [{ ...call, arguments: [{ position: 0, state: "undefined" }] }] },
    now + 1,
  );
  assert.equal(preflight(r, "a", "a1", now + 1).functionAdvisories[0]?.result, "inconclusive");
  assert.ok(!preflight(r, "a", "a1", now + 1).resolutionRecommendations.some((entry) => entry.reviews?.length));
});

test("legacy assessment without a call snapshot remains valid but inconclusive", () => {
  const r = room();
  const { call: _snapshot, ...legacyProof } = proof;
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [{ ...changed, changes: [{ ...changed.changes[0], assessmentFor: legacyProof }] }],
    },
    now,
  );
  assert.equal(preflight(r, "a", "a1", now).functionAdvisories[0]?.result, "inconclusive");
});

test("multi-caller assessments retain independent verdicts and conflicts remain inconclusive", () => {
  const r = room();
  const otherProof = { ...proof, order: "b1" };
  const multi = {
    ...changed,
    changes: [
      {
        kind: "parameter-type",
        position: 0,
        assessments: [
          { assessmentFor: proof, compatibility: "compatible" },
          { assessmentFor: otherProof, compatibility: "incompatible" },
        ],
      },
    ],
  };
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, b, { action: "intent", id: "b1", functionContracts: [call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [multi] }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
  assert.equal(preflight(r, "b", "b1", now).functionAdvisories[0]?.result, "advisory");
  const recommendation = preflight(r, "b", "b1", now).resolutionRecommendations.find((entry) =>
    entry.sources.some((source) => source.kind === "function"),
  );
  assert.ok(recommendation);
  assert.deepEqual(
    recommendation.reviews?.map((review) => [review.caller, review.verdict]),
    [["b1", "unknown"]],
  );
  const scopedReview = recommendation.reviews[0];
  assert.ok(scopedReview);
  assert.equal(scopedReview.freshness, "snapshot-only");
  assert.equal(recommendation.confidence, "insufficient-evidence");
  assert.deepEqual(
    recommendation.options.map((option) => option.kind),
    ["investigate"],
  );
  assert.doesNotMatch(JSON.stringify(recommendation), /"order":"a1"/);
  const conflicting = structuredClone(multi);
  conflicting.changes[0]?.assessments.push({ assessmentFor: proof, compatibility: "incompatible" });
  act(r, c, { action: "intent", id: "p1", functionContracts: [conflicting] }, now + 1);
  assert.equal(preflight(r, "a", "a1", now + 1).functionAdvisories[0]?.result, "inconclusive");
  assert.ok(
    !preflight(r, "a", "a1", now + 1).resolutionRecommendations.some((entry) =>
      entry.reviews?.some((review) => review.verdict === "incompatible"),
    ),
  );
  assert.equal(preflight(r, "b", "b1", now + 1).functionAdvisories[0]?.result, "advisory");
});

test("review candidates bind separate callers and reject stale or duplicate submissions", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, b, { action: "intent", id: "b1", functionContracts: [call] }, now);
  const provider = { ...changed, changes: [{ kind: "parameter-type", position: 0 }] };
  act(r, c, { action: "intent", id: "p1", functionContracts: [provider] }, now);
  const candidates = functionReviewCandidates(r, c).candidates;
  const scheduleBefore = preflight(r, "a", "a1", now);
  const first = candidates.find((candidate) => candidate.caller === "a1");
  const second = candidates.find((candidate) => candidate.caller === "b1");
  assert.ok(first && second);
  act(r, c, { action: "function-assess", candidate: first.id, verdict: "compatible" }, now);
  act(r, c, { action: "function-assess", candidate: second.id, verdict: "incompatible" }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
  assert.equal(preflight(r, "a", "a1", now).mayStart, scheduleBefore.mayStart);
  assert.deepEqual(preflight(r, "a", "a1", now).waitsFor, scheduleBefore.waitsFor);
  assert.equal(preflight(r, "b", "b1", now).functionAdvisories[0]?.result, "advisory");
  assert.throws(() => {
    act(r, c, { action: "function-assess", candidate: first.id, verdict: "compatible" }, now);
  }, /stale/);
  const fresh = functionReviewCandidates(r, c).candidates.find((candidate) => candidate.caller === "a1");
  assert.ok(fresh);
  assert.throws(() => {
    act(
      r,
      c,
      { action: "function-assess", candidate: fresh.id, verdict: "unknown", call: { language: "javascript" } },
      now,
    );
  }, /only the candidate/);
  act(r, a, { action: "intent", id: "a1", functionContracts: [{ ...call, site: { line: 2, column: 1 } }] }, now + 1);
  assert.throws(() => {
    act(r, c, { action: "function-assess", candidate: fresh.id, verdict: "unknown" }, now);
  }, /stale/);
  assert.throws(() => {
    act(r, c, { action: "function-assess", candidate: "bad", verdict: "compatible" }, now);
  }, /Invalid/);
});

test("recommendations reject function reviews after the caller plan changes and returns to its old facts", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [{ ...changed, changes: [{ kind: "parameter-type", position: 0 }] }],
    },
    now,
  );
  const candidate = functionReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  act(r, c, { action: "function-assess", candidate: candidate.id, verdict: "incompatible" }, now);
  const initial = preflight(r, "a", "a1", now).resolutionRecommendations.find((entry) =>
    entry.sources.some((s) => s.kind === "function"),
  );
  const initialReview = initial?.reviews?.[0];
  assert.ok(initialReview);
  assert.equal(initialReview.freshness, "plan-bound");
  assert.equal(initialReview.verdict, "incompatible");
  act(
    r,
    a,
    { action: "intent", id: "a1", functionContracts: [{ ...call, arguments: [{ position: 0, state: "undefined" }] }] },
    now + 1,
  );
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now + 2);
  const restored = preflight(r, "a", "a1", now + 2).resolutionRecommendations.find((entry) =>
    entry.sources.some((s) => s.kind === "function"),
  );
  assert.ok(restored);
  assert.equal(restored.confidence, "insufficient-evidence");
  assert.deepEqual(
    restored.options.map((option) => option.kind),
    ["investigate"],
  );
  assert.ok(!restored.reviews?.some((review) => review.verdict === "incompatible"));
});

test("plan-bound function review evidence cannot be forged through intent", () => {
  const r = room();
  const before = structuredClone(r);
  assert.throws(() => {
    act(
      r,
      c,
      {
        action: "intent",
        id: "p1",
        functionContracts: [
          {
            ...changed,
            changes: [{ ...changed.changes[0], assessmentFor: { ...proof, callerRevision: 1, providerRevision: 1 } }],
          },
        ],
      },
      now,
    );
  }, /submitted through function review/);
  assert.deepEqual(r, before);
});

test("a stale compatible plan-bound review cannot suppress a finding after restored call facts", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [{ ...changed, changes: [{ kind: "parameter-type", position: 0 }] }],
    },
    now,
  );
  const candidate = functionReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  act(r, c, { action: "function-assess", candidate: candidate.id, verdict: "compatible" }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
  act(
    r,
    a,
    { action: "intent", id: "a1", functionContracts: [{ ...call, arguments: [{ position: 0, state: "undefined" }] }] },
    now + 1,
  );
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now + 2);
  const result = preflight(r, "a", "a1", now + 2);
  assert.equal(result.functionAdvisories[0]?.result, "inconclusive");
  assert.deepEqual(
    result.resolutionRecommendations
      .find((entry) => entry.sources.some((source) => source.kind === "function"))
      ?.options.map((option) => option.kind),
    ["investigate"],
  );
});

test("snapshot-only compatible reviews cannot hide uncertain recommendations", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed] }, now);
  const result = preflight(r, "a", "a1", now);
  assert.deepEqual(result.functionAdvisories, []);
  const recommendation = result.resolutionRecommendations.find((entry) =>
    entry.sources.some((source) => source.kind === "function"),
  );
  assert.ok(recommendation);
  assert.equal(recommendation.confidence, "insufficient-evidence");
  assert.deepEqual(
    recommendation.options.map((option) => option.kind),
    ["investigate"],
  );
  const provider = preflight(r, "c", "p1", now);
  assert.deepEqual(provider.functionAdvisories, []);
  assert.deepEqual(
    provider.resolutionRecommendations
      .find((entry) => entry.sources.some((source) => source.kind === "function"))
      ?.options.map((option) => option.kind),
    ["investigate"],
  );
});

test("legacy recommendation fallback reports its own comparison truncation", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  for (let i = 0; i < 21; i++) {
    const owner = { ...c, id: `extra${i}`, credential: `extra${i}` };
    const id = `p${i + 2}`;
    r.members.push(owner);
    r.orders.push(order(id, owner.id));
    act(r, owner, { action: "intent", id, functionContracts: [changed] }, now);
  }
  const check = preflight(r, "a", "a1", now);
  assert.equal(check.functionAdvisories.length, 0);
  assert.equal(check.functionAdvisoriesTruncated, false);
  assert.equal(check.resolutionRecommendationSourcesTruncated, true);
  assert.equal(check.resolutionRecommendations.length, 20);
});

test("legacy fallback keeps separate callers and does not duplicate existing findings", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, b, { action: "intent", id: "b1", functionContracts: [{ ...call, site: { line: 2, column: 1 } }] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed] }, now);
  const check = preflight(r, "c", "p1", now);
  assert.equal(check.functionAdvisories.length, 1);
  const recommendations = check.resolutionRecommendations.filter((entry) =>
    entry.sources.some((source) => source.kind === "function"),
  );
  assert.equal(recommendations.length, 2);
  assert.ok(recommendations.every((entry) => entry.confidence === "insufficient-evidence"));
  assert.deepEqual(
    recommendations
      .flatMap((entry) => entry.participants.map((participant) => participant.orderId))
      .filter((id) => id !== "p1")
      .sort(),
    ["a1", "b1"],
  );
});

test("legacy fallback does not suppress a different function at the same reported site", () => {
  const r = room();
  const otherIdentity = { ...identity, symbol: "different" };
  const otherCall = { ...call, identity: otherIdentity };
  const otherChange = { ...changed, identity: otherIdentity, changes: [{ kind: "parameter-type", position: 0 }] };
  act(r, a, { action: "intent", id: "a1", functionContracts: [call, otherCall] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed, otherChange] }, now);
  const check = preflight(r, "a", "a1", now);
  assert.equal(check.functionAdvisories.length, 1);
  assert.equal(
    check.resolutionRecommendations.filter((entry) => entry.sources.some((source) => source.kind === "function"))
      .length,
    2,
  );
});

test("review context rejects provider replacement, including change and restore", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  const provider = { ...changed, changes: [{ kind: "parameter-type", position: 0 }] };
  act(r, c, { action: "intent", id: "p1", functionContracts: [provider] }, now);
  const candidate = functionReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  act(
    r,
    c,
    { action: "intent", id: "p1", functionContracts: [{ ...provider, changes: [{ kind: "return-change" }] }] },
    now,
  );
  act(r, c, { action: "intent", id: "p1", functionContracts: [provider] }, now);
  assert.throws(() => {
    act(r, c, { action: "function-assess", candidate: candidate.id, verdict: "unknown" }, now);
  }, /stale/);
  const fresh = functionReviewCandidates(r, c).candidates[0];
  assert.ok(fresh);
  act(r, c, { action: "function-assess", candidate: fresh.id, verdict: "unknown" }, now);
  assert.equal(preflight(r, "a", "a1", now).functionAdvisories[0]?.result, "inconclusive");
});

test("assessment capacity refuses new callers but permits replacement", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  const full = Array.from({ length: 10 }, (_, i) => ({
    assessmentFor: { ...proof, order: `old${i}` },
    compatibility: "unknown",
  }));
  const provider = { ...changed, changes: [{ kind: "parameter-type", position: 0, assessments: full }] };
  act(r, c, { action: "intent", id: "p1", functionContracts: [provider] }, now);
  const candidate = functionReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  assert.throws(() => {
    act(r, c, { action: "function-assess", candidate: candidate.id, verdict: "compatible" }, now);
  }, /capacity/);
  provider.changes[0]?.assessments.splice(0, 1, { assessmentFor: proof, compatibility: "unknown" });
  act(r, c, { action: "intent", id: "p1", functionContracts: [provider] }, now);
  const replacement = functionReviewCandidates(r, c).candidates[0];
  assert.ok(replacement);
  act(r, c, { action: "function-assess", candidate: replacement.id, verdict: "compatible" }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
});

test("duplicate provider references do not produce contradictory findings", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  const assessed = {
    ...changed,
    changes: [
      { kind: "parameter-type", position: 0, assessments: [{ assessmentFor: proof, compatibility: "incompatible" }] },
    ],
  };
  const unknown = { ...changed, changes: [{ kind: "parameter-type", position: 0 }] };
  act(r, c, { action: "intent", id: "p1", functionContracts: [assessed, unknown] }, now);
  const result = preflight(r, "a", "a1", now).functionAdvisories;
  assert.equal(result.length, 1);
  assert.equal(result[0]?.result, "advisory");
  assert.equal(functionReviewCandidates(r, c).candidates.length, 0);
});

test("scoped asynchronous compatibility applies to the reviewed awaited call only", () => {
  const r = room();
  const awaited = { ...call, returnUse: "awaited" };
  const awaitingProof = { ...proof, call: { ...proof.call, returnUse: "awaited" } };
  const asyncChange = {
    ...changed,
    changes: [{ kind: "sync-to-async", assessments: [{ assessmentFor: awaitingProof, compatibility: "compatible" }] }],
  };
  act(r, a, { action: "intent", id: "a1", functionContracts: [awaited] }, now);
  act(r, b, { action: "intent", id: "b1", functionContracts: [awaited] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [asyncChange] }, now);
  assert.deepEqual(preflight(r, "a", "a1", now).functionAdvisories, []);
  assert.equal(preflight(r, "b", "b1", now).functionAdvisories[0]?.result, "inconclusive");
});

test("review presents provider context without unrelated assessments", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(r, c, { action: "intent", id: "p1", functionContracts: [changed] }, now);
  const candidate = visibleFunctionReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  assert.equal(candidate.providerContext.rest, "none");
  assert.deepEqual(candidate.providerContext.overload, { resolution: "single" });
  assert.deepEqual(candidate.providerContext.changes, [{ kind: "parameter-type", position: 0 }]);
});

test("conflicting duplicate provider assessments are inconclusive", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  const ref = (compatibility: string) => ({
    ...changed,
    changes: [{ kind: "parameter-type", position: 0, assessments: [{ assessmentFor: proof, compatibility }] }],
  });
  act(r, c, { action: "intent", id: "p1", functionContracts: [ref("compatible"), ref("incompatible")] }, now);
  const findings = preflight(r, "a", "a1", now).functionAdvisories;
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.result, "inconclusive");
});

test("reservation renewals and re-ordered database keys preserve caller reviews and notify both sides", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", functionContracts: [call] }, now);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      functionContracts: [{ ...changed, changes: [{ ...changed.changes[0], compatibility: "incompatible" }] }],
    },
    now,
  );
  const version = r.orders[2]?.intent?.functionRevision;
  act(r, c, { action: "reserve", id: "p1", files: ["src/lib/format.ts"] }, now + 1);
  assert.equal(r.orders[2]?.intent?.functionRevision, version);
  const facts = r.orders[2]?.intent?.functionContracts?.[0];
  assert.ok(facts?.role === "changes");
  const ch = facts.changes[0];
  assert.ok(ch && "assessmentFor" in ch && ch.assessmentFor?.call);
  const { complete, ...rest } = ch.assessmentFor.call;
  ch.assessmentFor.call = { complete, ...rest };
  const result = preflight(r, "a", "a1", now + 2);
  assert.match(result.integrationNotes.join(" "), /Function change.*format.ts.*with C/);
  assert.equal(result.mayStart, true);
  assert.match(integrationNotes(r, "c").join(" "), /with A/);
  assert.deepEqual(integrationNotes(r, "b"), []);
  act(r, a, { action: "intent", id: "a1", functionContracts: [] }, now + 3);
  assert.deepEqual(integrationNotes(r, "c"), []);
});
