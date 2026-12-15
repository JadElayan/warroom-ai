// The lines a person pastes to bring their coding agent into a room. Pure, so it is unit-tested.

/** A name as the join command takes it: one line, trimmed, at most 60 characters. */
export const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 60);

export type AgentKind = "claude" | "codex";

export function joinCommands(agent: AgentKind, code: string, name: string): { install: string[]; join: string } {
  const who = cleanName(name);
  const tail = who ? ` ${who}` : "";
  return agent === "claude"
    ? {
        install: ["/plugin marketplace add JadElayan/warroom-ai", "/plugin install warroom@warroom-ai"],
        join: `/warroom:join ${code}${tail}`,
      }
    : { install: ["npx -y github:JadElayan/warroom-ai codex"], join: `$war-room join ${code}${tail}` };
}

/** Never shorten a private invite into a public room URL. */
export function viewerCode(input: string) {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJKMNP-Z2-9]{6}$/.test(code) ? code : "";
}
