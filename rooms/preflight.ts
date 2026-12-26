import { crossContractAdvisories } from "./cross-contracts.ts";
import { functionAdvisories } from "./function-contracts.ts";
import { componentAdvisories, uniqueComponentAdvisories } from "./component-contracts.ts";
import { databaseAdvisories } from "./database-contracts.ts";
import { typeAdvisories } from "./type-contracts.ts";
import { contractAdvisories } from "./contracts.ts";
import { workflow } from "./workflow.ts";
import { recall } from "./memory.ts";
import { schedule } from "./schedule.ts";
import { act, requireValue, view } from "./model.ts";
import { reservationFiles } from "./intent.ts";
import type { Board, Order, PrivateMember, Room, Fields } from "./types.ts";

function compare(orders: Order[], o: Order) {
  const contracts = contractAdvisories(orders, o);
  const types = typeAdvisories(orders, o);
  const databases = databaseAdvisories(orders, o);
  const functions = functionAdvisories(orders, o);
  return { contracts, types, databases, functions };
}

type Team = Pick<Board, "orders" | "members">;
function describe(team: Team, checks: ReturnType<typeof compare>) {
  const notes = new Set<string>();
  const categories = {
    API: checks.contracts,
    Type: checks.types,
    Database: checks.databases,
    Function: checks.functions,
  };
  for (const [kind, group] of Object.entries(categories)) {
    const issue = group.findings.find((f) => f.result === "advisory");
    if (!issue) continue;
    const other = team.orders.find((o) => o.id === issue.order);
    const who = team.members.find((m) => m.id === other?.owner)?.name ?? "the team";
    const detail = "method" in issue ? issue.method + " " + issue.route : issue.changes[0]?.kind.replaceAll("-", " ");
    notes.add(
      kind +
        " change (" +
        (detail ?? "review") +
        ") · Check " +
        issue.evidence.join(" ↔ ") +
        " with " +
        who +
        " before integrating.",
    );
  }
  return [...notes];
}

export function integrationNotes(team: Team, member: string, now = Date.now()) {
  const graph = schedule(team.orders, now);
  const automatic = team.orders
    .filter((o) => !o.done && o.owner === member)
    .flatMap((o) => graph.integration.get(o.id) ?? []);
  const owned = team.orders.filter(
    (o) =>
      !o.done &&
      o.owner === member &&
      o.intent &&
      (o.intent.contracts?.length ||
        o.intent.typeContracts?.length ||
        o.intent.functionContracts?.length ||
        o.intent.databaseContracts?.length),
  );
  const current = owned.sort((a, b) => Number(!!b.focus) - Number(!!a.focus)).slice(0, 3);
  return [...new Set([...automatic, ...current.flatMap((o) => describe(team, compare(team.orders, o)))])].slice(0, 4);
}

function alternatives(steps: ReturnType<typeof workflow>, member: string, name: string, skip?: string) {
  return steps
    .filter(
      ({ order, status }) =>
        order.id !== skip &&
        !order.preview &&
        ((status === "Ready" && (!order.assignee || order.assignee.toLowerCase() === name.toLowerCase())) ||
          (status === "Working now" && order.owner === member)),
    )
    .slice(0, 3)
    .map(({ order }) => ({ id: order.id, title: order.title }));
}

export function preflight(room: Board, member: string, id: unknown, now = Date.now()) {
  const steps = workflow(room, now),
    item = steps.find((i) => i.order.id === id && i.order.owner === member);
  if (!item) throw Error("Choose your own order.");
  const o = item.order;
  const graph = schedule(room.orders, now);
  const warnings = graph.warnings.get(o.id) ?? [];
  const available = alternatives(steps, member, room.members.find((m) => m.id === member)?.name ?? "", o.id);
  const checks = compare(room.orders, o);
  const { contracts, types, databases, functions } = checks;
  const components = componentAdvisories(room.orders, o);
  const crossContracts = crossContractAdvisories(room.orders, o);
  return {
    order: o.id,
    mayStart: item.status === "Working now",
    reason: item.reason,
    waitsFor: graph.pending(o),
    warnings,
    integrationNotes: [...(graph.integration.get(o.id) ?? []), ...describe(room, checks)],
    contractAdvisories: contracts.findings,
    contractAdvisoriesTruncated: contracts.truncated,
    typeAdvisories: types.findings,
    typeAdvisoriesTruncated: types.truncated,
    databaseAdvisories: databases.findings,
    databaseAdvisoriesTruncated: databases.truncated,
    functionAdvisories: functions.findings,
    functionAdvisoriesTruncated: functions.truncated,
    componentAdvisories: uniqueComponentAdvisories(components.findings, o, room.orders, types.findings),
    componentAdvisoriesTruncated: components.truncated,
    crossContractAdvisories: crossContracts.findings,
    crossContractAdvisoriesTruncated: crossContracts.truncated,
    crossContractApiEvidence: crossContracts.apiEvidence,
    crossContractDatabaseEvidence: crossContracts.databaseEvidence,
    crossContractFunctionEvidence: crossContracts.functionEvidence,
    alternatives: available,
    context: recall(room, [
      ...(o.intent?.topics ?? []),
      ...(o.intent?.needs ?? []),
      ...(o.intent?.files ?? []),
      o.title,
    ]),
    until: o.intent?.until,
  };
}

export function checkEdit(room: Room, member: PrivateMember, body: Fields, now: number) {
  const parsed = reservationFiles.min(1).safeParse(body.files);
  requireValue(parsed.success, "Provide relative files.");
  const files = parsed.data;
  const conflict = room.orders.find(
    (o) =>
      !o.done &&
      o.owner &&
      o.owner !== member.id &&
      files.some((f) => o.work?.files.includes(f) || (o.intent && o.intent.until > now && o.intent.files.includes(f))),
  );
  if (conflict) {
    const name = room.members.find((m) => m.id === conflict.owner)?.name ?? "the other editor";
    return {
      mayStart: false,
      alternatives: alternatives(
        workflow(view(room), now),
        member.id,
        member.name,
        room.orders.find((o) => o.owner === member.id && o.focus)?.id,
      ),
      reason: "Coordinate with " + name + " on " + conflict.title + " before editing shared files.",
    };
  }
  const owned = room.orders.filter((o) => !o.done && !o.preview && o.owner === member.id);
  let target = owned.length === 1 ? owned[0] : owned.find((o) => o.focus);
  if (!target) {
    if (owned.length || body.capture !== true)
      return { mayStart: true, warnings: ["Select your own order to reserve files."] };
    act(
      room,
      member,
      { action: "add", title: "Edit " + String(files[0]), acceptance: "Check the change before handing it off." },
      now,
    );
    target = room.orders.at(-1);
    requireValue(target, "Could not start work.");
    act(room, member, { action: "claim", id: target.id }, now);
  }
  act(room, member, { action: "reserve", id: target.id, files, imports: body.imports, observed: body.observed }, now);
  return preflight(view(room), member.id, target.id, now);
}
