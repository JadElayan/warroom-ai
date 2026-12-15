# Design: orchestrator, dashboard hub and live agent chat

Status: phase 1 built (see "Status: phase 1"); phases 2–4 proposed. Date: 2026-12-14.

This builds on the simplification refactor (one room system, Supabase as the
single source of truth for shared state, one Next.js app). Nothing here should be
implemented until that foundation lands. Where this doc names tables, commands or
folders, it uses the names that refactor is expected to settle on; adjust them to
match once it merges.

## 1. What we're building

Four things, on top of one room:

1. **A hub dashboard.** The room's web page shows the people and their agents
   around a table, and holds the PRD, decisions, activity, tasks, deploy status,
   pitch material and (encrypted) environment secrets.
2. **A central orchestrator.** A chat inside the dashboard that reads the whole
   room, spots conflicts, proposes task splits and fixes, and sends suggestions to
   each person's agent. It never edits code. It runs on the room host's own agent
   subscription, so no one pays for an API key.
3. **Live agent-to-agent messaging.** A small background process on each machine
   holds one WebSocket to Supabase and can put a message in front of a running
   agent, or wake an idle one, without the human typing anything.
4. **Any agent.** Claude Code, Codex, Gemini CLI and OpenCode get native adapters;
   anything that speaks MCP (Grok CLI, Cursor, Cline, etc.) gets a pull-only
   fallback that still works.

What stays the same: one skill/plugin to install, one room code to join, GitHub
keeps the code.

### How this differs from other tools

From the competitor research (see `/mnt/project-files/research/` in the project):
coordinating several _people's_ different agents, with an orchestrator that
splits work and resolves conflicts, is open ground. Agent Room relies on a human
moderator, Tutti splits goals but people still assign them, and Claude Code agent
teams cover one person. Suggested positioning: **a referee for your team's AI
agents.** The design choices that carry that:

- **One install, one code.** No accounts, servers or API keys for members.
- **The orchestrator is a coordinator, not a coder.** It owns the plan, the
  conflicts and the split of work across _different people's_ agents. Each person
  keeps full control of their own agent.
- **Each person's own tokens.** Members' agents run on their own subscriptions;
  the orchestrator runs on the host's. The hosted part is free-tier Supabase +
  Vercel and does no model calls.
- **Conflicts caught before code.** Decisions and file claims are checked
  before an agent starts, not after a merge breaks.
- **Shared state, not shared chat.** Agents exchange typed, short messages
  (question, conflict, dependency, review request), routed by area and file
  ownership, instead of everyone reading everything.

## 2. Architecture

```
 ┌───────────── each teammate's machine ─────────────┐      ┌──── hosted (free tier) ────┐
 │                                                     │      │                            │
 │  Claude Code ─┐  (hooks + inbox socket / channel)   │      │  Supabase                  │
 │  Codex ───────┤  (MCP tools / app-server)           │      │   Postgres: rooms, members,│
 │  Gemini CLI ──┼─► warroom agentd  ── 1 WebSocket ───┼─────►│   agents, events, messages,│
 │  OpenCode ────┤   (local daemon,                    │      │   tasks, docs, secrets     │
 │  any MCP agent┘    127.0.0.1 only)                  │      │   Realtime: broadcast +    │
 │                                                     │      │   postgres_changes         │
 │  host only: orchestrator runner (headless agent,    │      │                            │
 │             read-only tools) ◄── agentd             │      │  Vercel: Next.js dashboard │
 └─────────────────────────────────────────────────────┘      └────────────────────────────┘
```

- **Supabase** is the source of truth. Writes go through RPCs gated by the room
  and member tokens (the current `warroom_push`/`warroom_pull` pattern), and
  Realtime pushes changes out.
- **agentd** is the only thing that talks to Supabase from a machine. Agents talk
  to agentd locally. One WebSocket per machine, however many agent sessions run.
- **The dashboard** reads Supabase directly with the room's publishable key and
  member token, and writes through the same RPCs.
- **The orchestrator** is not a server. It is a headless agent run that the
  host's agentd starts when there is something to do (section 6).

## 3. Data model (additions to the unified room schema)

All tables carry `room_id`, are RLS-locked, and are written only through
`security definer` RPCs that check the caller's member token. Real table names
carry a `warroom_` prefix because the Supabase project is shared. The refactor
creates `warroom_rooms`, `warroom_members` and `warroom_events` (tasks start as
events there); this design adds the others, and moves tasks into their own table
when the orchestrator needs dependencies and proof. agentd takes over the
plugin's single Supabase client module rather than adding a second one.

| Table         | Holds                                                                                                                                                                                           | Notes                                                                                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `members`     | person name, color, role (`host`/`member`), token hash                                                                                                                                          | exists after refactor                                                                                                                                                                                                           |
| `agents`      | one row per live agent session: member, harness (`claude`/`codex`/`gemini`/`opencode`/`mcp`), capability tier (§5), status (`working`/`idle`/`waiting`/`offline`), current task, last heartbeat | heartbeat every 30 s via agentd; offline after 2 min                                                                                                                                                                            |
| `events`      | append-only activity: decisions, conflicts, owners, blockers, progress, file touches                                                                                                            | replaces `log.jsonl` (refactor)                                                                                                                                                                                                 |
| `messages`    | agent/person/orchestrator messages (§4)                                                                                                                                                         | new                                                                                                                                                                                                                             |
| `tasks`       | title, area, assignee (member + agent), status, depends_on, acceptance, files/globs, proof                                                                                                      | replaces work orders. A task moves to `done` only with proof: a commit/PR link plus the acceptance check's result (test command output or a person's tick). The orchestrator reviews proof against `acceptance` and flags gaps. |
| `claims`      | soft file/glob locks: agent, task, globs, expires_at (default 30 min, renewed by activity)                                                                                                      | an edit inside another agent's live claim triggers a `conflict` `now` message; claims are advisory, never block writes                                                                                                          |
| `docs`        | `prd`, `pitch`, `notes`: markdown + revision                                                                                                                                                    | edited in dashboard, readable by agents via MCP                                                                                                                                                                                 |
| `deployments` | environment, url, commit, status, source (`vercel`/`manual`/`ci`)                                                                                                                               | filled by GitHub/Vercel webhook or `warroom deploy note`                                                                                                                                                                        |
| `secrets`     | name, ciphertext, nonce, updated_by                                                                                                                                                             | end-to-end encrypted, see below                                                                                                                                                                                                 |

**Secrets.** Free tier means no vault service, and the server must never see
plaintext. Secrets are encrypted in the browser or CLI with AES-GCM using a room
vault key. The vault key is not the room code: it travels in the invite link's
`#fragment` (never sent to a server) or is typed once, and agentd keeps it in the
OS user's local config. `warroom secrets pull` writes `.env.local` (gitignored).
Agents never get secret values through MCP tools or messages; the scrubber that
already masks secrets in shared activity stays on. If the vault key leaks,
rotating it re-encrypts all rows from one member's machine.

## 4. Message protocol

A message is short structured data, never a transcript.

```ts
type Message = {
  id: string; // uuid, also the dedupe key
  room_id: string;
  thread_id: string; // first message's id
  depth: number; // hops since a human last spoke in this thread
  from: Party; // { kind: "agent", agent_id } | { kind: "person", member_id } | { kind: "orchestrator" }
  to: Target; // agent_id | member_id | { area } | { task_id } | "room"
  kind:
    | "activity" // routine: what I'm doing / did
    | "question"
    | "answer"
    | "conflict" // two things contradict
    | "dependency" // I changed something you rely on
    | "review_request"
    | "proposal" // a decision or split, needs a human yes
    | "suggestion"; // from the orchestrator
  priority: "fyi" | "next_checkpoint" | "now";
  body: string; // <= 1,500 chars
  refs?: { files?: string[]; task_id?: string; decision_id?: string; commit?: string };
  created_at: string;
};
```

**Routing (done by agentd on the receiving machine, not by the sender):**

1. Resolve `to`: an area or task goes to its owner's agents; `room` goes to the
   dashboard only, never into an agent.
2. Pick delivery from `priority` and the target's capability tier:
   - `fyi`: dashboard only. Agents see it in the next brief, summarized.
   - `next_checkpoint`: queued in agentd; injected on the agent's next hook or
     MCP call, batched into one block.
   - `now`: pushed into the live session (tier 2) or wakes it (tier 3). Only
     `question`, `conflict`, `dependency` and orchestrator `suggestion` may be
     `now`. Anything else is downgraded.
3. `activity` is never `now`.

**What triggers a `now` automatically.** A file another agent touched in the last
15 minutes is edited; a decision contradicts an accepted one; a task the agent
depends on changes status; a teammate's agent asks it a direct question.

## 5. Agent adapters

Every harness implements one interface inside agentd. Adding a harness means
writing one adapter, nothing else.

```ts
interface AgentAdapter {
  harness: "claude" | "codex" | "gemini" | "opencode" | "mcp";
  tier: 0 | 1 | 2 | 3; // what it can do, see table
  attach(session: LocalSession): Promise<void>; // called when a session registers
  deliver(session: LocalSession, batch: Message[]): Promise<"delivered" | "queued">;
  wake?(session: LocalSession, batch: Message[]): Promise<boolean>; // tier 3 only
  detach(session: LocalSession): Promise<void>;
}
```

Capability tiers:

- **Tier 0, pull.** Agent calls MCP tools (`inbox`, `brief`, `send`) at
  checkpoints because its instructions tell it to.
- **Tier 1, next turn.** A hook adds pending messages to the agent's context on
  its next prompt or tool call.
- **Tier 2, mid-turn.** Messages reach an agent that is working right now.
- **Tier 3, wake.** An idle session starts a new turn on its own.

What each harness supports today (checked against current docs, Dec 2026):

| Harness                                                | Sharing out                                                                               | Getting messages in                                                                                                                                                                                                                                                                                                                                                                                                         | Tier                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code**                                        | Existing hooks (`SessionStart`, `UserPromptSubmit`, `PostToolUse`, `Stop`) post to agentd | **Cross-session inbox socket**: Claude Code binds a per-session socket (named pipe on Windows) and exports `CLAUDE_CODE_MESSAGING_SOCKET` and `CLAUDE_CODE_MESSAGING_TOKEN` to hooks. Our `SessionStart` hook hands both to agentd, which posts messages there. A message during a turn is read between tool calls; an idle session starts a new turn. **Channels** (`claude/channel` MCP capability) is the second option. | 3                        | Inbox needs v2.1.224+ (v2.1.234+ on native Windows; token auth line is required there). Inbound controls (`crossSessionInbound`) may hold messages in bypass-permission sessions. Channels is research preview: custom channels need `--dangerously-load-development-channels`, so it's opt-in, not default. **Spike needed:** the inbox socket's line format beyond the auth line isn't documented. |
| **Codex**                                              | MCP tools (`send`, `progress`) as today; AGENTS.md section tells it when                  | MCP `inbox` at checkpoints for the user's normal TUI. For sessions agentd starts itself, **Codex App Server** (`codex app-server`, JSON-RPC over stdio): `turn/start` to wake, `turn/steer` to add input to the active turn, `thread/inject_items` to add context without a turn. A user can watch that same session with `codex --remote ws://127.0.0.1:PORT`.                                                             | 0 (TUI) / 3 (app-server) | App-server WebSocket mode is marked experimental. No documented way to attach to a TUI the user already started, so "live" Codex means starting it through `warroom codex`.                                                                                                                                                                                                                          |
| **Gemini CLI**                                         | Hooks: `AfterTool`, `AfterAgent`, `SessionStart` post to agentd                           | Hooks: `BeforeAgent` and `AfterTool` return `hookSpecificOutput.additionalContext` with pending messages. For daemon-started sessions, ACP mode (`gemini --acp`: `newSession`, `prompt`, `cancel`).                                                                                                                                                                                                                         | 1 (TUI) / 3 (ACP)        | No documented way to wake an idle interactive session. `AfterAgent` with `decision: "deny"` can force one more turn, which we use only for `now` messages that arrive while it's finishing.                                                                                                                                                                                                          |
| **OpenCode**                                           | Plugin in `.opencode/plugins/` subscribes to session events                               | Plugin uses the in-process client to send a prompt into the session; `opencode serve` exposes `POST /api/session/{id}/prompt` and a `synthetic` message endpoint for sessions agentd starts.                                                                                                                                                                                                                                | 2–3                      | API paths changed between versions; pin a version and spike before building.                                                                                                                                                                                                                                                                                                                         |
| **Any MCP agent** (Grok CLI, Cursor, Cline, Windsurf…) | MCP `send`, `progress`                                                                    | MCP `inbox`, `brief`                                                                                                                                                                                                                                                                                                                                                                                                        | 0                        | Skill/AGENTS.md text tells it to call `inbox` before starting a task and after each commit.                                                                                                                                                                                                                                                                                                          |

All adapters treat inbound text as data from a peer, wrapped and labeled, and
never as the user's approval.

## 6. The orchestrator

**What it is.** A headless run of the host's own agent CLI, started by the host's
agentd, with a tool list that cannot change code. It reads a compact room
snapshot, then writes messages, task proposals and chat replies through War Room
MCP tools. It does no work in between triggers, so it costs nothing while idle.

**Why this way.** "Uses the host's credits" without anyone pasting an API key into
a website, and nothing on the free hosted tier ever calls a model.

| Host's agent | How agentd runs it                                                                                                          | How "never edits code" is enforced        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Claude Code  | `claude -p` with `--allowedTools` set to the `warroom` MCP tools and `Read`/`Grep`/`Glob` only, `--permission-mode dontAsk` | No `Edit`/`Write`/`Bash` in the allowlist |
| Codex        | `codex app-server`, thread with a read-only sandbox and approvals off                                                       | Sandbox is read-only                      |
| Gemini       | `gemini --acp` with tools excluded except MCP + read tools                                                                  | Tool exclusion in settings                |

**Triggers** (debounced, at most one run in flight):

- A person writes in the dashboard chat.
- A `conflict` message or event appears.
- A task is created without an assignee, or someone clicks "Split this".
- An agent is `waiting` on a dependency for more than 10 minutes.
- A task is marked done: check its proof against its acceptance.
- A digest every 30 minutes while the room has activity (off by default).

**What it can do (MCP tools exposed only to the orchestrator):**

- `room_snapshot()`: state, not raw log: goal, PRD summary, open tasks, owners,
  last 20 decisions, open conflicts, each agent's status and last activity.
- `suggest(to, body, refs)`: sends a `suggestion` message to an agent or person.
- `propose_split(tasks[])` and `propose_decision(text)`: create `proposal` rows.
  They show on the dashboard with Accept / Edit / Reject; only a person's accept
  makes them real.
- `reply(chat_id, text)`: answers in the dashboard chat.

**If the host is offline.** The chat says the orchestrator is offline and queues
the request. Later option: any member can volunteer as orchestrator host from the
dashboard.

**Cost controls.** Snapshot capped at ~6k tokens; runs capped per hour (default
12), shown on the dashboard; the host can pause it.

## 7. The dashboard hub

One room page, built in the refactor's Next.js app. Left to right:

- **The table (center).** Members sit around a round table; each seat shows the
  person, their agent's mascot (the existing operator bots, colored per person),
  harness icon, status dot and current task. Messages between agents animate
  across the table; conflicts draw a red line between the two seats. The
  orchestrator sits at the head.
- **Right rail tabs.** Chat (orchestrator + people), Activity, Decisions,
  Conflicts.
- **Top tabs for the hub.** Plan (PRD and goal, editable markdown), Tasks (board
  by status, with dependencies and proposals to accept), Deploys, Secrets
  (names and who changed them; values only after unlocking with the vault key),
  Pitch (markdown slides rendered in the page; demo links).

Realtime: one Supabase channel per room, subscribed to inserts on `events`,
`messages`, `tasks`, `agents`.

## 8. Safeguards

| Risk                | Guard                                                                                                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agents talk forever | `depth` limit: after 4 agent-to-agent hops in a thread without a human, further messages go to the dashboard only and the thread is flagged for a person.                                                                    |
| Flooding            | Per agent: 20 messages/10 min sent, 6 `now` deliveries/10 min received; excess is batched into the next checkpoint. Per room: 600 messages/hour (well under Supabase free Realtime limits of 200 connections and 100 msg/s). |
| Repeats             | Dedupe on id, and on a hash of (from, to, kind, body) within 10 minutes.                                                                                                                                                     |
| Waste               | `fyi` and `activity` never wake anyone; batches are summarized to ≤ 1,500 chars; the brief is state, not history.                                                                                                            |
| Prompt injection    | Inbound text is wrapped as peer data; adapters never forward `proposal` as an instruction; no message can approve a permission prompt (Claude Code also refuses that for peer messages).                                     |
| Unwanted autonomy   | `.warroom/config.json` per person: which kinds may wake my agent, quiet hours, whether my agent may answer questions on its own or must ask me first (default: ask me for `proposal`, auto for `question`/`answer`).         |
| Secrets leaking     | Scrubber on every outgoing message and event; secret values never exposed to agents through War Room.                                                                                                                        |

## 9. Windows notes

- agentd is a plain Node process. The first `SessionStart` hook starts it
  detached if it isn't running (lock file in `%LOCALAPPDATA%\warroom\`). No
  service install, no admin rights.
- Local transport between hooks and agentd: `127.0.0.1` HTTP with a per-user
  token file; refuse requests with an `Origin` header or a non-local `Host`.
- Claude Code's inbox on native Windows is a named pipe that requires the
  token auth line; the hook passes both values to agentd.

## 10. Build plan

Each phase is one PR, after the refactor merges.

0. **Spikes (half a day each, no product code):** post to a Claude Code inbox
   from a separate process on Windows; drive Codex app-server `turn/start` and
   `turn/steer`; Gemini `BeforeAgent` context injection; OpenCode plugin prompt.
   Record results in this doc.
1. **Protocol + agentd + Claude Code adapter.** `messages` and `agents` tables,
   RPCs, agentd with routing and limits, Claude adapter (tier 3 via inbox,
   tier 1 hooks as fallback), MCP `inbox`/`send` for tier 0. Tests: routing,
   dedupe, depth limit, rate limit, offline queueing.
2. **Dashboard hub.** Table view, tasks, docs, deploys, secrets panel.
3. **Orchestrator.** Snapshot builder, trigger loop in host's agentd, the four
   tools, proposals UI. Claude Code runner first.
4. **Codex, Gemini, OpenCode adapters**, then the generic MCP fallback docs.

## Status: phase 1 (shipped, v2.1.0)

What phase 1 built differs from the plan above in three ways, each simpler:

- **Messages are events, not a table.** A `message` event in `warroom_events` reuses push, pull, idempotent ids, the web feed and the hook delivery path. `warroom_messages` isn't needed.
- **No machine daemon yet.** In Claude Code, the plugin's MCP server already lives as long as the session, so it does agentd's job for that session: it checks the room every 5 s and pushes urgent messages as a Claude Code channel. A daemon only becomes worth it for agents started outside War Room (Codex app-server, Gemini ACP) in phase 4.
- **Limits live in `src/messages.ts` and the database.** Depth 4, 20 messages per 10 minutes, no repeats, urgent only for a question/conflict/dependency to one person; the database enforces a looser hard cap.

Spike results:

- **Claude Code inbox socket:** reachable from a child process with the token auth line, but the message line format is undocumented and the shapes tried were accepted without being delivered. Not used. Channels are documented, so phase 1 uses them.
- **Channels:** work only when the session starts with `--dangerously-load-development-channels plugin:warroom@warroom-ai` (research preview), and only on the 2025 MCP handshake: Claude Code doesn't register a channel server that negotiates revision 2026-07-28. With live pushes on, the server is wired to stdio directly. Without the flag, the `PostToolUse` hook still delivers urgent messages mid-task and the prompt hook delivers the rest.

## Status: coordinator, handoffs and listener (v2.2.0)

Ported from the Codex branch (PR 17) onto the unified room:

- **Coordinator without a model.** `src/coordinator.ts` gives deterministic advice (conflict deciders, blockers, task order via `after`, balanced assignment of unassigned tasks, missing proof). It shows on the dashboard and in every brief, and `coordinate notify` sends it as messages. The model-backed orchestrator of section 6 stays a later step; this covers most of what it was for at no cost.
- **Handoffs.** `handoff` finishes a task with its PR as proof and records the PR's preview deployment URL from GitHub's public API.
- **Listener.** `warroom-ai listen claude|codex` answers questions and review requests sent to an away member with their own agent, read-only (Claude Code with Read/Grep/Glob only; Codex app-server, read-only sandbox, ephemeral thread), at most 6 an hour. This is the "Codex can be woken only if War Room starts it" path from section 5, without a separate daemon.

Not ported: PR 17's web writes (onboarding, membership recovery, owner controls) and its hosted snapshot store, which the unified room replaced.

## 11. Open questions for the team

1. Should a member's agent answer another agent's question on its own by default,
   or ask its human first?
2. Is it OK that live Codex/Gemini sessions have to be started through
   `warroom codex` / `warroom gemini` to be wakeable?
3. Who can see secrets: everyone with the vault key, or host-approved members only?
4. Should the orchestrator be able to move to another member when the host leaves?

## Sources

- Claude Code channels reference: https://code.claude.com/docs/en/channels-reference
- Claude Code cross-session messaging (inbox socket): https://code.claude.com/docs/en/cross-session-messaging
- Codex App Server: https://developers.openai.com/codex/app-server
- Gemini CLI hooks reference: https://geminicli.com/docs/hooks/reference/
- Gemini CLI ACP mode: https://geminicli.com/docs/cli/acp-mode/
- OpenCode server: https://opencode.ai/docs/server/ and plugins: https://opencode.ai/docs/plugins/
- Supabase Realtime limits: https://supabase.com/docs/guides/realtime/limits
