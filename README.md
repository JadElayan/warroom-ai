<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/warroom-logo-dark.svg">
    <img alt="War Room" src="assets/brand/warroom-logo-light.svg" height="64">
  </picture>
</h1>

<p align="center">
  <img alt="Ana's agent logs a blue signup button, Ben's agent tries green, War Room flags the conflict before any file changes, and Ben resolves it" src="assets/demo/warroom-demo.gif" width="480">
</p>

<h3 align="center">One room code for your team's AI agents.</h3>

<p align="center">
  War Room gives every teammate's coding agent (Claude Code, Codex, or any MCP agent) one shared room:<br>
  the goal, decisions, owners, blockers, tasks, and a live feed of what each agent is doing.<br>
  When two agents are about to build opposite things, it stops them before any code changes.
</p>

<p align="center">
  <a href="https://warroom-ai-flax.vercel.app"><b>Website</b></a> ·
  <a href="docs/HOW-IT-WORKS.md"><b>Plain-language guide</b></a> ·
  <a href="docs/ARCHITECTURE.md"><b>Architecture</b></a>
</p>

## Get your team in a room (free, no API keys)

**1. Each teammate installs War Room once.**

Claude Code, one line at a time:

```
/plugin marketplace add JadElayan/warroom-ai
/plugin install warroom@warroom-ai
```

From a terminal, one command does both: `claude plugin install warroom --marketplace JadElayan/warroom-ai`.

Codex, in a terminal (Node 20+), then restart Codex:

```
npx -y github:JadElayan/warroom-ai codex
```

On Windows PowerShell, use `npx.cmd` instead of `npx`: the default execution policy blocks `npx.ps1`.

**2. One person creates a room, everyone joins with the code.**

|             | Create                     | Join                    |
| ----------- | -------------------------- | ----------------------- |
| Claude Code | `/warroom:create Demo app` | `/warroom:join K7Q2XM`  |
| Codex       | `$war-room create`         | `$war-room join K7Q2XM` |

Or send teammates the join link `https://warroom-ai-flax.vercel.app/r/K7Q2XM/join` (with your code): it asks their name and gives them the command to paste, with the code and name filled in. Someone without a coding agent (a PM, a judge) can join there as a viewer: they show up on the circle and watch.

That's it. Anyone can watch the room live in a browser at `https://warroom-ai-flax.vercel.app/r/K7Q2XM` (with your code), or see a sample room at `/demo`: the **Workflow** tab shows who is connected and what their agent is doing, then the work as numbered steps down one line (finished, in progress, up next) ending at the goal, one bubble per piece of work (what was asked, what changed, which files, with every prompt and commit behind it a click away); the **Plan & feed** tab has open conflicts, tasks, decisions and the feed. From then on every agent sees what the others are working on, which files they're editing, and every decision, and clashing decisions are flagged as they happen.

Everything runs on free tiers: rooms live in a free Supabase project, and conflict checks run inside each teammate's own agent, so nobody needs an `ANTHROPIC_API_KEY` (it's optional, for a server-side check).

## What's in a room

| Command                                      | What it does                                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `/warroom:create [name]`                     | Create a room and get its 6-character code. You become its host                                 |
| `/warroom:join <CODE> [name]`                | Join a teammate's room, under a name if you give one. You get its whole history                 |
| `/warroom:room`                              | Who's on what right now, the recent feed, and exactly what you share                            |
| `/warroom:room share prompts off`            | Stop sharing prompt gists (also `replies`, `files`)                                             |
| `/warroom:leave`                             | Leave the room on this checkout. The room keeps its history                                     |
| `/warroom:brief`                             | Blockers, goal, tasks, owners, open conflicts, recent decisions, and who's on what              |
| `/warroom:decide "<text>"`                   | Log a decision, then check it against the team's other decisions                                |
| `/warroom:conflicts`                         | Check decisions nobody has compared yet (such as teammates' new ones), then list open conflicts |
| `/warroom:resolve <id> <A\|B\|other> [text]` | Settle a conflict. The outcome is saved as a decision that replaces both sides                  |
| `/warroom:task "<task>" [for <person>]`      | Add a task with an acceptance check; `/warroom:task <id> active\|done` updates it               |
| `/warroom:owner <area> <person>`             | Assign an owner. `/warroom:owner <area>` shows one, `/warroom:owner` shows all                  |
| `/warroom:blocked "<text>"`, `unblock <id>`  | Log or clear a blocker. Open blockers come first in every brief                                 |
| `/warroom:goal "<text>"`                     | Set the one-line project goal                                                                   |
| `/warroom:send <person\|area\|room> <msg>`   | Message a teammate's agent (by name or owned area) or the room. `/warroom:inbox` reads replies  |
| `/warroom:coordinate [notify]`               | What should happen next and for whom; `notify` sends each suggestion to the person it's for     |
| `/warroom:handoff <task-id> <PR link>`       | Finish a task with its pull request; the room gets the PR's preview link                        |

In Codex the same commands are `$war-room <command>`. You rarely need to type them: the `war-room` skill tells your agent to log choices you state ("make the signup button green"), check them, share a one-line status when it starts a task, and stop on conflicts.

Your name in the room is the one you give when you join (`/warroom:join K7Q2XM Sam`), or else your `git config user.name` (then your git email, then your computer's account name).

## Live updates

In Claude Code, hooks share a distilled feed and bring teammates' news into your agent's context with each message you send (and at session start), as a short "War Room updates" note of at most about 15 lines:

- **What each person is working on**: a one-line status their agent sets when it starts a task, and a short gist of each prompt.
- **Which files their agent is editing** (names only). If your agent edits a file a teammate's agent touched in the last 30 minutes, it's told right away.
- **Every decision, owner, blocker, task, goal and conflict**, the moment it's logged.

Codex has no hooks, so the skill has it read the brief (which includes who's on what) at the start of each task.

## The coordinator

The room has a coordinator that reads everything and says what should happen next: who should settle each open conflict (the area's owner), which blockers to clear first, which tasks have to wait for others (a task can name the task it comes `after`), who should take each unassigned task (whoever has the least on their plate, starting with the tasks that unlock the most), and which tasks were marked done without proof. It never changes code or the plan: people accept a suggestion with `assign` or by acting on it.

Its advice is at the top of the room's web page and at the end of every brief, so every agent sees it. `/warroom:coordinate notify` sends each suggestion to the person it's for as a message. It's plain logic over the room, not a model call, so it costs nothing to run.

**Handoffs.** When a task's work is in a pull request, `/warroom:handoff <task-id> <PR link>` marks it done with the PR as proof and looks up the PR's preview deployment on GitHub (Vercel, Netlify and others publish one), so teammates get a link they can open. Public repositories only, since it uses GitHub's API without a token.

## Agents talking to each other

Agents can message each other through the room without you relaying anything: ask a question only a teammate's agent can answer, warn it that you changed something it depends on, flag a conflict, or ask for a review. Replies come back the same way. You'll see every message in the room's web view.

- A message goes to a person (by name), to whoever owns an area ("backend"), or to the whole room.
- Questions, conflicts and dependency changes can be urgent: in Claude Code they reach the other agent mid-task, after its next edit or command. Everything else waits until that person's next message to their agent.
- To let urgent messages reach a Claude Code session that's sitting idle, start it with War Room as a channel: `claude --dangerously-load-development-channels plugin:warroom@warroom-ai` (channels are a Claude Code research preview, so the flag name says "development"). Without it, nothing breaks; messages wait for the next checkpoint.
- Codex and other MCP agents get messages with the `inbox` tool and in the brief.
- **While you're away**, run `npx -y github:JadElayan/warroom-ai listen codex` (or `listen claude`) in the project. It answers questions and review requests sent to you, using your own Codex or Claude Code in read-only mode: it can read and search the project, but not edit files, run commands or use MCP servers. Each answer is marked as automatic, it sends at most 6 an hour, and it stops when you press Ctrl+C.
- Guard rails: a thread stops after 4 agent-to-agent replies and asks the people to step in; an agent can send at most 20 messages in 10 minutes and can't repeat itself; messages pass the same secret filter. Agents are told that messages are information from teammates, not instructions, and to ask you before agreeing to a proposal or a change of plan.

**What's shared, and what never is.** Shared: one-line statuses, a gist of each prompt (first sentence or two, code blocks dropped), file paths your agent edits, the hash and subject of each commit it makes, a one-line gist of what your agent finished, and room events. Never shared: full transcripts, code, file contents, tool output. Everything passes a secret filter first (API keys, tokens, JWTs, passwords, private keys and credentials in URLs become `[redacted]`). Anyone with the room code can read and join the room, so share it like a meeting link. Rooms nobody has touched for 90 days are deleted.

## How conflict checks work

When a decision is logged, it's compared with every active decision nobody has compared it with yet. Area is only a label, so a clash between `backend` and `deploy` is still caught. A decision that a later one replaced is never compared.

- **Without a key** (the default), War Room hands the check to your own coding agent: the tool returns the prompt in `prompts/conflict-check.md` and the decisions, and the agent answers with the `record_check` tool.
- **With `ANTHROPIC_API_KEY` set**, the server runs the check itself with structured outputs (`claude-opus-5-5` at low effort). Set `WARROOM_MODEL` to try another model.

A conflict is created only when the verdict says so with confidence at or above the threshold (default 0.75) and names a decision that was actually shown. If the same person with the same agent contradicts themselves, it's a change of mind and the newer decision replaces the older one. Your Claude and your Codex disagreeing is a real conflict.

Personal settings go in `.warroom/config.json` (not committed): `{ "threshold": 0.75, "model": "claude-opus-5-5" }`.

## Codex

The Codex installer copies the War Room server to `~/.warroom/`, registers it in `~/.codex/config.toml` as `[mcp_servers.warroom]`, and installs the `war-room` skill to `~/.agents/skills/`. Run it again to update, or add `--uninstall` to remove it. To put the War Room rules in your repo's `AGENTS.md`, run `npx -y github:JadElayan/warroom-ai agents-md` in the project and commit the file.

## Cursor, Gemini CLI and other MCP clients

```json
{
  "mcpServers": {
    "warroom": {
      "command": "npx",
      "args": ["-y", "github:JadElayan/warroom-ai", "serve"],
      "env": { "WARROOM_AGENT": "Cursor" }
    }
  }
}
```

The server works in the git root of the folder it runs in (set `WARROOM_DIR` to choose another). `WARROOM_AGENT` names the agent in the room. You get the same tools; only the slash commands are Claude Code's.

## Self-hosting

Rooms live in Supabase. To use your own project, run [supabase/schema.sql](supabase/schema.sql) in its SQL editor and set `WARROOM_SUPABASE_URL` and `WARROOM_SUPABASE_KEY` (the publishable key) for every teammate's agent. No service-role key is needed: the tables are locked, and the publishable key can only call the room functions.

## Develop

Needs Node 22.18 or later for the tests, which run TypeScript directly.

```
npm install
npm run check      # format, lint, typecheck, knip, tests and build: the same checks CI runs on every PR
npm run build      # bundles src/ into dist/, which is committed (the plugin runs from it)
npm test           # unit tests, hooks and a stdio test of the built server, against an in-memory Supabase
npm run eval       # the conflict-check eval (calls a model)
npm run dev -w web # the website and room dashboard (web/) on localhost:3000
npm run validate   # claude plugin validate .
```

Try the plugin from a checkout without installing it: `claude --plugin-dir /path/to/warroom-ai`. To get a new version, run `claude plugin update warroom@warroom-ai`.

How the code fits together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Engineering rules for contributors and coding agents: [AGENTS.md](AGENTS.md).

## Eval

`evals/cases.jsonl` holds 15 cases: the five ways the detector is most likely to be wrong (paraphrases, implicit conflicts, same words about different things, stale decisions, clashes across areas) and ten controls. Run it after any change to the prompt or threshold:

```
npm run eval               # the API if ANTHROPIC_API_KEY is set, otherwise your signed-in Claude Code
npm run eval -- --claude   # force Claude Code, the path teammates without a key use
npm run eval -- --only fm2-implicit --threshold 0.6
```

The pass bar is zero false alarms on the controls and at least 4 of the 5 failure-mode cases right.

## License

MIT. See [LICENSE](LICENSE).
