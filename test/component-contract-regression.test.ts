import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { componentReviewCandidates } from "../rooms/component-review.ts";
import type { Order, Room } from "../rooms/types.ts";
const a = { id: "a", name: "A", synced: null, credential: "a", agentKey: null },
  b = { ...a, id: "b", credential: "b" },
  c = { ...a, id: "c", credential: "c" };
const order = (id: string, owner: string): Order => ({
  id,
  owner,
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
  members: [a, b, c],
  events: [],
  orders: [order("a1", "a"), order("b1", "b"), order("p1", "c")],
});
const identity = { resolution: "resolved", declaration: "src/Button.tsx", symbol: "Button", revision: "abcdef1" };
const use = {
  role: "uses",
  identity,
  site: { line: 1, column: 1 },
  language: "typescript",
  props: [{ name: "label", state: "present" }],
  spread: "none",
  children: "absent",
  ref: "absent",
  complete: true,
  evidenceFile: "src/Home.tsx",
};
const change = {
  role: "changes",
  identity,
  changes: [{ kind: "type-change", property: "label" }],
  acceptsExtra: "no",
  complete: true,
  evidenceFile: "src/Button.tsx",
};
test("a renamed prop already supplied under its new name is not necessarily incompatible", () => {
  const r = room();
  act(
    r,
    a,
    { action: "intent", id: "a1", componentContracts: [{ ...use, props: [{ name: "title", state: "present" }] }] },
    1,
  );
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      componentContracts: [{ ...change, changes: [{ kind: "rename", property: "label", renamedTo: "title" }] }],
    },
    1,
  );
  assert.notEqual(preflight(r, "a", "a1", 2).componentAdvisories[0]?.result, "advisory");
});
test("a removed prop supplied by a spread is not assumed to fail TypeScript excess-property checks", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [{ ...use, spread: "resolved" }] }, 1);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      componentContracts: [{ ...change, changes: [{ kind: "remove", property: "label" }] }],
    },
    1,
  );
  assert.equal(preflight(r, "a", "a1", 2).componentAdvisories[0]?.result, "inconclusive");
});
test("conflicting facts for one JSX site are not offered as separate review candidates", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use, { ...use, props: [] }] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 1);
  assert.equal(componentReviewCandidates(r, c).candidates.length, 0);
});
test("intent submissions cannot fabricate structured component assessments", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
  const fabricated = {
    ...change,
    changes: [
      {
        ...change.changes[0],
        assessments: [
          {
            compatibility: "compatible",
            assessmentFor: {
              order: "a1",
              evidenceFile: use.evidenceFile,
              ...use.site,
              revision: identity.revision,
              callerRevision: 1,
              providerRevision: 1,
              props: {
                language: use.language,
                props: use.props,
                spread: use.spread,
                children: use.children,
                ref: use.ref,
                complete: use.complete,
              },
            },
          },
        ],
      },
    ],
  };
  assert.throws(() => {
    act(r, c, { action: "intent", id: "p1", componentContracts: [fabricated] }, 1);
  });
  assert.equal(r.orders[2]?.intent, undefined);
});
test("independent JSX sites retain separate assessments and replacement works at capacity", () => {
  const r = room();
  const sites = Array.from({ length: 10 }, (_, index) => ({ ...use, site: { line: index + 1, column: 1 } }));
  act(r, a, { action: "intent", id: "a1", componentContracts: sites }, 1);
  act(r, b, { action: "intent", id: "b1", componentContracts: [use] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 1);
  for (let line = 1; line <= 10; line++) {
    const candidate = componentReviewCandidates(r, c).candidates.find(
      (entry) => entry.caller === "a1" && entry.use.site.line === line,
    );
    assert.ok(candidate);
    act(
      r,
      c,
      { action: "component-assess", candidate: candidate.id, verdict: line === 1 ? "incompatible" : "compatible" },
      2,
    );
  }
  const all = componentReviewCandidates(r, c).candidates;
  const other = all.find((entry) => entry.caller === "b1");
  const first = all.find((entry) => entry.caller === "a1" && entry.use.site.line === 1);
  assert.ok(other && first);
  assert.throws(() => {
    act(r, c, { action: "component-assess", candidate: other.id, verdict: "compatible" }, 3);
  }, /capacity/);
  assert.equal(preflight(r, "a", "a1", 3).componentAdvisories.length, 1);
  act(r, c, { action: "component-assess", candidate: first.id, verdict: "compatible" }, 4);
  assert.equal(preflight(r, "a", "a1", 4).componentAdvisories.length, 0);
  assert.throws(() => {
    act(r, b, { action: "component-assess", candidate: first.id, verdict: "incompatible" }, 4);
  }, /stale/);
});
test("scoped component reviews isolate callers, reject stale context, and do not affect scheduling", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", files: ["src/Home.tsx"], componentContracts: [use] }, 1);
  act(r, b, { action: "intent", id: "b1", componentContracts: [use] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 1);
  const before = preflight(r, "a", "a1", 2),
    graph = schedule(r.orders, 2),
    candidates = componentReviewCandidates(r, c).candidates;
  const first = candidates.find((x) => x.caller === "a1"),
    second = candidates.find((x) => x.caller === "b1");
  assert.ok(first && second);
  act(r, c, { action: "component-assess", candidate: first.id, verdict: "compatible" }, 2);
  act(r, c, { action: "component-assess", candidate: second.id, verdict: "incompatible" }, 2);
  const after = preflight(r, "a", "a1", 3);
  assert.deepEqual(after.componentAdvisories, []);
  assert.equal(preflight(r, "b", "b1", 3).componentAdvisories[0]?.result, "advisory");
  const recommendation = preflight(r, "b", "b1", 3).resolutionRecommendations.find((entry) =>
    entry.sources.some((source) => source.kind === "component"),
  );
  assert.ok(recommendation);
  assert.deepEqual(
    recommendation.reviews?.map((review) => [review.caller, review.verdict]),
    [["b1", "incompatible"]],
  );
  const scopedReview = recommendation.reviews[0];
  assert.ok(scopedReview);
  assert.equal(scopedReview.freshness, "plan-bound");
  assert.doesNotMatch(JSON.stringify(recommendation), /"order":"a1"/);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, 3).reservations], [...graph.reservations]);
  assert.throws(() => {
    act(r, c, { action: "component-assess", candidate: first.id, verdict: "compatible" }, 3);
  }, /stale/);
  const fresh = componentReviewCandidates(r, c).candidates.find((x) => x.caller === "a1");
  assert.ok(fresh);
  act(r, a, { action: "intent", id: "a1", componentContracts: [{ ...use, site: { line: 2, column: 1 } }] }, 4);
  assert.ok(!preflight(r, "a", "a1", 4).resolutionRecommendations.some((entry) => entry.reviews?.length));
  assert.throws(() => {
    act(r, c, { action: "component-assess", candidate: fresh.id, verdict: "unknown" }, 4);
  }, /stale/);
});
test("component intent omission, replacement, clear and release are independent of other contracts", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", files: ["src/Home.tsx"], needs: ["service"], componentContracts: [use] }, 1);
  act(r, a, { action: "release", id: "a1" }, 2);
  assert.equal(r.orders[0]?.intent?.componentContracts?.length, 1);
  act(r, a, { action: "intent", id: "a1", topics: ["x"] }, 3);
  assert.equal(r.orders[0].intent.componentContracts.length, 1);
  act(r, a, { action: "intent", id: "a1", componentContracts: [] }, 4);
  assert.deepEqual(r.orders[0].intent.componentContracts, []);
});
test("a component intent with an observed revision rejects a concurrent component plan", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
  act(r, a, { action: "intent", id: "a1", componentContracts: [] }, 2);
  assert.throws(() => {
    act(r, a, { action: "intent", id: "a1", componentContracts: [use], expectedComponentRevision: 1 }, 3);
  }, /stale|changed/i);
  assert.deepEqual(r.orders[0]?.intent?.componentContracts, []);
});
test("an assessment remains stale after caller facts change and are restored", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 1);
  const candidate = componentReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  act(r, c, { action: "component-assess", candidate: candidate.id, verdict: "compatible" }, 2);
  assert.equal(preflight(r, "a", "a1", 2).componentAdvisories.length, 0);
  act(r, a, { action: "intent", id: "a1", componentContracts: [{ ...use, site: { line: 2, column: 1 } }] }, 3);
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 4);
  assert.equal(preflight(r, "a", "a1", 5).componentAdvisories[0]?.result, "inconclusive");
  assert.ok(!preflight(r, "a", "a1", 5).resolutionRecommendations.some((entry) => entry.reviews?.length));
});
test("provider plan replacement and restoration reject an old review candidate", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 1);
  const candidate = componentReviewCandidates(r, c).candidates[0];
  assert.ok(candidate);
  act(r, c, { action: "intent", id: "p1", componentContracts: [{ ...change, acceptsExtra: "unknown" }] }, 2);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 3);
  assert.throws(() => {
    act(r, c, { action: "component-assess", candidate: candidate.id, verdict: "compatible" }, 4);
  }, /stale/);
});
test("invalid component metadata and secret paths are rejected without mutation", () => {
  const r = room();
  for (const value of [
    { ...use, evidenceFile: ".env" },
    { ...use, props: [{ name: "label", state: "present", value: "secret" }] },
    {
      ...use,
      props: [
        { name: "x", state: "present" },
        { name: "x", state: "unknown" },
      ],
    },
  ])
    assert.throws(() => {
      act(r, a, { action: "intent", id: "a1", componentContracts: [value] }, 1);
    });
  assert.equal(r.orders[0]?.intent, undefined);
});

test("children and refs use dedicated fields, not duplicate prop entries", () => {
  for (const name of ["ref", "children"]) {
    const r = room();
    assert.throws(() => {
      act(
        r,
        a,
        { action: "intent", id: "a1", componentContracts: [{ ...use, props: [{ name, state: "present" }] }] },
        1,
      );
    });
    assert.equal(r.orders[0]?.intent, undefined);
  }
});

test("an order can report both directly affected consumer and provider references", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use, change] }, 1);
  assert.equal(r.orders[0]?.intent?.componentContracts?.length, 2);
  assert.deepEqual(
    r.orders[0].intent.componentContracts.map((ref) => ref.role),
    ["uses", "changes"],
  );
});

test("only explicitly equivalent type findings suppress a component duplicate", () => {
  const r = room(),
    propsType = {
      resolution: "resolved",
      declaration: "src/ButtonProps.ts",
      symbol: "ButtonProps",
      revision: "abcdef1",
    };
  const componentUse = { ...use, propsType, equivalentTypeUse: true };
  const componentChange = { ...change, propsType, changes: [{ kind: "remove", property: "label" }] };
  const typeUse = {
    role: "uses",
    identity: propsType,
    mode: "construct",
    properties: ["label"],
    complete: true,
    evidenceFile: use.evidenceFile,
  };
  const typeChange = {
    role: "changes",
    identity: propsType,
    changes: [{ kind: "remove", property: "label" }],
    complete: true,
    evidenceFile: change.evidenceFile,
  };
  act(r, a, { action: "intent", id: "a1", componentContracts: [componentUse], typeContracts: [typeUse] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [componentChange], typeContracts: [typeChange] }, 1);
  let result = preflight(r, "a", "a1", 2);
  assert.equal(result.typeAdvisories.length, 1);
  assert.equal(result.componentAdvisories.length, 0);
  act(r, a, { action: "intent", id: "a1", componentContracts: [{ ...componentUse, equivalentTypeUse: false }] }, 3);
  result = preflight(r, "a", "a1", 4);
  assert.equal(result.typeAdvisories.length, 1);
  assert.equal(result.componentAdvisories.length, 1);
  act(
    r,
    a,
    {
      action: "intent",
      id: "a1",
      componentContracts: [componentUse, { ...componentUse, site: { line: 2, column: 1 } }],
    },
    5,
  );
  result = preflight(r, "a", "a1", 6);
  assert.equal(result.typeAdvisories.length, 1);
  assert.equal(result.componentAdvisories.length, 2);
});

test("unrelated function findings remain separate from component findings", () => {
  const r = room(),
    fn = { resolution: "resolved", declaration: "src/handler.ts", symbol: "save", revision: "abcdef1" };
  const call = {
    role: "calls",
    identity: fn,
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
    identity: fn,
    changes: [{ kind: "remove" }],
    overload: { resolution: "single" },
    rest: "none",
    complete: true,
    evidenceFile: "src/handler.ts",
  };
  act(r, a, { action: "intent", id: "a1", componentContracts: [use], functionContracts: [call] }, 1);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      componentContracts: [{ ...change, changes: [{ kind: "remove", property: "label" }] }],
      functionContracts: [fnChange],
    },
    1,
  );
  const check = preflight(r, "a", "a1", 2);
  assert.equal(check.functionAdvisories.length, 1);
  assert.equal(check.componentAdvisories.length, 1);
});

test("contradictory duplicate component assessments remain inconclusive", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
  act(r, c, { action: "intent", id: "p1", componentContracts: [change] }, 1);
  const first = componentReviewCandidates(r, c).candidates[0];
  assert.ok(first);
  act(r, c, { action: "component-assess", candidate: first.id, verdict: "compatible" }, 2);
  const provider = r.orders.find((o) => o.id === "p1")?.intent?.componentContracts?.[0];
  assert.ok(provider && provider.role === "changes");
  const conflicting = structuredClone(provider);
  const assessment = conflicting.changes[0]?.assessments?.[0];
  assert.ok(assessment);
  assessment.compatibility = "incompatible";
  const providerOrder = r.orders.find((o) => o.id === "p1");
  assert.ok(providerOrder?.intent);
  providerOrder.intent.componentContracts = [provider, conflicting];
  const findings = preflight(r, "a", "a1", 4).componentAdvisories;
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.result, "inconclusive");
  const advice = preflight(r, "a", "a1", 4).resolutionRecommendations.find((entry) =>
    entry.sources.some((source) => source.kind === "component"),
  );
  assert.ok(advice);
  assert.ok(!advice.reviews?.some((review) => review.verdict !== "unknown"));
});

test("ref removals and unknown spreads remain conservative", () => {
  const r = room();
  act(
    r,
    a,
    {
      action: "intent",
      id: "a1",
      componentContracts: [{ ...use, ref: "present", spread: "unknown", complete: false }],
    },
    1,
  );
  act(
    r,
    c,
    { action: "intent", id: "p1", componentContracts: [{ ...change, changes: [{ kind: "remove", property: "ref" }] }] },
    1,
  );
  assert.equal(preflight(r, "a", "a1", 2).componentAdvisories[0]?.result, "inconclusive");
});

test("closed explicit removal warns, while open and unknown contracts do not assume failure", () => {
  for (const [acceptsExtra, expected] of [
    ["no", "advisory"],
    ["yes", "inconclusive"],
    ["unknown", "inconclusive"],
  ] as const) {
    const r = room();
    act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
    act(
      r,
      c,
      {
        action: "intent",
        id: "p1",
        componentContracts: [{ ...change, acceptsExtra, changes: [{ kind: "remove", property: "label" }] }],
      },
      1,
    );
    assert.equal(preflight(r, "a", "a1", 2).componentAdvisories[0]?.result, expected);
  }
});
test("a scoped compatible removal assessment suppresses only that caller's finding", () => {
  const r = room();
  act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
  act(r, b, { action: "intent", id: "b1", componentContracts: [{ ...use, site: { line: 2, column: 1 } }] }, 1);
  act(
    r,
    c,
    {
      action: "intent",
      id: "p1",
      componentContracts: [{ ...change, acceptsExtra: "yes", changes: [{ kind: "remove", property: "label" }] }],
    },
    1,
  );
  const candidate = componentReviewCandidates(r, c).candidates.find((v) => v.caller === "a1");
  assert.ok(candidate);
  act(r, c, { action: "component-assess", candidate: candidate.id, verdict: "compatible" }, 2);
  assert.equal(preflight(r, "a", "a1", 3).componentAdvisories.length, 0);
  assert.equal(preflight(r, "b", "b1", 3).componentAdvisories[0]?.result, "inconclusive");
});

test("multiple changes for one JSX site keep independent assessments and aggregate conservatively", () => {
  for (const [verdicts, expected] of [
    [["compatible", "compatible"], "none"],
    [["compatible", "unknown"], "inconclusive"],
    [["compatible", "incompatible"], "advisory"],
  ] as const) {
    const r = room();
    act(r, a, { action: "intent", id: "a1", componentContracts: [use] }, 1);
    act(
      r,
      c,
      {
        action: "intent",
        id: "p1",
        componentContracts: [
          {
            ...change,
            changes: [
              { kind: "type-change", property: "label" },
              { kind: "callback-change", property: "label" },
            ],
          },
        ],
      },
      1,
    );
    const before = componentReviewCandidates(r, c).candidates.filter((v) => v.caller === "a1");
    assert.equal(before.length, 2);
    assert.notEqual(before[0]?.id, before[1]?.id);
    for (const [i, candidate] of before.entries()) {
      act(r, c, { action: "component-assess", candidate: candidate.id, verdict: verdicts[i] }, 2);
    }
    assert.equal(preflight(r, "a", "a1", 3).componentAdvisories[0]?.result ?? "none", expected);
  }
});
