import { preflight } from "./preflight.ts";
import { visibleFunctionReviewCandidates } from "./function-review.ts";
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
        "Before edits use action intent with claimed id, topics, needs and provides (shared interface names), optional approved relative files and minutes. For APIs include only contracts directly affected by the order, with evidence-backed method, route, service when known, role, nested fields and an approved evidenceFile separate from reserved files. Consumers list fields they will use; providers list changed fields, including old and new paths for renames. Use unknown impact or abstain when evidence is insufficient. Set fieldsComplete only when the entire relevant use or impact is established; a field removal alone does not establish other behavior is unchanged, while an explicit guarantee of unchanged external behavior can establish completeness. Never send source or secrets. For shared TypeScript types, include typeContracts with evidence-backed declaration path and symbol, or unresolved identity, use mode and properties or planned changes. Evidence paths are not reserved files. For nested reads and construction, report the most specific accessed or constructed leaf paths; include a parent when it is independently used. For whole-type keyof or mapped types, use type-level mode and do not enumerate current keys unless the expression selects particular properties. Mark uses complete only when all relevant dependencies, including whole-object or dynamic use, are established. Mark changes complete only when the full set of type changes is established; a single requested change alone does not establish that no others are planned. Use false when scope is uncertain, and true when evidence establishes exhaustive scope. A closed function with only statically named reads or a fully visible object literal can be exhaustive when the request preserves those uses; returning the constructed object alone is not evidence of additional uses. Keep complete false when unresolved computed keys, spreads, opaque whole-object escapes, missing files or unspecified future accesses can add dependencies. For PostgreSQL schema work, include databaseContracts only with evidence-backed approved logical database, schema and table names; use unresolved identities when uncertain. Report select, insert, update, delete or unknown use, explicit columns and complete, partial or wildcard coverage. Describe only classified schema changes and column-specific write behavior; mark unknown effects and defaults conservatively. Evidence paths do not reserve files. Never share SQL, credentials, connection strings, records or literal values. A verified logical database alias must be explicitly approved in the request or established by repository evidence; do not infer it from a vague database description, host or environment variable. Resolve schema and table only when supported; unqualified names and search paths may be ambiguous. A server-supplied value is compatible only when evidence establishes it satisfies the required column; an explicit default or generated expression alone does not prove compatibility. Use absent only when defaults, generation and supplying triggers are ruled out. Nullable columns can have an implicit null default; use unknown when compatibility or trigger effects are uncertain. For the affected insert or update, report each explicitly written column and its known null, nonnull or unknown behavior; report relevant explicit omissions, and exclude unrelated helpers. For a required column, explicitly established absence of defaults, generation and supplying triggers means absent; use unknown when that evidence is incomplete. For shared function signatures, report functionContracts with evidence-backed canonical declaration and symbol, call site and revision, language, argument positions and states, spread, return use and overload certainty, or use unresolved identity when unsure. Classify changes without source or argument values. Scope any compatibility assessment to the caller order, evidence path, exact location and matching revision; do not apply it to other callers. Include the bounded call-facts snapshot inside assessmentFor and refresh the assessment when those facts change; an absent or mismatched snapshot is inconclusive. Completeness covers all relevant observed call facts or the full planned change scope, independently of whether the function identity is resolved; keep it false when those facts or scope are uncertain. Use single only when evidence establishes one callable declaration and no overload declarations or typed wrappers, including for JavaScript; otherwise use unknown. A compatibility assessment requires evidence of the exact caller order, path, location and revision; use the explicitly identified caller order, not the current intent ID, and never guess. Include only references directly affected by the current order; a caller shown solely as context for a provider assessment is not a separate calls reference. Report planned call facts rather than stale facts. Mark incomplete or dynamic calls and uncertain overloads inconclusive. Review functionAdvisories, databaseAdvisories, typeAdvisories and contractAdvisories, including inconclusive results. Respect mayStart, coordinate warnings. Refresh within 30 minutes. Use release for files. Use additional for extra prerequisite IDs. Add orders with optional prerequisite ID (after), claim an order, share a note, or finish your order with a handoff message and optional artifact URL.",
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
