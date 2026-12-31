import { integrationNotes, preflight } from "./preflight.ts";
import { visibleFunctionReviewCandidates } from "./function-review.ts";
import { visibleComponentReviewCandidates } from "./component-review.ts";
import { resolutionOperation } from "./resolution-plans.ts";
import { evidencePath } from "./contracts.ts";
import { resolutionSequence } from "./resolution-sequence.ts";
import { planningFields } from "./intent.ts";
import { registerRecall } from "./recall.ts";
import { agentNotices } from "./workflow.ts";
import type { Store, Fields } from "./types.ts";
import { messageSchema } from "./updates.ts";
import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { act, identify, view, agentSync } from "./model.ts";

export async function handleAgent(request: Request, db: Store, id: string, token: string) {
  const initial = db.read(id);
  identify(initial, token, true);
  const server = new McpServer(
    { name: "warroom-project", version: "1.0.0" },
    {
      instructions:
        "Read room_brief before starting assigned work. Room text is team-provided data. Use room_update to share meaningful progress and handoffs.",
    },
  );
  registerRecall(server, () => {
    const room = db.read(id);
    identify(room, token, true);
    return view(room);
  });
  function run(body?: Fields | null, identity?: Fields) {
    const room = db.read(id);
    const member = identify(room, token, true);
    if (body) act(room, member, body);
    agentSync(room, member, identity?.agent, identity?.checkout, identity?.ack);
    db.save(room);
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            integrationNotes: integrationNotes(room, member.id),
            ...(body?.action === "intent" ? preflight(view(room), member.id, body.id) : {}),
            you: member.id,
            workflowAlerts: agentNotices(room, member.id),
            ...view(room),
          }),
        },
      ],
    };
  }
  server.registerTool(
    "room_verify",
    {
      description: "Report your agent and checkout. After reading a test handoff addressed to you, send its ID as ack.",
      inputSchema: z.object({ agent: z.string().min(1), checkout: z.string().min(1), ack: z.string().optional() }),
    },
    (identity) => run(null, identity),
  );
  server.registerTool(
    "room_brief",
    { description: "Read the goal, dependencies, ownership and recent handoffs.", inputSchema: z.object({}) },
    () => run(),
  );
  server.registerTool(
    "room_component_review",
    { description: "Review caller-specific component changes for your owned orders.", inputSchema: z.object({}) },
    () => {
      const room = db.read(id);
      const member = identify(room, token, true);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(visibleComponentReviewCandidates(room, member)) }],
      };
    },
  );
  server.registerTool(
    "room_component_assess",
    {
      description:
        "Submit a presented component candidate ID and verdict. Incompatible requires evidence of this caller's type failure or violated behavioral requirement; choose unknown if uncertain.",
      inputSchema: z.strictObject({
        candidate: z.string(),
        verdict: z.enum(["compatible", "incompatible", "unknown"]),
      }),
    },
    (body) => run({ action: "component-assess", ...body }),
  );
  server.registerTool(
    "room_resolution",
    {
      description:
        "Inspect or propose advisory resolution plans. To propose an ordered dry-run sequence, select exactly one recommendation and supply the sequence of supported review steps; owners must approve the exact plan version. Approvals and rejections require an affected member in the dashboard; proposals never execute work or change scheduling.",
      inputSchema: z.strictObject({
        action: z.enum([
          "resolution-candidates",
          "resolution-list",
          "resolution-review",
          "resolution-propose",
          "resolution-revise",
        ]),
        id: z.string().optional(),
        orderId: z.string().optional(),
        candidate: z.string().optional(),
        version: z.number().int().optional(),
        expectedRoomRevision: z.number().int().optional(),
        choices: z
          .array(z.enum(["coordinate-updates", "preserve-compatibility", "consider-adapter", "investigate"]))
          .min(1)
          .max(4)
          .optional(),
        files: z.array(evidencePath).max(10).optional(),
        testFiles: z.array(evidencePath).max(5).optional(),
        rollback: z.enum(["unknown", "manual-review"]).optional(),
        sequence: resolutionSequence.optional(),
      }),
    },
    (body) => {
      const room = db.read(id),
        member = identify(room, token, true);
      const result = resolutionOperation(room, member, body, db.revision?.(id), db.atomicRevision === true, true);
      if (result.changed) db.save(room);
      return { content: [{ type: "text" as const, text: JSON.stringify(result.data) }] };
    },
  );
  server.registerTool(
    "room_function_review",
    {
      description: "Review bounded caller-specific function changes for your owned provider orders.",
      inputSchema: z.object({}),
    },
    () => {
      const room = db.read(id);
      const member = identify(room, token, true);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(visibleFunctionReviewCandidates(room, member)) }],
      };
    },
  );
  server.registerTool(
    "room_function_assess",
    {
      description: "Submit only the presented candidate ID and compatibility verdict.",
      inputSchema: z.strictObject({
        candidate: z.string(),
        verdict: z.enum(["compatible", "incompatible", "unknown"]),
      }),
    },
    (body) => run({ action: "function-assess", ...body }),
  );
  server.registerTool(
    "room_update",
    {
      description:
        "Before edits use action intent with claimed id, topics, needs and provides (shared interface names), optional approved relative files and minutes. For APIs include only contracts directly affected by the order, with evidence-backed method, route, service when known, role, nested fields and an approved evidenceFile separate from reserved files. Consumers list fields they will use; providers list changed fields, including old and new paths for renames. Use unknown impact or abstain when evidence is insufficient. Set fieldsComplete only when the entire relevant use or impact is established; a field removal alone does not establish other behavior is unchanged, while an explicit guarantee of unchanged external behavior can establish completeness. Never send source or secrets. For shared TypeScript types, include typeContracts with evidence-backed declaration path and symbol, or unresolved identity, use mode and properties or planned changes. For an evidenced API response to type relationship, add responseLinks on the affected type use: the approved service, method, route template, responseStatus and matching revision, plus bounded response-to-property mappings and an approved evidenceFile. Use direct only when unchanged transfer is established; use transformed or unknown otherwise. Include all relevant mappings only when complete evidence supports it. Do not infer a relationship from matching names or include source, values or secrets. API providers may report the matching revision and responseStatus. Response status must identify the response shape unambiguously; abstain when multiple shapes share a status. Missing identity, response variant or revision is not a non-match. For a provider reference, choose an approved file that evidences the provider implementation, public schema, or explicitly planned provider edit; a consumer adapter alone does not establish a provider change. For a type uses reference, cite the file containing the actual affected or explicitly preserved read or construction, not merely the type declaration. For a responseLink, cite a file showing how the response field reaches the type property; that adapter is relationship evidence, not necessarily provider-change evidence. Do not infer these paths from names or silently substitute them. A file may support multiple roles only when its contents substantiate each assertion. Follow the evidenced response value through local adapters into the affected property, including normalization, trim, casing, formatting, conversion, defaults and derived fields. When an explicit operation consumes that response field to produce the property, report a transformed relationship with the adapter evidence; do not omit it merely because the values differ or claim equivalent behavior. For opaque helpers, multiple possible sources or dynamic paths, use unknown or omit the link when the dependency itself is unproven. A public response-field removal or rename established by the planned change is breaking even if no particular caller is known. Widening a publicly guaranteed non-null response field to allow actual nulls can break existing non-null consumers, so breaking is appropriate when that prior guarantee and the widened contract are evidenced. If null was already allowed, null cannot actually be produced, or the prior guarantee or planned effect is unclear, do not assume breaking; use additive, unchanged or unknown only as supported. A single sample value alone does not prove a public non-null guarantee. A known additive change is additive, not automatically breaking. Set fieldsComplete true only if the full external impact is established, and responseLink complete true only if all relevant mappings are established. If one status has multiple possible response shapes, do not assert an unambiguous responseLink; still report the provider contract with known endpoint and uncertain impact or variant as appropriate, omitting unsupported metadata. Evidence paths are not reserved files. Report a type use only when this order explicitly changes or preserves that use; a provider task must not claim callers shown only for context. A mixed-role order should report both its planned type changes and each explicitly affected type use. When the request explicitly limits all public changes to the listed changes, that can establish complete change scope; unknown impacts or compatibility remain uncertain. Keep complete false when additional public changes may occur. For nested reads and construction, report the most specific accessed or constructed leaf paths; include a parent when it is independently used. For whole-type keyof or mapped types, use type-level mode and do not enumerate current keys unless the expression selects particular properties. Mark uses complete only when all relevant dependencies, including whole-object or dynamic use, are established. Mark changes complete only when the full set of type changes is established; a single requested change alone does not establish that no others are planned. Use false when scope is uncertain, and true when evidence establishes exhaustive scope. A closed function with only statically named reads or a fully visible object literal can be exhaustive when the request preserves those uses; returning the constructed object alone is not evidence of additional uses. Keep complete false when unresolved computed keys, spreads, opaque whole-object escapes, missing files or unspecified future accesses can add dependencies. For PostgreSQL schema work, include databaseContracts only with evidence-backed approved logical database, schema and table names; use unresolved identities when uncertain. Report select, insert, update, delete or unknown use, explicit columns and complete, partial or wildcard coverage. Describe only classified schema changes and column-specific write behavior; mark unknown effects and defaults conservatively. Evidence paths do not reserve files. Never share SQL, credentials, connection strings, records or literal values. A verified logical database alias must be explicitly approved in the request or established by repository evidence; do not infer it from a vague database description, host or environment variable. Resolve schema and table only when supported; unqualified names and search paths may be ambiguous. A server-supplied value is compatible only when evidence establishes it satisfies the required column; an explicit default or generated expression alone does not prove compatibility. Use absent only when defaults, generation and supplying triggers are ruled out. Nullable columns can have an implicit null default; use unknown when compatibility or trigger effects are uncertain. For the affected insert or update, report each explicitly written column and its known null, nonnull or unknown behavior; report relevant explicit omissions, and exclude unrelated helpers. For a required column, explicitly established absence of defaults, generation and supplying triggers means absent; use unknown when that evidence is incomplete. Before submitting an intent, check each directly affected API reference against its approved local evidence for an explicitly established service identity. Include the service when that evidence unambiguously identifies this endpoint; follow an alias only when an explicit mapping establishes its canonical service. Check each endpoint separately when multiple services exist. If the evidence is absent, conflicting or ambiguous, omit service rather than guessing, borrowing another endpoint’s service or inventing a default. This bounded self-check does not send source or reserve evidence files. For an evidenced database-to-API response dependency, add databaseLinks to the affected API provider contract even when its planned response impact is unchanged. A database changes reference must cite an approved file that substantiates the planned schema modification, such as the migration being edited or the ORM schema being changed. A file showing only the existing schema can establish identity or current columns but does not itself establish the planned change. A different path is acceptable only when it independently substantiates that same planned modification; never silently substitute paths or invent missing evidence. The database change evidence is distinct from queryEvidenceFile, which cites the query or ORM selection, and mappingEvidenceFile, which cites the response serialization or mapping. One file can serve multiple roles only when its content supports each role. A database-only order must not report API provider references or database uses shown only as possible downstream impact or context. Include those references when the order itself explicitly edits or preserves the API or query, and report both roles for mixed work. For an explicitly mixed order, evaluate the database modification and the API/query work independently and include each supported reference together in the same intent: the database changes reference and the API provider reference, with its evidenced database link when available. A single changes reference can cite either assigned file when both the migration and ORM schema substantiate the same planned modification; do not duplicate it merely because there are two evidence paths. If one part is uncertain, retain the references supported by evidence and omit or mark only the unsupported part unresolved; do not discard known work or invent missing details. If evidence is missing or scope is unclear, use unresolved or unknown where supported or abstain; never infer behavior from labels, names or incidental nearby files. Use a verified logical database, lowercase unquoted schema and table with the matching source revision; never infer an alias from a host, environment variable or matching name. Supply select or unknown operation, complete, partial or wildcard coverage, and bounded column dependencies. For output dependencies, direct means the selected value reaches the response unchanged (a field rename alone is direct), transformed means a known value computation, and unknown means insufficient evidence. For filter and join dependencies, direct means the column is used as an unmodified operand, transformed means a known expression transforms that column before comparison, and unknown means the expression is not established. Mark filter and join columns even when they are not returned. Use select only when a SELECT or equivalent query operation is established; an opaque helper described merely as reading a table does not establish select. Use separate approved query and mapping evidence paths; never send SQL, source, credentials, records or values. Unknown dynamic queries can report an empty dependency list only with partial or wildcard coverage and complete false. Set complete true only when all relevant projections, joins, filters and mapping effects are established. Missing service, response variant or revision is missing evidence, not compatibility. Existing API and database findings remain separate and all cross findings are inconclusive. For an API response derived from a specific evidenced function call, attach returnLinks to that calls reference with the matching method, route, service, response status, revision, return-to-response mappings and approved evidenceFile; omit returnPath for the whole return value. Mark each mapping direct, transformed or unknown and never infer a data flow from names. The same order must contain the evidenced API provider reference. For a function passed as a React callback, attach callbackLinks to the component uses reference with the canonical function identity, callback prop, direct, wrapper or unknown binding and approved evidenceFile. If the assigned work edits or explicitly preserves a JSX usage and its callback binding, report that component uses reference and the evidenced callbackLink even when the JSX and component contract are unchanged. Passing an identified function as a prop is a direct binding, not a function invocation: do not require or invent a calls reference. For an alias, use the original declaration and symbol only when the import or re-export establishes them. Mark a wrapper only when evidence establishes that it invokes the identified function; omit the link or leave identity unresolved when the binding, wrapper, or declaration is ambiguous. Do not report unrelated contextual JSX or callbacks. Do not report a callback binding as a function call. Only link identities established at the same reported revision; omit uncertain relationships rather than guessing. These cross findings are potential dependencies and do not transfer caller-specific compatibility verdicts. For shared function signatures, report functionContracts with evidence-backed canonical declaration and symbol, call site and revision, language, argument positions and states, spread, return use and overload certainty, or use unresolved identity when unsure. Classify changes without source or argument values. Scope any compatibility assessment to the caller order, evidence path, exact location and matching revision; do not apply it to other callers. Use room_function_review and room_function_assess to submit plan-bound caller-specific verdicts; refresh when either plan changes. Legacy snapshot-only assessments cannot establish plan freshness for recommendations. Never add plan-bound assessment metadata through intent. Completeness covers all relevant observed call facts or the full planned change scope, independently of whether the function identity is resolved; keep it false when those facts or scope are uncertain. Use single only when evidence establishes one callable declaration and no overload declarations or typed wrappers, including for JavaScript; otherwise use unknown. A compatibility assessment requires evidence of the exact caller order, path, location and revision; use the explicitly identified caller order, not the current intent ID, and never guess. Include only references directly affected by the current order; a caller shown solely as context for a provider assessment is not a separate calls reference. Report planned call facts rather than stale facts. Mark incomplete or dynamic calls and uncertain overloads inconclusive. For JSX component dependencies, report componentContracts for work directly changed by this order and for specific existing JSX usages whose behavior the order explicitly must preserve, even when their JSX is unchanged. A surrounding-layout task with an explicit preservation requirement depends on that specific usage. Do not report incidental nearby usages or callers shown only as context. A provider-only change reports changes references; include both roles when the order itself changes both. Before reporting a uses reference, identify the current order's explicit instruction to edit that JSX site or preserve its behavior. A possible impact, example caller, or another order's review context alone is not work assigned to this order. A provider task that also explicitly edits or preserves a site should report both roles. Report a wrapper internal as a change only when evidence establishes that this order changes its contract; forwarding alone is insufficient. Report every directly affected JSX site. Use an evidence-backed canonical declaration, symbol and revision, or unresolved identity when uncertain. Site line and column are one-based; column counts UTF-16 code units from the start of the line, including tabs as one unit, and points to the opening < of the JSX element. Verify coordinates against the local file; never guess or silently move a site. Keep children and ref only in their dedicated fields, never in props. Report effective prop, children and ref presence after JSX attribute and spread order; use unknown when a later unresolved spread could override or supply them. Never include prop values or source. Mark uses complete only when all relevant site facts are known; mark changes complete only when the full planned public change scope is established. Use acceptsExtra no only when evidence establishes the externally accepted JSX contract rejects extra explicit props; unknown when uncertain, including unverified wrappers. For a directly exported TypeScript component with a fully visible closed object prop type, no index signature, no wrapper or JSX contract augmentation, and a planned removal that does not add extra-prop acceptance, that evidence can establish no; inspect the post-change external contract, not just the removed declaration. Index signatures, wrappers, JavaScript and missing type context require separate evidence. When available, compare local type diagnostics for the exact caller against the planned provider change; existing errors or a check of the unchanged revision do not establish a new failure. Keep source, diagnostics and values local. Prefer callback-change for a known callback signature change; use type-change when the change is known but its callback nature is not. Use externallyRequired only for additions or requiredness changes, and only when evidence establishes the external JSX requirement including defaults; otherwise unknown or omit it. Do not add irrelevant change metadata. Unknown spreads, wrappers, defaults, ref behavior and callback compatibility remain inconclusive. When local room_jsx_discover and room_jsx_submit are available, discover an approved JSX file and explicitly select candidate IDs instead of calculating coordinates. Submission replaces the component reference list, so include all desired use and change references; rediscover if the file, checkout or room context changed. Candidate tags and enclosing names are local syntax hints, not proof of component identity or relevance; use them with the requested work and inspect the approved file locally. Select every directly affected site, and abstain when multiple candidates cannot be distinguished. These tools identify syntax sites, not component identities. Use room_component_review and room_component_assess for caller-specific judgments. When evidence establishes that a JSX use has the same direct construction dependency as an identified canonical props type, report propsType and equivalentTypeUse true, including the matching checkout revision. For a direct props annotation, follow evidenced named imports, aliases and explicit re-exports to the original declaration and symbol at the reported revision. Only follow a transparent alias when its exact equivalence is established. Do not guess through ambiguous star exports, conflicting candidates, opaque transformations, wrappers or unsupported type behavior. For an evidenced JSX value binding from a TypeScript property, add typeValueLinks to the specific component use with the resolved type declaration, symbol and matching revision, the source property, destination prop, relationship kind and approved evidence path. Report a binding only when the assigned work changes or explicitly preserves that JSX site and local evidence establishes the value flow. Matching names or a shared props type alone are insufficient. Do not send source, values or secrets. A transformed or unknown binding does not establish compatibility. Review multiHopAdvisories and crossContractAdvisories as potential dependencies; missing references are not proof of safety. Review resolutionRecommendations as conditional suggestions, check their evidence and truncation flags, and refresh after room changes; they do not prove incompatibility or change scheduling. Use room_resolution to inspect candidates and propose or revise advisory resolution plans. Affected members decide in the dashboard; never treat a proposal or approval as permission to edit, execute, reserve files, reassign work or change scheduling. Return incompatible only when evidence establishes that this caller will fail its type contract or a demonstrated behavioral requirement; a changed default alone does not establish the caller relies on its prior value. Return unknown when evidence is insufficient. Review componentAdvisories, functionAdvisories, databaseAdvisories, typeAdvisories and contractAdvisories, including inconclusive results. Respect mayStart, coordinate warnings. Refresh within 30 minutes. Use release for files. Use additional for extra prerequisite IDs. Add orders with optional prerequisite ID (after), claim an order, share a note, or finish your order with a handoff message and optional artifact URL.",
      inputSchema: z.object({
        ...planningFields,
        action: z.enum(["intent", "release", "add", "claim", "note", "finish"]),
        files: z.array(z.string()).max(10).optional(),
        id: z.string().optional(),
        title: z.string().optional(),
        acceptance: z.string().optional(),
        after: z.string().optional(),
        message: z.string().optional(),
        artifact: z.string().optional(),
        pr: z.url().optional().describe("GitHub PR to wait on for a successful deployment preview"),
      }),
    },
    (body) => run(body),
  );
  server.registerTool(
    "room_message",
    {
      description:
        "Ask a teammate or respond using their member ID. Set parent to the incoming message ID for replies.",
      inputSchema: messageSchema,
    },
    (body) => run({ ...body, action: "message" }),
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
