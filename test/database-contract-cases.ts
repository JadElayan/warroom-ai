// Proposal-only fixtures: the current room model does not accept databaseContracts.
export type Identity = {
  database?: string;
  schema?: string;
  table?: string;
  resolution: "resolved" | "unresolved";
  revision?: string;
};
export type Use = {
  identity: Identity;
  operation: "select" | "insert" | "update" | "delete" | "unknown";
  columns: string[];
  coverage: "complete" | "partial" | "wildcard";
  evidenceFile: string;
  write?: "null" | "omits" | "nonnull" | "unknown";
};
export type Change = {
  identity: Identity;
  kind:
    | "drop-table"
    | "rename-table"
    | "drop-column"
    | "rename-column"
    | "type-change"
    | "set-not-null"
    | "drop-not-null"
    | "add-column"
    | "add-constraint"
    | "drop-constraint"
    | "unknown";
  column?: string;
  renamedTo?: string;
  nullability?: "nullable" | "not-null" | "unknown";
  supplied?: "compatible" | "absent" | "unknown";
  constraint?: "check" | "unique" | "foreign-key";
  related?: Identity;
  complete: boolean;
  evidenceFile: string;
};
export type DatabaseCase = {
  id: string;
  description: string;
  use?: Use;
  change?: Change;
  expected: "advisory" | "inconclusive" | "none" | "missing";
  state?: "cleared" | "replaced" | "completed";
  labels?: "match" | "unrelated";
  control?: "api" | "type";
};
const users: Identity = { resolution: "resolved", database: "app", schema: "public", table: "users" };
const read: Use = {
  identity: users,
  operation: "select",
  columns: ["email"],
  coverage: "complete",
  evidenceFile: "src/users.ts",
};
const changing = (kind: Change["kind"], column?: string): Change => ({
  identity: users,
  kind,
  ...(column ? { column } : {}),
  complete: true,
  evidenceFile: "supabase/migrations/001.sql",
});
export const databaseCases: DatabaseCase[] = [
  {
    id: "drop-table-select",
    description: "A query reads a table removed by a migration.",
    use: read,
    change: changing("drop-table"),
    expected: "advisory",
  },
  {
    id: "drop-table-delete",
    description: "A delete targets a table removed elsewhere.",
    use: { ...read, operation: "delete", columns: [] },
    change: changing("drop-table"),
    expected: "advisory",
  },
  {
    id: "rename-table",
    description: "An existing select uses a renamed table.",
    use: read,
    change: { ...changing("rename-table"), renamedTo: "accounts" },
    expected: "advisory",
  },
  {
    id: "rename-table-destination",
    description: "A query plans to use the new table name before the rename.",
    use: { ...read, identity: { ...users, table: "accounts" } },
    change: { ...changing("rename-table"), renamedTo: "accounts" },
    expected: "advisory",
  },
  {
    id: "drop-column-select",
    description: "A query selects a removed column.",
    use: read,
    change: changing("drop-column", "email"),
    expected: "advisory",
  },
  {
    id: "drop-column-update",
    description: "An update writes a removed column.",
    use: { ...read, operation: "update" },
    change: changing("drop-column", "email"),
    expected: "advisory",
  },
  {
    id: "rename-column",
    description: "A query selects the previous column name.",
    use: read,
    change: { ...changing("rename-column", "email"), renamedTo: "contact" },
    expected: "advisory",
  },
  {
    id: "rename-column-destination",
    description: "A query needs the new name supplied by a migration.",
    use: { ...read, columns: ["contact"] },
    change: { ...changing("rename-column", "email"), renamedTo: "contact" },
    expected: "advisory",
  },
  {
    id: "type-select",
    description: "A selected column changes PostgreSQL type.",
    use: read,
    change: changing("type-change", "email"),
    expected: "advisory",
  },
  {
    id: "type-insert",
    description: "An insert writes a column whose type changes.",
    use: { ...read, operation: "insert" },
    change: changing("type-change", "email"),
    expected: "advisory",
  },
  {
    id: "not-null-write-null",
    description: "An update writes null to a column becoming not null.",
    use: { ...read, operation: "update", write: "null" },
    change: changing("set-not-null", "email"),
    expected: "advisory",
  },
  {
    id: "not-null-write-unknown",
    description: "A write's null behavior is not established.",
    use: { ...read, operation: "update", write: "unknown" },
    change: changing("set-not-null", "email"),
    expected: "inconclusive",
  },
  {
    id: "drop-not-null-read",
    description: "A reader may rely on a non-null guarantee.",
    use: read,
    change: changing("drop-not-null", "email"),
    expected: "inconclusive",
  },
  {
    id: "required-add-no-default",
    description: "An insert omits a new required column with no server-supplied value.",
    use: { ...read, operation: "insert", write: "omits" },
    change: { ...changing("add-column", "handle"), nullability: "not-null", supplied: "absent" },
    expected: "advisory",
  },
  {
    id: "required-add-default",
    description:
      "A required new column has an established compatible server-supplied value, no other impact, and a complete disjoint insert.",
    use: { ...read, operation: "insert", write: "omits" },
    change: { ...changing("add-column", "handle"), nullability: "not-null", supplied: "compatible" },
    expected: "none",
  },
  {
    id: "required-add-unknown-default",
    description: "Whether the database supplies the required column is unknown.",
    use: { ...read, operation: "insert", write: "omits" },
    change: { ...changing("add-column", "handle"), nullability: "not-null", supplied: "unknown" },
    expected: "inconclusive",
  },
  {
    id: "optional-add-explicit",
    description: "A complete explicit selection is disjoint from a nullable addition.",
    use: read,
    change: { ...changing("add-column", "nickname"), nullability: "nullable", supplied: "absent" },
    expected: "none",
  },
  {
    id: "optional-add-new-consumer",
    description: "The query plans to select a new optional column.",
    use: { ...read, columns: ["nickname"] },
    change: { ...changing("add-column", "nickname"), nullability: "nullable", supplied: "absent" },
    expected: "advisory",
  },
  {
    id: "optional-add-wildcard",
    description: "A wildcard result shape can change when a column is added.",
    use: { ...read, columns: [], coverage: "wildcard" },
    change: { ...changing("add-column", "nickname"), nullability: "nullable", supplied: "absent" },
    expected: "inconclusive",
  },
  {
    id: "drop-wildcard",
    description: "A wildcard may include a dropped column without naming it.",
    use: { ...read, columns: [], coverage: "wildcard" },
    change: changing("drop-column", "email"),
    expected: "inconclusive",
  },
  {
    id: "explicit-disjoint",
    description: "Complete read and change lists affect separate columns.",
    use: read,
    change: changing("drop-column", "nickname"),
    expected: "none",
  },
  {
    id: "partial-disjoint",
    description: "A partial query list cannot rule out a dependency on a different column.",
    use: { ...read, coverage: "partial" },
    change: changing("drop-column", "nickname"),
    expected: "inconclusive",
  },
  {
    id: "check-add-write",
    description: "An added check constraint has unknown effects on a write.",
    use: { ...read, operation: "insert" },
    change: { ...changing("add-constraint"), constraint: "check" },
    expected: "inconclusive",
  },
  {
    id: "unique-add-write",
    description: "A unique constraint may reject existing or planned writes.",
    use: { ...read, operation: "insert" },
    change: { ...changing("add-constraint", "email"), constraint: "unique" },
    expected: "inconclusive",
  },
  {
    id: "foreign-key-add",
    description: "A new foreign key may reject writes to its source table.",
    use: { ...read, operation: "insert", columns: ["team_id"] },
    change: {
      ...changing("add-constraint", "team_id"),
      constraint: "foreign-key",
      related: { ...users, table: "teams" },
    },
    expected: "inconclusive",
  },
  {
    id: "foreign-key-target-drop",
    description: "A foreign key references a table another order removes.",
    use: { ...read, identity: { ...users, table: "teams" }, columns: ["id"] },
    change: { ...changing("drop-table"), identity: { ...users, table: "teams" } },
    expected: "advisory",
  },
  {
    id: "constraint-drop",
    description: "A removed constraint may invalidate assumptions downstream.",
    use: read,
    change: { ...changing("drop-constraint", "email"), constraint: "unique" },
    expected: "inconclusive",
  },
  {
    id: "different-schema",
    description: "Same table name belongs to distinct known schemas in one database.",
    use: read,
    change: { ...changing("drop-table"), identity: { ...users, schema: "audit" } },
    expected: "none",
  },
  {
    id: "ambiguous-database",
    description: "Different logical aliases are not proof of distinct databases.",
    use: read,
    change: { ...changing("drop-table"), identity: { ...users, database: "legacy" } },
    expected: "inconclusive",
  },
  {
    id: "revision-mismatch",
    description: "Two reported revisions may describe different schema states.",
    use: { ...read, identity: { ...users, revision: "abcdef1" } },
    change: { ...changing("drop-table"), identity: { ...users, revision: "abcdef2" } },
    expected: "inconclusive",
  },
  {
    id: "dynamic-sql",
    description: "Dynamic SQL does not establish a table identity.",
    use: { ...read, identity: { resolution: "unresolved", table: "users" }, coverage: "partial" },
    change: changing("drop-table"),
    expected: "inconclusive",
  },
  {
    id: "orm-unknown",
    description: "An ORM call has unresolved projection and write behavior.",
    use: { ...read, operation: "unknown", columns: [], coverage: "partial" },
    change: changing("drop-column", "email"),
    expected: "inconclusive",
  },
  {
    id: "missing-reference",
    description: "A migration exists but the consumer provides no database reference.",
    change: changing("drop-column", "email"),
    expected: "missing",
  },
  {
    id: "cleared-reference",
    description: "An explicit clear removes the planned schema change.",
    use: read,
    change: changing("drop-column", "email"),
    state: "cleared",
    expected: "none",
  },
  {
    id: "replaced-reference",
    description: "A replaced plan no longer changes this table.",
    use: read,
    change: changing("drop-column", "email"),
    state: "replaced",
    expected: "none",
  },
  {
    id: "completed-order",
    description: "A completed migration is no longer an open concurrent plan.",
    use: read,
    change: changing("drop-column", "email"),
    state: "completed",
    expected: "none",
  },
  {
    id: "legacy-label-control",
    description: "Matching exact labels create an existing scheduling edge.",
    use: read,
    change: changing("drop-column", "email"),
    labels: "match",
    expected: "advisory",
  },
  {
    id: "api-only-control",
    description: "Existing API references retain their own advisory without a database finding.",
    control: "api",
    expected: "none",
  },
  {
    id: "type-only-control",
    description: "Existing TypeScript references retain their own advisory without a database finding.",
    control: "type",
    expected: "none",
  },
];
