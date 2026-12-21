import { readRoom, board, change, request, type Connection } from "./connection.ts";
import { watch } from "./delivery.ts";
import { roomMemory } from "../rooms/memory.ts";
import type { Question } from "../rooms/types.ts";
import { scrub } from "./privacy.ts";

type DesktopSession = {
  id: string;
  run: (request: Question, verify: () => void) => Promise<string>;
  verify: () => void;
};
export async function answerChat(
  turns: Question[],
  agent: string,
  post: (body: object) => Promise<unknown>,
  model: (input: string) => Promise<string>,
  context: string,
  now: number,
  session?: DesktopSession,
) {
  for (const turn of turns) {
    if (turn.agent !== agent || turn.started || turn.reply || now - turn.at >= 300000) continue;
    if (turn.mode && (!session || turn.desktop !== session.id)) continue;
    const target = { agent, id: turn.id, ...(turn.mode ? { desktop: session?.id } : {}) };
    await post({ ...target, action: "claim" });
    let text = "";
    try {
      session?.verify();
      const answer =
        turn.mode && session
          ? await session.run(turn, session.verify)
          : await model(JSON.stringify({ question: turn.text, roomContext: context }));
      text = scrub(answer).trim().slice(0, 600);
    } catch {
      text = "";
    }
    await post({
      ...target,
      action: "reply",
      text:
        text ||
        (turn.mode
          ? "The desktop could not complete this request. Check your local session and usage limits."
          : "Could not get a local answer. Check your CLI sign-in and try again."),
    });
  }
}
export function listenChat(
  dir: string,
  b: Connection,
  agent: string,
  model: (input: string) => Promise<string>,
  desktop?: Omit<DesktopSession, "verify">,
) {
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
        desktop ? { ...desktop, verify } : undefined,
      );
      return room;
    },
    () => Promise.resolve(),
  );
}
