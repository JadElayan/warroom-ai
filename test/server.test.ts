import assert from "node:assert/strict";
import { logPath } from "../src/log.ts";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { git, repo, tmp } from "./helpers.ts";

const server = fileURLToPath(new URL("../dist/server.js", import.meta.url));
type ToolReply = { result: { tools: { name: string }[]; content: { text: string }[] }; error?: unknown };

/** Talk to the built server over stdio the way Cursor or Claude Code would. */
async function session(
  cwd: string,
  protocolVersion: string,
  calls: [string, Record<string, unknown> | ((previous: ToolReply[]) => Record<string, unknown>)][],
  { client = "test", env = { WARROOM_DIR: cwd } }: { client?: string; env?: Record<string, string> } = {},
) {
  const child = spawn("node", [server], { cwd, env: { ...process.env, ...env } });
  const replies = new Map<
    number,
    { result: { tools: { name: string }[]; content: { text: string }[] }; error?: unknown }
  >();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += String(chunk);
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (line.trim()) {
        const msg = JSON.parse(line) as {
          id?: number;
          result: { tools: { name: string }[]; content: { text: string }[] };
          error?: unknown;
        };
        if (msg.id !== undefined) replies.set(msg.id, msg);
      }
    }
  });
  const send = (msg: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const wait = async (id: number) => {
    for (let i = 0; i < 200 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(replies.has(id), `reply ${id} arrived`);
    return replies.get(id)!;
  };

  send({
    id: 0,
    method: "initialize",
    params: { protocolVersion, capabilities: {}, clientInfo: { name: client, version: "1" } },
  });
  const init = await wait(0);
  send({ method: "notifications/initialized" });
  send({ id: 1, method: "tools/list", params: {} });
  const list = await wait(1);
  const results: ToolReply[] = [];
  for (const [i, [name, args]] of calls.entries()) {
    const resolved = typeof args === "function" ? args(results) : args;
    send({ id: 10 + i, method: "tools/call", params: { name, arguments: resolved } });
    results.push(await wait(10 + i));
  }
  child.kill();
  return { init, list, results };
}

test(
  "built server: tools, logging, and the no-key conflict check end to end",
  { skip: !existsSync(server) && "run npm run build first" },
  async () => {
    const dir = tmp("server");
    git(dir, "init", "-b", "main");
    repo(dir, "Ana");
    const first = await session(dir, "2025-06-18", [
      ["owner", { area: "ui", person: "Ana" }],
      ["decide", { text: "Make the signup button blue", area: "ui" }],
    ]);
    assert.ok(first.init.result, `initialize succeeded: ${JSON.stringify(first.init.error)}`);
    const names = first.list.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "blocked",
      "brief",
      "conflicts",
      "decide",
      "goal",
      "kickoff",
      "live",
      "live_leave",
      "order_progress",
      "owner",
      "record_check",
      "resolve",
      "room_brief",
      "room_component_assess",
      "room_component_review",
      "room_connect",
      "room_context",
      "room_function_assess",
      "room_function_review",
      "room_image",
      "room_integration",
      "room_jsx_discover",
      "room_jsx_submit",
      "room_message",
      "room_resolution",
      "room_resources",
      "room_subagent",
      "room_update",
      "room_verify",
      "status",
      "unblock",
    ]);
    const firstDecision = first.results[1]!.result.content[0]!.text;
    assert.match(firstDecision, /No conflict/, "nothing earlier to compare with");
    const blueId = firstDecision.match(/Logged decision (d-[0-9a-f]+)/)![1];

    // Ben, with no API key: the server hands the check to his own agent.
    git(dir, "config", "user.name", "Ben");
    const second = await session(dir, "2025-06-18", [["decide", { text: "Make the signup button green", area: "ui" }]]);
    const packet = second.results[0]!.result.content[0]!.text;
    assert.match(packet, /CONFLICT CHECK NEEDED/);
    assert.match(
      packet,
      /You review decisions logged by a small software team/,
      "the prompt file was found next to dist/",
    );
    assert.match(packet, new RegExp(`<decision id="${blueId}" author="Ana"`));
    const greenId = packet.match(/Logged decision (d-[0-9a-f]+)/)![1];

    // The agent answers; the server records the conflict and lists it.
    const third = await session(dir, "2025-06-18", [
      [
        "record_check",
        {
          decision_id: greenId,
          review_token: packet.match(/review_token "([^"]+)"/)?.[1],
          reason: "Same button, blue vs green.",
          conflict: true,
          confidence: 0.95,
          conflicting_decision_id: blueId,
        },
      ],
      ["conflicts", {}],
      ["brief", {}],
    ]);
    assert.match(third.results[0]!.result.content[0]!.text, /^CONFLICT c-/);
    assert.match(
      third.results[1]!.result.content[0]!.text,
      /A \(Ana\): Make the signup button blue\n {2}B \(Ben\): Make the signup button green/,
    );
    assert.match(
      third.results[2]!.result.content[0]!.text,
      /## Open questions\n- \[c-[0-9a-f]+\] Ana: "Make the signup button blue" vs Ben/,
    );
    assert.ok(existsSync(logPath(dir)));
  },
);

test("a paired MCP client finds and opens a teammate's attachment and saves a readable room note", async (t) => {
  const { roomServer } = await import("./host.ts");
  const { connect } = await import("../src/room.ts");
  const { request } = await import("../src/connection.ts");
  const { teammate, runHook } = await import("./helpers.ts");
  const { writeFileSync } = await import("node:fs");
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const objects = new Map<string, Buffer>();
  const imageId = "bbf8e1c1-6852-4e76-97ad-62aa4489acee",
    noteId = "bbf8e1c1-6852-4e76-97ad-62aa4489acef";
  const host = roomServer(tmp("asset-room"), {
    put: (_room, bytes) => {
      const id = objects.size ? noteId : imageId;
      objects.set(id, Buffer.from(bytes));
      return Promise.resolve(id);
    },
    get: (_room, id) => Promise.resolve(new Response(Uint8Array.from(objects.get(id) ?? []))),
    remove: () => Promise.resolve(),
  });
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  t.after(() => host.close());
  const origin = "http://127.0.0.1:" + String((host.address() as import("node:net").AddressInfo).port);
  const a = teammate("Marcus"),
    b = teammate("Jad");
  const first = await connect(a, { goal: "Test", share_attachments: true, share_prompts: true }, "Claude", origin);
  const path = join(a, "local.png");
  writeFileSync(path, Buffer.from(image, "base64"));
  const note = await runHook(a, "UserPromptSubmit", {
    prompt: "Team photo for About",
    attachments: [{ type: "image", file_path: path }],
  });
  assert.match(note, /Shared reference/);
  const seat = await request<import("../rooms/types.ts").Session>(origin, "/join", {
    person: "Jad",
    invite: first.code,
  });
  const { code } = await request<{ code: string }>(origin, "/" + seat.room + "/link", {}, { ...first, ...seat });
  const result = await session(
    b,
    "2025-06-18",
    [
      [
        "room_connect",
        {
          invite: origin + "/#room=" + seat.room + "&pair=" + code,
          share_prompts: true,
          share_steps: true,
          share_attachments: false,
        },
      ],
      ["room_resources", { action: "find", query: "About" }],
      ["room_image", { id: imageId }],
      ["room_resources", { action: "save", name: "Style.md", text: "Use coral" }],
      ["room_resources", { action: "read", id: noteId }],
      [
        "live",
        {
          expected_room: seat.room === "0000000000000000" ? "1111111111111111" : "0000000000000000",
          share_attachments: true,
        },
      ],
      ["live", { expected_room: seat.room, share_steps: false }],
      ["live", { expected_room: seat.room, share_attachments: true, share_codex_images: true }],
      ["live", { expected_room: seat.room, share_attachments: false }],
      ["live", { expected_room: seat.room, share_attachments: true }],
    ],
    { client: "Codex" },
  );
  const prefs = JSON.parse(result.results[0]?.result.content[0]?.text ?? "{}") as { sharing?: { steps?: boolean } };
  assert.equal(prefs.sharing?.steps, true);
  assert.match(result.results[1]?.result.content[0]?.text ?? "", /Team photo/);
  assert.ok(JSON.stringify(result.results[2]?.result).includes(image));
  assert.match(result.results[4]?.result.content[0]?.text ?? "", /Use coral/);
  assert.match(result.results[5]?.result.content[0]?.text ?? "", /different room/);
  assert.match(result.results[6]?.result.content[0]?.text ?? "", /Turned off: [^\n]*plan titles, attached images/);
  assert.match(result.results[7]?.result.content[0]?.text ?? "", /Codex images from the current local turn/);
  assert.match(
    result.results[8]?.result.content[0]?.text ?? "",
    /Turned off: [^\n]*attached images, Codex session image access/,
  );
  assert.match(result.results[9]?.result.content[0]?.text ?? "", /Turned off: [^\n]*Codex session image access/);
});

test("older and updated MCP clients recover an unrecorded review", async () => {
  const dir = tmp("review-compat");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  await session(dir, "2025-06-18", [["decide", { text: "Use blue" }]]);
  git(dir, "config", "user.name", "Ben");
  const created = await session(dir, "2025-06-18", [["decide", { text: "Use green" }]]);
  const request = created.results[0]!.result.content[0]!.text;
  const decision = request.match(/Logged decision (d-[0-9a-f]+)/)![1];
  const older = await session(dir, "2025-06-18", [
    [
      "record_check",
      {
        decision_id: decision,
        reason: "Unsure",
        conflict: false,
        confidence: 0.2,
        conflicting_decision_id: null,
      },
    ],
    ["conflicts", {}],
  ]);
  assert.match(older.results[0]!.result.content[0]!.text, /update|upgrade/i);
  const fresh = older.results[1]!.result.content[0]!.text;
  assert.match(fresh, /CONFLICT CHECK NEEDED/);
  const reviewToken = fresh.match(/review_token "([^"]+)"/)?.[1];
  assert.ok(reviewToken);
  const updated = await session(dir, "2025-06-18", [
    [
      "record_check",
      {
        decision_id: decision,
        review_token: reviewToken,
        reason: "Unsure",
        conflict: false,
        inconclusive: true,
        confidence: 0.2,
        conflicting_decision_id: null,
      },
    ],
    ["conflicts", {}],
  ]);
  assert.match(updated.results[0]!.result.content[0]!.text, /inconclusive/);
  assert.match(updated.results[1]!.result.content[0]!.text, /CONFLICT CHECK NEEDED/);
});

test(
  "built server under Codex: finds the repo from the cwd and records the agent",
  { skip: !existsSync(server) && "run npm run build first" },
  async () => {
    const dir = tmp("codex");
    git(dir, "init", "-b", "main");
    repo(dir, "Jad");
    const sub = join(dir, "src", "app");
    mkdirSync(sub, { recursive: true });
    // No WARROOM_DIR or CLAUDE_PROJECT_DIR: Codex starts the server in a folder inside the project.
    const codex = await session(sub, "2025-06-18", [["decide", { text: "Use Postgres", area: "backend" }]], {
      client: "codex-mcp-client",
      env: {},
    });
    assert.match(codex.results[0]!.result.content[0]!.text, /Logged decision d-[0-9a-f]+ by Jad \(Codex\)/);
    assert.ok(existsSync(logPath(dir)), "the log is at the git root, not in the subfolder");
    assert.ok(!existsSync(join(sub, ".warroom")));

    // WARROOM_AGENT (set by the Claude plugin and the Codex installer) wins over the client name.
    const claude = await session(dir, "2025-06-18", [["brief", {}]], {
      client: "something",
      env: { WARROOM_AGENT: "Claude" },
    });
    const event = JSON.parse(readFileSync(logPath(dir), "utf8").trim().split("\n")[0]!) as { agent: string };
    assert.equal(event.agent, "Codex");
    assert.match(claude.results[0]!.result.content[0]!.text, /Use Postgres \(Jad \(Codex\), backend/);
  },
);

test("a kickoff survives a retry and exposes verified progress to another session", async () => {
  const dir = tmp("workflow");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  const plan = {
    goal: "Ship signup",
    orders: [{ title: "Build signup", assignee: "Ana", acceptance: "Visitor can register" }],
  };
  const start = await session(dir, "2025-06-18", [
    ["kickoff", plan],
    ["kickoff", plan],
  ]);
  const message = start.results[0]!.result.content[0]!.text;
  assert.equal(start.results[1]!.result.content[0]!.text, message);
  const id = message.match(/w-[0-9a-f]+\/1/)![0];
  const finish = await session(dir, "2025-06-18", [
    ["order_progress", { id, status: "active" }],
    ["order_progress", { id, status: "done" }],
    ["order_progress", { id, status: "active" }],
    ["brief", {}],
  ]);
  assert.match(finish.results[2]!.result.content[0]!.text, /already done/);
  assert.match(
    finish.results[3]!.result.content[0]!.text,
    /done · Ana · Build signup — Done when: Visitor can register/,
  );
});

test("Claude plugin connects a checkout, reads repository activity and delivers a room update", async (t) => {
  const { roomServer } = await import("./host.ts");
  const data = tmp("room-store"),
    dir = tmp("room-repo");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  const host = roomServer(data);
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  t.after(() => host.close());
  const env = {
    WARROOM_DIR: dir,
    WARROOM_DATA: data,
    WARROOM_CONNECTIONS: tmp("bindings"),
    WARROOM_ORIGIN: "http://127.0.0.1:" + String((host.address() as import("node:net").AddressInfo).port),
  };
  const result = await session(
    dir,
    "2025-06-18",
    [
      ["room_connect", { goal: "Demo" }],
      ["owner", { area: "UI", person: "Ana" }],
      ["decide", { text: "Use the existing War Room colors" }],
      ["room_update", { action: "note", message: "Preview ready" }],
      ["room_update", { action: "add", title: "Plan API", acceptance: "Check it" }],
      ["room_brief", {}],
      [
        "room_update",
        (previous) => ({
          action: "claim",
          id: (JSON.parse(previous[5]?.result.content[0]?.text ?? "{}") as import("./host.ts").TestResult).orders.at(-1)
            ?.id,
        }),
      ],
      [
        "room_update",
        (previous) => ({
          action: "intent",
          id: (JSON.parse(previous[5]?.result.content[0]?.text ?? "{}") as import("./host.ts").TestResult).orders.at(-1)
            ?.id,
          topics: ["api"],
        }),
      ],
      ["room_context", { query: "colors" }],
      ["room_brief", {}],
    ],
    { client: "Claude Code", env },
  );
  const state = JSON.parse(result.results.at(-1)!.result.content[0]!.text) as import("./host.ts").TestResult;
  assert.match(result.results[7]?.result.content[0]?.text ?? "", /"resolutionRecommendations":\[\]/);
  assert.equal(state.feed.find((e) => e.type === "owner")?.person, "Ana");
  const match = result.results.at(-2)?.result.content[0]?.text ?? "";
  assert.match(match, /Use the existing War Room colors/);
  assert.doesNotMatch(match, /Preview ready|credential|invite/);
  assert.match(JSON.stringify(state.feed), /Use the existing War Room colors/);
  assert.ok(state.events.some((event) => event.message === "Preview ready"));
  assert.equal(state.events.at(-1)!.message, "intent · Plan API");
});

test("browser pairing uses one seat, expires on use, and acknowledges a teammate's probe", async (t) => {
  const { roomServer } = await import("./host.ts");
  const dir = tmp("connected-checkout");
  git(dir, "init", "-b", "main");
  repo(dir, "Ben");
  const host = roomServer(tmp("paired-room"));
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  t.after(() => host.close());
  const origin = "http://127.0.0.1:" + String((host.address() as import("node:net").AddressInfo).port);
  async function request(path: string, token?: string, body?: object, expected = 200) {
    const res = await fetch(origin + "/api/rooms" + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (token || "") },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as import("./host.ts").TestResult;
    assert.equal(res.status, expected, data.error);
    return data;
  }
  const ana = await request("", undefined, { person: "Ana", goal: "Ship", name: "Demo" }, 201);
  const path = "/" + ana.room;
  const { invite } = await request(path, ana.token);
  const ben = await request(path + "/join", undefined, { person: "Ben", invite });
  const { code } = await request(path + "/link", ben.token, {});
  await request(path + "/act", ana.token, { action: "probe", to: ben.member });
  const env = { WARROOM_DIR: dir, WARROOM_CONNECTIONS: tmp("connection") };
  const result = await session(
    dir,
    "2025-06-18",
    [
      ["room_connect", { invite: origin + "/#room=" + ana.room + "&pair=" + code }],
      ["room_brief", {}],
    ],
    { client: "codex-mcp-client", env },
  );
  const connection = JSON.parse(result.results[0]!.result.content[0]!.text) as {
    you: string;
    invite?: string;
    checkout: string;
    agent: string;
  };
  assert.equal(connection.you, ben.member);
  assert.equal(connection.invite, undefined);
  assert.equal(connection.agent, "Codex");
  assert.ok(connection.checkout.includes("connected-checkout"));
  const state = await request(path, ana.token);
  assert.equal(state.members.length, 2);
  assert.ok(state.probes[0]!.received);
  assert.equal(state.members[1]!.pairing, undefined);
  await request(path + "/redeem", undefined, { code }, 403);
});

test("local room tool blocks type evidence when file sharing is disabled", async () => {
  const { writeRoom } = await import("../src/connection.ts");
  const dir = tmp("type-privacy");
  writeRoom(dir, {
    origin: "http://127.0.0.1:1",
    room: "room",
    member: "member",
    token: "token",
    code: "",
    joined: "",
    cursor: 0,
    seen: 0,
    share: { files: false, prompts: false, replies: false },
  });
  const result = await session(dir, "2025-06-18", [
    [
      "room_update",
      {
        action: "intent",
        id: "one",
        typeContracts: [
          {
            role: "uses",
            identity: { resolution: "resolved", declaration: "src/user.ts", symbol: "User" },
            mode: "read",
            properties: ["name"],
            complete: true,
            evidenceFile: "src/client.ts",
          },
        ],
      },
    ],
  ]);
  assert.match(result.results[0]?.result.content[0]?.text ?? "", /Enable file sharing/);
});

test("local room tool blocks database evidence when file sharing is disabled", async () => {
  const { writeRoom } = await import("../src/connection.ts");
  const dir = tmp("database-privacy");
  writeRoom(dir, {
    origin: "http://127.0.0.1:1",
    room: "room",
    member: "member",
    token: "token",
    code: "",
    joined: "",
    cursor: 0,
    seen: 0,
    share: { files: false, prompts: false, replies: false },
  });
  const result = await session(dir, "2025-06-18", [
    [
      "room_update",
      {
        action: "intent",
        id: "one",
        databaseContracts: [
          {
            role: "uses",
            identity: { resolution: "resolved", database: "app", schema: "public", table: "users" },
            operation: "select",
            columns: ["name"],
            coverage: "complete",
            evidenceFile: "src/client.ts",
          },
        ],
      },
    ],
  ]);
  assert.match(result.results[0]?.result.content[0]?.text ?? "", /Enable file sharing/);
});

test("local room tool blocks database-to-API evidence when file sharing is disabled", async () => {
  const { writeRoom } = await import("../src/connection.ts");
  const dir = tmp("database-api-privacy");
  writeRoom(dir, {
    origin: "http://127.0.0.1:1",
    room: "room",
    member: "member",
    token: "token",
    code: "",
    joined: "",
    cursor: 0,
    seen: 0,
    share: { files: false, prompts: false, replies: false },
  });
  const result = await session(dir, "2025-06-18", [
    [
      "room_update",
      {
        action: "intent",
        id: "one",
        contracts: [
          {
            role: "provider",
            method: "GET",
            route: "/orders/:id",
            service: "orders",
            revision: "abcdef1",
            responseStatus: 200,
            impact: "unchanged",
            fields: [],
            evidenceFile: "server/route.ts",
            databaseLinks: [
              {
                identity: {
                  resolution: "resolved",
                  database: "app",
                  schema: "public",
                  table: "orders",
                  revision: "abcdef1",
                },
                operation: "select",
                coverage: "complete",
                complete: true,
                dependencies: [{ use: "output", column: "amount", response: "order.total", relation: "direct" }],
                queryEvidenceFile: "server/query.ts",
                mappingEvidenceFile: "server/map.ts",
              },
            ],
          },
        ],
      },
    ],
  ]);
  assert.match(result.results[0]?.result.content[0]?.text ?? "", /Enable file sharing/);
});

test("local room tool blocks function evidence when file sharing is disabled", async () => {
  const { writeRoom } = await import("../src/connection.ts");
  const dir = tmp("function-privacy");
  writeRoom(dir, {
    origin: "http://127.0.0.1:1",
    room: "room",
    member: "member",
    token: "token",
    code: "",
    joined: "",
    cursor: 0,
    seen: 0,
    share: { files: false, prompts: false, replies: false },
  });
  const result = await session(dir, "2025-06-18", [
    [
      "room_update",
      {
        action: "intent",
        id: "one",
        functionContracts: [
          {
            role: "calls",
            identity: { resolution: "resolved", declaration: "src/format.ts", symbol: "format" },
            language: "typescript",
            site: { line: 1, column: 1 },
            argumentCount: 0,
            spread: "none",
            arguments: [],
            returnUse: "unknown",
            overload: { resolution: "single" },
            complete: true,
            evidenceFile: "src/client.ts",
          },
        ],
      },
    ],
  ]);
  assert.match(result.results[0]?.result.content[0]?.text ?? "", /Enable file sharing/);
});

test("local function assessment respects disabled file sharing", async () => {
  const { writeRoom } = await import("../src/connection.ts");
  const dir = tmp("assessment-privacy");
  writeRoom(dir, {
    origin: "http://127.0.0.1:1",
    room: "room",
    member: "member",
    token: "token",
    code: "",
    joined: "",
    cursor: 0,
    seen: 0,
    share: { files: false, prompts: false, replies: false },
  });
  const result = await session(dir, "2025-06-18", [
    ["room_function_assess", { candidate: "a".repeat(64), verdict: "compatible" }],
  ]);
  assert.match(result.results[0]?.result.content[0]?.text ?? "", /Enable file sharing/);
});

test("local component metadata and assessment respect disabled file sharing", async () => {
  const { writeRoom } = await import("../src/connection.ts");
  const dir = tmp("component-privacy");
  writeRoom(dir, {
    origin: "http://127.0.0.1:1",
    room: "room",
    member: "member",
    token: "token",
    code: "",
    joined: "",
    cursor: 0,
    seen: 0,
    share: { files: false, prompts: false, replies: false },
  });
  const result = await session(dir, "2025-06-18", [
    ["room_component_assess", { candidate: "a".repeat(64), verdict: "compatible" }],
    ["room_jsx_discover", { id: "one", path: "src/client.tsx" }],
    [
      "room_jsx_submit",
      {
        id: "one",
        uses: [
          {
            candidate: "a".repeat(64),
            reference: {
              role: "uses",
              identity: { resolution: "unresolved" },
              language: "typescript",
              props: [],
              spread: "unknown",
              children: "unknown",
              ref: "unknown",
              complete: false,
              evidenceFile: "src/client.tsx",
            },
          },
        ],
      },
    ],
    [
      "room_update",
      {
        action: "intent",
        id: "one",
        componentContracts: [
          {
            role: "uses",
            identity: { resolution: "unresolved" },
            site: { line: 1, column: 1 },
            language: "typescript",
            props: [],
            spread: "unknown",
            children: "unknown",
            ref: "unknown",
            complete: false,
            evidenceFile: "src/client.tsx",
          },
        ],
      },
    ],
  ]);
  assert.match(result.results[0]?.result.content[0]?.text ?? "", /Enable file sharing/);
  assert.match(result.results[1]?.result.content[0]?.text ?? "", /Enable file sharing/);
  assert.match(result.results[2]?.result.content[0]?.text ?? "", /Enable file sharing/);
  assert.match(result.results[3]?.result.content[0]?.text ?? "", /Enable file sharing/);
});

test("local JSX discovery submits an explicitly selected site without sharing source", async (t) => {
  const { roomServer } = await import("./host.ts");
  const { connect } = await import("../src/room.ts");
  const { board, change } = await import("../src/connection.ts");
  const { preflight } = await import("../rooms/preflight.ts");
  const { schedule } = await import("../rooms/schedule.ts");
  const dir = tmp("jsx-integration");
  git(dir, "init", "-b", "main");
  repo(dir, "Ana");
  mkdirSync(join(dir, "src"));
  writeFileSync(
    join(dir, "src/View.tsx"),
    'const one = <Card />;\nconst two = <Card label="private fixture value" />;',
  );
  git(dir, "add", "src/View.tsx");
  git(dir, "commit", "-m", "synthetic fixture");
  const head = git(dir, "rev-parse", "HEAD");
  const host = roomServer(tmp("jsx-room"));
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  t.after(() => host.close());
  const origin = "http://127.0.0.1:" + String((host.address() as import("node:net").AddressInfo).port);
  const binding = await connect(dir, { goal: "JSX fixture" }, "Codex", origin);
  await change(binding, "act", { action: "add", title: "Edit view", acceptance: "done" });
  const created = (await board(binding)).orders.find((order) => order.title === "Edit view");
  assert.ok(created);
  await change(binding, "act", { action: "claim", id: created.id });
  const before = await board(binding);
  const beforeCheck = preflight(before, binding.member, created.id, 1);
  let submitted: Record<string, unknown> | undefined;
  const result = await session(dir, "2025-06-18", [
    ["room_jsx_discover", { id: created.id, path: "src/View.tsx" }],
    [
      "room_jsx_submit",
      (previous) => {
        const output = JSON.parse(previous[0]?.result.content[0]?.text ?? "{}") as { candidates: { id: string }[] };
        assert.equal(output.candidates.length, 2);
        const candidate = output.candidates[1];
        assert.ok(candidate);
        submitted = {
          id: created.id,
          uses: [
            {
              candidate: candidate.id,
              reference: {
                role: "uses",
                identity: { resolution: "resolved", declaration: "src/Card.tsx", symbol: "Card", revision: head },
                language: "typescript",
                props: [{ name: "label", state: "present" }],
                spread: "none",
                children: "absent",
                ref: "absent",
                complete: true,
                evidenceFile: "src/View.tsx",
              },
            },
          ],
        };
        return submitted;
      },
    ],
    [
      "room_jsx_submit",
      () => {
        assert.ok(submitted);
        return submitted;
      },
    ],
  ]);
  assert.ok(!result.results[1]?.error);
  assert.match(result.results[2]?.result.content[0]?.text ?? "", /stale|unavailable/i);
  const state = await board(binding);
  const afterCheck = preflight(state, binding.member, created.id, 1);
  assert.equal(afterCheck.mayStart, beforeCheck.mayStart);
  assert.deepEqual(afterCheck.waitsFor, beforeCheck.waitsFor);
  assert.deepEqual([...schedule(state.orders, 1).reservations], [...schedule(before.orders, 1).reservations]);
  const saved = state.orders.find((order) => order.id === created.id);
  assert.deepEqual(saved?.intent?.files, []);
  assert.ok(saved.intent.componentContracts);
  assert.deepEqual(saved.intent.componentContracts[0]?.role, "uses");
  const ref = saved.intent.componentContracts[0];
  assert.deepEqual(ref.site, { line: 2, column: 13 });
  assert.doesNotMatch(JSON.stringify(state), /private fixture value/);
  assert.doesNotMatch(JSON.stringify(state), /"enclosing"|"occurrence"/);
  const wrongRevision = await session(dir, "2025-06-18", [
    ["room_jsx_discover", { id: created.id, path: "src/View.tsx" }],
    [
      "room_jsx_submit",
      (previous) => {
        const output = JSON.parse(previous[0]?.result.content[0]?.text ?? "{}") as { candidates: { id: string }[] };
        const candidate = output.candidates[0];
        assert.ok(candidate);
        return {
          id: created.id,
          uses: [
            {
              candidate: candidate.id,
              reference: {
                role: "uses",
                identity: {
                  resolution: "resolved",
                  declaration: "src/Card.tsx",
                  symbol: "Card",
                  revision: head.slice(0, 7),
                },
                language: "typescript",
                props: [],
                spread: "none",
                children: "absent",
                ref: "absent",
                complete: true,
                evidenceFile: "src/View.tsx",
              },
            },
          ],
        };
      },
    ],
  ]);
  assert.match(wrongRevision.results[1]?.result.content[0]?.text ?? "", /revision does not match/);
  const stale = await session(dir, "2025-06-18", [
    ["room_jsx_discover", { id: created.id, path: "src/View.tsx" }],
    [
      "room_jsx_submit",
      (previous) => {
        const output = JSON.parse(previous[0]?.result.content[0]?.text ?? "{}") as { candidates: { id: string }[] };
        const candidate = output.candidates[0];
        assert.ok(candidate);
        writeFileSync(join(dir, "src/View.tsx"), "const replacement = <Other />;");
        return {
          id: created.id,
          uses: [
            {
              candidate: candidate.id,
              reference: {
                role: "uses",
                identity: { resolution: "unresolved" },
                language: "typescript",
                props: [],
                spread: "none",
                children: "absent",
                ref: "absent",
                complete: true,
                evidenceFile: "src/View.tsx",
              },
            },
          ],
        };
      },
    ],
  ]);
  assert.match(stale.results[1]?.result.content[0]?.text ?? "", /Source changed/);
  assert.deepEqual(
    (await board(binding)).orders.find((order) => order.id === created.id)?.intent?.componentContracts,
    saved.intent.componentContracts,
  );
});
