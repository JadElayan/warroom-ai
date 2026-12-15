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

War Room is a shared room that every teammate's agent sits in. When someone makes a choice, it goes on the room's record, and every other agent hears about it. When a new choice contradicts an old one, War Room stops and says so, before any code is written.

## The idea in one picture

```
  You tell your agent            War Room puts it            Every teammate's agent
  "make the button blue"  ───▶   in your team's room  ───▶   hears it with their
                                 (code K7Q2XM)                next message
                                                                      │
                                                                      ▼
  Ben's agent stops and   ◀───   War Room compares     ◀───   Ben says "make
  asks him to pick one           the two and flags a          it green"
                                 CONFLICT
```

## A few words you'll see

| Word              | What it means                                                                     |
| ----------------- | --------------------------------------------------------------------------------- |
| **Room**          | Your team's shared space in War Room. It has a 6-character code, like `K7Q2XM`.   |
| **Plugin**        | An add-on for Claude Code. War Room is one.                                       |
| **Agent**         | The AI that writes code for you, such as Claude Code or Codex.                    |
| **Slash command** | A command you type in Claude Code that starts with `/`, such as `/warroom:brief`. |
| **Decision**      | A choice the team should stick to: a color, a library, what's in or out of scope. |

## Getting started (about 2 minutes)

**1. Everyone on the team installs the plugin once.** Open Claude Code and type:

```
/plugin marketplace add JadElayan/warroom-ai
/plugin install warroom@warroom-ai
```

Type them one at a time. There's no account, no API key and no server to set up. (Codex users run `npx -y github:JadElayan/warroom-ai codex` in a terminal instead.)

**2. One person creates the room.**

```
/warroom:create Signup app
```

War Room answers with a code, like `K7Q2XM`. Send it to your team the way you'd share a meeting link.

**3. Everyone else joins with the code.**

```
/warroom:join K7Q2XM
```

Add your name after the code (`/warroom:join K7Q2XM Sam`) to show up under it. Or send the join link, `https://warroom-ai-flax.vercel.app/r/K7Q2XM/join`: it asks each person's name and gives them this line ready to paste. Someone with no coding agent can join there to watch.

That's it. From here, War Room mostly works in the background.

## What a normal day looks like

**You say what you want.** You don't have to type a command. Tell your agent "let's use Supabase for the database" and the War Room skill (a set of instructions that comes with the plugin) has it log that as a decision, then check it against everything the team already decided, before it starts coding.

**You see what everyone is doing.** Each time you send your agent a message, it gets a short note about what teammates did since: what they're working on, which files their agents edited, and what they decided. If your agent is about to edit a file a teammate's agent just changed, it tells you.

**You split the work.**

```
/warroom:goal "Ship a working signup page by Sunday"
/warroom:task "Signup form" for Ana done when "a test account can sign up"
/warroom:owner backend Ben
```

**You flag what's stuck.**

```
/warroom:blocked "Waiting on the API key from the sponsor"
/warroom:unblock b-3f9a1c2d     # when it's sorted; use the id War Room gave you
```

**You catch up in seconds.** `/warroom:brief` gives a short summary: what's blocked, the goal, tasks, who owns what, open conflicts, the latest decisions and who's working on what. `/warroom:room` shows the live feed.

## What happens when two people disagree

1. Ana decides "Signup button is blue".
2. Ben, working on his own machine, decides "Signup button is green".
3. War Room compares Ben's decision with the room's earlier ones and finds they contradict each other.
4. Ben's agent stops before changing any file and shows him who decided what. Ana's agent hears about it with her next message.
5. Ben, ideally after a quick word with Ana, settles it:

```
/warroom:resolve c-8e21d0aa A                          # keep the first choice (Ana's blue)
/warroom:resolve c-8e21d0aa B                          # keep the second choice (Ben's green)
/warroom:resolve c-8e21d0aa other "Button is black"    # pick something new
```

The outcome becomes the new team decision and replaces both sides.

A few things War Room is careful about:

- **Changing your own mind isn't a conflict.** If you said "blue" yesterday and "green" today, War Room treats the newer one as an update.
- **It only cries wolf when it's sure.** A conflict is raised only when the check is confident, because a false alarm interrupts the whole team.
- **Areas are just labels.** A decision tagged `backend` can still clash with one tagged `deploy`, and War Room will catch it.

## Who checks for conflicts? (No API key needed)

Each teammate's own agent does the checking. War Room hands it the decisions and a set of instructions, and the agent gives its verdict. So it works for every person on the team, not only the one with a paid API key.

If someone sets `ANTHROPIC_API_KEY` on their computer, War Room can run the check itself instead. That's optional. Never put a key in the repo.

## FAQ

**Do my friends need to know git?**
No. The room works without any git commands. Your code still lives wherever your team keeps it.

**Where is my data stored?**
In War Room's database (a free Supabase project). It holds the room's decisions, tasks and a short feed of what each agent is doing, never your code, file contents or full conversations. Anything that looks like a password or key is replaced with `[redacted]` before it leaves your computer. Anyone with the room code can read the room, so only share it with your team.

**What if I'm offline?**
Your agent keeps working. What it logs is saved on your computer and sent to the room when you're back online.

**What if someone doesn't have the plugin installed?**
Their agent won't share or hear anything, so they're flying blind. Everyone on the team should install it.

**Can I use Claude Code and Codex together?**
Yes. Install War Room in both and join the same room. Every entry says which agent wrote it, like "Jad (Claude)" or "Jad (Codex)", and if your Claude and your Codex log opposite decisions, War Room flags it like it would for two teammates.

**Does it work in other tools?**
Yes, in Cursor and other tools that support MCP (a standard way for AI tools to plug in extra features). You get the same tools, without the slash commands. See [the main README](../README.md#cursor-gemini-cli-and-other-mcp-clients).

**Does it cost anything?**
No. Without an API key, the checks run on the AI plan each teammate already has.

## Cheat sheet

| I want to...         | Type                                                   |
| -------------------- | ------------------------------------------------------ |
| Start a room         | `/warroom:create <name>`                               |
| Join a room          | `/warroom:join <CODE> [your name]`                     |
| See who's doing what | `/warroom:room`                                        |
| Set the team's goal  | `/warroom:goal "..."`                                  |
| Record a choice      | `/warroom:decide "..."` (or just say it to your agent) |
| Add a task           | `/warroom:task "..." for <person>`                     |
| Say who owns an area | `/warroom:owner <area> <person>`                       |
| Flag that I'm stuck  | `/warroom:blocked "..."`                               |
| Catch up             | `/warroom:brief`                                       |
| Check for clashes    | `/warroom:conflicts`                                   |
| Settle a clash       | `/warroom:resolve <id> A\|B\|other ["new choice"]`     |

In Codex, swap `/warroom:` for `$war-room ` (with a space): `$war-room brief`, `$war-room decide "..."`.
