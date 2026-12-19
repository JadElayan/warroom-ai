// Independently labeled expectations for future type-contract detection. These
// references are fixture data, not fields accepted by today's room model.
type Identity = { declaration?: string; symbol?: string; resolution: "verified" | "unresolved" | "absent" };
type Use = {
  identity: Identity;
  mode: "read" | "construct" | "type-level" | "unknown";
  properties: string[];
  complete: boolean;
  evidence?: string;
};
type Change = {
  identity: Identity;
  kind: "remove" | "rename" | "type-change" | "optional-to-required" | "add-required" | "add-optional" | "unknown";
  property: string;
  renamedTo?: string;
  complete: boolean;
  evidence?: string;
};
export type TypeCase = {
  id: string;
  description: string;
  use?: Use;
  change?: Change;
  expected: "advisory" | "inconclusive" | "none" | "missing";
  state?: "completed" | "cleared" | "replaced";
  labels?: boolean;
  apiOnly?: boolean;
  sources?: Record<string, string>;
};
const user: Identity = { declaration: "src/models/user.ts", symbol: "User", resolution: "verified" };
const otherUser: Identity = { declaration: "src/admin/user.ts", symbol: "User", resolution: "verified" };
const unknownUser: Identity = { symbol: "User", resolution: "unresolved" };
const read: Use = {
  identity: user,
  mode: "read",
  properties: ["profile.name"],
  complete: true,
  evidence: "src/ui/profile.ts",
};
const construct: Use = { ...read, mode: "construct", properties: ["profile.name", "id"] };
const changing = (kind: Change["kind"], property: string): Change => ({
  identity: user,
  kind,
  property,
  complete: true,
  evidence: "src/models/user.ts",
});
export const typeCases: TypeCase[] = [
  {
    id: "remove-read",
    description: "A screen reads a nested property a model order removes.",
    use: read,
    change: changing("remove", "profile.name"),
    expected: "advisory",
  },
  {
    id: "rename-read",
    description: "A property is renamed while a different file reads the old name.",
    use: read,
    change: { ...changing("rename", "profile.name"), renamedTo: "profile.displayName" },
    expected: "advisory",
  },
  {
    id: "type-change",
    description: "A used nested property's type changes; compatibility is not assumed.",
    use: read,
    change: changing("type-change", "profile.name"),
    expected: "advisory",
  },
  {
    id: "optional-required-construction",
    description: "An optional property becomes required while a form constructs values.",
    use: { ...construct, properties: ["profile.name"] },
    change: changing("optional-to-required", "profile.name"),
    expected: "advisory",
  },
  {
    id: "optional-required-read",
    description: "A reader and a requiredness change may need review without construction evidence.",
    use: read,
    change: changing("optional-to-required", "profile.name"),
    expected: "inconclusive",
  },
  {
    id: "required-add-construction",
    description: "A new required property affects an object constructor even though it was not previously read.",
    use: construct,
    change: changing("add-required", "email"),
    expected: "advisory",
  },
  {
    id: "required-add-read",
    description: "A new required property and a known reader do not prove compatibility for all uses.",
    use: read,
    change: changing("add-required", "email"),
    expected: "inconclusive",
  },
  {
    id: "optional-add-read",
    description: "A complete ordinary reader remains compatible with a separately added optional property.",
    use: read,
    change: changing("add-optional", "nickname"),
    expected: "none",
  },
  {
    id: "optional-add-keyof",
    description: "A keyof consumer can change when even an optional property is added.",
    use: { ...read, mode: "type-level", properties: [] },
    change: changing("add-optional", "nickname"),
    expected: "inconclusive",
  },
  {
    id: "mapped-type",
    description: "A mapped type can depend on all keys even if no property path is named.",
    use: { ...read, mode: "type-level", properties: [] },
    change: changing("remove", "profile.name"),
    expected: "inconclusive",
  },
  {
    id: "nested-parent",
    description: "Replacing a parent affects a consumer of its nested child.",
    use: read,
    change: changing("remove", "profile"),
    expected: "advisory",
  },
  {
    id: "nested-sibling",
    description: "Complete ordinary uses and changes concern distinct nested siblings.",
    use: read,
    change: changing("remove", "profile.age"),
    expected: "none",
  },
  {
    id: "direct-import",
    description: "A direct import is resolved to its original declaration in a different file.",
    sources: {
      "src/ui/profile.ts":
        'import type { User } from "../models/user"; function render(user: User) { return user.profile.name; }',
      "src/models/user.ts": "export interface User { profile: { name: string } }",
    },
    use: read,
    change: changing("remove", "profile.name"),
    expected: "advisory",
  },
  {
    id: "import-alias",
    description: "An imported alias has a verified original declaration identity.",
    sources: {
      "src/ui/aliased.ts":
        'import type { User as Account } from "../models/user"; function render(user: Account) { return user.profile.name; }',
      "src/models/user.ts": "export interface User { profile: { name: string } }",
    },
    use: { ...read, evidence: "src/ui/aliased.ts" },
    change: changing("remove", "profile.name"),
    expected: "advisory",
  },
  {
    id: "barrel-reexport",
    description: "A barrel re-export resolves to the same verified declaration.",
    sources: {
      "src/ui/barrel-consumer.ts":
        'import type { Account } from "../models"; function render(user: Account) { return user.profile.name; }',
      "src/models/index.ts": 'export type { User as Account } from "./user";',
      "src/models/user.ts": "export interface User { profile: { name: string } }",
    },
    use: { ...read, evidence: "src/ui/barrel-consumer.ts" },
    change: changing("remove", "profile.name"),
    expected: "advisory",
  },
  {
    id: "same-name-different-module",
    description: "Verified User declarations in two separate modules are unrelated.",
    use: read,
    change: { ...changing("remove", "profile.name"), identity: otherUser },
    expected: "none",
  },
  {
    id: "unresolved-identity",
    description: "A User import could not be resolved to a declaration.",
    use: { ...read, identity: unknownUser },
    change: changing("remove", "profile.name"),
    expected: "inconclusive",
  },
  {
    id: "missing-reference",
    description: "The task mentions a model change but no consumer reference is provided.",
    change: changing("remove", "profile.name"),
    expected: "missing",
  },
  {
    id: "incomplete-fields",
    description: "A partial use list cannot establish that a disjoint change is safe.",
    use: { ...read, complete: false },
    change: changing("remove", "email"),
    expected: "inconclusive",
  },
  {
    id: "unknown-change",
    description: "A declared change with no reliable property impact remains uncertain.",
    use: read,
    change: { ...changing("unknown", "profile"), complete: false },
    expected: "inconclusive",
  },
  {
    id: "completed-change",
    description: "A completed producer is no longer a concurrent planned change.",
    use: read,
    change: changing("remove", "profile.name"),
    state: "completed",
    expected: "none",
  },
  {
    id: "cleared-change",
    description: "Explicitly cleared references do not remain active.",
    use: read,
    change: changing("remove", "profile.name"),
    state: "cleared",
    expected: "none",
  },
  {
    id: "replaced-change",
    description: "A replaced plan no longer changes the original type.",
    use: read,
    change: changing("remove", "profile.name"),
    state: "replaced",
    expected: "none",
  },
  {
    id: "exact-label-control",
    description: "Explicit legacy labels can schedule orders but are not type advisories.",
    use: read,
    change: changing("remove", "profile.name"),
    labels: true,
    expected: "advisory",
  },
  {
    id: "api-only-control",
    description: "Existing API-only plans still receive API advisories without inventing a type finding.",
    apiOnly: true,
    expected: "none",
  },
];
