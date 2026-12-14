import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
// @ts-ignore plain JS module
import { parseArgs, parseLog, startDashboard } from "../dashboard/server.js";
import { tmp } from "./helpers.ts";

const line = (o: object) => JSON.stringify(o) + "\n";

test("dashboard: parseLog skips bad lines and duplicate ids", () => {
  const text =
    line({ id: "d-1", type: "decision", author: "a", ts: "1" }) +
    "{oops\n" +
    line({ id: "d-1", type: "decision", author: "b", ts: "2" });
  const m = parseLog(text);
  assert.equal(m.size, 1);
  assert.equal(m.get("d-1").author, "a");
});

test("dashboard: parseArgs", () => {
  assert.deepEqual(parseArgs(["--port", "9000", "--no-open", "--demo", "--no-fetch"]), {
    dir: undefined,
    port: 9000,
    open: false,
    fetch: false,
    demo: true,
    interval: 10,
    room: undefined,
    relay: undefined,
  });
  assert.equal(parseArgs(["--room", "K7Q2XM"]).room, "K7Q2XM");
});

test("dashboard: serves the page and streams new log lines as they are written", async () => {
  const root = tmp("dash");
  mkdirSync(join(root, ".warroom"));
  const log = join(root, ".warroom", "log.jsonl");
  writeFileSync(log, line({ id: "g-1", type: "goal", text: "ship", author: "Jad", ts: "2026-12-12T10:00:00.000Z" }));
  const d = await startDashboard({ dir: root, port: 0, open: false, fetch: false });
  try {
    const page = await (await fetch(d.url)).text();
    assert.match(page, /War Room/);
    const first = await (await fetch(`http://127.0.0.1:${d.port}/api/events`)).json();
    assert.deepEqual(
      first.events.map((e: { id: string }) => e.id),
      ["g-1"],
    );

    const res = await fetch(`http://127.0.0.1:${d.port}/stream`);
    const reader = res.body!.getReader();
    let buf = "";
    const until = async (re: RegExp) => {
      const end = Date.now() + 5000;
      while (!re.test(buf)) {
        if (Date.now() > end) throw new Error("timed out; got: " + buf);
        const { value } = await reader.read();
        buf += new TextDecoder().decode(value);
      }
    };
    await until(/g-1/);
    appendFileSync(
      log,
      line({
        id: "d-2",
        type: "decision",
        text: "Postgres",
        author: "Leo",
        agent: "Codex",
        ts: "2026-12-12T10:01:00.000Z",
        source: "agent",
        supersedes: [],
      }),
    );
    await until(/d-2/);
    await reader.cancel();
  } finally {
    d.close();
  }
});
