// Deliberately outside the automated test suite. Uses two local agent turns.
import { startRelay } from "./host.ts";
import { request } from "../src/connection.ts";
import type { Session, Board } from "../rooms/types.ts";
import { claudeReply, codexReply, responder } from "../src/adapters.ts";
import { watch, router } from "../src/delivery.ts";
import assert from "node:assert/strict";
const host = await startRelay();
const stops: (() => void)[] = [];
try {
  const create = await request<Session>(host.url, "", { name: "Test", person: "Claude", goal: "Record signup" });
  const call = <T>(s: Session, body?: object) =>
    request<T>(host.url, "/" + s.room + (body ? "/act" : ""), body, {
      ...s,
      code: "",
      joined: "",
      origin: host.url,
      cursor: 0,
      seen: 0,
      share: { prompts: false, replies: false, files: false },
    });
  const { invite } = await call<Board>(create);
  const join = await request<Session>(host.url, "/join", { invite, person: "Codex" });
  const question = await claudeReply(
    "Ask Codex a short question about whether to record the demo while signup UI is still being designed.",
  );
  console.log("Claude Code → Codex", question);
  const agents = router([
    { member: join.member, trusted: new Set([create.member]), wake: responder(codexReply, (body) => call(join, body)) },
  ]);
  stops.push(watch(() => call<Board>(join), agents, undefined, 500));
  await call(create, { action: "message", kind: "question", to: join.member, message: question.slice(0, 500) });
  for (let i = 0; i < 190; i++) {
    const messages = (await call<Board>(create)).messages!;
    if (messages.length === 2) {
      assert.equal(messages[1]!.parent, messages[0]!.id);
      assert.equal(messages[1]!.to, create.member);
      console.log("Codex → Claude Code inbox", messages[1]!.text);
      break;
    }
    if (i === 189) throw Error("No reply");
    await new Promise((r) => setTimeout(r, 500));
  }
} finally {
  for (const stop of stops) stop();
  host.close();
}
