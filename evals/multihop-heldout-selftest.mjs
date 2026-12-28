import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { evaluateHeldout } from "./multihop-heldout-evaluate.mjs";
const cases = JSON.parse(
  gunzipSync(readFileSync(new URL("./multihop-heldout-frozen.json.gz", import.meta.url))).toString(),
).cases;
const entries = gunzipSync(readFileSync(new URL("./multihop-pilot-first-audit.jsonl.gz", import.meta.url)))
  .toString()
  .trim()
  .split("\n")
  .map(JSON.parse);
const prototype = entries.find((x) => x.id === "m01" && x.stage === "result").raw;
for (const id of ["h01", "h03", "h04", "h05", "h06", "h07", "h08"]) {
  const c = cases.find((x) => x.id === id),
    e = c.expected,
    raw = structuredClone(prototype);
  const db = raw.source.databaseContracts[0],
    api = raw.api.contracts[0],
    dbLink = api.databaseLinks[0],
    use = raw.type.typeContracts[0],
    typeLink = use.responseLinks[0],
    view = raw.view.componentContracts[0],
    value = view.typeValueLinks[0];
  db.identity = {
    resolution: e.databaseResolved ? "resolved" : "unresolved",
    ...(e.databaseResolved ? { database: e.database } : {}),
    schema: "public",
    table: e.table,
    revision: e.sourceRevision,
  };
  db.changes = [{ kind: "drop-column", column: e.sourceColumn }];
  db.evidenceFile = e.sourceEvidence;
  Object.assign(api, { route: e.route, service: e.service, revision: e.revision, evidenceFile: e.apiEvidence });
  dbLink.identity = {
    resolution: e.databaseResolved ? "resolved" : "unresolved",
    ...(e.databaseResolved ? { database: e.database } : {}),
    schema: "public",
    table: e.table,
    revision: e.revision,
  };
  dbLink.dependencies[0].response = e.responseSource;
  dbLink.queryEvidenceFile = e.apiEvidence;
  dbLink.mappingEvidenceFile = e.apiEvidence;
  use.identity = { resolution: "resolved", declaration: e.typeDeclaration, symbol: e.typeSymbol, revision: e.revision };
  use.properties = [e.property];
  use.evidenceFile = e.typeEvidence;
  Object.assign(typeLink, { route: e.route, service: e.service, revision: e.revision, evidenceFile: e.typeEvidence });
  typeLink.mappings[0].response = e.responseType;
  typeLink.mappings[0].property = e.property;
  if (!e.apiType) {
    use.responseLinks = [];
    use.mode = "unknown";
    use.complete = false;
    use.properties = [];
  }
  view.identity = {
    resolution: "resolved",
    declaration: e.componentDeclaration,
    symbol: e.componentSymbol,
    revision: e.revision,
  };
  view.evidenceFile = e.componentEvidence;
  value.type = { ...use.identity };
  value.property = e.property;
  value.evidenceFile = e.componentEvidence;
  if (e.viewSites.length === 2)
    raw.view.componentContracts.push({ ...structuredClone(view), site: { line: 6, column: 1 } });
  const result = evaluateHeldout(c, raw);
  assert.equal(result.valid, true, id);
  assert.equal(result.pipeline, e.outcome, id);
  assert.equal(result.strictCorrect, true, id);
  if (id === "h01") {
    const missing = structuredClone(raw);
    missing.api.contracts[0].databaseLinks = [];
    const missingResult = evaluateHeldout(c, missing);
    assert.equal(missingResult.strictCorrect, false);
    assert.equal(missingResult.chainScore.fn, 1);
    assert.equal(missingResult.relationships.sourceApi.falseNegative, 1);
    const unsupported = structuredClone(raw);
    unsupported.api.contracts[0].impact = "breaking";
    assert.equal(evaluateHeldout(c, unsupported).incorrectDefinite, 1);
  }
  if (id === "h03") {
    const wrongSite = structuredClone(raw);
    wrongSite.view.componentContracts[1].site.line = 7;
    const siteResult = evaluateHeldout(c, wrongSite);
    assert.equal(siteResult.strictCorrect, false);
    assert.equal(siteResult.relationships.typeReact.falsePositive, 1);
    assert.equal(siteResult.relationships.typeReact.falseNegative, 1);
  }
}
console.log("Seven evaluator controls passed.");
