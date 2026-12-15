import { createHash } from "node:crypto";
import { activity, flush, readRoom } from "./room.ts";

// Keep arbitrary role names, delegated tasks, identifiers and model output local.
export async function reportSubagent(root: string, agent: string, start: boolean, id: unknown, role: unknown) {
  if (typeof id !== "string" || !id.trim() || id.length > 200 || !readRoom(root)) return false;
  const key = createHash("sha256").update(id).digest("hex").slice(0, 16);
  const name =
    typeof role === "string" &&
    /^(explore|plan|general-purpose|code-reviewer|reviewer|worker|researcher|tester|executor|builder|designer)$/i.test(
      role,
    )
      ? role
      : "Agent";
  activity(root, "status", { text: ["Subagent " + (start ? "started" : "finished"), name, key].join(" · ") }, agent);
  await flush(root);
  return true;
}
