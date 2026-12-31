import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import { act } from "../rooms/model.ts";
import { preflight } from "../rooms/preflight.ts";
import type { Order, Room } from "../rooms/types.ts";
import { git, repo, tmp } from "../test/helpers.ts";
import * as tools from "../src/tools.ts";
import { scoreOptions } from "./recommendation-score.ts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url));
const packetBytes = read("./recommendation-fresh-packet.json.txt"),
  labelsBytes = read("./recommendation-fresh-labels.json.txt"),
  auditBytes = read("./recommendation-fresh-review-audit.jsonl");
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const freeze = z
  .object({ packetSha256: z.string(), reviewAuditSha256: z.string(), labelsSha256: z.string(), caseCount: z.number() })
  .parse(JSON.parse(read("./recommendation-fresh-freeze.json").toString()) as unknown);
assert.equal(hash(packetBytes), freeze.packetSha256);
assert.equal(hash(labelsBytes), freeze.labelsSha256);
assert.equal(hash(auditBytes), freeze.reviewAuditSha256);
const orderSchema = z.object({
  id: z.string(),
  owner: z.string().nullable(),
  title: z.string(),
  acceptance: z.string(),
  after: z.string(),
  done: z.boolean(),
  artifact: z.string(),
  intent: z.record(z.string(), z.unknown()).optional(),
});
const packet = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        category: z.enum(["api", "type", "database", "function", "component", "multi-hop", "semantic"]),
        current: z.string(),
        target: z.string().optional(),
        orders: z.array(orderSchema).optional(),
      }),
    ),
  })
  .parse(JSON.parse(packetBytes.toString()) as unknown);
const labels = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        required: z.array(z.string()),
        optional: z.array(z.string()),
        certainty: z.enum(["potential", "uncertain", "nonmatch", "missing", "recorded"]),
        evidence: z.array(z.string()),
        participants: z.array(z.string()),
      }),
    ),
  })
  .parse(JSON.parse(labelsBytes.toString()) as unknown);
assert.equal(packet.cases.length, freeze.caseCount);
assert.equal(labels.cases.length, freeze.caseCount);
const member = (id: string) => ({ id, name: id, synced: null, credential: id, agentKey: null });
type Observation = {
  actions: string[];
  evidence: string[];
  participants: string[];
  confidence: string[];
  missing: boolean;
  mutated: boolean;
  conditional: boolean;
};
async function execute(item: (typeof packet.cases)[number]): Promise<Observation> {
  if (item.category === "semantic") {
    const dir = tmp("fresh-rec-semantic");
    git(dir, "init", "-b", "main");
    repo(dir, "Ana");
    const noConflict = () =>
      Promise.resolve({ reason: "none", conflict: false, confidence: 0, conflicting_decision_id: null });
    await tools.decide(dir, "Use a blue button", "ui", "decide", noConflict);
    git(dir, "config", "user.name", "Ben");
    await tools.decide(dir, "Use a green button", "ui", "decide", (_s, u) =>
      Promise.resolve(
        JSON.stringify({
          reason: "Same button has competing colors.",
          conflict: true,
          confidence: 0.9,
          conflicting_decision_id: u.match(/<decision id="([^"]+)"/)?.[1],
        }),
      ),
    );
    const text = await tools.conflicts(dir, noConflict);
    return {
      actions: text.includes("Recommendation: Compare") ? ["compare"] : [],
      evidence: ["Use a blue button", "Use a green button"].filter((x) => text.includes(x)),
      participants: ["Ana", "Ben"].filter((x) => text.includes(x)),
      confidence: ["recorded"],
      missing: false,
      mutated: false,
      conditional: true,
    };
  }
  if (!item.orders) throw Error("Missing orders");
  const ids = [...new Set(item.orders.flatMap((o) => (o.owner ? [o.owner] : [])))];
  const room: Room = {
    id: "evaluation",
    name: "evaluation",
    goal: "",
    deadline: "",
    repo: "",
    invite: "",
    events: [],
    members: ids.map(member),
    orders: item.orders.map(({ intent: _intent, ...order }): Order => order),
  };
  for (const order of item.orders) {
    if (!order.intent || !order.owner) continue;
    const m = room.members.find((x) => x.id === order.owner);
    if (!m) throw Error("Missing member");
    act(room, m, { action: "intent", id: order.id, ...order.intent }, 1);
  }
  const before = structuredClone(room);
  const result = preflight(room, item.current, item.current, 2);
  const mutated = JSON.stringify(room) !== JSON.stringify(before);
  const recs = result.resolutionRecommendations.filter((entry) =>
    entry.sources.some(
      (source) =>
        source.kind === item.category &&
        (item.category !== "multi-hop" ||
          ("destination" in source.finding && source.finding.destination === item.target)),
    ),
  );
  return {
    actions: recs.flatMap((entry) => entry.options.map((option) => option.kind)),
    evidence: [...new Set(recs.flatMap((entry) => entry.evidence))],
    participants: [...new Set(recs.flatMap((entry) => entry.participants.map((p) => p.orderId)))],
    confidence: recs.map((entry) => entry.confidence),
    missing: result.crossContractPropagationEvidence.missing > 0,
    mutated,
    conditional: recs.every((entry) =>
      entry.options.every(
        (option) =>
          option.precondition.length > 0 &&
          option.verification.length > 0 &&
          ((option.kind !== "consider-adapter" && option.kind !== "preserve-compatibility") ||
            option.precondition.startsWith("Only if ")),
      ),
    ),
  };
}
const counts = {
  cases: 0,
  optionTP: 0,
  optionFP: 0,
  optionFN: 0,
  duplicates: 0,
  equivalentVariants: 0,
  requiredTotal: 0,
  applicableCorrect: 0,
  evidenceCorrect: 0,
  evidenceTotal: 0,
  participantCorrect: 0,
  participantTotal: 0,
  uncertaintyCorrect: 0,
  errors: 0,
  strict: 0,
  mutations: 0,
};
const rows: unknown[] = [];
for (const item of packet.cases) {
  const gold = labels.cases.find((x) => x.id === item.id);
  if (!gold) throw Error(`Missing label ${item.id}`);
  counts.requiredTotal += gold.required.length;
  if (gold.required.length) {
    counts.evidenceTotal++;
    counts.participantTotal++;
  }
  try {
    const result = await execute(item);
    counts.cases++;
    const scored = scoreOptions(result.actions, gold.required, gold.optional);
    counts.optionTP += scored.tp;
    counts.optionFP += scored.fp;
    counts.optionFN += scored.fn;
    counts.duplicates += scored.duplicates;
    counts.equivalentVariants += scored.equivalentVariants;
    const applicability =
      gold.required.length > 0 === result.actions.length > 0 && scored.fp === 0 && result.conditional;
    counts.applicableCorrect += Number(applicability);
    const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
    const evidence = gold.required.length ? same(result.evidence, gold.evidence) : result.actions.length === 0;
    const participants = gold.required.length
      ? same(result.participants, gold.participants)
      : result.actions.length === 0;
    if (gold.required.length) {
      counts.evidenceCorrect += Number(evidence);
      counts.participantCorrect += Number(participants);
    }
    const certainty =
      gold.certainty === "uncertain"
        ? result.confidence.length > 0 && result.confidence.every((v) => v === "insufficient-evidence")
        : gold.certainty === "potential"
          ? result.confidence.length > 0 && result.confidence.every((v) => v === "potential-dependency")
          : gold.certainty === "missing"
            ? result.actions.length === 0 && result.missing
            : gold.certainty === "nonmatch"
              ? result.actions.length === 0
              : result.confidence.includes("recorded");
    counts.uncertaintyCorrect += Number(certainty);
    counts.mutations += Number(result.mutated);
    const options = scored.fp === 0 && scored.fn === 0 && result.conditional;
    const strict = options && evidence && participants && certainty && !result.mutated;
    counts.strict += Number(strict);
    rows.push({
      id: item.id,
      expected: gold,
      actual: result,
      optionScore: scored,
      correct: { options, applicability, evidence, participants, certainty, strict },
    });
  } catch (error) {
    counts.cases++;
    counts.errors++;
    counts.optionFN += gold.required.length;
    rows.push({ id: item.id, error: error instanceof Error ? error.message : "execution error" });
  }
}
process.stdout.write(
  JSON.stringify(
    {
      freeze,
      counts,
      precision: counts.optionTP / (counts.optionTP + counts.optionFP),
      recall: (counts.requiredTotal - counts.optionFN) / counts.requiredTotal,
      rows,
    },
    null,
    2,
  ) + "\n",
);
