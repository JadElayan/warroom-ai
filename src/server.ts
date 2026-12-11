import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { repoRoot } from "./git.ts";
import * as tools from "./tools.ts";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

// Resolved per call, so a long-running server follows the project it is launched for.
const root = () => repoRoot();

serveStdio(() => {
  const server = new McpServer({ name: "warroom", version: "0.1.0" }, { capabilities: { tools: {} } });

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
    async ({ text: t, area, source }) => text(tools.decide(root(), t, area, source)),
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
