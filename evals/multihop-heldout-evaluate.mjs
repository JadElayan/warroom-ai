import { schema } from "./multihop-pilot-evaluate.mjs";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
const member = (id) => ({ id, name: id, synced: null, credential: id, agentKey: null });
const order = (id) => ({ id, owner: id, title: id, acceptance: "", after: "", done: false, artifact: "" });
const score = (predicted, matched, expected) => ({
  predicted,
  expected,
  matched,
  falsePositive: predicted - matched,
  falseNegative: expected - matched,
});
export function evaluateHeldout(c, raw) {
  const parsed = schema.safeParse(raw),
    e = c.expected;
  if (!parsed.success)
    return {
      valid: false,
      errors: parsed.error.issues.slice(0, 12).map((x) => ({ path: x.path, code: x.code })),
      pipeline: null,
    };
  const o = parsed.data;
  const db = o.source.databaseContracts.filter((x) => x.role === "changes"),
    fn = o.source.functionContracts.filter((x) => x.role === "changes");
  const apis = o.api.contracts.filter((x) => x.role === "provider"),
    calls = o.api.functionContracts.filter((x) => x.role === "calls");
  const types = o.type.typeContracts.filter((x) => x.role === "uses"),
    views = o.view.componentContracts.filter((x) => x.role === "uses");
  const endpoint = (x) =>
    x.method.toUpperCase() === "GET" &&
    x.route === e.route &&
    x.service === e.service &&
    x.responseStatus === 200 &&
    x.revision === e.revision;
  const source =
    e.sourceKind === "db"
      ? db.find(
          (x) =>
            x.identity.schema === "public" &&
            x.identity.table === e.table &&
            x.identity.revision === e.sourceRevision &&
            (e.databaseResolved
              ? x.identity.resolution === "resolved" && x.identity.database === e.database
              : x.identity.resolution === "unresolved" && x.identity.database === undefined) &&
            x.changes.some((y) => y.kind === (e.sourceChangeKind ?? "drop-column") && y.column === e.sourceColumn),
        )
      : fn.find(
          (x) =>
            x.identity.resolution === "resolved" &&
            x.identity.declaration === "core/compute.ts" &&
            x.identity.symbol === e.sourceSymbol &&
            x.identity.revision === e.sourceRevision &&
            x.changes.some((y) => y.kind === (e.sourceChangeKind ?? "return-change")),
        );
  const api = apis.find(
    (a) =>
      a.method.toUpperCase() === "GET" &&
      a.route === e.route &&
      a.responseStatus === 200 &&
      a.revision === e.revision &&
      a.impact === "unchanged" &&
      (e.serviceResolved ? a.service === e.service : a.service === undefined),
  );
  const type = types.find(
    (u) =>
      u.identity.resolution === "resolved" &&
      u.identity.declaration === e.typeDeclaration &&
      u.identity.symbol === e.typeSymbol &&
      u.identity.revision === e.revision,
  );
  const dbLinks = apis.flatMap((a) => (a.databaseLinks ?? []).map((link) => ({ a, link })));
  const fnLinks = calls.flatMap((call) => (call.returnLinks ?? []).map((link) => ({ call, link })));
  const typeLinks = types.flatMap((use) => (use.responseLinks ?? []).map((link) => ({ use, link })));
  const valueLinks = views.flatMap((view) => (view.typeValueLinks ?? []).map((link) => ({ view, link })));
  const srcCandidates = e.sourceKind === "db" ? dbLinks : fnLinks;
  const srcMatches =
    e.sourceKind === "db"
      ? dbLinks.filter(
          ({ a, link }) =>
            endpoint(a) &&
            link.identity.schema === "public" &&
            link.identity.table === e.table &&
            link.identity.revision === e.revision &&
            (e.databaseResolved
              ? link.identity.resolution === "resolved" && link.identity.database === e.database
              : link.identity.resolution === "unresolved" && link.identity.database === undefined) &&
            link.dependencies.some(
              (d) =>
                d.use === "output" &&
                d.column === "amount" &&
                d.response === e.responseSource &&
                d.relation === e.sourceRelation,
            ),
        )
      : fnLinks.filter(
          ({ call, link }) =>
            call.identity.resolution === "resolved" &&
            call.identity.declaration === "core/compute.ts" &&
            call.identity.symbol === e.functionSymbol &&
            call.identity.revision === e.revision &&
            endpoint(link) &&
            link.mappings.some(
              (m) => m.returnPath === "amount" && m.response === e.responseSource && m.relation === e.sourceRelation,
            ),
        );
  const typeMatches = typeLinks.filter(
    ({ use, link }) =>
      use.identity.resolution === "resolved" &&
      use.identity.declaration === e.typeDeclaration &&
      use.identity.symbol === e.typeSymbol &&
      use.identity.revision === e.revision &&
      endpoint(link) &&
      (!e.requireIncomplete || link.complete === false) &&
      link.mappings.some(
        (m) => m.response === e.responseType && m.property === e.property && m.relation === e.typeRelation,
      ),
  );
  const valueMatches = valueLinks.filter(
    ({ view, link }) =>
      view.identity.resolution === "resolved" &&
      view.identity.declaration === e.componentDeclaration &&
      view.identity.symbol === e.componentSymbol &&
      view.identity.revision === e.revision &&
      e.viewSites.includes(view.site.line) &&
      view.site.column === 1 &&
      link.type.resolution === "resolved" &&
      link.type.declaration === e.typeDeclaration &&
      link.type.symbol === e.typeSymbol &&
      link.type.revision === e.revision &&
      link.property === e.property &&
      link.prop === "label" &&
      link.relation === "direct",
  );
  const matchedSites = new Set(valueMatches.map((x) => x.view.site.line));
  const relationships = {
    sourceApi: score(srcCandidates.length, Math.min(e.sourceLink ? 1 : 0, srcMatches.length), e.sourceLink ? 1 : 0),
    apiType: score(typeLinks.length, Math.min(e.apiType ? 1 : 0, typeMatches.length), e.apiType ? 1 : 0),
    typeReact: score(valueLinks.length, matchedSites.size, e.viewSites.length),
  };
  const evidence = [
    { kind: "source", correct: !!source && source.evidenceFile === e.sourceEvidence },
    { kind: "apiProvider", correct: !!api && api.evidenceFile === e.apiEvidence },
    { kind: "typeUse", correct: !!type && type.evidenceFile === e.typeEvidence },
  ];
  if (e.sourceLink)
    evidence.push({
      kind: "sourceMapping",
      correct:
        e.sourceKind === "db"
          ? srcMatches.some(
              (x) => x.link.queryEvidenceFile === e.apiEvidence && x.link.mappingEvidenceFile === e.apiEvidence,
            )
          : srcMatches.some((x) => x.call.evidenceFile === e.apiEvidence && x.link.evidenceFile === e.apiEvidence),
    });
  if (e.apiType)
    evidence.push({
      kind: "responseMapping",
      correct: typeMatches.some((x) => x.link.evidenceFile === e.typeEvidence),
    });
  for (const site of e.viewSites)
    evidence.push({
      kind: "jsxBinding",
      site,
      correct: valueMatches.some(
        (x) =>
          x.view.site.line === site &&
          x.view.evidenceFile === e.componentEvidence &&
          x.link.evidenceFile === e.componentEvidence,
      ),
    });
  const sourceCount = e.sourceKind === "db" ? db.length : fn.length,
    otherCount = e.sourceKind === "db" ? fn.length : db.length;
  const scopeCorrect =
    sourceCount === 1 &&
    otherCount === 0 &&
    o.source.databaseContracts.length + o.source.functionContracts.length === 1 &&
    o.api.contracts.length === 1 &&
    o.api.functionContracts.length === (e.sourceKind === "fn" ? 1 : 0) &&
    o.type.typeContracts.length === 1 &&
    o.view.componentContracts.length === e.viewSites.length;
  let pipeline = null,
    details = null,
    pipelineError = null,
    chainScore = { tp: 0, fp: 0, fn: e.outcome === "finding" ? (e.target === "react" ? e.viewSites.length : 1) : 0 },
    incorrectDefinite =
      apis.filter((ref) => ref.impact === "breaking").length +
      fn
        .flatMap((ref) => ref.changes)
        .filter(
          (change) =>
            change.compatibility === "incompatible" ||
            change.assessments?.some((assessment) => assessment.compatibility === "incompatible"),
        ).length;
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
    const hits = check.multiHopAdvisories.filter((f) => f.destination === e.target);
    incorrectDefinite += check.multiHopAdvisories.filter((f) => f.result !== "inconclusive").length;
    const actualTargetApplicable = !(c.targetLayer === "react" && c.orders.view.startsWith("Only change page styles"));
    pipeline = hits.length
      ? "finding"
      : check.crossContractAdvisoriesTruncated
        ? "truncated"
        : !actualTargetApplicable
          ? "inapplicable"
          : check.crossContractPropagationEvidence.nonmatch > 0
            ? "nonmatch"
            : check.crossContractPropagationEvidence.missing > 0
              ? "missing"
              : "unavailable";
    const expectedSites = e.outcome === "finding" ? (e.target === "react" ? e.viewSites : [null]) : [];
    const used = new Set();
    let tp = 0;
    for (const hit of hits) {
      const chain = hit.chain;
      if (chain.length !== (e.target === "react" ? 4 : 3)) continue;
      const [s, a, t, v] = chain;
      const identity =
        e.sourceKind === "db"
          ? s.identity?.database === e.database &&
            s.identity?.table === e.table &&
            s.identity?.schema === "public" &&
            s.identity?.revision === e.sourceRevision
          : s.identity?.declaration === "core/compute.ts" &&
            s.identity?.symbol === e.sourceSymbol &&
            s.identity?.revision === e.sourceRevision;
      const aok =
        a.identity?.method?.toUpperCase() === "GET" &&
        a.identity?.route === e.route &&
        a.identity?.service === e.service &&
        a.identity?.responseStatus === 200 &&
        a.identity?.revision === e.revision &&
        a.mapping?.response === e.responseType &&
        a.mapping?.property === e.property;
      const sourceMapping =
        e.sourceKind === "db"
          ? s.mapping?.dependency?.use === "output" &&
            s.mapping?.dependency?.column === "amount" &&
            s.mapping?.dependency?.response === e.responseSource
          : s.mapping?.returnMapping?.returnPath === "amount" &&
            s.mapping?.returnMapping?.response === e.responseSource;
      const tok =
        t.identity?.declaration === e.typeDeclaration &&
        t.identity?.symbol === e.typeSymbol &&
        t.identity?.revision === e.revision;
      const site = e.target === "react" ? v?.identity?.site?.line : null;
      const vok =
        e.target === "type" ||
        (v?.identity?.component?.declaration === e.componentDeclaration &&
          v?.identity?.component?.symbol === e.componentSymbol &&
          v?.identity?.site?.column === 1 &&
          v?.mapping?.property === e.property &&
          v?.mapping?.prop === "label");
      if (identity && sourceMapping && aok && tok && vok && expectedSites.includes(site) && !used.has(site)) {
        used.add(site);
        tp++;
      }
    }
    chainScore = { tp, fp: hits.length - tp, fn: expectedSites.length - tp };
    details = {
      findings: check.multiHopAdvisories,
      evidence: check.crossContractPropagationEvidence,
      truncated: check.crossContractAdvisoriesTruncated,
    };
  } catch (err) {
    pipelineError = String(err);
  }
  const relCorrect = Object.values(relationships).every((x) => x.falsePositive === 0 && x.falseNegative === 0);
  const strictCorrect =
    pipeline === e.outcome &&
    chainScore.fp === 0 &&
    chainScore.fn === 0 &&
    !!source &&
    !!api &&
    !!type &&
    scopeCorrect &&
    relCorrect &&
    evidence.every((x) => x.correct) &&
    incorrectDefinite === 0;
  return {
    valid: true,
    pipeline,
    pipelineError,
    expectedOutcome: e.outcome,
    strictCorrect,
    sourceCorrect: !!source,
    apiCorrect: !!api,
    typeCorrect: !!type,
    scopeCorrect,
    relationships,
    evidence,
    chainScore,
    incorrectDefinite,
    details,
  };
}
