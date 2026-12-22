import { createHmac } from "node:crypto";
import type { PrivateMember } from "./types.ts";
export function reviewCandidateId(member: PrivateMember, context: unknown) {
  return createHmac("sha256", member.credential).update(JSON.stringify(context)).digest("hex");
}
