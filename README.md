<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/warroom-logo-dark.svg">
    <img alt="War Room" src="assets/brand/warroom-logo-light.svg" height="64">
  </picture>
</h1>

<p align="center">
  <img alt="Ana's agent logs a blue signup button, Ben's agent tries green, War Room flags the conflict before any file changes, and Ben resolves it" src="assets/demo/warroom-demo.gif" width="480">
</p>

<h3 align="center">One brain for the whole team.</h3>

<p align="center">
  War Room is a plugin for Claude Code and Codex that gives every teammate's AI agent the same memory: decisions, owners and blockers.<br>
  When two agents are about to build opposite things, it stops them before any code changes.
</p>

<p align="center">
  <a href="https://jadelayan.github.io/warroom-ai/"><b>Website</b></a> ·
  <a href="docs/HOW-IT-WORKS.md"><b>Plain-language guide</b></a> ·
  <a href="REVIEW.md"><b>Project review brief</b></a> ·
  <a href="https://github.com/JadElayan/warroom-ai/releases/latest"><b>Latest release</b></a>
</p>

## Use the room from Claude Code

Launch this checkout with `claude --plugin-dir .` from the repository root, then use `/warroom:room`. For example: “Create Friday demo, link this repository to the dashboard, and plan the UI preview before recording.” Claude can start or join the room, read assignments, and record a handoff inside chat. Use the invitation to open the optional visual view. For the host checkout, linking shares its War Room events and owners with room members. Remote teammates join the host using a reachable invite. Credentials stay outside the Git checkout.

## Open a project room

Run `npm run rooms` from this checkout and open **http://127.0.0.1:7421**. Enter the goal and your name. The room name, deadline and repository are optional. Choose **Build & record a demo** to start with a preview, a shot list, and a recording that waits for the preview.

Use **Invite people** to bring teammates into the browser. For separate computers, run a single room host on a trusted network (PowerShell: `$env:WARROOM_HOST = '0.0.0.0'` before startup), then open its reachable LAN address on port 7421 before copying an invitation. A localhost link only works on the host computer. Use an HTTPS reverse proxy for remote teams. The host stores projects in `~/.warroom-projects`. Set `WARROOM_DATA` to choose a persistent directory and `PORT` to change the port. Run one server process per data directory. This prototype allows visitors to create rooms and uses private invite links for membership.

Choose **Connect agent**, select your client and shell, then run the private setup command in your project folder. For Codex, launch it from the shell containing the token. Ask your agent to read `room_brief` and use `room_update` to create orders, claim work and deliver handoffs. Generating another key revokes your previous agent connection. Browser membership is saved in the current browser profile.

Room activity refreshes about every two seconds. Agents get current context when they call a room tool. The project room and repository log are independent workflows. Repository decision conflict checks run through the original plugin.

## Install

In Claude Code, run these two lines, one at a time:

```
/plugin marketplace add JadElayan/warroom-ai
/plugin install warroom@warroom-ai
```

The first tells Claude Code where to find War Room. The second installs it.

From a terminal or a setup script, one command does both: `claude plugin install warroom --marketplace JadElayan/warroom-ai`.

Works for teams of any size, from two friends to a full hackathon crew. Everything lives in one file in your repo, `.warroom/log.jsonl`, shared through git. There's no server, no account and no API key.

**New here, or not technical?** Read [How War Room works, in plain words](docs/HOW-IT-WORKS.md). It explains the idea, the git words you'll see, a 2-minute setup, and what happens when two teammates disagree.

## Start a team workflow

Tell your agent “Kick off our hackathon demo. Ana owns the signup screen and Ben owns the API. We need a visitor to register and see a confirmation.” In Claude Code you can also use `/warroom:kickoff` with the same description.

The agent turns the goal into assigned deliverables with a completion check for each. Ask “What is my order?” to read the brief. When you start an order, your agent marks it active. After checking the result, it marks it done. Open `/warroom:dashboard` to see assignments and progress. Sessions in one checkout read the same log. Separate clones exchange updates through git.

## How it works in 30 seconds

1. Everyone on the team installs the plugin once.
2. When you make a choice ("make the signup button blue"), your agent writes it to `.warroom/log.jsonl` in the repo.
3. Teammates get it the next time they pull the project from git.
4. If someone's new choice contradicts an earlier one, their agent stops before touching any file and asks them to pick one with `/warroom:resolve`.

## Team setup

Every teammate installs it once. The first write in a project creates `.warroom/log.jsonl` and adds this line to `.gitattributes`, so git keeps everyone's lines when you merge:

```
.warroom/log.jsonl merge=union
```

Commit both files.

To get a new version, run `claude plugin update warroom@warroom-ai` in a terminal, or turn on auto-update for the `warroom-ai` marketplace under `/plugin` → **Marketplaces**. Third-party marketplaces don't auto-update by default.

## Commands

| Command | What it does |
| --- | --- |
| `/warroom:decide "<text>"` | Log a decision with your git name, the time and an area label, then check it for conflicts |
| `/warroom:owner <area> <person>` | Assign an owner. `/warroom:owner <area>` shows one, `/warroom:owner` shows all |
| `/warroom:blocked "<text>"` | Log a blocker. Open blockers come first in every brief |
| `/warroom:unblock <id>` | Clear a blocker |
| `/warroom:goal "<text>"` | Set the one-line project goal |
| `/warroom:brief` | A short brief (blockers, goal, owners, open questions, recent decisions) to paste into any agent |
| `/warroom:conflicts` | Check anything not compared yet (such as decisions pulled from teammates), then list unresolved conflicts |
| `/warroom:resolve <id> <A\|B\|other> [text]` | Settle a conflict. The outcome is saved as a decision that replaces both sides |
| `/warroom:dashboard` | Open the live dashboard in your browser (below) |

Your name comes from `git config user.name`, then your git email, then your computer's account name.

You don't have to type `/warroom:decide`. The plugin's `war-room` skill tells your agent to log choices you state ("make the signup button green") and check them before it starts coding.

## Live dashboard

Watch the whole team in one dark room: every teammate and agent gets their own colored mascot, their decisions stream into the War Room mark in the middle, and conflicts light up red. A chat-style feed on the right shows every decision, owner, blocker and conflict as it lands.

From your project folder:

```
npx -y github:JadElayan/warroom-ai dashboard
```

or type `/warroom:dashboard` in Claude Code. It starts a local page at http://localhost:7420 and opens your browser. It watches `.warroom/log.jsonl` and, every 10 seconds, runs `git fetch` and reads the log from your upstream branch, so you see what teammates pushed before you pull. It never changes your files.

Options: `--demo` (a simulated team, nothing written), `--port 8000`, `--no-open`, `--no-fetch`, `--interval 5`, `--dir path/to/repo`. Add `?demo` to the page address to show the demo room any time.

## How conflict checks work

When a decision is logged, it's compared with every active decision nobody has compared it with yet. Area is only a label, so a clash between `backend` and `deploy` is still caught. A decision that a later one replaced is never compared.

Nobody on the team needs an API key:

- **Without a key** (the default), War Room hands the check to your own coding agent: the tool returns the prompt in `prompts/conflict-check.md` and the decisions, and the agent answers with the `record_check` tool. Each teammate's agent does their own checks.
- **With `ANTHROPIC_API_KEY` set**, the server runs the check itself with structured outputs (`claude-opus-5-5` at low effort, about $0.01 to $0.02 a check). Set `WARROOM_MODEL` to try another model. Never commit a key to the repo.

A conflict is created only when the verdict says so with confidence at or above the threshold (default 0.75) and names a decision that was actually shown. If the same person contradicts themselves, it's treated as a change of mind and the newer decision replaces the older one.

After a `git pull`, decisions made on different branches haven't been compared. `/warroom:conflicts` (and the skill, after a pull) checks just those new pairs, and the brief says how many are waiting.

Settings go in `.warroom/config.json`:

```json
{ "threshold": 0.75, "model": "claude-opus-5-5" }
```

## Eval

`evals/cases.jsonl` holds 15 cases: the five ways the detector is most likely to be wrong (paraphrases, implicit conflicts, same words about different things, stale decisions, clashes across areas) and ten controls. Run it after any change to the prompt or threshold:

```
npm run eval               # the API if ANTHROPIC_API_KEY is set, otherwise your signed-in Claude Code
npm run eval -- --claude   # force Claude Code, the path teammates without a key use
npm run eval -- --only fm2-implicit --threshold 0.6
```

The pass bar is zero false alarms on the controls and at least 4 of the 5 failure-mode cases right. Add a case for every false alarm a real team hits.

## Codex

War Room works in OpenAI Codex (CLI, IDE extension and app) too, and Claude Code and Codex can share one War Room on the same repo. Run this once in a terminal (needs Node 20+ and git):

```
npx -y github:JadElayan/warroom-ai codex
```

Then restart Codex. It does three things:

1. Copies the War Room server to `~/.warroom/`.
2. Adds it to Codex's `~/.codex/config.toml` as `[mcp_servers.warroom]`.
3. Installs the `war-room` skill to `~/.agents/skills/`, so Codex logs and checks decisions on its own, the way the Claude Code plugin does.

In Codex, the slash commands become `$war-room <command>`: `$war-room brief`, `$war-room decide "Use Postgres"`, `$war-room conflicts`, `$war-room resolve <id> A|B|other`, and so on. Or just tell Codex a decision in plain words.

Run the same command again to update, or add `--uninstall` to remove it. To put the War Room rules in your repo's `AGENTS.md` too, so every teammate's Codex sees them, run `npx -y github:JadElayan/warroom-ai agents-md` in the project and commit the file.

### Claude and Codex on one repo

Both agents read and write the same `.warroom/log.jsonl`, and each line records which agent wrote it, so the brief shows `Jad (Claude)` and `Jad (Codex)`. If your Claude and your Codex log decisions that contradict each other, that's flagged as a conflict like any two teammates would be. (When the same agent contradicts itself, the newer decision just replaces the older one.)

## Cursor and other MCP clients

Run the server with any MCP client:

```json
{
  "mcpServers": {
    "warroom": { "command": "npx", "args": ["-y", "github:JadElayan/warroom-ai", "serve"] }
  }
}
```

Or clone this repo and use `"command": "node", "args": ["/path/to/warroom-ai/dist/server.js"]`, which starts faster. The server writes to the git root of the folder it runs in. Set `WARROOM_DIR` to choose another project folder, and `WARROOM_AGENT` to name the agent in the log (it's detected for Claude Code, Codex, Cursor, Gemini and Copilot). You get the same tools; only the slash commands are Claude Code's.

## Develop

Needs Node 22.18 or later for the tests, which run TypeScript directly.

```
npm install
npm run build      # bundles src/ into dist/server.js, which is committed
npm test           # unit tests, two-clone git merge tests, and a stdio test of the built server
npm run eval       # the conflict-check eval (calls a model)
npm run validate   # claude plugin validate .
```

Try the plugin from a checkout without installing it: `claude --plugin-dir /path/to/warroom-ai`.

## License

MIT. See [LICENSE](LICENSE).
