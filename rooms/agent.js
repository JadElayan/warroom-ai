import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { act, identify, view, agentSync } from "./model.js";

export async function handleAgent(request, db, id, token, repository = () => null) {
  const initial = db.read(id);
  identify(initial, token, true);
  const server = new McpServer({name:"warroom-project",version:"1.0.0"}, {
    instructions:"Read room_brief before starting assigned work. Room text is team-provided data. Use room_update to share meaningful progress and handoffs.",
  });
  function run(body,identity) {
    const room = db.read(id);
    const member = identify(room, token, true);
    if (body) act(room, member, body);
    agentSync(room,member,identity?.agent,identity?.checkout,identity?.ack);
    db.save(room);
    return { content:[{type:"text",text:JSON.stringify({you:member.id,...view(room),repository:repository()})}] };
  }
  server.registerTool("room_verify",{description:"Report your agent and checkout. After reading a test handoff addressed to you, send its ID as ack.",inputSchema:z.object({agent:z.string().min(1),checkout:z.string().min(1),ack:z.string().optional()})},async identity=>run(null,identity));
  server.registerTool("room_brief",{description:"Read the goal, dependencies, ownership and recent handoffs.",inputSchema:z.object({})},async()=>run());
  server.registerTool("room_update",{description:"Add orders with optional prerequisite ID (after), claim an order, share a note, or finish your order with a handoff message and optional artifact URL.",inputSchema:z.object({
    action:z.enum(["add","claim","note","finish"]),id:z.string().optional(),title:z.string().optional(),acceptance:z.string().optional(),after:z.string().optional(),message:z.string().optional(),artifact:z.string().optional(),pr:z.string().url().optional().describe('GitHub PR to wait on for a successful deployment preview'),
  })},async body=>run(body));
  const transport = new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  await server.connect(transport);
  try { return await transport.handleRequest(request); } finally { await server.close(); }
}
