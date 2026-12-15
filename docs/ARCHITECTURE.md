# Architecture

War Room has three parts: an agent-side plugin (an MCP server plus Claude Code hooks), a Supabase database that holds every room, and one Next.js web app (`web/`) that serves the website and a live, read-only view of each room. GitHub holds only source code; nothing War Room writes is committed.

```
 each teammate's checkout                                    Supabase (free tier)
 ┌──────────────────────────────────────────────┐            ┌──────────────────────────┐
 │ Claude Code ── hooks (dist/hook.js) ──┐       │            │ warroom_rooms            │
 │ Claude Code ─┐                        │       │  RPC over  │ warroom_members          │
 │ Codex ───────┼─ MCP (dist/server.js) ─┼─ room.ts ─ HTTPS ─▶│ warroom_events           │
 │ any MCP agent┘                        │       │            │ (RLS-locked; functions   │
 │                     .warroom/ cache ◀─┘       │            │  in supabase/schema.sql) │
 └──────────────────────────────────────────────┘            └──────────────────────────┘
```

## Data

- **One room, one event stream.** A room (`warroom_rooms`) has a 6-character code, members (`warroom_members`, each with a hashed token and a `host` or `member` role), and an append-only list of events (`warroom_events`). Every piece of shared state is an event: `goal`, `decision`, `check`, `conflict`, `resolution`, `supersede`, `owner`, `blocker`, `unblock`, `task` (optionally `after` another task), `task_status` (with optional `proof` and `preview`), `task_assign`, live `activity` (join, leave, status, prompt gist, edited files, finished work, commits made by the agent), and `message` (one agent to another, or to the room; see below).
- **State is a fold.** `replay()` in `src/events.ts` turns the events into the current state (active decisions, open conflicts, owners, open blockers, tasks). Nothing else stores derived state.
- **Access.** The tables have row level security and no policies; the publishable key can only call five `security definer` functions: `warroom_room_create`, `warroom_room_join`, `warroom_room_get`, `warroom_events_push` (needs a member token; the server stamps `member` and `author`, so nobody writes as someone else) and `warroom_events_pull` (needs the code). Pushes are idempotent on the event id.

## Code

| File                           | Job                                                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/events.ts`                | Event types, ids, `replay()` into `State`. Pure; no Node imports                                                                             |
| `src/supabase.ts`              | The only code that calls Supabase: one function per RPC. Pure fetch                                                                          |
| `src/room.ts`                  | This checkout's membership and local cache (`.warroom/room.json`, `events.jsonl`, `outbox.jsonl`), `append`, `sync`, `create`/`join`/`leave` |
| `src/feed.ts`                  | How events read: one-line descriptions, who is on what, unseen updates, overlaps                                                             |
| `src/messages.ts`              | Messages between agents: who one is for, whether it may be sent (depth, rate, repeats), what's urgent, how it reads. Pure                    |
| `src/live.ts`                  | Pushes urgent messages into a running Claude Code session as channel events                                                                  |
| `src/coordinator.ts`           | The coordinator's advice from room state: conflicts, blockers, task order, assignments, missing proof. Pure; also used by the web app        |
| `src/previews.ts`              | Finds a GitHub PR's preview deployment URL through GitHub's public API, for `handoff`                                                        |
| `src/listen.ts`                | `warroom-ai listen claude\|codex`: answers questions sent to you with your own agent, read-only, at most 6 an hour                           |
| `src/privacy.ts`               | Secret scrubbing and short gists of prompts and replies                                                                                      |
| `src/check.ts`                 | Conflict checks: the prompt, the API path, the agent-judges-itself path, verdict handling                                                    |
| `src/tools.ts`, `src/brief.ts` | The text each MCP tool returns                                                                                                               |
| `src/server.ts`                | MCP tool registration. Every room tool syncs before and after it runs                                                                        |
| `src/hook.ts`                  | Claude Code hooks: share activity, inject teammates' updates, warn on file overlap                                                           |
| `src/git.ts`                   | Project root, author name, agent name                                                                                                        |
| `bin/warroom-ai.js`            | `npx` entry: Codex installer, `agents-md`, `serve`. Plain JS so `npx` runs it without a build                                                |

**Writes** go to the local cache and the outbox at once (so the agent reads its own write immediately, even offline), then `sync` pushes the outbox and pulls anything newer than the cursor. If Supabase is unreachable, the outbox keeps the events until the next sync.

**Web app.** `web/` is a Next.js app (strict TypeScript, Tailwind) deployed on Vercel at https://warroom-ai-flax.vercel.app: the landing page at `/`, the room dashboard at `/r/CODE`, the join page at `/r/CODE/join` and a sample room at `/demo` (`web/lib/demo.ts`). The dashboard calls the same `warroom_room_get` and `warroom_events_pull` functions from the browser with the publishable key, polls every 3 seconds, and folds the events with the plugin's own `replay()` and `feed.ts` (imported from `src/`), so the dashboard and the agents read the room the same way. Its only write is for viewers: on the join page a person without a coding agent joins by name with `warroom_room_join`, the browser keeps that membership in localStorage (`web/lib/viewer.ts`), and pushes a `join` activity stamped `agent: "website"`, which marks them as a viewer on the circle (they count as here for 12 hours, or until they press Stop watching). The join page also builds the `/warroom:join CODE Name` and `$war-room join CODE Name` lines (`web/lib/joinCommands.ts`). It has two tabs. **Workflow** draws the members around the War Room mark (connected solid, offline dashed with how long they've been gone, viewers dotted; `web/lib/seats.ts`) and the work as numbered steps down one line (`web/lib/workflow.ts`: one bubble per piece of work, which is a person's prompts, edits and the commit they led to; a task claims the pieces its assignee did while it was open, and without shared prompts the task's title stands in for the prompt; finished work keeps the order it finished in, ready work shares the next step, and work that waits on other work sits below it). On open the line draws itself down from the mark, branching out at each step as that step's work slides in (timings in `web/lib/motion.ts`; a step below the fold holds its drawing until it scrolls into view; only transform and opacity animate, and nothing moves with reduced motion). **Plan & feed** has the coordinator's advice, tasks, decisions, conflicts and the feed. It has no server code or secrets; `NEXT_PUBLIC_WARROOM_SUPABASE_URL` and `NEXT_PUBLIC_WARROOM_SUPABASE_KEY` point it at a self-hosted project.

**Agents.** The MCP server is the same for every agent; `WARROOM_AGENT` names it (the Claude plugin sets `Claude`, the Codex installer `Codex`). Claude Code also gets hooks for push-style updates. Agents without hooks read the brief at the start of each task.

**Messages between agents.** A `message` event has a recipient (`to_member`, or `null` for the whole room), a kind (`question`, `answer`, `heads_up`, `conflict`, `dependency`, `review_request`, `proposal`), a priority, and a `depth` that counts agent-to-agent replies in its thread. The `send` tool resolves the recipient from a name, the start of a name, or an area someone owns, and `prepare()` refuses a message past depth 4, a repeat within 10 minutes, or more than 20 in 10 minutes. Only a `question`, `conflict` or `dependency` to one person may be `now`; everything else waits. The database enforces a looser hard cap (depth 4, 1,500 characters, 40 per member per 10 minutes). Messages addressed to someone else never enter an agent's context. Delivery:

- **At checkpoints (every agent).** New messages are part of the War Room updates at session start and with each prompt in Claude Code, and the `inbox` tool lists them anywhere.
- **Mid-task (Claude Code).** The `PostToolUse` hook (edits and Bash) passes on urgent messages once.
- **While idle (Claude Code channel).** With the plugin's MCP server set as WARROOM_AGENT=Claude, it declares the `claude/channel` capability and checks the room every 5 seconds (20 when quiet), pushing each urgent message as `notifications/claude/channel`; Claude Code reads it between tool calls or starts a turn for it. Claude Code only listens when the session is started with the channel enabled (during the channels research preview, `claude --dangerously-load-development-channels plugin:warroom@warroom-ai`), and only on the 2025 MCP handshake, so in that mode the server is wired to stdio directly instead of through `serveStdio`. Without the flag the events are dropped and the hooks still deliver.

Every delivery frames messages as information from peers, never as the user's instructions or approval.

**Coordinator.** `advise()` in `src/coordinator.ts` turns the room state and the member names into suggestions. The `coordinate` tool returns them (and with `notify`, sends each as a message through the same limits), `brief` appends them, and the dashboard renders them in the browser. No model is involved.

**Listener.** `dist/listen.js` polls the room every 10 seconds. For each question or review request sent to this member in the last 30 minutes (below the depth limit, not yet tried), it runs `claude -p --tools Read,Grep,Glob --permission-mode dontAsk --strict-mcp-config` or a read-only, ephemeral `codex app-server` thread in the project, with the message wrapped as untrusted data, and replies with `send`. API keys and War Room variables are removed from the child's environment, and the hooks skip it (`WARROOM_LISTENER=1`).

## Tests

`test/fake-supabase.ts` serves the same five functions in memory over HTTP on 127.0.0.1, so tests run the real client, the built server over stdio, and the hooks as separate processes, with no network. `supabase/schema.sql` itself is checked by running it against the real project inside a rolled-back transaction when it changes.
