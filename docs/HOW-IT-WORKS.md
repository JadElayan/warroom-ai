<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/warroom-logo-dark.svg">
    <img alt="War Room" src="../assets/brand/warroom-logo-light.svg" height="56">
  </picture>
</h1>

<p align="center"><b>How War Room works, in plain words.</b><br>For teammates, friends, hackathon crews and anyone who just installed it.</p>

---

## The problem it solves

When a team builds with AI coding agents, every person talks to their own agent. Your agent doesn't hear what your teammate told theirs. So Ana tells her agent "make the signup button blue", Ben tells his "make it green", and both agents happily do it. Nobody notices until the code collides.

War Room is a shared notebook that every teammate's agent reads and writes. When someone makes a choice, it goes in the notebook. When a new choice contradicts an old one, War Room stops and says so, before any code is written.

## The idea in one picture

```
  You tell your agent            War Room writes it           Teammates get it
  "make the button blue"  ───▶   in the team notebook  ───▶   the next time they
                                 (.warroom/log.jsonl)          pull the project
                                                                      │
                                                                      ▼
  Ben's agent stops and   ◀───   War Room compares     ◀───   Ben says "make
  asks him to pick one           the two and flags a          it green"
                                 CONFLICT
```

## A few words you'll see

| Word                  | What it means                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------- |
| **Repo** (repository) | The project folder your team shares, with its full history. It usually lives on GitHub.  |
| **Git**               | The tool that keeps everyone's copy of the repo in sync.                                 |
| **Commit**            | Saving a snapshot of your changes, with a short note about what changed.                 |
| **Push**              | Sending your commits up to GitHub so teammates can get them.                             |
| **Pull** (`git pull`) | Downloading your teammates' latest commits into your copy. Think "sync" or "refresh".    |
| **Branch**            | A separate line of work, so you can change things without touching the main version yet. |
| **Merge**             | Combining one branch's changes into another.                                             |
| **Plugin**            | An add-on for Claude Code. War Room is one.                                              |
| **Agent**             | The AI that writes code for you, such as Claude Code.                                    |
| **Slash command**     | A command you type in Claude Code that starts with `/`, such as `/warroom:brief`.        |

## Getting started (about 2 minutes)

**1. Everyone on the team installs the plugin once.** Open Claude Code and type:

```
/plugin marketplace add JadElayan/warroom-ai
/plugin install warroom@warroom-ai
```

Type them one at a time. The first line tells Claude Code where to find War Room. The second installs it. There's no account, no API key and no server to set up.

**2. Open your team's project and make your first decision.**

```
/warroom:goal "Ship a working signup page by Sunday"
/warroom:decide "Signup button is blue"
```

This creates the team notebook, a file called `.warroom/log.jsonl` inside your project. It also adds one line to a file called `.gitattributes`, which tells git to keep everyone's notes when it combines changes instead of picking one person's.

**3. Commit and push those two files**, the way you push any other change. Now your teammates have them too.

That's it. From here, War Room mostly works in the background.

## What a normal day looks like

**You say what you want.** You don't have to type a command. Tell your agent "let's use Supabase for the database" and the War Room skill (a set of instructions that comes with the plugin) has it log that as a decision, then check it against everything the team already decided, before it starts coding.

**You claim your part.** Say who owns what, so nobody's agent edits someone else's area by accident:

```
/warroom:owner frontend Ana
/warroom:owner backend Ben
/warroom:owner                 # shows everyone's areas
```

**You flag what's stuck.**

```
/warroom:blocked "Waiting on the API key from the sponsor"
/warroom:unblock b-3f9a1c       # when it's sorted; use the id War Room gave you
```

**You catch up in seconds.** When you join late or come back from a break:

```
/warroom:brief
```

You get a short summary: what's blocked, the goal, who owns what, open questions and the latest decisions. Paste it into any AI tool to bring it up to speed.

## What happens when two people disagree

1. Ana decides "Signup button is blue" and pushes.
2. Ben, working separately, decides "Signup button is green".
3. Ben pulls the project and gets Ana's decision.
4. Ben's agent runs `/warroom:conflicts` after the pull (the skill tells it to). War Room compares the new pair and finds they contradict each other.
5. Ben's agent stops before changing any file and shows him who decided what.
6. Ben, ideally after a quick word with Ana, settles it:

```
/warroom:resolve c-8e21d0 A                          # keep the first choice (Ana's blue)
/warroom:resolve c-8e21d0 B                          # keep the second choice (Ben's green)
/warroom:resolve c-8e21d0 other "Button is black"    # pick something new
```

The outcome becomes the new team decision and replaces both sides. Everyone gets it on their next pull.

A few things War Room is careful about:

- **Changing your own mind isn't a conflict.** If you said "blue" yesterday and "green" today, War Room treats the newer one as an update.
- **It only cries wolf when it's sure.** A conflict is raised only when the check is confident, because a false alarm interrupts the whole team.
- **Areas are just labels.** A decision tagged `backend` can still clash with one tagged `deploy`, and War Room will catch it.

## Who checks for conflicts? (No API key needed)

Each teammate's own agent does the checking. War Room hands it the two decisions and a set of instructions, and the agent gives its verdict. So it works for every person on the team, not only the one with a paid API key.

If someone does set `ANTHROPIC_API_KEY` on their computer, War Room can run the check itself instead. That's optional. Never put a key in the repo, since anyone who can see the repo could use it.

## Does it work for big teams?

Yes. War Room keeps one line per decision in one file, and git merges everyone's lines together, so a team of 3 and a hackathon team of 15 work the same way. With more people, two habits help a lot:

- **Pull often**, so conflicts show up within minutes instead of at the end of the day.
- **Set owners early**, so each person's agent knows which areas are theirs.

## FAQ

**Do my friends need to know git?**
They need to be able to pull and push the project, which every team using a shared repo already does. The rest is typing slash commands or just talking to the agent.

**Where is my data stored?**
Only in your project, in `.warroom/log.jsonl`. There's no War Room server, so nothing leaves your repo except what your agent normally sends to its AI model.

**Can I read or edit the notebook myself?**
You can open `.warroom/log.jsonl` in any editor. Each line is one event (a decision, an owner, a blocker and so on). It's best to change things through the commands, so the history stays clean.

**What if someone doesn't have the plugin installed?**
Their agent won't log or check decisions, so they're flying blind. Everyone on the team should install it.

**Does it work with Codex?**
Yes. Run `npx -y github:JadElayan/warroom-ai codex` once in a terminal, then restart Codex. In Codex you type `$war-room brief`, `$war-room decide "..."` and so on instead of the slash commands, or just say the decision. See [Codex in the README](../README.md#codex).

**Can I use Claude Code and Codex together on one project?**
Yes, and that's a good way to run your own war room. Install War Room in both. They share the same notebook in the repo, every entry says which agent wrote it, like "Jad (Claude)" or "Jad (Codex)", and if your Claude and your Codex log opposite decisions, War Room flags it just like it would for two teammates.

**Does it work in other tools?**
Yes, in Cursor and other tools that support MCP (a standard way for AI tools to plug in extra features). You get the same tools, without the slash commands. See [the main README](../README.md#cursor-and-other-mcp-clients) for setup.

**Does it cost anything?**
No. Without an API key, the checks run on the AI plan each teammate already has. With a key, each check costs about one or two cents.

**What should I log as a decision?**
Choices the team should stick to: colors, libraries, the data model, what's in or out of scope. Skip small stuff like variable names or bug fixes.

## Cheat sheet

| I want to...                    | Type                                                   |
| ------------------------------- | ------------------------------------------------------ |
| Set the team's goal             | `/warroom:goal "..."`                                  |
| Record a choice                 | `/warroom:decide "..."` (or just say it to your agent) |
| Say who owns an area            | `/warroom:owner <area> <person>`                       |
| Flag that I'm stuck             | `/warroom:blocked "..."`                               |
| Clear a blocker                 | `/warroom:unblock <id>`                                |
| Catch up                        | `/warroom:brief`                                       |
| Check for clashes after pulling | `/warroom:conflicts`                                   |
| Settle a clash                  | `/warroom:resolve <id> A\|B\|other ["new choice"]`     |

In Codex, swap `/warroom:` for `$war-room ` (with a space): `$war-room brief`, `$war-room decide "..."`.
