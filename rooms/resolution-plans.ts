import { preflight } from "./preflight.ts";
import { createHash } from "node:crypto";
import { scrub } from "../src/privacy.ts";
import { evidencePath } from "./contracts.ts";
import { resolutionSequence } from "./resolution-sequence.ts";
import * as z from "zod/v4";
import { reviewCandidateId } from "./review-context.ts";
import { requireValue, view } from "./model.ts";
import type { Fields, PrivateMember, Room } from "./types.ts";

type Recommendation = ReturnType<typeof preflight>["resolutionRecommendations"][number];
type Vote = { member: string; decision: "approve" | "reject" };
type DryRun = {
  planVersion: number;
  status: "active" | "failed" | "completed" | "cancelled";
  attempts: number;
  sequenceSnapshot?: { id: string; kind: string; after: string[] }[];
  steps?: { id: string; status: "pending" | "active" | "failed" | "completed"; attempts: number }[];
  history: { action: string; member: string; requestId: string; fingerprint: string; step?: string }[];
};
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
  simulationSteps?: { id: string; kind: string; after: string[] }[];
  verification: string;
  rollback: string;
  votes: Vote[];
  history: { version: number; status: string }[];
  dryRuns?: DryRun[];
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
function canCancelSimulation(room: Room, member: PrivateMember, plan: ResolutionPlan) {
  return (
    plan.owners.includes(member.id) ||
    (room.members[0]?.id === member.id && !room.members.some((item) => plan.owners.includes(item.id)))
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
      sequence: resolutionSequence.optional(),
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
    !details.sequence || options.length === 1,
    "Select exactly one recommendation for an explicit sequence.",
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
    ...(details.sequence
      ? {
          simulationSteps: details.sequence.map((kind, index) => ({
            id: `s${index + 1}`,
            kind,
            after: index ? [`s${index}`] : [],
          })),
        }
      : {}),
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
function simulation(room: Room, member: PrivateMember, body: Fields, rev: number, agent: boolean) {
  const action = id(body, "action");
  fields(body, ["action", "id", "version", "candidate", "expectedRoomRevision", "requestId", "step"]);
  requireValue(
    [
      "resolution-sim-start",
      "resolution-sim-complete",
      "resolution-sim-fail",
      "resolution-sim-retry",
      "resolution-sim-cancel",
    ].includes(action),
    "Unknown simulation operation.",
    400,
  );
  const plan = selectPlan(room, id(body, "id"));
  requireValue(
    !agent &&
      (plan.owners.includes(member.id) ||
        (action === "resolution-sim-cancel" && canCancelSimulation(room, member, plan))),
    "Only an affected member may update a simulation.",
    403,
  );
  const requestId = id(body, "requestId");
  requireValue(
    /^[A-Za-z0-9_-]{1,40}$/.test(requestId) && scrub(requestId) === requestId,
    "Invalid simulation request ID.",
    400,
  );
  const simulationSteps =
    plan.simulationSteps ?? (plan.steps.length === 1 ? [{ id: "s1", kind: "recommendation", after: [] }] : []);
  requireValue(
    action === "resolution-sim-start" || action === "resolution-sim-cancel"
      ? body.step === undefined
      : typeof body.step === "string" && simulationSteps.some((step) => step.id === body.step),
    "Invalid simulation step.",
    400,
  );
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        action,
        body.id,
        body.version,
        body.candidate,
        body.expectedRoomRevision,
        requestId,
        body.step ?? null,
      ]),
    )
    .digest("hex");
  const old = (plan.dryRuns ?? []).flatMap((entry) => entry.history).find((entry) => entry.requestId === requestId);
  if (old) {
    requireValue(
      old.member === member.id && old.fingerprint === fingerprint,
      "Simulation request ID was already used.",
      409,
    );
    return { data: { ok: true, replayed: true }, changed: false };
  }
  checkRevision(body, rev);
  requireValue(
    body.version === plan.version && body.candidate === reviewToken(room, member, plan, rev),
    "Simulation review is stale.",
    409,
  );
  const runs = (plan.dryRuns ??= []);
  let run = runs.find((entry) => entry.planVersion === plan.version);
  const isCancel = action === "resolution-sim-cancel";
  const validSequence =
    plan.steps.length === 1 &&
    plan.steps[0]?.id === "s1" &&
    plan.steps[0].after.length === 0 &&
    simulationSteps.length >= 1 &&
    simulationSteps.length <= 4 &&
    (!plan.simulationSteps || resolutionSequence.safeParse(simulationSteps.map((step) => step.kind)).success) &&
    simulationSteps.every(
      (step, index) =>
        step.id === `s${index + 1}` && JSON.stringify(step.after) === JSON.stringify(index ? [`s${index}`] : []),
    );
  if (!isCancel) requireValue(validSequence, "Select one unambiguous recommendation before simulation.", 409);
  const sameSequence =
    !run ||
    (run.sequenceSnapshot
      ? JSON.stringify(run.sequenceSnapshot) === JSON.stringify(simulationSteps)
      : !plan.simulationSteps);
  if (!isCancel) requireValue(sameSequence, "Simulation sequence changed; obtain fresh approvals.", 409);
  const current = plan.validRevision === rev && !plan.withdrawn;
  const approved = current && status(plan, rev) === "approved";
  if (!isCancel || approved) {
    requireValue(approved, "An approved current plan is required.", 409);
    const owner = room.orders.find((order) => order.id === plan.order);
    requireValue(
      owner && owner.owner === plan.creator && !owner.done && validSource(room, plan.source),
      "Simulation context is stale.",
      409,
    );
    const check = preflight(view(room), plan.creator, plan.order);
    requireValue(
      !check.resolutionRecommendationsTruncated &&
        !check.resolutionRecommendationSourcesTruncated &&
        check.resolutionRecommendations.some((source) => JSON.stringify(source) === JSON.stringify(plan.source)) &&
        JSON.stringify(references(room, plan.source)) === JSON.stringify(plan.references),
      "Simulation evidence is stale or ambiguous.",
      409,
    );
  }
  if (action === "resolution-sim-start") {
    requireValue(!run && runs.length < 5, "A simulation already exists or history is full.", 409);
    requireValue(
      !(room.resolutionPlans ?? []).some((other) =>
        other.dryRuns?.some((entry) => entry.status === "active" || entry.status === "failed"),
      ),
      "Another simulation is active.",
      409,
    );
    requireValue(Buffer.byteLength(JSON.stringify(room), "utf8") <= 940000, "Room lacks simulation capacity.", 409);
    run = {
      planVersion: plan.version,
      status: "active",
      attempts: 1,
      sequenceSnapshot: structuredClone(simulationSteps),
      steps: simulationSteps.map((step, index) => ({
        id: step.id,
        status: index ? "pending" : "active",
        attempts: index ? 0 : 1,
      })),
      history: [],
    };
    runs.push(run);
  } else {
    requireValue(run, "Simulation not found.", 409);
    requireValue(run.history.length < 32, "Simulation history is full.", 409);
    if (!run.steps && simulationSteps.length === 1) {
      run.steps = [{ id: "s1", status: run.status === "cancelled" ? "failed" : run.status, attempts: run.attempts }];
    }
    if (!isCancel) {
      requireValue(
        run.steps &&
          run.steps.length === simulationSteps.length &&
          run.steps.every((step, index) => step.id === simulationSteps[index]?.id),
        "Simulation steps are invalid.",
        409,
      );
      const frontier = run.steps.findIndex((item) => item.status !== "completed");
      const runStatus = run.status;
      requireValue(
        frontier >= 0 &&
          run.steps.every((item, index) =>
            index < frontier
              ? item.status === "completed"
              : index === frontier
                ? item.status === runStatus
                : item.status === "pending",
          ),
        "Simulation step order is invalid.",
        409,
      );
    }
    const step = run.steps?.find((item) => item.id === body.step);
    if (action === "resolution-sim-complete" || action === "resolution-sim-fail") {
      requireValue(run.status === "active" && step?.status === "active", "Simulation step is not active.", 409);
      if (action === "resolution-sim-fail") {
        step.status = "failed";
        run.status = "failed";
      } else {
        step.status = "completed";
        const next = run.steps?.find((item) => item.status === "pending");
        if (next) {
          next.status = "active";
          next.attempts = 1;
          run.attempts = 1;
        } else run.status = "completed";
      }
    } else if (action === "resolution-sim-retry") {
      requireValue(
        run.status === "failed" && step?.status === "failed" && step.attempts < 3,
        "Simulation cannot be retried.",
        409,
      );
      run.status = "active";
      step.status = "active";
      step.attempts++;
      run.attempts = step.attempts;
    } else {
      requireValue(run.status === "active" || run.status === "failed", "Simulation is already finished.", 409);
      run.status = "cancelled";
    }
  }
  run.history.push({
    action,
    member: member.id,
    requestId,
    fingerprint,
    ...(typeof body.step === "string" ? { step: body.step } : {}),
  });
  if (approved && validSequence && sameSequence) plan.validRevision = rev + 1;
  if (!isCancel) withinSize(room);
  return { data: { ok: true, simulated: true }, changed: true };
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
  if (action.startsWith("resolution-sim-")) return simulation(room, member, body, rev, agent);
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
        canCancelSimulation: canCancelSimulation(room, member, plan) && !agent,
        plan: { ...plan, status: status(plan, rev) },
      },
      changed: false,
    };
  }
  if (action === "resolution-propose") {
    fields(body, [
      "action",
      "id",
      "candidate",
      "expectedRoomRevision",
      "choices",
      "files",
      "testFiles",
      "rollback",
      "sequence",
    ]);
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
      "sequence",
    ]);
    checkRevision(body, rev);
    const plan = selectPlan(room, id(body, "id"));
    requireValue(
      !plan.dryRuns?.some((run) => run.status === "active" || run.status === "failed"),
      "Cancel the simulation before revising.",
      409,
    );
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
    delete plan.simulationSteps;
    Object.assign(plan, { ...next, id: plan.id, version: plan.version + 1, history: plan.history });
    withinSize(room);
    return { data: { id: plan.id, version: plan.version }, changed: true };
  }
  if (action === "resolution-forget") {
    fields(body, ["action", "id", "version", "candidate", "expectedRoomRevision", "confirm"]);
    checkRevision(body, rev);
    const plan = selectPlan(room, id(body, "id"));
    requireValue(
      !plan.dryRuns?.some((run) => run.status === "active" || run.status === "failed"),
      "Cancel the simulation before deleting the plan.",
      409,
    );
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
    if (action === "resolution-withdraw")
      requireValue(
        !plan.dryRuns?.some((run) => run.status === "active" || run.status === "failed"),
        "Cancel the simulation before withdrawing.",
        409,
      );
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
