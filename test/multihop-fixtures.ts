import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Room, Order } from "../rooms/types.ts";
import { readFileSync } from "node:fs";
import * as z from "zod/v4";

export const cases = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        path: z.string(),
        scenario: z.string(),
        expected: z.enum(["finding", "nonmatch", "missing", "truncated"]),
        setup: z.record(z.string(), z.unknown()),
      }),
    ),
  })
  .parse(JSON.parse(readFileSync(new URL("./multihop-cases.json", import.meta.url), "utf8")) as unknown).cases;
const S = z.object({
  response: z.string().optional(),
  typeResponse: z.string().optional(),
  typeProperty: z.string().optional(),
  prop: z.string().optional(),
  functionChange: z.string().optional(),
  dbRelation: z.string().optional(),
  dbUse: z.string().optional(),
  dbChange: z.string().optional(),
  partial: z.boolean().optional(),
  spread: z.string().optional(),
  sites: z.number().optional(),
  branches: z.boolean().optional(),
  dbColumn: z.string().optional(),
  dbTable: z.string().optional(),
  dbSchema: z.string().optional(),
  typeMethod: z.string().optional(),
  typeRoute: z.string().optional(),
  typeStatus: z.number().optional(),
  bindingProperty: z.string().optional(),
  fnDeclaration: z.string().optional(),
  noDatabaseLink: z.boolean().optional(),
  unresolvedDatabase: z.boolean().optional(),
  noService: z.boolean().optional(),
  dbRevision: z.string().optional(),
  noResponseLink: z.boolean().optional(),
  noValueLink: z.boolean().optional(),
  unresolvedComponent: z.boolean().optional(),
  unresolvedFunction: z.boolean().optional(),
  ambiguousStatus: z.boolean().optional(),
  clearApi: z.boolean().optional(),
  completeApi: z.boolean().optional(),
  bindingRevision: z.string().optional(),
  duplicate: z.boolean().optional(),
  depth: z.number().optional(),
  stress: z.string().optional(),
});
const ids = ["source", "api", "type", "view"];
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
const rev = "abcdef1";
const typeIdentity = { resolution: "resolved", declaration: "shared/types.ts", symbol: "Item", revision: rev };
const endpoint = { method: "GET", route: "/orders/:id", service: "orders", responseStatus: 200, revision: rev };
const database = { resolution: "resolved", database: "app", schema: "public", table: "orders", revision: rev };
const fnIdentity = { resolution: "resolved", declaration: "shared/fn.ts", symbol: "compute", revision: rev };

export function makeRoom(item: (typeof cases)[number], includeBindings: boolean) {
  const s = S.parse(item.setup);
  const room: Room = {
    id: "room",
    name: "room",
    goal: "",
    deadline: "",
    repo: "",
    invite: "",
    members: ids.map(member),
    events: [],
    orders: ids.map(order),
  };
  const send = (id: string, fields: Record<string, unknown>) => {
    act(room, member(id), { action: "intent", id, ...fields }, 1);
  };
  const dependency = {
    use: s.dbUse ?? "output",
    column: "amount",
    ...(s.dbUse && s.dbUse !== "output" ? {} : { response: s.response ?? "order.total" }),
    relation: s.dbRelation ?? "direct",
  };
  const dbLink = {
    identity: s.unresolvedDatabase ? { resolution: "unresolved", table: "orders" } : database,
    operation: "select",
    coverage: s.partial ? "partial" : "complete",
    complete: !s.partial,
    dependencies: [dependency],
    queryEvidenceFile: "server/query.ts",
    mappingEvidenceFile: "server/map.ts",
  };
  const api = {
    ...endpoint,
    ...(s.noService ? { service: undefined } : {}),
    role: "provider",
    impact: "unchanged",
    fields: [],
    evidenceFile: "server/route.ts",
    ...(s.noDatabaseLink || item.path.startsWith("function") ? {} : { databaseLinks: [dbLink] }),
  };
  const responseLink = {
    ...endpoint,
    method: s.typeMethod ?? endpoint.method,
    route: s.typeRoute ?? endpoint.route,
    responseStatus: s.typeStatus ?? 200,
    mappings: [
      {
        response: s.typeResponse ?? s.response ?? "order.total",
        property: s.typeProperty ?? "total",
        relation: "direct",
      },
    ],
    complete: true,
    evidenceFile: "client/map.ts",
  };
  const typeUse = {
    role: "uses",
    identity: typeIdentity,
    mode: "read",
    properties: [s.typeProperty ?? "total"],
    complete: true,
    evidenceFile: "client/read.ts",
    ...(s.noResponseLink ? {} : { responseLinks: [responseLink] }),
  };
  const valueLink = {
    type: { ...typeIdentity, revision: s.bindingRevision ?? rev },
    property: s.bindingProperty ?? s.typeProperty ?? "total",
    prop: s.prop ?? "label",
    relation: "direct",
    evidenceFile: "client/View.tsx",
  };
  const component = {
    role: "uses",
    identity: s.unresolvedComponent
      ? { resolution: "unresolved", symbol: "Card" }
      : { resolution: "resolved", declaration: "client/Card.tsx", symbol: "Card", revision: rev },
    site: { line: 3, column: 1 },
    language: "typescript",
    props: [{ name: s.prop ?? "label", state: "present" }],
    spread: s.spread ?? "none",
    children: "absent",
    ref: "absent",
    complete: true,
    evidenceFile: "client/View.tsx",
    ...(includeBindings && !s.noValueLink ? { typeValueLinks: [valueLink] } : {}),
  };
  send("api", { contracts: s.ambiguousStatus ? [api, api] : [api] });
  send("type", { typeContracts: [typeUse] });
  if (item.path.endsWith("react"))
    send("view", {
      componentContracts: s.sites
        ? [component, { ...component, site: { line: 4, column: 1 } }]
        : s.duplicate
          ? [component, component]
          : [component],
    });
  if (item.path.startsWith("db")) {
    const kind = s.dbChange ?? "drop-column";
    const change = {
      kind,
      column: s.dbColumn ?? "amount",
      ...(kind === "rename-column" ? { renamedTo: "total" } : {}),
    };
    send("source", {
      databaseContracts: [
        {
          role: "changes",
          identity: {
            ...database,
            table: s.dbTable ?? "orders",
            schema: s.dbSchema ?? "public",
            revision: s.dbRevision ?? rev,
          },
          changes: [change],
          complete: true,
          evidenceFile: "migrations/change.sql",
        },
      ],
    });
  } else {
    const changeKind = s.functionChange ?? "return-change";
    const change = { kind: changeKind, ...(changeKind === "parameter-type" ? { position: 0 } : {}) };
    send("source", {
      functionContracts: [
        {
          role: "changes",
          identity: { ...fnIdentity, declaration: s.fnDeclaration ?? fnIdentity.declaration },
          changes: [change],
          overload: { resolution: "single" },
          rest: "none",
          complete: true,
          evidenceFile: "shared/fn.ts",
        },
      ],
    });
    const call = {
      role: "calls",
      identity: s.unresolvedFunction ? { resolution: "unresolved", symbol: "compute" } : fnIdentity,
      site: { line: 5, column: 2 },
      language: "typescript",
      argumentCount: 0,
      spread: "none",
      arguments: [],
      returnUse: "sync-value",
      overload: { resolution: "single" },
      complete: true,
      evidenceFile: "server/route.ts",
      returnLinks: [
        {
          ...endpoint,
          mappings: [{ returnPath: "amount", response: "order.total", relation: "direct" }],
          complete: true,
          evidenceFile: "server/map.ts",
        },
      ],
    };
    send("api", { functionContracts: [call] });
  }
  if (s.stress === "comparisons") {
    send("type", {
      typeContracts: Array.from({ length: 10 }, () => ({
        ...typeUse,
        responseLinks: Array.from({ length: 10 }, () => responseLink),
      })),
    });
    for (let i = 0; i < 25; i++) {
      const id = `extra${i}`;
      room.members.push(member(id));
      room.orders.push(order(id));
      send(id, { contracts: Array.from({ length: 10 }, () => api) });
    }
  }
  if (s.stress === "findings") {
    for (let i = 0; i < 25; i++) {
      const id = `extra${i}`;
      room.members.push(member(id));
      room.orders.push(order(id));
      send(id, { componentContracts: [{ ...component, site: { line: i + 10, column: 1 } }] });
    }
  }
  if (s.clearApi) send("api", { contracts: [] });
  if (s.completeApi) act(room, member("api"), { action: "finish", id: "api", message: "done" }, 2);
  return { room, check: () => preflight(room, "type", "type", 3), valueLink };
}
