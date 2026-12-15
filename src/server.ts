// The War Room MCP server: one set of tools for every agent (Claude Code, Codex, Cursor, Gemini...).
// Every tool syncs with the room first, so it reads the latest state, and again after writing.
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { agentName, repoRoot } from "./git.ts";
import { CHANNEL_INSTRUCTIONS, startLive } from "./live.ts";
import * as room from "./room.ts";
import * as tools from "./tools.ts";

export const VERSION = "2.4.0";

type Result = { content: { type: "text"; text: string }[] };
const text = (t: string): Result => ({ content: [{ type: "text", text: t }] });

/** Run a tool that works on the room: refuse outside a room, sync before and after. */
async function inRoom(
  run: (root: string, c: room.RoomConfig, error?: string) => string | Promise<string>,
): Promise<Result> {
  const root = repoRoot();
  room.setAgent(agentName());
  const before = room.readRoom(root);
  if (!before) return text(new room.NotInRoom().message);
  const { error } = await room.sync(root);
  const out = await run(root, room.readRoom(root) ?? before, error);
  const after = await room.sync(root);
  return text(
    after.error && !error ? `${out}\n\n(Saved here; it reaches the room when War Room is reachable again.)` : out,
  );
}

/** Run a tool that sets up membership (create, join, leave). */
async function setup(run: (root: string) => Promise<string>): Promise<Result> {
  room.setAgent(agentName());
  return text(await run(repoRoot()));
}

const label = z.string().trim().min(1);

// Live pushes are for Claude Code only (its plugin config sets WARROOM_AGENT=Claude); other agents read
// messages with the inbox tool. WARROOM_LIVE=0 turns the checking off, WARROOM_LIVE=1 forces it on.
const live = (process.env.WARROOM_LIVE ?? (agentName() === "Claude" ? "1" : "0")) === "1";

function makeServer(): McpServer {
  const server = new McpServer(
    { name: "warroom", version: VERSION },
    // claude/channel lets the server push teammates' urgent messages into a running Claude Code session.
    { capabilities: { tools: {}, experimental: { "claude/channel": {} } }, instructions: CHANNEL_INSTRUCTIONS },
  );
  if (live)
    server.server.oninitialized = () => {
      startLive((content, meta) =>
        server.server.notification({ method: "notifications/claude/channel", params: { content, meta } }),
      );
    };

  server.registerTool(
    "create",
    {
      description:
        "Create a War Room for the team and get a 6-character code teammates join with. The room holds the goal, decisions, owners, blockers, tasks, conflicts, and a live feed of what each teammate's agent is doing.",
      inputSchema: z.object({ name: label.max(80).describe("Room name, such as the project's name") }),
    },
    ({ name }) => setup((root) => tools.createRoom(root, name)),
  );

  server.registerTool(
    "join",
    {
      description:
        "Join a teammate's War Room by its code (such as K7Q2XM). Pass name only when the user gives one (as in /warroom:join K7Q2XM Sam); otherwise the git name is used.",
      inputSchema: z.object({
        code: label,
        name: label.max(60).optional().describe("The name to show in the room"),
      }),
    },
    ({ code, name }) => setup((root) => tools.joinRoom(root, code, name)),
  );

  server.registerTool(
    "leave",
    { description: "Leave the War Room on this checkout. The room keeps its history.", inputSchema: z.object({}) },
    () => setup((root) => tools.leaveRoom(root)),
  );

  server.registerTool(
    "room",
    {
      description:
        "Show the War Room: who is working on what right now, the recent feed, and exactly what this person shares. Can also turn sharing of prompts, replies or file names on or off.",
      inputSchema: z.object({
        share_prompts: z.boolean().optional(),
        share_replies: z.boolean().optional(),
        share_files: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
    },
    ({ share_prompts, share_replies, share_files, limit }) =>
      inRoom((root, c, error) => {
        const share = { prompts: share_prompts, replies: share_replies, files: share_files };
        const changed = Object.fromEntries(Object.entries(share).filter(([, v]) => v !== undefined));
        const now = Object.keys(changed).length ? (room.setShare(root, changed) ?? c) : c;
        return tools.showRoom(root, now, limit, error);
      }),
  );

  server.registerTool(
    "status",
    {
      description:
        "Tell the room, in one short line, what you are working on now (for example 'Moving auth to Clerk, touching src/auth'). Call it when you start a substantial task. No code, no secrets.",
      inputSchema: z.object({ text: label.max(300) }),
    },
    ({ text: t }) => inRoom((root) => tools.status(root, t)),
  );

  server.registerTool(
    "brief",
    {
      description:
        "Short project brief: blockers, goal, tasks, owners, open conflicts, recent decisions, and who is on what. Read it before making product or design changes.",
      inputSchema: z.object({}),
    },
    () => inRoom((root, c, error) => tools.brief(root) + tools.briefLive(root, c, error)),
  );

  server.registerTool(
    "decide",
    {
      description:
        "Log a team decision to the War Room and check it against earlier ones. Use for choices the team should stick to: design, stack, scope, naming.",
      inputSchema: z.object({
        text: label.describe("The decision, as one short sentence"),
        area: z.string().optional().describe("Optional short label for the part of the project, such as ui or backend"),
        source: z
          .enum(["decide", "agent"])
          .optional()
          .describe("agent when you log something the user told you, decide for /warroom:decide"),
      }),
    },
    ({ text: t, area, source }) => inRoom((root) => tools.decide(root, t, area, source)),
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
    ({ decision_id, ...verdict }) => inRoom((root) => tools.recordCheck(root, decision_id, verdict)),
  );

  server.registerTool(
    "conflicts",
    {
      description:
        "Check decisions that were never compared (such as teammates' new ones), then list unresolved conflicts.",
      inputSchema: z.object({}),
    },
    () => inRoom((root) => tools.conflicts(root)),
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
    ({ id, choice, text: t }) => inRoom((root) => tools.resolve(root, id, choice, t)),
  );

  server.registerTool(
    "owner",
    {
      description:
        "Assign an owner to an area of the project (area and person), or view owners (area only, or nothing for all).",
      inputSchema: z.object({ area: z.string().optional(), person: z.string().optional() }),
    },
    ({ area, person }) => inRoom((root) => tools.owner(root, area, person)),
  );

  server.registerTool(
    "blocked",
    {
      description: "Log a blocker. Open blockers appear first in every brief.",
      inputSchema: z.object({ text: label, area: z.string().optional() }),
    },
    ({ text: t, area }) => inRoom((root) => tools.blocked(root, t, area)),
  );

  server.registerTool(
    "unblock",
    { description: "Clear an open blocker by its id (such as b-1a2b3c4d).", inputSchema: z.object({ id: z.string() }) },
    ({ id }) => inRoom((root) => tools.unblock(root, id)),
  );

  server.registerTool(
    "goal",
    {
      description: "Set the project goal in one line, or read it when no text is given.",
      inputSchema: z.object({ text: z.string().optional() }),
    },
    ({ text: t }) => inRoom((root) => tools.goal(root, t)),
  );

  server.registerTool(
    "task",
    {
      description:
        "Add a task to the room's plan: a deliverable, who it's for, and an observable acceptance criterion. Read the brief first so you don't duplicate one.",
      inputSchema: z.object({
        title: label.max(200),
        assignee: z.string().max(60).optional(),
        acceptance: z.string().max(300).optional().describe("How anyone can tell it's done"),
        after: z.string().optional().describe("The id of a task that must be done first"),
      }),
    },
    ({ title, assignee, acceptance, after }) => inRoom((root) => tools.task(root, title, assignee, acceptance, after)),
  );

  server.registerTool(
    "task_status",
    {
      description:
        "Mark a task active when you start it, or done after verifying its acceptance criterion. For done, say how you checked in proof. If the work is in a pull request, use handoff instead.",
      inputSchema: z.object({
        id: z.string(),
        status: z.enum(["todo", "active", "done"]),
        proof: z.string().max(300).optional().describe("How you checked it: a URL, a test command and its result"),
      }),
    },
    ({ id, status, proof }) => inRoom((root) => tools.taskStatus(root, id, status, proof)),
  );

  server.registerTool(
    "assign",
    {
      description: "Give a task to a person (for example after the coordinator suggests it and the user agrees).",
      inputSchema: z.object({ id: z.string(), person: label.max(60) }),
    },
    ({ id, person }) => inRoom((root) => tools.assign(root, id, person)),
  );

  server.registerTool(
    "handoff",
    {
      description:
        "Finish a task with its GitHub pull request. War Room looks up the PR's preview deployment and gives the room the link, so teammates can check the work.",
      inputSchema: z.object({ id: z.string(), pr: z.string().describe("The pull request's GitHub link") }),
    },
    ({ id, pr }) => inRoom((root) => tools.handoff(root, id, pr)),
  );

  server.registerTool(
    "coordinate",
    {
      description:
        "Ask the room's coordinator what should happen next: who settles each conflict, which blockers to clear, which tasks wait on others, who should take unassigned tasks, and which done tasks lack proof. It never changes anything; with notify, each suggestion is sent to the person it's for.",
      inputSchema: z.object({
        notify: z
          .boolean()
          .optional()
          .describe("Send each suggestion to the person it's for. Only when the user asks."),
      }),
    },
    ({ notify }) => inRoom((root, c) => tools.coordinate(root, c, notify)),
  );

  server.registerTool(
    "send",
    {
      description:
        "Message a teammate's agent (by the person's name, or an area they own), or the whole room. Use it to ask a question only they can answer, warn them you changed something they rely on, flag a conflict, or ask for a review. Keep it to what they need; no code or secrets.",
      inputSchema: z.object({
        to: z
          .string()
          .max(80)
          .describe('A teammate\'s name, an area such as "backend", or "room". Leave empty when replying.'),
        kind: z.enum(["question", "answer", "heads_up", "conflict", "dependency", "review_request", "proposal"]),
        text: label.max(1500),
        priority: z
          .enum(["next", "now"])
          .optional()
          .describe("now interrupts their agent mid-task: only for a question, conflict or dependency that can't wait"),
        reply_to: z.string().optional().describe("The id of the message you are answering"),
        files: z.array(z.string()).max(10).optional().describe("Project paths the message is about"),
      }),
    },
    (draft) => inRoom((root, c) => tools.send(root, c, draft)),
  );

  server.registerTool(
    "inbox",
    {
      description: "Read messages from teammates' agents from the last day.",
      inputSchema: z.object({}),
    },
    () => inRoom((root, c) => tools.inbox(root, c)),
  );

  return server;
}

// Claude Code registers a channel only on the 2025 MCP handshake (a server that negotiates revision
// 2026-07-28 can't deliver channel events), so with live pushes on, serve that era directly.
if (live) await makeServer().connect(new StdioServerTransport());
else serveStdio(makeServer);
