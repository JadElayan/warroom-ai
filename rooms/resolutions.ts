import type { ContractAdvisory } from "./contracts.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { DatabaseReference } from "./database-contracts.ts";
import type { FunctionReference } from "./function-contracts.ts";
import type { TypeReference } from "./type-contracts.ts";
import type { Order } from "./types.ts";

// Suggested fixes only. Nothing here changes code, holds a file or affects scheduling.
// Each one names files instead of "you", so both sides of a conflict read the same advice.

type Changes<T> = T extends { role: "changes"; changes: (infer C)[] } ? C : never;
type DatabaseChange = Changes<DatabaseReference>;
type CodeChange = Changes<TypeReference> | Changes<FunctionReference> | Changes<ComponentReference>;

export const withFix = (note: string, fix: string) => note + " Suggested fix: " + fix;

/** `applied` means the schema work is already finished, so keeping the old shape is no longer an option. */
export function databaseFix(change: DatabaseChange, table: string, reader: string, applied = false) {
  const column = "column" in change && change.column ? table + "." + change.column : table;
  const keep = applied ? "restore" : "keep";
  switch (change.kind) {
    case "drop-column":
    case "drop-table":
      return `Update ${reader} to stop using ${column}, or ${keep} ${column} until it does.`;
    case "rename-column":
      return `Use ${change.renamedTo} in ${reader}, or ${keep} ${column} next to the new column until it does.`;
    case "rename-table":
      return `Use ${change.renamedTo} in ${reader}, or ${keep} the old name as a view until it does.`;
    case "type-change":
      return `Update ${reader} to the new type of ${column}, or add a new column and move over to it.`;
    case "set-not-null":
      return `Make ${reader} always send ${column}, or give the column a default.`;
    case "drop-not-null":
      return `Handle an empty ${column} in ${reader}, or keep the column required.`;
    case "add-column":
      return `Apply the migration before releasing ${reader}. If ${column} is required, send it or give it a default.`;
    default:
      return `Compare ${reader} with the ${table} migration and agree on it before running it.`;
  }
}

export function missingColumnFix(table: string, columns: string[], reader: string, schema: string) {
  return `Add ${columns.join(", ")} to ${table} in ${schema}, or change ${reader} to use columns that exist.`;
}

export function endpointFix(
  caller: string,
  handler: string,
  missing: string[],
  renamed?: { sends: string[]; reads: string[] },
) {
  return [
    missing.length ? `Return ${missing.join(", ")} from ${handler}, or stop reading it in ${caller}.` : "",
    renamed
      ? `Send ${renamed.reads.join(", ")} from ${caller}, or accept ${renamed.sends.join(", ")} in ${handler} too.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const reactFix = "Update the props at the caller, or keep the component accepting the old props until it does.";
export const duplicateFix = "Keep one and point its callers at it, or rename the other.";

const agree = (caller: string) => `Compare the changes with ${caller} and agree on them before merging.`;
function codeFix(change: CodeChange, caller: string) {
  switch (change.kind) {
    case "remove":
    case "parameter-remove":
      return `Update ${caller} to stop using what is removed, or keep it until it does.`;
    case "rename":
      return `Use ${change.renamedTo ?? "the new name"} in ${caller}, or keep the old name working until it does.`;
    case "add-required":
    case "optional-to-required":
    case "parameter-add":
      return `Pass the required value from ${caller}, or make it optional.`;
    case "parameter-reorder":
      return `Update the argument order in ${caller}, or keep the old order.`;
    case "sync-to-async":
      return `Await the result in ${caller}, or keep a version that returns it directly.`;
    case "type-change":
    case "parameter-type":
    case "return-change":
    case "callback-change":
      return `Update ${caller} to the new type, or support both until it does.`;
    default:
      return agree(caller);
  }
}

type Finding<C> = { evidence: string[]; changes: C[] };
type Declared = "databaseContracts" | "typeContracts" | "functionContracts" | "componentContracts";
const declared = (orders: Order[], key: Declared) =>
  orders.flatMap<DatabaseReference | TypeReference | FunctionReference | ComponentReference>(
    (o) => o.intent?.[key] ?? [],
  );
/** A finding shares its change list with the reference it came from, which tells the two sides apart. */
function sides(orders: Order[], key: Declared, finding: Finding<unknown>) {
  const changed = declared(orders, key).find((r) => r.role === "changes" && r.changes === finding.changes);
  return { changed, caller: finding.evidence.find((f) => f !== changed?.evidenceFile) ?? "the caller" };
}

export function declaredDatabaseFix(orders: Order[], finding: Finding<DatabaseChange>) {
  const { changed, caller } = sides(orders, "databaseContracts", finding);
  const table = changed && "table" in changed.identity ? changed.identity.table : undefined;
  const used = orders
    .flatMap((o) => o.intent?.databaseContracts ?? [])
    .flatMap((r) => (r.role === "uses" && r.evidenceFile === caller && r.identity.table === table ? r.columns : []));
  const change =
    finding.changes.find((c) => "column" in c && c.column && used.includes(c.column)) ?? finding.changes[0];
  return change ? databaseFix(change, table ?? "the table", caller) : "";
}

export function declaredCodeFix(
  orders: Order[],
  key: Exclude<Declared, "databaseContracts">,
  finding: Finding<CodeChange>,
) {
  const { caller } = sides(orders, key, finding);
  const [change, ...others] = finding.changes;
  return change && !others.length ? codeFix(change, caller) : agree(caller);
}

export function declaredEndpointFix(orders: Order[], finding: ContractAdvisory) {
  const caller =
    orders
      .flatMap((o) => o.intent?.contracts ?? [])
      .find((r) => r.role === "consumer" && finding.evidence.includes(r.evidenceFile))?.evidenceFile ?? "the caller";
  const endpoint = finding.method + " " + finding.route;
  return finding.impact === "additive"
    ? `Release the new ${endpoint} before ${caller} relies on it.`
    : `Update ${caller} to the new response of ${endpoint}, or keep the old fields until it does.`;
}
