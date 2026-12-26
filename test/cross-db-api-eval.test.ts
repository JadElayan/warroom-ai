import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import { schedule } from "../rooms/schedule.ts";
import { contractReferences } from "../rooms/contracts.ts";
import { databaseReferences } from "../rooms/database-contracts.ts";
import { typeReferences } from "../rooms/type-contracts.ts";
import { databaseApiRelation, crossContractAdvisories } from "../rooms/cross-contracts.ts";
import type { Order, Room } from "../rooms/types.ts";

const cases = z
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
  .parse(JSON.parse(readFileSync(new URL("./cross-db-api-cases.json", import.meta.url), "utf8")) as unknown).cases;
const setup = z.object({
  change: z.unknown().optional(),
  impact: z.enum(["breaking", "additive", "unchanged", "unknown"]).optional(),
  relation: z.enum(["direct", "transformed", "unknown"]).optional(),
  response: z.string().optional(),
  usage: z.enum(["output", "filter", "join", "unknown"]).optional(),
  coverage: z.enum(["complete", "partial", "wildcard"]).optional(),
  linkComplete: z.boolean().optional(),
  changeComplete: z.boolean().optional(),
  operation: z.enum(["select", "unknown"]).optional(),
  dbTable: z.string().optional(),
  dbSchema: z.string().optional(),
  dbDatabase: z.string().optional(),
  dbRevision: z.string().optional(),
  noLink: z.boolean().optional(),
  unresolvedLink: z.boolean().optional(),
  unresolvedChange: z.boolean().optional(),
  noService: z.boolean().optional(),
  noStatus: z.boolean().optional(),
  noApiRevision: z.boolean().optional(),
});
const member = { id: "api", name: "API", synced: null, credential: "api", agentKey: null };
const dbMember = { ...member, id: "db", name: "DB", credential: "db" };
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
  members: [member, dbMember],
  events: [],
  orders: [order("api"), order("db")],
});
const dbIdentity = { resolution: "resolved", database: "app", schema: "public", table: "orders", revision: "abcdef1" };
function refs(input: Record<string, unknown>) {
  const s = setup.parse(input),
    use = s.usage ?? "output";
  const link = {
    identity: s.unresolvedLink ? { resolution: "unresolved", table: "orders" } : dbIdentity,
    operation: s.operation ?? "select",
    coverage: s.coverage ?? "complete",
    complete: s.linkComplete ?? true,
    dependencies: [
      {
        use,
        column: "amount",
        ...(use === "output" ? { response: s.response ?? "order.total" } : {}),
        relation: s.relation ?? "direct",
      },
    ],
    queryEvidenceFile: "server/query.ts",
    mappingEvidenceFile: "server/mapper.ts",
  };
  const api = {
    role: "provider",
    method: "GET",
    route: "/orders/:id",
    ...(s.noService ? {} : { service: "orders" }),
    ...(s.noStatus ? {} : { responseStatus: 200 }),
    ...(s.noApiRevision ? {} : { revision: "abcdef1" }),
    impact: s.impact ?? "unknown",
    fields: [],
    evidenceFile: "server/route.ts",
    ...(s.noLink ? {} : { databaseLinks: [link] }),
  };
  const changed = {
    role: "changes",
    identity: s.unresolvedChange
      ? { resolution: "unresolved", table: "orders" }
      : {
          resolution: "resolved",
          database: s.dbDatabase ?? "app",
          schema: s.dbSchema ?? "public",
          table: s.dbTable ?? "orders",
          revision: s.dbRevision ?? "abcdef1",
        },
    changes: [s.change ?? { kind: "drop-column", column: "amount" }],
    complete: s.changeComplete ?? true,
    evidenceFile: "migrations/change.sql",
  };
  const validatedApi = contractReferences.parse([api])?.[0],
    validatedChange = databaseReferences.parse([changed])?.[0];
  assert.ok(validatedApi && validatedChange?.role === "changes");
  return { api: validatedApi, changed: validatedChange };
}

test("40 database-to-API baseline cases through real room operations", async (t) => {
  const counts = { inconclusive: 0, nonmatch: 0, missing: 0 };
  for (const item of cases)
    await t.test(item.id + " " + item.description, () => {
      const r = room(),
        { api, changed } = refs(item.setup);
      act(r, member, { action: "intent", id: "api", files: ["server/route.ts"] }, 1);
      act(r, dbMember, { action: "intent", id: "db", files: ["migrations/change.sql"] }, 1);
      const before = preflight(r, member.id, "api", 2),
        graph = schedule(r.orders, 2);
      act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api] }, 3);
      act(r, dbMember, { action: "intent", id: "db", databaseContracts: [changed] }, 3);
      const check = preflight(r, member.id, "api", 4);
      assert.equal(check.mayStart, before.mayStart);
      assert.deepEqual(check.waitsFor, before.waitsFor);
      assert.deepEqual([...schedule(r.orders, 4).reservations], [...graph.reservations]);
      const classification = databaseApiRelation(api, changed, api.databaseLinks?.[0]);
      assert.equal(classification, item.expected);
      counts[classification]++;
      const findings = check.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "database-api");
      assert.equal(findings.length, classification === "inconclusive" ? 1 : 0);
      assert.deepEqual(
        findings.map((f) => f.result),
        classification === "inconclusive" ? ["inconclusive"] : [],
      );
      assert.equal(check.crossContractDatabaseEvidence.missing, classification === "missing" ? 1 : 0);
      assert.equal(check.crossContractDatabaseEvidence.nonmatch, classification === "nonmatch" ? 1 : 0);
    });
  assert.deepEqual(counts, { inconclusive: 27, nonmatch: 5, missing: 8 });
});

test("database response links enforce bounded, private, role-specific metadata", () => {
  const { api } = refs({});
  const link = api.databaseLinks?.[0];
  assert.ok(link);
  for (const invalid of [
    { ...link, queryEvidenceFile: "../secret.env" },
    { ...link, mappingEvidenceFile: ".env" },
    { ...link, query: "SELECT * FROM orders" },
    { ...link, connection: "postgres://secret" },
    { ...link, dependencies: [{ use: "output", column: "amount", response: "a..b", relation: "direct" }] },
    { ...link, dependencies: [{ use: "output", column: "Amount", response: "a", relation: "direct" }] },
    { ...link, dependencies: [{ use: "join", column: "id", response: "a", relation: "unknown" }] },
    { ...link, dependencies: Array.from({ length: 11 }, () => link.dependencies[0]) },
    { ...link, identity: { ...dbIdentity, database: "postgres://credential" } },
  ])
    assert.equal(contractReferences.safeParse([{ ...api, databaseLinks: [invalid] }]).success, false);
  assert.equal(contractReferences.safeParse([{ ...api, role: "consumer", impact: "unknown" }]).success, false);
  assert.equal(contractReferences.safeParse([{ ...api, method: "HEAD" }]).success, false);
  assert.equal(contractReferences.safeParse([{ ...api, responseStatus: 204 }]).success, false);
  assert.equal(
    contractReferences.safeParse([{ ...api, databaseLinks: Array.from({ length: 11 }, () => link) }]).success,
    false,
  );
  assert.equal(contractReferences.safeParse([{ ...api, databaseLinks: undefined }]).success, true);
});

test("database links recompute on replacement, clearing and completed orders", () => {
  const r = room(),
    { api, changed } = refs({});
  act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api] }, 1);
  act(r, dbMember, { action: "intent", id: "db", files: ["migrations/change.sql"], databaseContracts: [changed] }, 1);
  const check = () => preflight(r, member.id, "api", 2);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], topics: ["legacy"] }, 3);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(
    r,
    member,
    { action: "intent", id: "api", files: ["server/route.ts"], contracts: [{ ...api, databaseLinks: undefined }] },
    4,
  );
  assert.equal(check().crossContractAdvisories.length, 0);
  assert.equal(check().crossContractDatabaseEvidence.missing, 1);
  act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api] }, 4);
  act(
    r,
    member,
    { action: "intent", id: "api", files: ["server/route.ts"], contracts: [{ ...api, databaseLinks: [] }] },
    4,
  );
  assert.equal(check().crossContractAdvisories.length, 0);
  assert.equal(check().crossContractDatabaseEvidence.missing, 1);
  act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api] }, 5);
  act(r, dbMember, { action: "intent", id: "db", databaseContracts: [] }, 6);
  assert.equal(check().crossContractAdvisories.length, 0);
  act(r, dbMember, { action: "intent", id: "db", databaseContracts: [changed] }, 7);
  assert.equal(check().crossContractAdvisories.length, 1);
  act(r, dbMember, { action: "finish", id: "db", message: "done" }, 8);
  assert.equal(check().crossContractAdvisories.length, 0);
});

test("database links deduplicate while preserving database category advisories", () => {
  const r = room(),
    { api, changed } = refs({});
  const use = {
    role: "uses",
    identity: dbIdentity,
    operation: "select",
    columns: ["amount"],
    coverage: "complete",
    evidenceFile: "server/query.ts",
  };
  act(
    r,
    member,
    { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api, api], databaseContracts: [use] },
    1,
  );
  act(
    r,
    dbMember,
    { action: "intent", id: "db", files: ["migrations/change.sql"], databaseContracts: [changed, changed] },
    1,
  );
  const check = preflight(r, member.id, "api", 2);
  assert.equal(check.crossContractAdvisories.length, 1);
  assert.equal(check.databaseAdvisories.length, 1);
});

test("database-to-API comparison work and output share bounded truncation", () => {
  const { api, changed } = refs({});
  const intent = { files: [], topics: [], needs: [], provides: [], priority: {}, until: 100 };
  const current: Order = { ...order("api"), intent: { ...intent, contracts: Array.from({ length: 10 }, () => api) } };
  const others: Order[] = Array.from({ length: 201 }, (_, i) => ({
    ...order(`db${i}`),
    intent: { ...intent, databaseContracts: Array.from({ length: 10 }, () => changed) },
  }));
  const result = crossContractAdvisories([current, ...others], current);
  assert.equal(result.truncated, true);
  assert.equal(result.findings.length, 20);
});

test("dynamic queries can report empty partial evidence without inventing columns", () => {
  const r = room(),
    { api, changed } = refs({});
  const link = api.databaseLinks?.[0];
  assert.ok(link);
  const unknown = { ...link, operation: "unknown", coverage: "partial", complete: false, dependencies: [] };
  act(
    r,
    member,
    { action: "intent", id: "api", files: ["server/route.ts"], contracts: [{ ...api, databaseLinks: [unknown] }] },
    1,
  );
  act(r, dbMember, { action: "intent", id: "db", files: ["migrations/change.sql"], databaseContracts: [changed] }, 1);
  assert.equal(preflight(r, member.id, "api", 2).crossContractAdvisories.length, 1);
  assert.equal(
    contractReferences.safeParse([{ ...api, databaseLinks: [{ ...link, dependencies: [] }] }]).success,
    false,
  );
});

test("a new table name is ambiguous rather than a proven different identity", () => {
  const { api } = refs({});
  const changed = databaseReferences.parse([
    {
      role: "changes",
      identity: { ...dbIdentity, table: "old_orders" },
      changes: [{ kind: "rename-table", renamedTo: "orders" }],
      complete: true,
      evidenceFile: "migrations/change.sql",
    },
  ])?.[0];
  assert.ok(changed?.role === "changes");
  assert.equal(databaseApiRelation(api, changed, api.databaseLinks?.[0]), "missing");
});

test("a confirmed foreign-key related identity is not hidden by an additional unresolved constraint", () => {
  const { api } = refs({});
  const changed = databaseReferences.parse([
    {
      role: "changes",
      identity: { ...dbIdentity, table: "customers" },
      changes: [
        { kind: "add-constraint", constraint: "foreign-key" },
        { kind: "change-constraint", constraint: "foreign-key", related: dbIdentity },
      ],
      complete: true,
      evidenceFile: "migrations/change.sql",
    },
  ])?.[0];
  assert.ok(changed?.role === "changes");
  assert.equal(databaseApiRelation(api, changed, api.databaseLinks?.[0]), "inconclusive");
});

test("preflight from both orders preserves Phase 1 and Phase 2 findings and readiness", () => {
  const r = room(),
    { api, changed } = refs({});
  const identity = { resolution: "resolved", declaration: "src/Props.ts", symbol: "Props", revision: "abcdef1" };
  const typeChange = {
    role: "changes",
    identity,
    changes: [{ kind: "remove", property: "title" }],
    complete: true,
    evidenceFile: "src/Props.ts",
  };
  const component = {
    role: "uses",
    identity: { resolution: "resolved", declaration: "src/Card.tsx", symbol: "Card", revision: "abcdef1" },
    propsType: identity,
    equivalentTypeUse: true,
    site: { line: 1, column: 1 },
    language: "typescript",
    props: [{ name: "title", state: "present" }],
    spread: "none",
    children: "absent",
    ref: "absent",
    complete: true,
    evidenceFile: "src/View.tsx",
  };
  const typeUse = {
    role: "uses",
    identity: { resolution: "resolved", declaration: "src/Order.ts", symbol: "Order", revision: "abcdef1" },
    mode: "read",
    properties: ["total"],
    complete: true,
    evidenceFile: "src/use.ts",
    responseLinks: [
      {
        method: "GET",
        route: "/orders/:id",
        service: "orders",
        responseStatus: 200,
        revision: "abcdef1",
        mappings: [{ response: "order.total", property: "total", relation: "direct" }],
        complete: true,
        evidenceFile: "src/client.ts",
      },
    ],
  };
  act(
    r,
    member,
    {
      action: "intent",
      id: "api",
      files: ["server/route.ts"],
      contracts: [{ ...api, databaseLinks: [] }],
      typeContracts: [typeChange],
    },
    1,
  );
  act(
    r,
    dbMember,
    {
      action: "intent",
      id: "db",
      files: ["migrations/change.sql"],
      databaseContracts: [changed],
      componentContracts: [component],
      typeContracts: [typeUse],
    },
    1,
  );
  const before = preflight(r, member.id, "api", 2),
    scheduleBefore = schedule(r.orders, 2);
  assert.equal(before.crossContractAdvisories.length, 2);
  act(
    r,
    member,
    { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api], typeContracts: [typeChange] },
    3,
  );
  const after = preflight(r, member.id, "api", 4),
    reverse = preflight(r, dbMember.id, "db", 4);
  assert.deepEqual(after.crossContractAdvisories.slice(0, 2), before.crossContractAdvisories);
  assert.equal(after.crossContractAdvisories.length, 3);
  assert.equal(reverse.crossContractAdvisories.length, 3);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, 4).reservations], [...scheduleBefore.reservations]);
});

test("Phase 3 cannot evict pre-existing findings when the output cap is reached", () => {
  const { api, changed } = refs({});
  const intent = { files: [], topics: [], needs: [], provides: [], priority: {}, until: 100 };
  const uses = Array.from({ length: 10 }, (_, i) => ({
    role: "uses",
    identity: { resolution: "resolved", declaration: "src/Order.ts", symbol: "Order", revision: "abcdef1" },
    mode: "read",
    properties: ["total"],
    complete: true,
    evidenceFile: `src/use${i}.ts`,
    responseLinks: [
      {
        method: "GET",
        route: "/orders/:id",
        service: "orders",
        responseStatus: 200,
        revision: "abcdef1",
        mappings: [{ response: "order.total", property: "total", relation: "direct" }],
        complete: true,
        evidenceFile: "src/client.ts",
      },
    ],
  }));
  const validated = typeReferences.parse(uses);
  assert.ok(validated);
  const current: Order = {
    ...order("api"),
    intent: { ...intent, contracts: [api, { ...api, evidenceFile: "server/other.ts" }] },
  };
  const other: Order = {
    ...order("db"),
    intent: { ...intent, typeContracts: validated, databaseContracts: [changed] },
  };
  const baselineCurrent: Order = {
    ...order("api"),
    intent: {
      ...intent,
      contracts: [
        { ...api, databaseLinks: [] },
        { ...api, databaseLinks: [], evidenceFile: "server/other.ts" },
      ],
    },
  };
  const existing = crossContractAdvisories([baselineCurrent, other], baselineCurrent);
  const both = crossContractAdvisories([current, other], current);
  assert.equal(existing.findings.length, 20);
  assert.deepEqual(both.findings, existing.findings);
  assert.equal(both.truncated, true);
});

test("Phase 3 consumes only the remaining Phase 1 and Phase 2 comparison budget", () => {
  const { api, changed } = refs({ change: { kind: "drop-column", column: "other" } });
  const intent = { files: [], topics: [], needs: [], provides: [], priority: {}, until: 100 };
  const use = typeReferences.parse([
    {
      role: "uses",
      identity: { resolution: "resolved", declaration: "src/Order.ts", symbol: "Order", revision: "abcdef1" },
      mode: "read",
      properties: ["total"],
      complete: true,
      evidenceFile: "src/use.ts",
    },
  ])?.[0];
  assert.ok(use);
  const current: Order = { ...order("api"), intent: { ...intent, contracts: Array.from({ length: 10 }, () => api) } };
  const others: Order[] = Array.from({ length: 199 }, (_, i) => ({
    ...order(`other${i}`),
    intent: {
      ...intent,
      typeContracts: Array.from({ length: 10 }, () => use),
      databaseContracts: Array.from({ length: 10 }, () => changed),
    },
  }));
  const result = crossContractAdvisories([current, ...others], current);
  assert.equal(result.apiEvidence.missing, 19900);
  assert.equal(result.databaseEvidence.nonmatch, 100);
  assert.equal(result.truncated, true);
});

test("a nullable addition with unknown server-supplied behavior remains inconclusive", () => {
  const { api, changed } = refs({
    change: { kind: "add-column", column: "other", nullability: "nullable", supplied: "unknown" },
  });
  assert.equal(databaseApiRelation(api, changed, api.databaseLinks?.[0]), "inconclusive");
});

test("distinct endpoints retain independent database-to-API findings", () => {
  const r = room(),
    { api, changed } = refs({});
  act(
    r,
    member,
    { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api, { ...api, method: "POST" }] },
    1,
  );
  act(r, dbMember, { action: "intent", id: "db", files: ["migrations/change.sql"], databaseContracts: [changed] }, 1);
  const findings = preflight(r, member.id, "api", 2).crossContractAdvisories;
  assert.equal(findings.length, 2);
  assert.deepEqual(
    findings
      .flatMap((finding) => ("kind" in finding && finding.kind === "database-api" ? [finding.endpoint.method] : []))
      .sort(),
    ["GET", "POST"],
  );
});

test("incomplete plans do not prove unrelated-table changes are non-matches", () => {
  for (const uncertain of [
    { dbTable: "customers", changeComplete: false },
    { dbTable: "customers", linkComplete: false },
    { dbTable: "customers", coverage: "partial" },
    { dbTable: "customers", operation: "unknown" },
  ]) {
    const r = room(),
      { api, changed } = refs(uncertain);
    act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api] }, 1);
    act(r, dbMember, { action: "intent", id: "db", files: ["migrations/change.sql"], databaseContracts: [changed] }, 1);
    assert.equal(databaseApiRelation(api, changed, api.databaseLinks?.[0]), "missing");
    assert.equal(preflight(r, member.id, "api", 2).crossContractDatabaseEvidence.missing, 1);
  }
});

test("one mixed order atomically retains API, database change and query use without changing scheduling", () => {
  const r = room(),
    { api, changed } = refs({});
  const use = {
    role: "uses",
    identity: dbIdentity,
    operation: "select",
    columns: ["amount"],
    coverage: "complete",
    evidenceFile: "server/query.ts",
  };
  act(r, member, { action: "intent", id: "api", files: ["server/route.ts"], contracts: [api] }, 1);
  act(r, dbMember, { action: "intent", id: "db", files: ["migrations/change.sql"] }, 1);
  const before = preflight(r, dbMember.id, "db", 2),
    graph = schedule(r.orders, 2);
  act(r, dbMember, { action: "intent", id: "db", contracts: [api], databaseContracts: [changed, use] }, 3);
  const plan = r.orders.find((item) => item.id === "db")?.intent;
  assert.equal(plan?.contracts?.length, 1);
  assert.deepEqual(
    plan.databaseContracts?.map((reference) => reference.role),
    ["changes", "uses"],
  );
  assert.deepEqual(plan.files, ["migrations/change.sql"]);
  const after = preflight(r, dbMember.id, "db", 4);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
  assert.deepEqual([...schedule(r.orders, 4).reservations], [...graph.reservations]);
  assert.equal(
    after.crossContractAdvisories.filter((finding) => "kind" in finding && finding.kind === "database-api").length,
    1,
  );
});

test("join and filter expression certainty remains conservative for disjoint changes", () => {
  for (const usage of ["join", "filter"] as const) {
    for (const relation of ["direct", "transformed", "unknown"] as const) {
      const { api, changed } = refs({ usage, relation, change: { kind: "drop-column", column: "other" } });
      assert.equal(
        databaseApiRelation(api, changed, api.databaseLinks?.[0]),
        relation === "direct" ? "nonmatch" : "inconclusive",
      );
    }
  }
  const { api, changed } = refs({ operation: "unknown", change: { kind: "drop-column", column: "other" } });
  assert.equal(databaseApiRelation(api, changed, api.databaseLinks?.[0]), "inconclusive");
});

test("all agent guidance specifies column expression and opaque query classification", () => {
  for (const name of [
    "../rooms/agent.ts",
    "../src/rooms.ts",
    "../codex/AGENTS-section.md",
    "../skills/war-room/SKILL.md",
  ]) {
    const guidance = readFileSync(new URL(name, import.meta.url), "utf8");
    assert.match(guidance, /direct means the column is used as an unmodified operand/);
    assert.match(guidance, /transformed means a known expression transforms that column before comparison/);
    assert.match(guidance, /an opaque helper described merely as reading a table does not establish select/);
  }
});

test("an omitted evidenced API service yields missing cross evidence until the agent supplies it", () => {
  const missing = refs({ noService: true });
  const known = refs({});
  assert.equal(databaseApiRelation(missing.api, missing.changed, missing.api.databaseLinks?.[0]), "missing");
  assert.equal(databaseApiRelation(known.api, known.changed, known.api.databaseLinks?.[0]), "inconclusive");
  const r = room();
  act(r, member, { action: "intent", id: "api", contracts: [missing.api] }, 1);
  act(r, dbMember, { action: "intent", id: "db", databaseContracts: [missing.changed] }, 1);
  const before = preflight(r, member.id, "api", 2);
  assert.equal(before.crossContractDatabaseEvidence.missing, 1);
  assert.equal(before.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "database-api").length, 0);
  act(r, member, { action: "intent", id: "api", contracts: [known.api] }, 3);
  const after = preflight(r, member.id, "api", 4);
  assert.equal(after.crossContractAdvisories.filter((f) => "kind" in f && f.kind === "database-api").length, 1);
  assert.equal(after.mayStart, before.mayStart);
  assert.deepEqual(after.waitsFor, before.waitsFor);
});

test("all agent surfaces request a bounded evidence-backed service self-check", () => {
  for (const name of [
    "../rooms/agent.ts",
    "../src/rooms.ts",
    "../codex/AGENTS-section.md",
    "../skills/war-room/SKILL.md",
  ]) {
    const guidance = readFileSync(new URL(name, import.meta.url), "utf8");
    assert.match(guidance, /check each directly affected API reference against its approved local evidence/);
    assert.match(guidance, /If the evidence is absent, conflicting or ambiguous, omit service rather than guessing/);
  }
});
