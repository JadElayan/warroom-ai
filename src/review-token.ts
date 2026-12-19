import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localDir } from "./connection.ts";

function key(root: string, create: boolean): Buffer | undefined {
  const dir = localDir(root);
  const path = join(dir, "review.key");
  if (create && !existsSync(path)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = join(dir, "review-" + randomUUID());
    try {
      writeFileSync(temp, randomBytes(32), { mode: 0o600, flag: "wx" });
      try {
        linkSync(temp, path);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    } finally {
      rmSync(temp, { force: true });
    }
  }
  return existsSync(path) ? readFileSync(path) : undefined;
}

export function reviewToken(root: string, decision: string, candidates: string[]): string {
  const secret = key(root, true);
  if (!secret) throw Error("Cannot create review key.");
  const payload = Buffer.from(JSON.stringify({ decision, candidates })).toString("base64url");
  return payload + "." + createHmac("sha256", secret).update(payload).digest("base64url");
}

export function reviewCandidates(root: string, decision: string, token: string): string[] | undefined {
  const secret = key(root, false);
  const parts = token.split(".");
  const payload = parts[0];
  const signature = parts[1];
  if (!secret || parts.length !== 2 || !payload || !signature || token.length > 20000) return;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
  try {
    const data: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data || typeof data !== "object") return;
    const value = data as Record<string, unknown>;
    if (
      value.decision !== decision ||
      !Array.isArray(value.candidates) ||
      value.candidates.length > 150 ||
      !value.candidates.every((id: unknown) => typeof id === "string")
    )
      return;
    return value.candidates;
  } catch {
    return;
  }
}
