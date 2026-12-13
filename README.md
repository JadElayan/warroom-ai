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
  War Room is a Claude Code plugin that gives every teammate's AI agent the same memory: decisions, owners and blockers.<br>
  When two agents are about to build opposite things, it stops them before any code changes.
</p>

<p align="center">
  <a href="https://jadelayan.github.io/warroom-ai/"><b>Website</b></a> ·
  <a href="docs/HOW-IT-WORKS.md"><b>Plain-language guide</b></a> ·
  <a href="REVIEW.md"><b>Project review brief</b></a> ·
  <a href="https://github.com/JadElayan/warroom-ai/releases/latest"><b>Latest release</b></a>
</p>

## Install

In Claude Code, type:

```
/plugin install JadElayan/warroom-ai
```

On an older Claude Code that doesn't accept that, use two lines:

```
/plugin marketplace add JadElayan/warroom-ai
/plugin install warroom@warroom-ai
```

From a terminal or a setup script: `claude plugin install warroom --marketplace JadElayan/warroom-ai`.

Works for teams of any size, from two friends to a full hackathon crew. Everything lives in one file in your repo, `.warroom/log.jsonl`, shared through git. There's no server, no account and no API key.

**New here, or not technical?** Read [How War Room works, in plain words](docs/HOW-IT-WORKS.md). It explains the idea, the git words you'll see, a 2-minute setup, and what happens when two teammates disagree.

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

Your name comes from `git config user.name`, then your git email, then your computer's account name.

You don't have to type `/warroom:decide`. The plugin's `war-room` skill tells your agent to log choices you state ("make the signup button green") and check them before it starts coding.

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

## Cursor, Codex and other MCP clients

Clone this repo, then point your client's MCP config at the bundled server:

```json
{
  "mcpServers": {
    "warroom": { "command": "node", "args": ["/path/to/warroom-ai/dist/server.js"] }
  }
}
```

The server writes to the git root of the folder it runs in. Set `WARROOM_DIR` to choose another project folder. You get the same tools; only the slash commands are Claude Code's.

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
