import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { evaluateHeldout } from "./multihop-heldout-evaluate.mjs";
const cases = JSON.parse(readFileSync(new URL("./multihop-final-frozen.json", import.meta.url), "utf8")).cases;
const read = (f, id) =>
  gunzipSync(readFileSync(new URL("./" + f, import.meta.url)))
    .toString()
    .trim()
    .split("\n")
    .map(JSON.parse)
    .find((x) => x.id === id && x.stage === "result").raw;
const dbPrototype = read("multihop-pilot-first-audit.jsonl.gz", "m01"),
  fnPrototype = read("multihop-pilot-rest-audit.jsonl.gz", "m02");
for (const c of cases) {
  const e = c.expected,
    raw = structuredClone(e.sourceKind === "db" ? dbPrototype : fnPrototype);
  if (e.sourceKind === "fn") raw.view = structuredClone(dbPrototype.view);
  const api = raw.api.contracts[0],
    use = raw.type.typeContracts[0],
    typeLink = use.responseLinks[0];
  Object.assign(api, { route: e.route, revision: e.revision, evidenceFile: e.apiEvidence });
  if (e.serviceResolved) api.service = e.service;
  else delete api.service;
  if (e.sourceKind === "db") {
    const change = raw.source.databaseContracts[0],
      link = api.databaseLinks[0];
    change.identity = {
      resolution: e.databaseResolved ? "resolved" : "unresolved",
      ...(e.databaseResolved ? { database: e.database } : {}),
      schema: "public",
      table: e.table,
      revision: e.sourceRevision,
    };
    change.evidenceFile = e.sourceEvidence;
    change.changes =
      e.sourceChangeKind === "add-column"
        ? [{ kind: "add-column", column: e.sourceColumn, nullability: "nullable", supplied: "compatible" }]
        : [{ kind: "drop-column", column: e.sourceColumn }];
    link.identity = { ...change.identity, revision: e.revision };
    link.dependencies[0].response = e.responseSource;
    link.dependencies[0].relation = e.sourceRelation;
    link.queryEvidenceFile = e.apiEvidence;
    link.mappingEvidenceFile = e.apiEvidence;
  } else {
    const change = raw.source.functionContracts[0],
      call = raw.api.functionContracts[0];
    change.identity = {
      resolution: "resolved",
      declaration: "core/compute.ts",
      symbol: e.sourceSymbol,
      revision: e.sourceRevision,
    };
    change.evidenceFile = e.sourceEvidence;
    change.changes = [{ kind: e.sourceChangeKind ?? "return-change" }];
    call.identity = {
      resolution: "resolved",
      declaration: "core/compute.ts",
      symbol: e.functionSymbol,
      revision: e.revision,
    };
    call.evidenceFile = e.apiEvidence;
    if (e.sourceLink) {
      const link = call.returnLinks[0];
      Object.assign(link, { route: e.route, service: e.service, revision: e.revision, evidenceFile: e.apiEvidence });
      link.mappings[0].response = e.responseSource;
      link.mappings[0].relation = e.sourceRelation;
    } else call.returnLinks = [];
  }
  use.identity = { resolution: "resolved", declaration: e.typeDeclaration, symbol: e.typeSymbol, revision: e.revision };
  use.properties = [e.property];
  use.evidenceFile = e.typeEvidence;
  Object.assign(typeLink, { route: e.route, service: e.service, revision: e.revision, evidenceFile: e.typeEvidence });
  typeLink.mappings[0].response = e.responseType;
  typeLink.mappings[0].property = e.property;
  typeLink.mappings[0].relation = e.typeRelation;
  if (e.requireIncomplete) {
    typeLink.complete = false;
    use.complete = false;
  }
  if (!e.apiType) {
    use.responseLinks = [];
    use.mode = "unknown";
    use.complete = false;
    use.properties = [];
  }
  if (e.viewSites.length) {
    const view = raw.view.componentContracts[0];
    view.identity = {
      resolution: "resolved",
      declaration: e.componentDeclaration,
      symbol: e.componentSymbol,
      revision: e.revision,
    };
    view.evidenceFile = e.componentEvidence;
    view.typeValueLinks[0].type = { ...use.identity };
    view.typeValueLinks[0].property = e.property;
    view.typeValueLinks[0].evidenceFile = e.componentEvidence;
    if (e.viewSites.length === 2)
      raw.view.componentContracts.push({ ...structuredClone(view), site: { line: 6, column: 1 } });
  } else raw.view.componentContracts = [];
  const result = evaluateHeldout(c, raw);
  assert.equal(result.valid, true, c.id);
  assert.equal(result.pipeline, e.outcome, c.id);
  assert.equal(result.strictCorrect, true, c.id);
  if (c.id === "f01") {
    const missing = structuredClone(raw);
    missing.api.contracts[0].databaseLinks = [];
    const bad = evaluateHeldout(c, missing);
    assert.equal(bad.strictCorrect, false);
    assert.equal(bad.chainScore.fn, 1);
    assert.equal(bad.relationships.sourceApi.falseNegative, 1);
  }
  if (c.id === "f03") {
    const wrongSite = structuredClone(raw);
    wrongSite.view.componentContracts[1].site.line = 7;
    const bad = evaluateHeldout(c, wrongSite);
    assert.equal(bad.strictCorrect, false);
    assert.equal(bad.relationships.typeReact.falsePositive, 1);
    assert.equal(bad.relationships.typeReact.falseNegative, 1);
  }
}
console.log("All 24 frozen evaluator controls passed.");
