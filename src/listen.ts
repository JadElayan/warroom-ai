import { resolve } from "node:path";
import { advise } from "../rooms/coordinator.ts";
import { connected, change, board } from "./connection.ts";
import { monitor, addresses } from "./native.ts";
import { claudeReply, codexReply, responder } from "./adapters.ts";
const [agent, ...paths] = process.argv.slice(3);
if (!["codex", "claude"].includes(agent ?? "") || !addresses().size)
  throw Error("Choose codex or claude and set WARROOM_TRUST to the member IDs allowed to trigger replies.");
for (const path of paths.length ? paths : ["."]) {
  const dir = resolve(path),
    b = connected(dir);
  monitor(
    dir,
    b,
    responder(
      agent === "codex" ? codexReply : claudeReply,
      (body) => change(b, "act", body),
      process.env.WARROOM_COORDINATOR === "1"
        ? async () => {
            const room = await board(b);
            if (room.members[0]?.id !== b.member) throw Error("Host membership required");
            return advise(room, "goal deadline decisions blockers split");
          }
        : undefined,
    ),
  );
  console.log("Listening as " + b.member + " via " + String(agent) + " in " + b.room);
}
