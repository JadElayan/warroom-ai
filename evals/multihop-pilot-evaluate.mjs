import * as z from "zod/v4";
import { contractReferences } from "../rooms/contracts.ts";
import { databaseReferences } from "../rooms/database-contracts.ts";
import { functionReferences } from "../rooms/function-contracts.ts";
import { typeReferences } from "../rooms/type-contracts.ts";
import { componentReferences } from "../rooms/component-contracts.ts";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";

export const schema = z.strictObject({
  source: z.strictObject({
    databaseContracts: databaseReferences.unwrap(),
    functionContracts: functionReferences.unwrap(),
  }),
  api: z.strictObject({ contracts: contractReferences.unwrap(), functionContracts: functionReferences.unwrap() }),
  type: z.strictObject({ typeContracts: typeReferences.unwrap() }),
  view: z.strictObject({ componentContracts: componentReferences.unwrap() }),
});

const order = (id) => ({ id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" });
const member = (id) => ({ id, name: id, synced: null, credential: id, agentKey: null });
export function evaluate(c, raw) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return {
      valid: false,
      errors: parsed.error.issues.slice(0, 10).map((x) => ({ path: x.path, code: x.code })),
      pipeline: null,
    };
  const o = parsed.data,
    e = c.expected;
  const dbChanges = o.source.databaseContracts.filter((x) => x.role === "changes");
  const fnChanges = o.source.functionContracts.filter((x) => x.role === "changes");
  const apiRefs = o.api.contracts.filter((x) => x.role === "provider");
  const calls = o.api.functionContracts.filter((x) => x.role === "calls");
  const typeUses = o.type.typeContracts.filter((x) => x.role === "uses");
  const views = o.view.componentContracts.filter((x) => x.role === "uses");
  const sourceRef =
    e.sourceKind === "db"
      ? dbChanges.find(
          (x) =>
            x.identity.table === "orders" &&
            x.identity.schema === "public" &&
            x.identity.revision === c.revision &&
            (e.databaseResolved
              ? x.identity.resolution === "resolved" && x.identity.database === "appdb"
              : x.identity.resolution === "unresolved") &&
            x.changes.some((y) => y.kind === "drop-column" && y.column === e.sourceColumn),
        )
      : fnChanges.find(
          (x) =>
            x.identity.resolution === "resolved" &&
            x.identity.declaration === "shared/fn.ts" &&
            x.identity.symbol === e.sourceSymbol &&
            x.identity.revision === c.revision &&
            x.changes.some((y) => y.kind === "return-change"),
        );
  const dbLinks = apiRefs.flatMap((a) => (a.databaseLinks ?? []).map((link) => ({ a, link })));
  const fnLinks = calls.flatMap((call) => (call.returnLinks ?? []).map((link) => ({ call, link })));
  const typeLinks = typeUses.flatMap((use) => (use.responseLinks ?? []).map((link) => ({ use, link })));
  const valueLinks = views.flatMap((view) => (view.typeValueLinks ?? []).map((link) => ({ view, link })));
  const endpoint = (link) =>
    link.method.toUpperCase() === "GET" &&
    link.route === "/orders/:id" &&
    link.service === "orders" &&
    link.responseStatus === 200 &&
    link.revision === c.revision;
  const sourceCandidates = e.sourceKind === "db" ? dbLinks : fnLinks;
  const sourceMatches =
    e.sourceKind === "db"
      ? dbLinks.filter(
          ({ link }) =>
            link.identity.schema === "public" &&
            link.identity.table === "orders" &&
            (e.databaseResolved
              ? link.identity.resolution === "resolved" && link.identity.database === "appdb"
              : link.identity.resolution === "unresolved") &&
            link.dependencies.some(
              (d) =>
                d.use === "output" &&
                d.column === "amount" &&
                d.response === "total" &&
                d.relation === (e.transform ? "transformed" : "direct"),
            ),
        )
      : fnLinks.filter(
          ({ call, link }) =>
            call.identity.resolution === "resolved" &&
            call.identity.declaration === "shared/fn.ts" &&
            call.identity.symbol === "compute" &&
            endpoint(link) &&
            link.mappings.some((m) => m.returnPath === "amount" && m.response === "total"),
        );
  const typeMatches = typeLinks.filter(
    ({ use, link }) =>
      use.identity.resolution === "resolved" &&
      use.identity.declaration === "client/types.ts" &&
      use.identity.symbol === "Item" &&
      use.identity.revision === c.revision &&
      endpoint(link) &&
      link.mappings.some(
        (m) =>
          m.response === "total" && m.property === "total" && m.relation === (e.transform ? "transformed" : "direct"),
      ),
  );
  const valueMatches = valueLinks.filter(
    ({ view, link }) =>
      view.identity.resolution === "resolved" &&
      view.identity.declaration === "client/Card.tsx" &&
      view.identity.symbol === "Card" &&
      view.identity.revision === c.revision &&
      view.site.line === 5 &&
      view.site.column === 1 &&
      link.type.resolution === "resolved" &&
      link.type.declaration === "client/types.ts" &&
      link.type.symbol === "Item" &&
      link.type.revision === c.revision &&
      link.property === "total" &&
      link.prop === "label" &&
      link.relation === "direct",
  );
  const score = (predicted, matched, expected) => ({
    expected,
    predicted,
    matched: expected && matched > 0 ? 1 : 0,
    falsePositive: Math.max(0, predicted - (expected && matched > 0 ? 1 : 0)),
    falseNegative: expected && matched === 0 ? 1 : 0,
  });
  const relationships = {
    sourceApi: score(sourceCandidates.length, sourceMatches.length, e.sourceLink),
    apiType: score(typeLinks.length, typeMatches.length, e.apiType),
    typeReact: score(valueLinks.length, valueMatches.length, e.typeBinding),
  };
  const evidence = [
    {
      kind: "source",
      correct:
        !!sourceRef && sourceRef.evidenceFile === (e.sourceKind === "db" ? "migrations/001.sql" : "shared/fn.ts"),
    },
    { kind: "apiProvider", correct: apiRefs.some((a) => a.evidenceFile === "server/api/orders/[id]/route.ts") },
    { kind: "typeUse", correct: typeUses.some((x) => x.evidenceFile === "client/adapter.ts") },
  ];
  if (e.sourceLink)
    evidence.push({
      kind: "sourceMapping",
      correct:
        e.sourceKind === "db"
          ? sourceMatches.some(
              (x) =>
                x.link.queryEvidenceFile === "server/api/orders/[id]/route.ts" &&
                x.link.mappingEvidenceFile === "server/api/orders/[id]/route.ts",
            )
          : sourceMatches.some(
              (x) =>
                x.call.evidenceFile === "server/api/orders/[id]/route.ts" &&
                x.link.evidenceFile === "server/api/orders/[id]/route.ts",
            ),
    });
  if (e.apiType)
    evidence.push({
      kind: "responseMapping",
      correct: typeMatches.some((x) => x.link.evidenceFile === "client/adapter.ts"),
    });
  if (e.typeBinding)
    evidence.push({
      kind: "jsxBinding",
      correct: valueMatches.some(
        (x) => x.view.evidenceFile === "client/View.tsx" && x.link.evidenceFile === "client/View.tsx",
      ),
    });
  let pipeline = null,
    pipelineError = null,
    details = null;
  try {
    const ids = ["source", "api", "type", "view"];
    const room = {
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
    for (const id of ids) {
      const refs = o[id];
      if (Object.values(refs).some((x) => x.length)) act(room, member(id), { action: "intent", id, ...refs }, 1);
    }
    const check = preflight(room, "type", "type", 2);
    const findings = check.multiHopAdvisories.filter((f) => f.destination === e.target);
    pipeline = findings.length
      ? "finding"
      : check.crossContractAdvisoriesTruncated
        ? "truncated"
        : check.crossContractPropagationEvidence.nonmatch > 0
          ? "nonmatch"
          : check.crossContractPropagationEvidence.missing > 0
            ? "missing"
            : "unavailable";
    details = {
      findings,
      evidence: check.crossContractPropagationEvidence,
      truncated: check.crossContractAdvisoriesTruncated,
    };
  } catch (err) {
    pipelineError = String(err);
  }
  return {
    valid: true,
    sourceCorrect: !!sourceRef,
    relationships,
    evidence,
    pipeline,
    pipelineError,
    details,
    expectedOutcome: e.outcome,
    advisoryCorrect: pipeline === e.outcome,
  };
}
