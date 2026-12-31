import { preflight } from "./preflight.ts";
import { evidencePath } from "./contracts.ts";
import * as z from "zod/v4";
import { reviewCandidateId } from "./review-context.ts";
import { requireValue, view } from "./model.ts";
import type { Fields, PrivateMember, Room } from "./types.ts";

type Recommendation = ReturnType<typeof preflight>["resolutionRecommendations"][number];
type Vote = { member: string; decision: "approve" | "reject" };
export type ResolutionPlan = {
  id: string;
  version: number;
  creator: string;
  order: string;
  orders: string[];
  owners: string[];
  validRevision: number;
  withdrawn: boolean;
  source: Recommendation;
  references: { order: string; kind: string; reference: unknown }[];
  steps: {
    id: string;
    kind: string;
    after: string[];
    orders: string[];
    evidence: string[];
    files: string[];
    condition: string;
  }[];
  verification: string;
  rollback: string;
  votes: Vote[];
  history: { version: number; status: string }[];
};
const limit = 20;
const id = (body: Fields, field: string) => {
  const value = body[field];
  requireValue(typeof value === "string" && value.length > 0 && value.length <= 64, "Invalid resolution context.", 400);
  return value;
};
const fields = (body: Fields, allowed: string[]) => {
  requireValue(
    Object.keys(body).every((key) => allowed.includes(key)),
    "Submit only the presented context.",
  );
};
const revision = (value: number | undefined) => {
  requireValue(
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
    "Atomic room revision unavailable.",
    409,
  );
  return value;
};
const checkRevision = (body: Fields, current: number) => {
  requireValue(body.expectedRoomRevision === current, "Room changed; refresh the review.", 409);
};
function unresolved(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(unresolved);
  const entries = value as Record<string, unknown>;
  return entries.resolution === "unresolved" || Object.values(entries).some(unresolved);
}
function validSource(room: Room, source: Recommendation) {
  if (
    !source.participants.length ||
    source.participants.some(
      (p) =>
        !p.memberId ||
        !room.members.some((m) => m.id === p.memberId) ||
        !room.orders.some((o) => o.id === p.orderId && o.owner === p.memberId && !o.done),
    )
  )
    return false;
  return source.sources.every(
    (entry) =>
      !unresolved(entry.finding) &&
      !(entry.kind === "api" && "method" in entry.finding && !("service" in entry.finding && entry.finding.service)),
  );
}
function withoutAssessments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAssessments);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !["assessmentFor", "assessments", "compatibility"].includes(key))
      .map(([key, item]) => [key, withoutAssessments(item)]),
  );
}
function references(room: Room, source: Recommendation) {
  const found: { order: string; kind: string; reference: unknown }[] = [];
  for (const participant of source.participants) {
    const order = room.orders.find((item) => item.id === participant.orderId);
    if (!order?.intent) return;
    for (const kind of [
      "contracts",
      "typeContracts",
      "databaseContracts",
      "functionContracts",
      "componentContracts",
    ] as const) {
      const matches = (order.intent[kind] ?? []).filter((ref) => source.evidence.includes(ref.evidenceFile));
      if (matches.length > 1) return;
      if (matches[0] && unresolved(matches[0])) return;
      if (matches[0]) found.push({ order: order.id, kind, reference: withoutAssessments(matches[0]) });
    }
    if (!found.some((item) => item.order === order.id)) return;
  }
  return found;
}
function available(room: Room, member: PrivateMember, orderId: string, rev: number) {
  requireValue(
    room.orders.some((order) => order.id === orderId && order.owner === member.id && !order.done && !order.preview),
    "Choose your own open order.",
    403,
  );
  const result = preflight(view(room), member.id, orderId);
  const truncated = result.resolutionRecommendationsTruncated || result.resolutionRecommendationSourcesTruncated;
  if (truncated) return { revision: rev, truncated, candidates: [] };
  const candidates = result.resolutionRecommendations
    .filter((source) => validSource(room, source))
    .flatMap((source) => {
      const referencesForSource = references(room, source);
      if (!referencesForSource) return [];
      const orders = [...new Set(source.participants.map((p) => p.orderId))];
      const context = { room: room.id, order: orderId, revision: rev, source, references: referencesForSource };
      return [{ id: reviewCandidateId(member, context), orders, source, references: referencesForSource }];
    });
  const counts = new Map<string, number>();
  for (const c of candidates) counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
  return { revision: rev, truncated, candidates: candidates.filter((c) => counts.get(c.id) === 1) };
}
function status(plan: ResolutionPlan, rev: number) {
  if (plan.withdrawn) return "withdrawn";
  if (plan.validRevision !== rev) return "stale";
  if (plan.votes.some((vote) => vote.decision === "reject")) return "rejected-plan";
  if (plan.owners.every((owner) => plan.votes.some((vote) => vote.member === owner && vote.decision === "approve")))
    return "approved";
  return plan.votes.length ? "pending" : "proposed";
}
function reviewToken(room: Room, member: PrivateMember, plan: ResolutionPlan, rev: number) {
  return reviewCandidateId(member, { room: room.id, revision: rev, plan });
}
function selectPlan(room: Room, planId: string) {
  const plan = room.resolutionPlans?.find((entry) => entry.id === planId);
  requireValue(plan, "Resolution plan not found.", 404);
  return plan;
}
function canRetire(room: Room, member: PrivateMember, plan: ResolutionPlan) {
  return (
    plan.creator === member.id ||
    (!room.members.some((m) => m.id === plan.creator) && room.members[0]?.id === member.id)
  );
}
function candidate(room: Room, member: PrivateMember, orderId: string, candidateId: string, rev: number) {
  const result = available(room, member, orderId, rev);
  const found = result.candidates.filter((item) => item.id === candidateId);
  requireValue(found.length === 1 && found[0], "Resolution context is stale or ambiguous.", 409);
  return found[0];
}
function draft(
  member: PrivateMember,
  orderId: string,
  selected: ReturnType<typeof candidate>,
  rev: number,
  body: Fields,
): ResolutionPlan {
  const unique = (items: string[]) => new Set(items).size === items.length;
  const parsed = z
    .object({
      choices: z
        .array(z.enum(["coordinate-updates", "preserve-compatibility", "consider-adapter", "investigate"]))
        .min(1)
        .max(4)
        .refine(unique)
        .optional(),
      files: z.array(evidencePath).max(10).refine(unique).optional(),
      testFiles: z.array(evidencePath).max(5).refine(unique).optional(),
      rollback: z.enum(["unknown", "manual-review"]).optional(),
    })
    .safeParse(body);
  requireValue(parsed.success, "Invalid resolution plan details.", 400);
  const details = parsed.data;
  const options = details.choices
    ? details.choices.map((choice) => selected.source.options.find((option) => option.kind === choice))
    : selected.source.options;
  requireValue(
    options.every((option) => option !== undefined),
    "Resolution option is not supported by this finding.",
    400,
  );
  requireValue(
    (details.files ?? []).every((file) => selected.source.evidence.includes(file)),
    "Proposed files must be evidenced.",
    400,
  );
  const owners = [...new Set(selected.source.participants.flatMap((p) => (p.memberId ? [p.memberId] : [])))];
  const steps = options.map((option, index) => ({
    id: `s${index + 1}`,
    kind: option.kind,
    after: index ? [`s${index}`] : [],
    orders: selected.orders,
    evidence: selected.source.evidence,
    files: details.files ?? [],
    condition: option.precondition,
  }));
  return {
    id: selected.id.slice(0, 32),
    version: 1,
    creator: member.id,
    order: orderId,
    orders: selected.orders,
    owners,
    validRevision: rev + 1,
    withdrawn: false,
    source: selected.source,
    references: selected.references,
    steps,
    verification: details.testFiles?.length
      ? `Proposed test files: ${details.testFiles.join(", ")}. Verify relevance before running manually.`
      : "No specific tests are established; identify and run tests for the affected contracts.",
    rollback:
      details.rollback === "manual-review"
        ? "Review a rollback or compatibility path manually before making changes; feasibility is not established."
        : "No safe rollback is established; determine a rollback or compatibility path before making changes.",
    votes: [],
    history: [],
  };
}
function withinSize(room: Room) {
  requireValue(
    (room.resolutionPlans ?? []).every((plan) => Buffer.byteLength(JSON.stringify(plan), "utf8") <= 24000),
    "Resolution plan is too large.",
    409,
  );
  requireValue(Buffer.byteLength(JSON.stringify(room), "utf8") <= 950000, "Room is too large for another plan.", 409);
}
export function resolutionOperation(
  room: Room,
  member: PrivateMember,
  body: Fields,
  roomRevision: number | undefined,
  atomic: boolean,
  agent: boolean,
) {
  requireValue(atomic, "Atomic room revision unavailable.", 409);
  const rev = revision(roomRevision);
  const action = id(body, "action");
  if (action === "resolution-candidates") {
    fields(body, ["action", "id"]);
    return { data: available(room, member, id(body, "id"), rev), changed: false };
  }
  if (action === "resolution-list") {
    fields(body, ["action"]);
    return {
      data: {
        revision: rev,
        plans: (room.resolutionPlans ?? []).map((plan) => ({ ...plan, status: status(plan, rev) })),
      },
      changed: false,
    };
  }
  if (action === "resolution-review") {
    fields(body, ["action", "id"]);
    const plan = selectPlan(room, id(body, "id"));
    return {
      data: {
        revision: rev,
        version: plan.version,
        candidate: reviewToken(room, member, plan, rev),
        canRetire: canRetire(room, member, plan) && !agent,
        plan: { ...plan, status: status(plan, rev) },
      },
      changed: false,
    };
  }
  if (action === "resolution-propose") {
    fields(body, ["action", "id", "candidate", "expectedRoomRevision", "choices", "files", "testFiles", "rollback"]);
    checkRevision(body, rev);
    requireValue((room.resolutionPlans?.length ?? 0) < limit, "Resolution plan capacity reached.", 409);
    const orderId = id(body, "id"),
      selected = candidate(room, member, orderId, id(body, "candidate"), rev);
    requireValue(
      !(room.resolutionPlans ?? []).some(
        (entry) =>
          !entry.withdrawn &&
          entry.validRevision === rev &&
          JSON.stringify(entry.source) === JSON.stringify(selected.source),
      ),
      "An active plan already covers this finding.",
      409,
    );
    const plan = draft(member, orderId, selected, rev, body);
    requireValue(
      !(room.resolutionPlans ?? []).some((entry) => entry.id === plan.id),
      "Resolution plan already exists.",
      409,
    );
    (room.resolutionPlans ??= []).push(plan);
    withinSize(room);
    return { data: { id: plan.id, version: plan.version }, changed: true };
  }
  if (action === "resolution-revise") {
    fields(body, [
      "action",
      "id",
      "orderId",
      "version",
      "candidate",
      "expectedRoomRevision",
      "choices",
      "files",
      "testFiles",
      "rollback",
    ]);
    checkRevision(body, rev);
    const plan = selectPlan(room, id(body, "id"));
    requireValue(plan.creator === member.id, "Only the proposer can revise this plan.", 403);
    requireValue(!plan.withdrawn && body.version === plan.version, "Resolution plan changed.", 409);
    const orderId = id(body, "orderId");
    requireValue(orderId === plan.order, "Resolution scope changed.", 409);
    const selected = candidate(room, member, orderId, id(body, "candidate"), rev);
    requireValue(
      JSON.stringify([...selected.orders].sort()) === JSON.stringify([...plan.orders].sort()),
      "Resolution scope changed.",
      409,
    );
    const next = draft(member, orderId, selected, rev, body);
    plan.history = [...plan.history, { version: plan.version, status: status(plan, rev) }].slice(-5);
    Object.assign(plan, { ...next, id: plan.id, version: plan.version + 1, history: plan.history });
    withinSize(room);
    return { data: { id: plan.id, version: plan.version }, changed: true };
  }
  if (action === "resolution-forget") {
    fields(body, ["action", "id", "version", "candidate", "expectedRoomRevision", "confirm"]);
    checkRevision(body, rev);
    const plan = selectPlan(room, id(body, "id"));
    requireValue(
      !agent && canRetire(room, member, plan),
      "Only the proposer or manager of an orphaned plan may forget it.",
      403,
    );
    requireValue(
      plan.withdrawn && body.confirm === "forget",
      "Only a withdrawn plan may be forgotten after confirmation.",
      409,
    );
    requireValue(
      body.version === plan.version && body.candidate === reviewToken(room, member, plan, rev),
      "Resolution review is stale.",
      409,
    );
    room.resolutionPlans = (room.resolutionPlans ?? []).filter((entry) => entry.id !== plan.id);
    return { data: { ok: true }, changed: true };
  }
  if (action === "resolution-decide" || action === "resolution-withdraw") {
    fields(
      body,
      action === "resolution-decide"
        ? ["action", "id", "version", "candidate", "expectedRoomRevision", "decision"]
        : ["action", "id", "version", "candidate", "expectedRoomRevision"],
    );
    checkRevision(body, rev);
    const plan = selectPlan(room, id(body, "id"));
    if (action === "resolution-decide")
      requireValue(!agent && plan.owners.includes(member.id), "Only an affected member may decide.", 403);
    else
      requireValue(
        !agent && canRetire(room, member, plan),
        "Only the proposer or manager of an orphaned plan may withdraw.",
        403,
      );
    requireValue(
      !plan.withdrawn && body.version === plan.version && body.candidate === reviewToken(room, member, plan, rev),
      "Resolution review is stale.",
      409,
    );
    if (action === "resolution-withdraw") {
      plan.withdrawn = true;
      plan.validRevision = rev + 1;
      return { data: { ok: true }, changed: true };
    }
    requireValue(plan.validRevision === rev, "Resolution plan is stale.", 409);
    requireValue(body.decision === "approve" || body.decision === "reject", "Invalid decision.");
    requireValue(
      body.decision !== "approve" || !plan.votes.some((vote) => vote.decision === "reject"),
      "A rejected plan must be revised before approval.",
      409,
    );
    const current = room.orders.find((order) => order.id === plan.order);
    requireValue(
      current && current.owner === plan.creator && !current.done && validSource(room, plan.source),
      "Resolution context is stale.",
      409,
    );
    const check = preflight(view(room), plan.creator, plan.order);
    requireValue(
      !check.resolutionRecommendationsTruncated &&
        !check.resolutionRecommendationSourcesTruncated &&
        check.resolutionRecommendations.some((item) => JSON.stringify(item) === JSON.stringify(plan.source)),
      "Resolution context is stale.",
      409,
    );
    const old = plan.votes.find((vote) => vote.member === member.id);
    if (old?.decision === body.decision) return { data: { ok: true }, changed: false };
    plan.votes = [
      ...plan.votes.filter((vote) => vote.member !== member.id),
      { member: member.id, decision: body.decision },
    ];
    plan.validRevision = rev + 1;
    withinSize(room);
    return { data: { ok: true }, changed: true };
  }
  throw Error("Unknown resolution operation.");
}
