import { readRoom, board, change, request, type Connection } from "./connection.ts";
import { watch } from "./delivery.ts";
import { roomMemory } from "../rooms/memory.ts";
import type { Question } from "../rooms/types.ts";
import { scrub } from "./privacy.ts";

export async function answerChat(
  turns: Question[],
  agent: string,
  post: (body: object) => Promise<unknown>,
  model: (input: string) => Promise<string>,
  context: string,
  now: number,
) {
  for (const turn of turns) {
    if (turn.agent !== agent || turn.started || turn.reply || now - turn.at >= 300000) continue;
    const target = { agent, id: turn.id };
    await post({ ...target, action: "claim" });
    let text = "";
    try {
      text = scrub(await model(JSON.stringify({ question: turn.text, roomContext: context })))
        .trim()
        .slice(0, 600);
    } catch {
      text = "";
    }
    await post({
      ...target,
      action: "reply",
      text: text || "Could not get a local answer. Check your CLI sign-in and try again.",
    });
  }
}
export function listenChat(dir: string, b: Connection, agent: string, model: (input: string) => Promise<string>) {
  if (!b.paired) throw Error("Use Connect agent in the dashboard to pair this checkout first.");
  const verify = () => {
    if (readRoom(dir)?.token !== b.token) throw Error("Pairing changed. Restart chat.");
  };
  return watch(
    async () => {
      verify();
      const room = await board(b);
      const turns = await request<Question[]>(b.origin, "/" + b.room + "/chat", undefined, b);
      const context = roomMemory(room)
        .filter((n) => n.kind !== "Order")
        .slice(0, 10)
        .map((n) => n.title + " " + n.text)
        .join("\n")
        .slice(0, 2400);
      await answerChat(
        turns,
        agent,
        (body) => {
          verify();
          return change(b, "chat", body);
        },
        (input) => {
          verify();
          return model(input);
        },
        context,
        Date.now(),
      );
      return room;
    },
    () => Promise.resolve(),
  );
}
