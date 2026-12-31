import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act, view } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { cases as chainCases, makeRoom } from "./multihop-fixtures.ts";
import type { Order, Room } from "../rooms/types.ts";
import { git, repo, tmp } from "./helpers.ts";
import * as tools from "../src/tools.ts";

const bytes = readFileSync(new URL("./recommendation-expanded-cases.json", import.meta.url));
const cases = z
  .array(
    z.object({
      id: z.string(),
      category: z.enum(["type", "database", "function", "component", "multi-hop", "semantic"]),
      scenario: z.string(),
      options: z.array(z.string()),
    }),
  )
  .parse(JSON.parse(bytes.toString()) as unknown);
const member = (id: string) => ({ id, name: id, synced: null, credential: id, agentKey: null });
const order = (id: string): Order => ({
  id,
  owner: id,
  title: id,
  acceptance: "",
  after: "",
  done: false,
  artifact: "",
});
const id = { resolution: "resolved", declaration: "src/shared.ts", symbol: "Item", revision: "abcdef1" };
const dbid = { resolution: "resolved", database: "app", schema: "public", table: "items", revision: "abcdef1" };
function plans(category: string, scenario: string) {
  const otherId = scenario === "different" ? { ...id, declaration: "src/other.ts" } : id;
  if (category === "type")
    return {
      key: "typeContracts",
      use: {
        role: "uses",
        identity: id,
        mode: scenario === "add-required" ? "construct" : "read",
        properties: ["name"],
        complete: true,
        evidenceFile: "src/use.ts",
      },
      change: {
        role: "changes",
        identity: otherId,
        changes: [
          {
            kind: scenario === "different" ? "remove" : scenario,
            property: scenario === "add-optional" ? "extra" : "name",
            ...(scenario === "rename" ? { renamedTo: "title" } : {}),
          },
        ],
        complete: true,
        evidenceFile: "src/provider.ts",
      },
    };
  if (category === "database")
    return {
      key: "databaseContracts",
      use: {
        role: "uses",
        identity: dbid,
        operation: "select",
        columns: ["name"],
        coverage: "complete",
        evidenceFile: "src/use.ts",
      },
      change: {
        role: "changes",
        identity: scenario === "different" ? { ...dbid, schema: "other" } : dbid,
        changes: [
          {
            kind: scenario === "different" ? "drop-column" : scenario,
            ...(["drop-table", "unknown"].includes(scenario) ? {} : { column: "name" }),
            ...(scenario === "rename-column" ? { renamedTo: "title" } : {}),
          },
        ],
        complete: true,
        evidenceFile: "src/provider.ts",
      },
    };
  if (category === "function")
    return {
      key: "functionContracts",
      use: {
        role: "calls",
        identity: id,
        language: "typescript",
        site: { line: 1, column: 1 },
        argumentCount: 1,
        spread: "none",
        arguments: [{ position: 0, state: "present" }],
        returnUse: "sync-value",
        overload: { resolution: "single" },
        complete: true,
        evidenceFile: "src/use.ts",
      },
      change: {
        role: "changes",
        identity: otherId,
        changes: [
          {
            kind: scenario === "different" ? "remove" : scenario,
            ...(scenario === "rename" ? { renamedTo: "Renamed" } : {}),
            ...(scenario === "parameter-type" ? { position: 0 } : {}),
            ...(scenario === "parameter-add" ? { position: 1, requirement: "required" } : {}),
          },
        ],
        overload: { resolution: "single" },
        rest: "none",
        complete: true,
        evidenceFile: "src/provider.ts",
      },
    };
  return {
    key: "componentContracts",
    use: {
      role: "uses",
      identity: id,
      site: { line: 1, column: 1 },
      language: "typescript",
      props: [{ name: "name", state: "present" }],
      spread: scenario === "spread" ? "unknown" : "none",
      children: "absent",
      ref: "absent",
      complete: true,
      evidenceFile: "src/use.ts",
    },
    change: {
      role: "changes",
      identity: otherId,
      changes: [
        {
          kind: scenario === "different" || scenario === "spread" ? "remove" : scenario,
          property: scenario === "add-required" || scenario === "add-optional" ? "extra" : "name",
          ...(scenario === "rename" ? { renamedTo: "title" } : {}),
          ...(scenario === "add-required" ? { externallyRequired: "yes" } : {}),
        },
      ],
      acceptsExtra: "no",
      complete: true,
      evidenceFile: "src/provider.ts",
    },
  };
}
async function evaluate(c: (typeof cases)[number]) {
  if (c.category === "semantic") {
    const dir = tmp("recommendation-eval");
    git(dir, "init", "-b", "main");
    repo(dir, "A");
    const noConflict = () =>
      Promise.resolve({ reason: "none", conflict: false, confidence: 0, conflicting_decision_id: null });
    await tools.decide(dir, "First decision", "test", "decide", noConflict);
    git(dir, "config", "user.name", "B");
    const conflict = await tools.decide(dir, "Second decision", "test", "decide", (_s, u) =>
      Promise.resolve(
        JSON.stringify({
          reason: "different",
          conflict: true,
          confidence: 0.9,
          conflicting_decision_id: u.match(/<decision id="([^"]+)"/)?.[1],
        }),
      ),
    );
    const cid = conflict.match(/CONFLICT (c-[0-9a-f]+)/)?.[1];
    assert.ok(cid);
    if (c.scenario === "resolved") tools.resolve(dir, cid, "A");
    const output = await tools.conflicts(dir, noConflict);
    return {
      options: output.includes("Recommendation: Compare") ? ["compare-decisions"] : [],
      evidence: output.includes("First decision") && output.includes("Second decision") && output.includes("different"),
      participants: output.includes("A (A)") && output.includes("B (B)"),
      uncertain: true,
    };
  }
  if (c.category === "multi-hop") {
    const item = chainCases.find((candidate) => candidate.id === c.scenario);
    assert.ok(item);
    const { room, check } = makeRoom(item, true);
    const before = structuredClone(room);
    const result = check();
    assert.deepEqual(room, before);
    const destination = item.path.endsWith("react") ? "react" : "type";
    const recs = result.resolutionRecommendations.filter((entry) =>
      entry.sources.some(
        (source) =>
          source.kind === "multi-hop" && "destination" in source.finding && source.finding.destination === destination,
      ),
    );
    return {
      options: recs.flatMap((entry) => entry.options.map((option) => option.kind)),
      evidence: recs.length > 0 && recs.every((entry) => entry.evidence.length > 0),
      participants:
        recs.length > 0 &&
        recs.every((entry) =>
          entry.participants.every((p) => room.orders.some((o) => o.id === p.orderId && o.owner === p.memberId)),
        ),
      uncertain: recs.every((entry) => entry.confidence === "insufficient-evidence"),
    };
  }
  const a = member("caller"),
    b = member("provider");
  const room: Room = {
    id: "r",
    name: "r",
    goal: "",
    deadline: "",
    repo: "",
    invite: "",
    members: [a, b],
    events: [],
    orders: [order(a.id), order(b.id)],
  };
  const p = plans(c.category, c.scenario);
  act(room, a, { action: "intent", id: a.id, [p.key]: [p.use] }, 1);
  act(room, b, { action: "intent", id: b.id, [p.key]: [p.change] }, 1);
  const before = structuredClone(room);
  const result = preflight(view(room), a.id, a.id, 2);
  assert.deepEqual(room, before);
  const recs = result.resolutionRecommendations.filter((entry) =>
    entry.sources.some((source) => source.kind === c.category),
  );
  return {
    options: recs.flatMap((entry) => entry.options.map((option) => option.kind)),
    evidence:
      recs.length > 0 &&
      recs.every((entry) => JSON.stringify(entry.evidence) === JSON.stringify(["src/use.ts", "src/provider.ts"])),
    participants:
      recs.length > 0 &&
      recs.every(
        (entry) =>
          JSON.stringify(entry.participants.map((p) => [p.orderId, p.memberId])) ===
          JSON.stringify([
            ["caller", "caller"],
            ["provider", "provider"],
          ]),
      ),
    uncertain: recs.every(
      (entry) =>
        !entry.options.some((option) => option.kind === "investigate") || entry.confidence === "insufficient-evidence",
    ),
  };
}

test("34 frozen recommendation scenarios score options, evidence and participants", async (t) => {
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "e11f49b09489da0545a7b144eb3c0d8f5e1788588111e39a3c3f93292c647f29",
  );
  const counts = {
    tp: 0,
    fp: 0,
    fn: 0,
    evidence: 0,
    participants: 0,
    positiveCases: 0,
    uncertainty: 0,
    uncertainCases: 0,
    cases: 0,
  };
  for (const c of cases)
    await t.test(c.id + " " + c.scenario, async () => {
      const actual = await evaluate(c);
      counts.cases++;
      const remaining = [...c.options];
      for (const option of actual.options) {
        const index = remaining.indexOf(option);
        if (index < 0) counts.fp++;
        else {
          counts.tp++;
          remaining.splice(index, 1);
        }
      }
      counts.fn += remaining.length;
      if (c.options.length) {
        counts.positiveCases++;
        counts.evidence += Number(actual.evidence);
        counts.participants += Number(actual.participants);
      }
      if (c.options.includes("investigate")) {
        counts.uncertainCases++;
        counts.uncertainty += Number(actual.uncertain && actual.options.includes("investigate"));
      }
      assert.deepEqual(actual.options, c.options);
      if (c.options.length) assert.equal(actual.evidence, true);
      if (c.options.length) assert.equal(actual.participants, true);
      assert.equal(actual.uncertain, true);
    });
  t.diagnostic(JSON.stringify(counts));
});
