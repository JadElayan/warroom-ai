import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { agentName, repoRoot } from "./git.ts";
import { setAgent } from "./log.ts";
import * as tools from "./tools.ts";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

serveStdio(() => {
  const server = new McpServer({ name: "warroom", version: "1.1.0" }, { capabilities: { tools: {} } });

  // Resolved per call, so a long-running server follows the project it is launched for,
  // and records which agent (Claude, Codex...) wrote each line.
  const root = () => {
    setAgent(agentName(server.server.getClientVersion()?.name));
    return repoRoot();
  };

  server.registerTool(
    "decide",
    {
      description:
        "Log a team decision to the shared War Room log (.warroom/log.jsonl). Use for choices the team should stick to: design, stack, scope, naming.",
      inputSchema: z.object({
        text: z.string().min(1).describe("The decision, as one short sentence"),
        area: z.string().optional().describe("Optional short label for the part of the project, such as ui or backend"),
        source: z.enum(["decide", "agent"]).optional().describe("agent when you log something a teammate told you, decide for /decide"),
      }),
    },
    async ({ text: t, area, source }) => text(await tools.decide(root(), t, area, source)),
  );

  server.registerTool(
    "record_check",
    {
      description:
        "Report your verdict after War Room asked you to check a decision for conflicts (CONFLICT CHECK NEEDED). Follow the instructions it gave you.",
      inputSchema: z.object({
        decision_id: z.string(),
        reason: z.string().describe("One sentence naming both claims"),
        conflict: z.boolean(),
        confidence: z.number().min(0).max(1),
        conflicting_decision_id: z.string().nullable().describe("The exact id of the earlier decision, or null"),
      }),
    },
    async ({ decision_id, ...verdict }) => text(tools.recordCheck(root(), decision_id, verdict)),
  );

  server.registerTool(
    "conflicts",
    {
      description:
        "Check decisions that were never compared (for example ones pulled from teammates through git), then list unresolved conflicts.",
      inputSchema: z.object({}),
    },
    async () => text(await tools.conflicts(root())),
  );

  server.registerTool(
    "resolve",
    {
      description: "Resolve a conflict by id: keep A, keep B, or other with new text. The outcome is saved as a team decision.",
      inputSchema: z.object({
        id: z.string(),
        choice: z.enum(["A", "B", "other", "a", "b", "OTHER"]),
        text: z.string().optional().describe("Required when choice is other"),
      }),
    },
    async ({ id, choice, text: t }) => text(tools.resolve(root(), id, choice, t)),
  );

  server.registerTool(
    "owner",
    {
      description: "Assign an owner to an area of the project (area and person), or view owners (area only, or nothing for all).",
      inputSchema: z.object({ area: z.string().optional(), person: z.string().optional() }),
    },
    async ({ area, person }) => text(tools.owner(root(), area, person)),
  );

  server.registerTool(
    "blocked",
    {
      description: "Log a blocker. Open blockers appear first in every brief.",
      inputSchema: z.object({ text: z.string().min(1), area: z.string().optional() }),
    },
    async ({ text: t, area }) => text(tools.blocked(root(), t, area)),
  );

  server.registerTool(
    "unblock",
    {
      description: "Clear an open blocker by its id (such as b-1a2b3c).",
      inputSchema: z.object({ id: z.string() }),
    },
    async ({ id }) => text(tools.unblock(root(), id)),
  );

  server.registerTool(
    "goal",
    {
      description: "Set the project goal in one line, or read it when no text is given.",
      inputSchema: z.object({ text: z.string().optional() }),
    },
    async ({ text: t }) => text(tools.goal(root(), t)),
  );

  server.registerTool(
    "brief",
    {
      description:
        "Short project brief: blockers, goal, owners, open questions, recent decisions. Read it before making product or design changes.",
      inputSchema: z.object({}),
    },
    async () => text(tools.brief(root())),
  );

  return server;
});
