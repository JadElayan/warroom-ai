import type { ContractReference } from "../rooms/contracts.ts";
import type { DatabaseReference } from "../rooms/database-contracts.ts";

export function databaseOrderScope(
  contracts: ContractReference[],
  references: DatabaseReference[],
  mixed: boolean,
  route: string,
) {
  const uses = references.filter((ref) => ref.role === "uses");
  if (!mixed) return contracts.length === 0 && uses.length === 0;
  return contracts.length === 1 && contracts[0]?.role === "provider" && contracts[0].route === route;
}

export function databaseChangeScope(references: DatabaseReference[], matchingChanges: number, required: boolean) {
  const count = references.filter((ref) => ref.role === "changes").length;
  return required ? matchingChanges === 1 && count === 1 : count === 0 && matchingChanges === 0;
}

export function unresolvedDatabaseEvidence(
  identity: DatabaseReference["identity"],
  schema: string,
  table: string,
  revision: string,
) {
  return (
    identity.resolution === "unresolved" &&
    identity.database === undefined &&
    (identity.schema === undefined || identity.schema === schema) &&
    (identity.table === undefined || identity.table === table) &&
    (identity.revision === undefined || identity.revision === revision)
  );
}

export function expectedServiceMatches(actual: string | undefined, expected: string | null) {
  return expected === null ? actual === undefined : actual === expected;
}
