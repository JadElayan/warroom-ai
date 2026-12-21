// Proposal-only data. These references are not accepted by the current room model.
export type FunctionIdentity =
  | { resolution: "resolved"; declaration: string; symbol: string; revision?: string }
  | { resolution: "unresolved"; symbol?: string };
type Overload = { resolution: "single" | "unknown" } | { resolution: "resolved"; line: number; column: number };
export type FunctionCall = {
  identity: FunctionIdentity;
  language: "typescript" | "javascript" | "unknown";
  site: { line: number; column: number };
  argumentCount?: number;
  spread: "none" | "known" | "unknown";
  arguments: {
    position: number;
    state: "present" | "omitted" | "undefined" | "unknown";
    typeClass?: "string" | "number" | "boolean" | "unknown";
  }[];
  returnUse: "sync-value" | "awaited" | "ignored" | "unknown";
  overload: Overload;
  complete: boolean;
  evidenceFile: string;
};
export type FunctionChange = {
  identity: FunctionIdentity;
  kind:
    | "remove"
    | "rename"
    | "parameter-add"
    | "parameter-remove"
    | "parameter-reorder"
    | "parameter-type"
    | "default-change"
    | "rest-change"
    | "return-change"
    | "sync-to-async"
    | "overload-change";
  position?: number;
  positionTo?: number;
  maxArguments?: number;
  renamedTo?: string;
  requirement?: "required" | "optional" | "defaulted" | "unknown";
  compatibility?: "incompatible" | "compatible" | "unknown";
  semanticMapping?: "changed" | "unknown";
  assessmentFor?: { order: string; evidenceFile: string; line: number; column: number; revision: string };
  rest: "none" | "present" | "unknown";
  overload: Overload;
  complete: boolean;
  evidenceFile: string;
};
export type FunctionCase = {
  id: string;
  description: string;
  call?: FunctionCall;
  change?: FunctionChange;
  expected: "advisory" | "inconclusive" | "none" | "missing";
  state?: "cleared" | "replaced" | "completed";
  labels?: boolean;
  control?: "api" | "type" | "database";
  sources?: Record<string, string>;
};
const fn: FunctionIdentity = {
  resolution: "resolved",
  declaration: "src/lib/format.ts",
  symbol: "format",
  revision: "abcdef1",
};
const assessmentFor = { order: "caller", evidenceFile: "src/ui/view.ts", line: 1, column: 1, revision: "abcdef1" };
const call: FunctionCall = {
  identity: fn,
  language: "typescript",
  site: { line: 1, column: 1 },
  argumentCount: 1,
  spread: "none",
  arguments: [{ position: 0, state: "present", typeClass: "string" }],
  returnUse: "sync-value",
  overload: { resolution: "single" },
  complete: true,
  evidenceFile: "src/ui/view.ts",
};
const change = (kind: FunctionChange["kind"], position?: number): FunctionChange => ({
  identity: fn,
  kind,
  ...(position === undefined ? {} : { position }),
  overload: { resolution: "single" },
  rest: "none",
  complete: true,
  evidenceFile: "src/lib/format.ts",
});
export const functionCases: FunctionCase[] = [
  {
    id: "function-remove",
    description: "A known function call targets a removed declaration.",
    labels: true,
    call,
    change: change("remove"),
    expected: "advisory",
  },
  {
    id: "function-rename-old",
    description: "An existing call uses the original function name.",
    call,
    change: { ...change("rename"), renamedTo: "render" },
    expected: "advisory",
  },
  {
    id: "function-rename-new",
    description: "A consumer plans to call the renamed destination.",
    call: { ...call, identity: { ...fn, symbol: "render" } },
    change: { ...change("rename"), renamedTo: "render" },
    expected: "advisory",
  },
  {
    id: "required-add-ts",
    description: "A TypeScript call omits a new required second argument with a single signature.",
    call,
    change: { ...change("parameter-add", 1), requirement: "required" },
    expected: "advisory",
  },
  {
    id: "required-add-supplied",
    description:
      "A complete TypeScript call supplies the new argument; compatibility and no other effects are established.",
    call: { ...call, argumentCount: 2, arguments: [...call.arguments, { position: 1, state: "present" }] },
    change: { ...change("parameter-add", 1), requirement: "required", compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "required-add-js",
    description: "JavaScript permits missing arguments; runtime behavior is not established.",
    call: { ...call, language: "javascript" },
    change: { ...change("parameter-add", 1), requirement: "required" },
    expected: "inconclusive",
  },
  {
    id: "optional-add",
    description: "A fully described addition is optional and preserves this call.",
    call,
    change: { ...change("parameter-add", 1), requirement: "optional", compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "defaulted-add",
    description: "A defaulted trailing parameter preserves a call when other effects are excluded.",
    call,
    change: { ...change("parameter-add", 1), requirement: "defaulted", compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "undefined-default-add",
    description: "An explicit undefined argument can trigger a new default; behavior is uncertain.",
    call: {
      ...call,
      language: "javascript",
      argumentCount: 2,
      arguments: [...call.arguments, { position: 1, state: "undefined" }],
    },
    change: { ...change("parameter-add", 1), requirement: "defaulted" },
    expected: "inconclusive",
  },
  {
    id: "remove-parameter-ts",
    description: "A TypeScript call supplies the removed final argument and no rest or overload accepts it.",
    call: { ...call, argumentCount: 2, arguments: [...call.arguments, { position: 1, state: "present" }] },
    change: { ...change("parameter-remove", 1), maxArguments: 1 },
    expected: "advisory",
  },
  {
    id: "remove-parameter-js",
    description: "Extra arguments are allowed in JavaScript; runtime impact is unknown.",
    call: { ...call, language: "javascript", argumentCount: 2 },
    change: { ...change("parameter-remove", 1), maxArguments: 1 },
    expected: "inconclusive",
  },
  {
    id: "remove-unused-parameter",
    description: "A fully described removal leaves this shorter TypeScript call valid.",
    call,
    change: { ...change("parameter-remove", 1), maxArguments: 1, compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "reorder-proven",
    description: "The used positions are known to bind different parameter meanings after reorder.",
    call: { ...call, argumentCount: 2, arguments: [...call.arguments, { position: 1, state: "present" }] },
    change: { ...change("parameter-reorder", 0), positionTo: 1, semanticMapping: "changed", assessmentFor },
    expected: "advisory",
  },
  {
    id: "reorder-unknown",
    description: "Reordering positions without evidence about bindings is uncertain.",
    call,
    change: { ...change("parameter-reorder", 0), positionTo: 1, semanticMapping: "unknown" },
    expected: "inconclusive",
  },
  {
    id: "argument-type-incompatible",
    description: "Evidence explicitly establishes this TypeScript argument is rejected by the new contract.",
    call,
    change: { ...change("parameter-type", 0), compatibility: "incompatible", assessmentFor },
    expected: "advisory",
  },
  {
    id: "argument-type-compatible",
    description: "Evidence establishes compatibility for this specific call and no other change.",
    call,
    change: { ...change("parameter-type", 0), compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "argument-type-unknown",
    description: "A type changes but assignability has not been established.",
    call,
    change: { ...change("parameter-type", 0), compatibility: "unknown" },
    expected: "inconclusive",
  },
  {
    id: "default-explicit-undefined",
    description: "An explicit undefined invokes a changed default.",
    call: { ...call, arguments: [{ position: 0, state: "undefined" }] },
    change: change("default-change", 0),
    expected: "inconclusive",
  },
  {
    id: "default-omitted",
    description: "An omitted argument invokes a changed default.",
    call: { ...call, argumentCount: 0, arguments: [{ position: 0, state: "omitted" }] },
    change: change("default-change", 0),
    expected: "inconclusive",
  },
  {
    id: "rest-compatible",
    description: "A fully evidenced rest expansion accepts the existing call without other changes.",
    call,
    change: { ...change("rest-change", 1), compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "rest-narrowed",
    description: "The selected TypeScript signature rejects the call's known rest arguments.",
    call: { ...call, argumentCount: 2 },
    change: { ...change("rest-change", 1), compatibility: "incompatible", assessmentFor },
    expected: "advisory",
  },
  {
    id: "rest-unknown",
    description: "Rest behavior changes without compatibility evidence.",
    call,
    change: { ...change("rest-change", 1), compatibility: "unknown" },
    expected: "inconclusive",
  },
  {
    id: "known-spread",
    description: "A statically known spread supplies one argument; a required second argument is added.",
    call: { ...call, spread: "known" },
    change: { ...change("parameter-add", 1), requirement: "required" },
    expected: "advisory",
  },
  {
    id: "unknown-spread",
    description: "An unknown spread prevents proving whether the new required argument is supplied.",
    call: { ...call, spread: "unknown", argumentCount: undefined, complete: false },
    change: { ...change("parameter-add", 1), requirement: "required" },
    expected: "inconclusive",
  },
  {
    id: "return-incompatible",
    description: "A consumer requires a return incompatible with the new established contract.",
    call,
    change: { ...change("return-change"), compatibility: "incompatible", assessmentFor },
    expected: "advisory",
  },
  {
    id: "return-compatible",
    description: "Compatibility for this call and all other effects are explicitly established.",
    call,
    change: { ...change("return-change"), compatibility: "compatible", assessmentFor },
    expected: "none",
  },
  {
    id: "return-ignored",
    description: "Ignoring the result alone does not establish error or behavioral compatibility.",
    call: { ...call, returnUse: "ignored" },
    change: { ...change("return-change"), compatibility: "unknown" },
    expected: "inconclusive",
  },
  {
    id: "sync-to-async",
    description: "A caller demonstrably needs the immediate synchronous return value.",
    call,
    change: change("sync-to-async"),
    expected: "advisory",
  },
  {
    id: "awaited-async",
    description: "Awaiting does not prove timing or error behavior is compatible.",
    call: { ...call, returnUse: "awaited" },
    change: change("sync-to-async"),
    expected: "inconclusive",
  },
  {
    id: "overload-selected",
    description: "Evidence identifies the same affected overload at a matching revision.",
    call: {
      ...call,
      identity: { ...fn, revision: "abcdef1" },
      overload: { resolution: "resolved", line: 12, column: 1 },
    },
    change: {
      ...change("overload-change"),
      identity: { ...fn, revision: "abcdef1" },
      overload: { resolution: "resolved", line: 12, column: 1 },
      compatibility: "incompatible",
      assessmentFor,
    },
    expected: "advisory",
  },
  {
    id: "overload-unknown",
    description: "The applicable overload cannot be resolved.",
    call: { ...call, overload: { resolution: "unknown" } },
    change: { ...change("overload-change"), compatibility: "incompatible", assessmentFor },
    expected: "inconclusive",
  },
  {
    id: "direct-import",
    description: "A direct import resolves to the canonical declaration.",
    call,
    change: change("remove"),
    sources: {
      "src/ui/view.ts": "import { format } from '../lib/format'; format('x');",
      "src/lib/format.ts": "export function format(value: string) { return value; }",
    },
    expected: "advisory",
  },
  {
    id: "import-alias",
    description: "An imported local alias resolves to the original declaration.",
    call: { ...call, evidenceFile: "src/ui/alias.ts" },
    change: change("remove"),
    sources: {
      "src/ui/alias.ts": "import { format as present } from '../lib/format'; present('x');",
      "src/lib/format.ts": "export function format(value: string) { return value; }",
    },
    expected: "advisory",
  },
  {
    id: "barrel-reexport",
    description: "A re-export resolves to the original declaration.",
    call: { ...call, evidenceFile: "src/ui/barrel.ts" },
    change: change("remove"),
    sources: {
      "src/lib/index.ts": "export { format as present } from './format';",
      "src/ui/barrel.ts": "import { present } from '../lib'; present('x');",
      "src/lib/format.ts": "export function format(value: string) { return value; }",
    },
    expected: "advisory",
  },
  {
    id: "same-name-different-module",
    description: "Identically named functions in distinct modules are not the same identity.",
    call,
    change: {
      ...change("remove"),
      identity: { resolution: "resolved", declaration: "src/other/format.ts", symbol: "format", revision: "abcdef1" },
    },
    expected: "none",
  },
  {
    id: "dynamic-call",
    description: "Dynamic dispatch cannot identify the declaration.",
    call: { ...call, identity: { resolution: "unresolved", symbol: "format" }, complete: false },
    change: change("remove"),
    expected: "inconclusive",
  },
  {
    id: "revision-mismatch",
    description: "The same path and symbol at differing revisions may refer to different contracts.",
    call: { ...call, identity: { ...fn, revision: "abcdef1" } },
    change: { ...change("remove"), identity: { ...fn, revision: "abcdef2" } },
    expected: "inconclusive",
  },
  {
    id: "missing-evidence",
    description: "No callable reference is supplied by the consumer.",
    change: change("remove"),
    expected: "missing",
  },
  {
    id: "incomplete-call",
    description: "Partial evidence cannot establish whether required arguments are supplied.",
    call: { ...call, argumentCount: undefined, complete: false },
    change: { ...change("parameter-add", 1), requirement: "required" },
    expected: "inconclusive",
  },
  {
    id: "cleared-reference",
    description: "A cleared planned signature change is no longer active.",
    call,
    change: change("remove"),
    state: "cleared",
    expected: "none",
  },
  {
    id: "replaced-reference",
    description: "A replaced plan no longer changes the original function.",
    call,
    change: change("remove"),
    state: "replaced",
    expected: "none",
  },
  {
    id: "completed-order",
    description: "A finished producer is no longer a concurrent planned change.",
    call,
    change: change("remove"),
    state: "completed",
    expected: "none",
  },
  {
    id: "api-control",
    description: "Existing API references still generate their own advisory.",
    control: "api",
    expected: "none",
  },
  {
    id: "type-control",
    description: "Existing shared type references still generate their own advisory.",
    control: "type",
    expected: "none",
  },
  {
    id: "database-control",
    description: "Existing database references still generate their own advisory.",
    control: "database",
    expected: "none",
  },
];
