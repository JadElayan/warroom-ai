import { crossContractAdvisories } from "./cross-contracts.ts";
import { functionAdvisories } from "./function-contracts.ts";
import { componentAdvisories, uniqueComponentAdvisories } from "./component-contracts.ts";
import { databaseAdvisories } from "./database-contracts.ts";
import { typeAdvisories } from "./type-contracts.ts";
import { contractAdvisories } from "./contracts.ts";
import { workflow } from "./workflow.ts";
import { recall } from "./memory.ts";
import { schedule, type Note } from "./schedule.ts";
import { holdsFile } from "./work.ts";
import { act, requireValue, view } from "./model.ts";
import { reservationFiles } from "./intent.ts";
import type { Board, Order, PrivateMember, Room, Fields } from "./types.ts";

function compare(orders: Order[], o: Order) {
  const contracts = contractAdvisories(orders, o);
  const types = typeAdvisories(orders, o);
  const databases = databaseAdvisories(orders, o);
  const functions = functionAdvisories(orders, o);
  const components = componentAdvisories(orders, o);
  return {
    contracts,
    types,
    databases,
    functions,
    components: {
      findings: uniqueComponentAdvisories(components.findings, o, orders, types.findings),
      truncated: components.truncated,
    },
  };
}

type Team = Pick<Board, "orders" | "members">;
function describe(team: Team, checks: ReturnType<typeof compare>) {
  const notes = new Set<string>();
  const categories = {
    API: checks.contracts,
    Type: checks.types,
    Database: checks.databases,
    Function: checks.functions,
    React: checks.components,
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

const personal = (team: Team, notes: Note[]) =>
  notes.map((n) => {
    const name = team.members.find((m) => m.id === n.owner)?.name;
    return n.text + (name ? " Talk to " + name + "." : "");
  });
/** Mismatches in this member's open work that a person should settle with a teammate now. */
export function clashes(team: Team, member: string, now = Date.now()) {
  const graph = schedule(team.orders, now);
  return [
    ...new Set(
      team.orders
        .filter((o) => !o.done && o.owner === member)
        .flatMap((o) => personal(team, graph.integration.get(o.id)?.filter((n) => n.clash) ?? [])),
    ),
  ];
}

export function integrationNotes(team: Team, member: string, now = Date.now()) {
  const graph = schedule(team.orders, now);
  const automatic = team.orders
    .filter((o) => !o.done && o.owner === member)
    .flatMap((o) => personal(team, graph.integration.get(o.id) ?? []));
  const owned = team.orders.filter(
    (o) =>
      !o.done &&
      o.owner === member &&
      o.intent &&
      (o.intent.contracts?.length ||
        o.intent.typeContracts?.length ||
        o.intent.functionContracts?.length ||
        o.intent.databaseContracts?.length ||
        o.intent.componentContracts?.length),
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
  const { components } = checks;
  const crossContracts = crossContractAdvisories(room.orders, o);
  return {
    order: o.id,
    mayStart: item.status === "Working now",
    reason: item.reason,
    waitsFor: graph.pending(o),
    warnings,
    integrationNotes: [...personal(room, graph.integration.get(o.id) ?? []), ...describe(room, checks)],
    contractAdvisories: contracts.findings,
    contractAdvisoriesTruncated: contracts.truncated,
    typeAdvisories: types.findings,
    typeAdvisoriesTruncated: types.truncated,
    databaseAdvisories: databases.findings,
    databaseAdvisoriesTruncated: databases.truncated,
    functionAdvisories: functions.findings,
    functionAdvisoriesTruncated: functions.truncated,
    componentAdvisories: components.findings,
    componentAdvisoriesTruncated: components.truncated,
    crossContractAdvisories: crossContracts.findings,
    multiHopAdvisories: crossContracts.propagationFindings,
    crossContractAdvisoriesTruncated: crossContracts.truncated,
    crossContractApiEvidence: crossContracts.apiEvidence,
    crossContractDatabaseEvidence: crossContracts.databaseEvidence,
    crossContractFunctionEvidence: crossContracts.functionEvidence,
    crossContractPropagationEvidence: crossContracts.propagationEvidence,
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

// A free file can still hold changes this checkout has not seen.
export function staleFiles(room: Room, member: string, files: string[]) {
  const mine = room.orders.filter((o) => o.owner === member);
  return files.flatMap((file) => {
    const notes = room.orders.flatMap((o) => {
      if (!o.owner || o.owner === member || !o.work?.files.includes(file)) return [];
      const saved = o.work.committed?.[file];
      const seen = Math.max(0, ...mine.map((m) => m.work?.firstEdits[file] ?? 0));
      if (seen > (saved?.seq ?? o.work.firstEdits[file] ?? 0)) return [];
      const name = room.members.find((m) => m.id === o.owner)?.name ?? "A teammate";
      return [
        saved
          ? name + " committed " + file + " in " + saved.commit.slice(0, 7) + ". Pull before editing it."
          : name + " changed " + file + " and has not reported a commit. Check with them before editing it.",
      ];
    });
    return notes.slice(-1);
  });
}

export function checkEdit(room: Room, member: PrivateMember, body: Fields, now: number) {
  const parsed = reservationFiles.min(1).safeParse(body.files);
  requireValue(parsed.success, "Provide relative files.");
  const files = parsed.data;
  const conflict = room.orders.find(
    (o) => !o.done && o.owner && o.owner !== member.id && files.some((f) => holdsFile(o, f, now)),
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
  const stale = staleFiles(room, member.id, files);
  const owned = room.orders.filter((o) => !o.done && !o.preview && o.owner === member.id);
  let target = owned.length === 1 ? owned[0] : owned.find((o) => o.focus);
  if (!target) {
    if (owned.length || body.capture !== true)
      return { mayStart: true, warnings: ["Select your own order to reserve files."], stale };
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
  return { ...preflight(view(room), member.id, target.id, now), stale };
}
