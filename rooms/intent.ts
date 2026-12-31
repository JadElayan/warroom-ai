import * as z from "zod/v4";
import { contractReferences } from "./contracts.ts";
import { functionReferences } from "./function-contracts.ts";
import { componentReferences } from "./component-contracts.ts";
import { databaseReferences } from "./database-contracts.ts";
import { typeReferences } from "./type-contracts.ts";
import { scrub } from "../src/privacy.ts";
import { prerequisites, schedule } from "./schedule.ts";
import type { Fields, Order } from "./types.ts";

const term = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((s) => scrub(s) === s && !Array.from(s).some((c) => c.charCodeAt(0) < 32));
const terms = z.array(term).max(10).optional();
export const planningFields = {
  topics: terms,
  needs: terms,
  provides: terms,
  contracts: contractReferences,
  typeContracts: typeReferences,
  databaseContracts: databaseReferences,
  functionContracts: functionReferences,
  componentContracts: componentReferences,
  minutes: z.number().int().min(1).max(43200).optional(),
  additional: z.array(z.string().min(1).max(64)).max(32).optional(),
};
export const reservationFiles = z
  .array(
    term.refine(
      (s) =>
        !s.startsWith("/") &&
        !s.includes(":") &&
        !s.includes("\\") &&
        !s.split("/").some((x) => !x || x === "." || x === ".."),
    ),
  )
  .max(10);
const schema = z.object({ ...planningFields, files: reservationFiles.optional() });
export function updatePlan(orders: Order[], o: Order, body: Fields, now: number) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw Error("Use short, non-sensitive labels, relative paths and positive whole minutes.");
  const data = parsed.data,
    next = { ...o };
  if (
    data.functionContracts?.some(
      (ref) =>
        ref.role === "changes" &&
        ref.changes.some((change) => {
          const assessments = "assessments" in change ? (change.assessments ?? []) : [];
          const legacy = "assessmentFor" in change ? change.assessmentFor : undefined;
          return (
            legacy?.callerRevision !== undefined ||
            assessments.some((entry) => entry.assessmentFor.callerRevision !== undefined)
          );
        }),
    )
  )
    throw Error("Plan-bound function assessments must be submitted through function review.");
  if (
    data.componentContracts?.some(
      (ref) => ref.role === "changes" && ref.changes.some((change) => change.assessments?.length),
    )
  )
    throw Error("Component assessments must be submitted through component review.");
  if (data.minutes) next.minutes = data.minutes;
  if (body.action === "intent") {
    if (
      o.intent &&
      (data.contracts?.length === 0 ||
        data.typeContracts !== undefined ||
        data.databaseContracts !== undefined ||
        data.functionContracts !== undefined ||
        data.componentContracts !== undefined) &&
      data.files === undefined &&
      data.topics === undefined &&
      data.needs === undefined &&
      data.provides === undefined &&
      data.minutes === undefined &&
      data.additional === undefined
    ) {
      next.intent = {
        ...o.intent,
        ...(data.contracts ? { contracts: data.contracts } : {}),
        ...(data.typeContracts ? { typeContracts: data.typeContracts } : {}),
        ...(data.databaseContracts ? { databaseContracts: data.databaseContracts } : {}),
        ...(data.functionContracts ? { functionContracts: data.functionContracts } : {}),
        ...(data.functionContracts !== undefined ? { functionRevision: (o.intent.functionRevision ?? 0) + 1 } : {}),
        ...(data.componentContracts ? { componentContracts: data.componentContracts } : {}),
        ...(data.componentContracts !== undefined ? { componentRevision: (o.intent.componentRevision ?? 0) + 1 } : {}),
      };
      return next;
    }
    const tags = (a?: string[]) => [...new Set(a?.map((t) => t.toLowerCase()))];
    if (
      ![
        data.topics,
        data.needs,
        data.provides,
        data.files,
        data.contracts,
        data.typeContracts,
        data.databaseContracts,
        data.functionContracts,
        data.componentContracts,
      ].some((list) => list?.length)
    )
      throw Error("Declare planned files, topics or interfaces.");
    const renew =
      o.intent && o.intent.until > now && JSON.stringify(o.intent.files) === JSON.stringify(data.files ?? []);
    const rank = 1 + Math.max(0, ...orders.flatMap((p) => Object.values(p.intent?.priority ?? {})));
    next.intent = {
      files: data.files ?? [],
      topics: tags(data.topics),
      needs: tags(data.needs),
      provides: tags(data.provides),
      ...((data.contracts ?? o.intent?.contracts) ? { contracts: data.contracts ?? o.intent?.contracts } : {}),
      ...((data.typeContracts ?? o.intent?.typeContracts)
        ? { typeContracts: data.typeContracts ?? o.intent?.typeContracts }
        : {}),
      ...((data.databaseContracts ?? o.intent?.databaseContracts)
        ? { databaseContracts: data.databaseContracts ?? o.intent?.databaseContracts }
        : {}),
      ...((data.functionContracts ?? o.intent?.functionContracts)
        ? { functionContracts: data.functionContracts ?? o.intent?.functionContracts }
        : {}),
      ...(data.functionContracts !== undefined || o.intent?.functionRevision !== undefined
        ? { functionRevision: (o.intent?.functionRevision ?? 0) + (data.functionContracts !== undefined ? 1 : 0) }
        : {}),
      ...((data.componentContracts ?? o.intent?.componentContracts)
        ? { componentContracts: data.componentContracts ?? o.intent?.componentContracts }
        : {}),
      ...(data.componentContracts !== undefined || o.intent?.componentRevision !== undefined
        ? { componentRevision: (o.intent?.componentRevision ?? 0) + (data.componentContracts !== undefined ? 1 : 0) }
        : {}),
      until: now + 30 * 60000,
      priority: Object.fromEntries(
        (data.files ?? []).map((f) => [
          f,
          o.intent && o.intent.until > now && Object.hasOwn(o.intent.priority, f)
            ? (o.intent.priority[f] ?? rank)
            : rank,
        ]),
      ),
    };
    if (!renew) delete next.override;
  } else {
    next.additional = data.additional ?? o.additional ?? [];
    const ids = prerequisites(next);
    if (ids.some((id) => !orders.some((p) => p.id === id)) || new Set(ids).size !== ids.length)
      throw Error("Choose distinct existing prerequisites.");
  }
  if (schedule([...orders.filter((p) => p.id !== o.id), next], now).cycle) throw Error("That would create a cycle.");
  return next;
}
