# War Room

A shared team brain for small teams (2 to 6 people) building with AI coding agents. War Room logs decisions, tracks who owns what, surfaces blockers, and flags conflicts between teammates instead of letting one agent silently pick a side.

Everything lives in one file in your repo, `.warroom/log.jsonl`, shared through git. There's no server and no account.

> Status: milestone 1 of 3. Decisions, owners, blockers, the goal and the brief work. Conflict detection arrives in milestone 2.

## Install in Claude Code

```
/plugin marketplace add JadElayan/warroom-ai
/plugin install warroom@warroom-ai
```

Every teammate installs it once. The first write in a project creates `.warroom/log.jsonl` and adds this line to `.gitattributes`, so git keeps everyone's lines when you merge:

```
.warroom/log.jsonl merge=union
```

Commit both files.

## Commands

| Command | What it does |
| --- | --- |
| `/warroom:decide "<text>"` | Log a decision with your git name, the time and an area label |
| `/warroom:owner <area> <person>` | Assign an owner. `/warroom:owner <area>` shows one, `/warroom:owner` shows all |
| `/warroom:blocked "<text>"` | Log a blocker. Open blockers come first in every brief |
| `/warroom:unblock <id>` | Clear a blocker |
| `/warroom:goal "<text>"` | Set the one-line project goal |
| `/warroom:brief` | A short brief (blockers, goal, owners, open questions, recent decisions) to paste into any agent |

Your name comes from `git config user.name`.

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
npm test           # unit tests, a two-clone git merge test, and a stdio test of the built server
npm run validate   # claude plugin validate .
```

Try the plugin from a checkout without installing it: `claude --plugin-dir /path/to/warroom-ai`.
