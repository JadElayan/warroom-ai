import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { agentName, repoRoot } from "./git.ts";
import { append, getAgent, loadState, readEvents, setAgent } from "./log.ts";
import { sync } from "./room.ts";
import { registerRooms } from "./rooms.ts";
import * as roomTools from "./roomtools.ts";
import * as tools from "./tools.ts";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

/** After a tool writes to the log, send it to the live room (if any) and pull teammates' news. */
async function live(root: string, t: string) {
  await sync(root);
  return text(t);
}

serveStdio(() => {
  const server = new McpServer({ name: "warroom", version: "1.3.0" }, { capabilities: { tools: {} } });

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
        source: z
          .enum(["decide", "agent"])
          .optional()
          .describe("agent when you log something a teammate told you, decide for /decide"),
      }),
    },
    async ({ text: t, area, source }) => {
      const r = root();
      await sync(r);
      return live(r, await tools.decide(r, t, area, source));
    },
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
    async ({ decision_id, ...verdict }) => {
      const r = root();
      return live(r, await tools.recordCheck(r, decision_id, verdict));
    },
  );

  server.registerTool(
    "conflicts",
    {
      description:
        "Check decisions that were never compared (for example ones pulled from teammates through git), then list unresolved conflicts.",
      inputSchema: z.object({}),
    },
    async () => {
      const r = root();
      await sync(r);
      return live(r, await tools.conflicts(r));
    },
  );

  server.registerTool(
    "resolve",
    {
      description:
        "Resolve a conflict by id: keep A, keep B, or other with new text. The outcome is saved as a team decision.",
      inputSchema: z.object({
        id: z.string(),
        choice: z.enum(["A", "B", "other", "a", "b", "OTHER"]),
        text: z.string().optional().describe("Required when choice is other"),
      }),
    },
    async ({ id, choice, text: t }) => {
      const r = root();
      return live(r, await tools.resolve(r, id, choice, t));
    },
  );

  server.registerTool(
    "owner",
    {
      description:
        "Assign an owner to an area of the project (area and person), or view owners (area only, or nothing for all).",
      inputSchema: z.object({ area: z.string().optional(), person: z.string().optional() }),
    },
    async ({ area, person }) => {
      const r = root();
      return live(r, await tools.owner(r, area, person));
    },
  );

  server.registerTool(
    "blocked",
    {
      description: "Log a blocker. Open blockers appear first in every brief.",
      inputSchema: z.object({ text: z.string().min(1), area: z.string().optional() }),
    },
    async ({ text: t, area }) => {
      const r = root();
      return live(r, await tools.blocked(r, t, area));
    },
  );

  server.registerTool(
    "unblock",
    {
      description: "Clear an open blocker by its id (such as b-1a2b3c).",
      inputSchema: z.object({ id: z.string() }),
    },
    async ({ id }) => {
      const r = root();
      return live(r, await tools.unblock(r, id));
    },
  );

  server.registerTool(
    "goal",
    {
      description: "Set the project goal in one line, or read it when no text is given.",
      inputSchema: z.object({ text: z.string().optional() }),
    },
    async ({ text: t }) => {
      const r = root();
      return live(r, await tools.goal(r, t));
    },
  );

  server.registerTool(
    "brief",
    {
      description:
        "Short project brief: blockers, goal, owners, open questions, recent decisions. Read it before making product or design changes.",
      inputSchema: z.object({}),
    },
    async () => {
      const r = root();
      const live = await roomTools.briefSection(r);
      return text(tools.brief(r) + live);
    },
  );

  server.registerTool(
    "live_create",
    {
      description:
        "Create a live War Room for the team and get a short code teammates join with. From then on every teammate's agent shares a distilled live feed (what each person is working on, files being edited, decisions, blockers, conflicts) in real time, not only through git.",
      inputSchema: z.object({
        relay: z
          .string()
          .optional()
          .describe("Only for a self-hosted relay: its address, such as http://192.168.1.20:7422"),
      }),
    },
    async ({ relay }) => {
      const r = root();
      return text(await roomTools.create(r, getAgent(), relay));
    },
  );

  server.registerTool(
    "live_join",
    {
      description: "Join a teammate's live War Room by its code (such as K7Q2XM).",
      inputSchema: z.object({
        code: z.string().min(1),
        relay: z.string().optional().describe("Only for a self-hosted relay: its address"),
      }),
    },
    async ({ code, relay }) => {
      const r = root();
      return text(await roomTools.join(r, code, getAgent(), relay));
    },
  );

  server.registerTool(
    "live_leave",
    { description: "Leave the live War Room. The git log keeps working as before.", inputSchema: z.object({}) },
    async () => {
      const r = root();
      return text(await roomTools.leave(r, getAgent()));
    },
  );

  server.registerTool(
    "live",
    {
      description:
        "Show the live War Room: who is working on what right now, the recent feed, and exactly what this person shares. Can also turn sharing of prompts, replies or file names on or off.",
      inputSchema: z.object({
        share_prompts: z.boolean().optional(),
        share_replies: z.boolean().optional(),
        share_files: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
    },
    async ({ share_prompts, share_replies, share_files, limit }) => {
      const share = Object.fromEntries(
        Object.entries({ prompts: share_prompts, replies: share_replies, files: share_files }).filter(
          ([, v]) => v !== undefined,
        ),
      );
      return text(await roomTools.show(root(), { share, limit }));
    },
  );

  server.registerTool(
    "status",
    {
      description:
        "Tell the live room, in one short line, what you are working on now (for example 'Moving auth to Clerk, touching src/auth'). Call it when you start a substantial task. No code, no secrets.",
      inputSchema: z.object({ text: z.string().min(1).max(300) }),
    },
    async ({ text: t }) => {
      const r = root();
      return text(await roomTools.status(r, t, getAgent()));
    },
  );

  const label = z.string().trim().min(1).max(240);
  server.registerTool(
    "kickoff",
    {
      description: "Set the project goal and create assigned work orders in one call. Read the brief first.",
      inputSchema: z.object({
        goal: label,
        orders: z
          .array(
            z.object({
              title: label,
              assignee: label,
              acceptance: label.describe("Observable completion criterion"),
            }),
          )
          .min(1)
          .max(20),
      }),
    },
    async ({ goal, orders }) => {
      const dir = root();
      const previous = readEvents(dir).find(
        (e) => e.type === "kickoff" && e.text === goal && JSON.stringify(e.orders) === JSON.stringify(orders),
      );
      const plan = previous ?? append(dir, { type: "kickoff", text: goal, orders });
      return text(orders.map((o, i) => `${plan.id}/${i + 1} · ${o.assignee} · ${o.title}`).join("\n"));
    },
  );

  server.registerTool(
    "order_progress",
    {
      description:
        "Mark an assigned work order active before starting or done after verifying its acceptance criterion.",
      inputSchema: z.object({ id: label, status: z.enum(["active", "done"]) }),
    },
    async ({ id, status }) => {
      const dir = root();
      const order = loadState(dir).orders.get(id);
      if (!order) return text("Unknown work order. Read brief for current IDs.");
      if (order.status === "done" || order.status === status) return text(`${id} is already ${order.status}.`);
      append(dir, { type: "progress", order_id: id, status });
      return text(`${id} · ${status} · ${order.title}`);
    },
  );

  registerRooms(server, root);
  return server;
});
