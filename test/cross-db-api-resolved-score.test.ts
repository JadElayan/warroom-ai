import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreResolvedServices } from "../evals/cross-db-api-resolved-score.ts";

test("unresolved service is not credited as an established relationship and hallucinated service is a false positive", () => {
  const cases = [
    { id: "a", expected: { service: "billing", route: "/a" } },
    { id: "b", expected: { service: null, route: "/b" } },
    { id: "c", expected: { service: null, route: "/c" } },
    { id: "d", expected: { service: "catalog", route: "/d" } },
  ];
  const rows = [
    {
      id: "a",
      predictedLinks: 1,
      supportedLinks: 1,
      pipelineError: null,
      apiDetails: { contracts: [{ route: "/a", service: "billing" }] },
    },
    {
      id: "b",
      predictedLinks: 1,
      supportedLinks: 1,
      pipelineError: null,
      apiDetails: { contracts: [{ route: "/b" }] },
    },
    {
      id: "c",
      predictedLinks: 1,
      supportedLinks: 0,
      pipelineError: null,
      apiDetails: { contracts: [{ route: "/c", service: "invented" }] },
    },
    { id: "d", predictedLinks: 0, supportedLinks: 0, pipelineError: "unavailable", apiDetails: null },
  ];
  assert.deepEqual(scoreResolvedServices(cases, rows), {
    expectedResolved: 2,
    truePositive: 1,
    falsePositive: 1,
    falseNegative: 1,
    expectedUnresolved: 2,
    correctlyUnresolved: 1,
  });
});

test("unavailable preflight cannot earn relationship credit for an extracted reference", () => {
  const cases = [{ id: "a", expected: { service: "billing", route: "/a" } }];
  const rows = [
    {
      id: "a",
      predictedLinks: 1,
      supportedLinks: 1,
      pipelineError: "preflight failed",
      apiDetails: { contracts: [{ route: "/a", service: "billing" }] },
    },
  ];
  assert.deepEqual(scoreResolvedServices(cases, rows), {
    expectedResolved: 1,
    truePositive: 0,
    falsePositive: 0,
    falseNegative: 1,
    expectedUnresolved: 0,
    correctlyUnresolved: 0,
  });
});
