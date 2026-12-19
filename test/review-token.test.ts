import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { localDir } from "../src/connection.ts";
import { reviewCandidates, reviewToken } from "../src/review-token.ts";
import { tmp } from "./helpers.ts";

test("review keys initialize concurrently, persist across processes and have private permissions", async () => {
  const root = tmp("review-key");
  const script = `import { reviewToken } from ${JSON.stringify(new URL("../src/review-token.ts", import.meta.url).href)};
process.on("message", () => { process.send?.(reviewToken(process.argv[1], "d-000001", ["d-000002"])); });`;
  const children = Array.from({ length: 4 }, () =>
    fork("-e", [script, root], { execArgv: ["--input-type=module"], stdio: ["ignore", "ignore", "pipe", "ipc"] }),
  );
  try {
    const tokens = children.map(
      (child) =>
        new Promise<string>((resolve, reject) => {
          child.once("error", reject);
          child.once("message", (message) => {
            if (typeof message === "string") resolve(message);
            else reject(Error("Unexpected child response"));
          });
        }),
    );
    for (const child of children) child.send("start");
    const received = await Promise.all(tokens);
    for (const token of received) assert.deepEqual(reviewCandidates(root, "d-000001", token), ["d-000002"]);
    assert.deepEqual(reviewCandidates(root, "d-000001", reviewToken(root, "d-000001", ["d-000002"])), ["d-000002"]);
    const dir = localDir(root),
      path = join(dir, "review.key");
    assert.ok(existsSync(path));
    if (process.platform !== "win32") {
      assert.equal(statSync(path).mode & 0o077, 0);
      assert.equal(statSync(dir).mode & 0o077, 0);
    }
    assert.deepEqual(readdirSync(dir), ["review.key"]);
  } finally {
    for (const child of children) child.kill();
  }
});
