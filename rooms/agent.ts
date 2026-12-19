import { preflight } from "./preflight.ts";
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
    "room_update",
    {
      description:
        "Before edits use action intent with claimed id, topics, needs and provides (shared interface names), optional approved relative files and minutes. For APIs include only contracts directly affected by the order, with evidence-backed method, route, service when known, role, nested fields and an approved evidenceFile separate from reserved files. Consumers list fields they will use; providers list changed fields, including old and new paths for renames. Use unknown impact or abstain when evidence is insufficient. Set fieldsComplete only when the entire relevant use or impact is established; a field removal alone does not establish other behavior is unchanged, while an explicit guarantee of unchanged external behavior can establish completeness. Never send source or secrets. For shared TypeScript types, include typeContracts with evidence-backed declaration path and symbol, or unresolved identity, use mode and properties or planned changes. Evidence paths are not reserved files. For nested reads and construction, report the most specific accessed or constructed leaf paths; include a parent when it is independently used. For whole-type keyof or mapped types, use type-level mode and do not enumerate current keys unless the expression selects particular properties. Mark uses complete only when all relevant dependencies, including whole-object or dynamic use, are established. Mark changes complete only when the full set of type changes is established; a single requested change alone does not establish that no others are planned. Use false when scope is uncertain, and true when evidence establishes exhaustive scope. A closed function with only statically named reads or a fully visible object literal can be exhaustive when the request preserves those uses; returning the constructed object alone is not evidence of additional uses. Keep complete false when unresolved computed keys, spreads, opaque whole-object escapes, missing files or unspecified future accesses can add dependencies. Review typeAdvisories and contractAdvisories, including inconclusive results. Respect mayStart, coordinate warnings. Refresh within 30 minutes. Use release for files. Use additional for extra prerequisite IDs. Add orders with optional prerequisite ID (after), claim an order, share a note, or finish your order with a handoff message and optional artifact URL.",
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
