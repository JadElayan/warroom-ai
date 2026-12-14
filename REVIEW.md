# War Room: full project review brief

This file is written for a reviewer (human or AI, such as Codex) who needs to understand the whole project in one read: what War Room is meant to be, what exists today and where, how each part works, and what is missing or broken. It was written on 2026-12-13 against `main` at `9510b14`, plus open PRs #5 to #8 and the unmerged live-rooms work.

**What we want from a review:** check the claims below against the code, find bugs and design flaws we missed, and say what to build next and in what order. Section 6 lists the questions we most want answered.

---

## 1. What War Room is meant to be

**One line:** multiplayer shared context for a team where every person works with their own AI coding agent.

**The problem.** On a team of 2 to 6 people (often at a hackathon), each person drives their own Claude Code or Codex session. Each agent only knows what its own human told it. So Ana's agent makes the signup button blue while Ben's agent makes it green, or one agent sets up a static site while another adds a server route. Nobody finds out until the code collides in a merge, or worse, in the demo.

**The vision, in the owner's words (paraphrased):** everyone installs the plugin in their own agent. One person creates a room and shares a short code (4 to 6 letters). Teammates join with the code. From then on, each agent shares the most important parts of what its human is doing live, not everything, but the key decisions, what they are working on, and what is blocked, in real time. Every agent can see the others' work and is warned before it builds something that contradicts a teammate. This should happen live, not only when someone commits and pushes to git.

**Core ideas the product is built on:**

1. **A shared, append-only event log** of decisions, owners, blockers and the team goal.
2. **Conflict detection between decisions**, judged by a model, before code is written.
3. **Agent-native:** the agent logs decisions it hears and checks them itself, so humans don't have to type commands.
4. **No accounts, no shared API key.** Each teammate's own agent does the model work.
5. **Works across agents:** Claude Code (plugin) and OpenAI Codex (installer), and any MCP client.

---

## 2. Where everything lives

| Place                                | Status                     | What's there                                                                                                                                                                                              |
| ------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main` (`9510b14`)                   | Released as v1.0.0         | MCP server, 8 slash commands, `war-room` skill, conflict check, eval, docs, landing page, brand, demo GIF                                                                                                 |
| PR #5 `claude/project-thread-3xn9rk` | Open                       | New social preview image only (2 PNGs)                                                                                                                                                                    |
| PR #6 `claude/project-thread-ikcpu9` | Open                       | Makes the two-line marketplace install the primary instruction, because the one-line `/plugin install JadElayan/warroom-ai` fails on the owner's Claude Code 2.1.345 on Windows ("Marketplace not found") |
| PR #7 `claude/project-thread-ckfouz` | Open, base `main`          | Codex installer (`npx -y github:JadElayan/warroom-ai codex`), agent attribution on every event, v1.1.0                                                                                                    |
| PR #8 `claude/project-thread-kdhtdr` | Open, **stacked on PR #7** | Live localhost dashboard (overseer view), `/warroom:dashboard`, v1.2.0                                                                                                                                    |
| Live rooms                           | **Not in the repo yet**    | Supabase relay database is installed (section 4.6); plugin-side code is unpushed and unfinished                                                                                                           |

Repo layout on `main`:

```
.claude-plugin/        plugin.json + marketplace.json (repo is both a marketplace and a plugin, source "./")
.mcp.json              starts node ${CLAUDE_PLUGIN_ROOT}/dist/server.js
src/                   TypeScript MCP server (about 730 lines)
  server.ts            tool registration (MCP SDK v2, stdio)
  tools.ts             one function per tool
  log.ts               event types, append, read, replay into state
  check.ts             conflict check: prompt, API path, agent path, verdict rules
  brief.ts             renders the brief
  git.ts               project root, author name, .gitattributes union rule
dist/server.js         esbuild bundle, committed so the plugin runs without a build step
commands/*.md          8 slash commands, thin wrappers over the tools
skills/war-room/       skill telling the agent when to log, brief and check
prompts/conflict-check.md   the judge prompt (versioned)
evals/                 15-case eval of the conflict judge + runner
test/                  node:test suites (unit, two-clone git merge, stdio server)
docs/                  HOW-IT-WORKS.md (plain-language guide), index.html (landing page), media
assets/                brand + demo GIF
```

---

## 3. Features on `main` and how each one works

### 3.1 The event log

- File: `.warroom/log.jsonl` in the project's git root. One JSON object per line, append-only (`src/log.ts`).
- Every event has `id` (type prefix + 6 random hex chars, such as `d-1a2b3c`, so ids from different branches don't collide), `author`, `ts` (ISO time), and type fields.
- Types: `decision`, `check`, `conflict`, `resolution`, `owner`, `blocker`, `unblock`, `goal`, `supersede`.
- Reading (`readEvents`) skips unparseable lines, drops duplicate ids (a union merge can duplicate lines), and sorts by `ts` then `id`.
- State is rebuilt from scratch on every tool call (`replay`): active decisions (not superseded), owners (last write per area wins), open blockers, open conflicts, and the set of decision pairs already compared.
- The first write adds `.warroom/log.jsonl merge=union` to `.gitattributes`, so a git merge keeps both sides' lines instead of conflicting.
- Project root: `WARROOM_DIR`, else `CLAUDE_PROJECT_DIR`, else the git root of the cwd, else the cwd.
- Author: `git config user.name`, else the name part of `user.email`, else the OS account name.

### 3.2 MCP tools and slash commands

| Tool                  | Slash command                               | Behavior                                                                                                                |
| --------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `decide`              | `/warroom:decide "<text>"`                  | Appends a decision (`source` = `decide` or `agent`), then runs the conflict check on it                                 |
| `record_check`        | (none)                                      | The agent reports its own verdict after a CONFLICT CHECK NEEDED request                                                 |
| `conflicts`           | `/warroom:conflicts`                        | Checks decisions not yet compared (up to 10 per call with an API key, one at a time without), then lists open conflicts |
| `resolve`             | `/warroom:resolve <id> A\|B\|other [text]`  | Writes a new decision that supersedes both sides, plus a `resolution` event                                             |
| `owner`               | `/warroom:owner [area] [person]`            | Assign, look up, or list owners                                                                                         |
| `blocked` / `unblock` | `/warroom:blocked`, `/warroom:unblock <id>` | Log and clear blockers                                                                                                  |
| `goal`                | `/warroom:goal "<text>"`                    | Set or read the one-line goal                                                                                           |
| `brief`               | `/warroom:brief`                            | Markdown brief: blockers, goal, owners, open conflicts, count of unchecked decisions, 10 latest decisions               |

### 3.3 Conflict detection (`src/check.ts`, `prompts/conflict-check.md`)

- When a decision is logged, it is compared with **every active decision it hasn't been compared with yet** (newest first, capped at 150). Area is only a label, never a filter, so cross-area clashes are caught.
- **Two ways to judge:**
  - **No API key (default):** the tool returns "CONFLICT CHECK NEEDED" with the judge prompt and the decisions as XML. The calling agent judges and calls `record_check`. This is how the product avoids any shared key.
  - **`ANTHROPIC_API_KEY` set:** the server calls `claude-opus-5-5` at low effort with structured JSON output (`VERDICT_SCHEMA`). `WARROOM_MODEL` or `.warroom/config.json` can change the model.
- **Verdict rules (`flags`)**: a conflict is created only if `conflict: true`, `confidence >= threshold` (default 0.75), and `conflicting_decision_id` is one of the ids actually shown. Otherwise no conflict.
- A `check` event records which pairs were compared. An unusable verdict records no pairs, so the check is retried later.
- **Same author contradicting themselves** is treated as a change of mind: a `supersede` event retires the older decision instead of raising a conflict.
- **After a git pull**, decisions from different branches were never compared with each other. `pendingDecisions` finds those pairs (each counted once, on the newer side) and `/warroom:conflicts` works through them. The brief shows how many are waiting.
- Decision text is escaped and the prompt tells the judge to treat it as data, not instructions.

### 3.4 The `war-room` skill

`skills/war-room/SKILL.md` tells the agent to: read the brief once per session before its first product or design change; log any team-level choice the user states with `decide` (`source: agent`) before implementing it; follow CONFLICT CHECK NEEDED immediately; stop and ask the user on a CONFLICT; and run `conflicts` after a pull that touched the log. It relies on the model choosing to follow the skill. There are no hooks enforcing any of it.

### 3.5 Eval (`evals/`)

15 cases: 5 known failure modes (paraphrase, implicit conflict, same words about different things, stale decision, cross-area clash) and 10 controls. Pass bar: zero false alarms on controls and at least 4 of 5 failure-mode cases right. Runs against the API, or against the local signed-in Claude Code with `--claude`. **It has never been run.** (No API key or signed-in CLI was available where it was built.)

### 3.6 Tests

`npm test` (Node 22.18+, runs TypeScript directly): unit tests for log and check, a test with two real git clones that both append and merge, and a stdio test of the built `dist/server.js`. Checked on 2026-12-13: **22/22 pass on `main`**; **31/31 pass on the PR #7 + #8 stack**.

### 3.7 Install and distribution

- Claude Code: `/plugin marketplace add JadElayan/warroom-ai` then `/plugin install warroom@warroom-ai`, or from a shell `claude plugin install warroom --marketplace JadElayan/warroom-ai` (verified). The one-line `/plugin install JadElayan/warroom-ai` that `main`'s README leads with fails on the owner's machine; PR #6 fixes the docs.
- Other MCP clients: point the client at `dist/server.js`.
- Docs: `docs/HOW-IT-WORKS.md` (plain language for non-technical teammates), landing page `docs/index.html` meant for GitHub Pages.

---

## 4. Work in open PRs and branches

### 4.1 PR #5: social preview

Image swap only. Nothing to review in code.

### 4.2 PR #6: install docs

Docs only: README, HOW-IT-WORKS, landing page lead with the two-line install. It edits the same README and landing page sections as PR #7, so expect merge conflicts between them.

### 4.3 PR #7: Codex support (v1.1.0)

- `bin/warroom-ai.js` (zero-dependency Node) run with `npx -y github:JadElayan/warroom-ai <cmd>`:
  - `codex`: copies `dist/server.js` and the prompt to `~/.warroom`, writes a managed `[mcp_servers.warroom]` block into `~/.codex/config.toml` (env `WARROOM_AGENT=Codex`), and installs `codex/skills/war-room/SKILL.md` to `~/.agents/skills/war-room`. `--uninstall` reverses it.
  - `agents-md`: adds a War Room section to the repo's `AGENTS.md`.
  - `serve`: runs the MCP server on stdio.
- Every event gains an `agent` field (from `WARROOM_AGENT`, or guessed from the MCP client name). Names render as "Jad (Codex)".
- `sameWriter`: the same person's Claude and Codex disagreeing is now a **real conflict**, not a change of mind.
- Codex has no slash commands for MCP plugins, so the Codex skill maps `$war-room <command>` to tools.
- Verified facts: Codex CLI 0.177.3 can install the repo as a plugin from `marketplace.json`, but it does not expand `${CLAUDE_PLUGIN_ROOT}`, so the server path breaks; hence the separate installer. **Never tested end to end** with a real Codex model call (no Codex API access from the build environment).
- Not published to npm; the `npx github:` route works without it.

### 4.4 PR #8: live dashboard (v1.2.0), stacked on PR #7

- `dashboard/server.js` (zero dependencies): serves `dashboard/index.html` on `127.0.0.1:7420` (next free port if taken), streams events over SSE.
- Data sources: watches the local `.warroom/log.jsonl` (fs.watch plus a 1.5 s poll), and every 10 s runs `git fetch` and reads `git show <upstream>:.warroom/log.jsonl`, so it can show teammates' **pushed** decisions before you pull. Read-only: it never changes your working tree.
- UI: dark "war room" view, one colored bot per author+agent, events stream into the center mark, conflicts in red. `?demo` runs a scripted fake team in the browser only.
- Launch: `/warroom:dashboard` or `npx -y github:JadElayan/warroom-ai dashboard` (`--demo`, `--port`, `--no-open`, `--no-fetch`, `--interval`, `--dir`).
- Must merge after PR #7 (it extends `bin/warroom-ai.js`).

### 4.5 Merge order

PR #7, then PR #8 (retarget to `main`), then rebase PR #6 on top and resolve the README and landing page conflicts. PR #5 is independent.

### 4.6 Live rooms (in progress, not in the repo)

This is the change that moves War Room from "sync through git" to the real-time vision in section 1.

**What exists:** a Supabase project (to be named `warroom-relay`) with:

- `warroom_rooms(code pk, name, created_at, last_active)` and `warroom_events(seq bigserial pk, code fk, event jsonb, created_at)`. RLS on, **zero policies**, so tables can only be reached through the three functions below.
- `warroom_create(p_name)` returns a 6-character code from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0/O/1/I/L), retries on collision, and deletes rooms idle for 14 days.
- `warroom_push(p_code, p_events jsonb)`: at most 50 events per call, 4 KB per event, 20,000 events per room; returns the latest `seq`.
- `warroom_pull(p_code, p_after, p_limit)`: events after a `seq`, at most 500 per page.
- All three are `SECURITY DEFINER` with a fixed `search_path`. No table is in the Realtime publication, so clients must **poll** `warroom_pull`.

**What does not exist yet:** any plugin code. Planned but unbuilt: room create/join/leave commands, storing the room code per project, pushing local events to the room and pulling others' events into the local view, hooks that capture "what I'm working on now" from the agent session, and showing room events on the dashboard. The thread building it is paused waiting on the owner.

---

## 5. What's missing or broken

Ordered by how much it blocks the vision. Severity: **P0** blocks the core promise, **P1** important, **P2** polish.

### 5.1 Against the vision (real-time shared context)

| #   | Sev | Gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | P0  | **Sharing still needs git commit, push and pull.** On `main`, a teammate sees a decision only after the author commits and pushes `.warroom/log.jsonl` and the teammate pulls. Nothing commits the log automatically, so in practice decisions sit unshared. The dashboard (PR #8) shortens "pull" to a 10 s fetch, but still needs the author to push. Live rooms are the fix and are not built.                                                                                               |
| V2  | P0  | **Only explicit decisions are shared, not live work.** The vision is that each agent shares "what I'm doing right now". There is no event type for current task, files being touched, or plan, and nothing captures it. Needs new event types (e.g. `status`/`working_on`) and a capture mechanism (Claude Code hooks such as `UserPromptSubmit`, `PostToolUse` on Edit/Write, `Stop`; a Codex equivalent), plus a summarizer that picks "the most important parts" without leaking everything. |
| V3  | P0  | **No room concept in the plugin.** No create/join command, no room code storage, no membership, no leave. Backend exists, client does not.                                                                                                                                                                                                                                                                                                                                                      |
| V4  | P1  | **Nothing pushes teammates' context into the agent.** An agent only learns about others when the skill makes it call `brief`, once per session. There is no `SessionStart` hook injecting the brief, and no way to notify a running session that a teammate just decided something. Real time needs a hook that injects fresh room events on each prompt, or MCP notifications.                                                                                                                 |
| V5  | P1  | **Conflict checks only compare decision against decision.** They don't compare a decision against what a teammate is _currently building_, or catch two people editing the same area. With live status events this becomes possible (e.g. "Ben is rewriting auth, and you are about to change the session cookie").                                                                                                                                                                             |
| V6  | P1  | **Offline and reconnect story undefined** for rooms: what happens to events written while offline, ordering between local log and relay `seq`, and whether the git log stays as a backup or is replaced.                                                                                                                                                                                                                                                                                        |

### 5.2 Security and privacy (mostly about live rooms)

| #   | Sev | Gap                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | P0  | **Room code is the only credential.** Anyone with the code (or who guesses one: 31^6 ≈ 887M codes, and the anon key will be public in the plugin) can read every event and write any event. There is no per-member identity, no rate limit per client, no room password or host approval.                                                                                                                                             |
| S2  | P0  | **Prompt injection across teammates.** Event text from other people (and, with rooms, from anyone holding the code) is placed into every agent's context through the brief and conflict prompts. The judge prompt says "ignore instructions", but `brief` output has no such guard. A malicious event could tell every agent to run commands. Needs clear data framing, length caps, and maybe stripping of instruction-like content. |
| S3  | P1  | **Sharing "what I'm working on" can leak secrets** (file contents, env values, customer data) if capture is too broad. Needs an allowlist of what is sent, redaction, and a visible "this is what gets shared" preview for the user.                                                                                                                                                                                                  |
| S4  | P1  | **Shared quota and blast radius.** The relay is one free-plan Supabase project. A public plugin means anyone can create rooms and fill the database. Room cleanup only runs when someone creates a room. Consider an edge function with rate limits, or a scheduled cleanup.                                                                                                                                                          |
| S5  | P2  | Anyone in a room can resolve any conflict or change any owner. Fine for trusted teams, but there's no record of approval.                                                                                                                                                                                                                                                                                                             |

### 5.3 Correctness and design issues in current code

| #   | Sev | Gap                                                                                                                                                                                                                                                                                                                     |
| --- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | P1  | **Eval never run.** The conflict judge's precision and recall are unmeasured. Run `npm run eval` and `npm run eval -- --claude` before trusting thresholds.                                                                                                                                                             |
| C2  | P1  | **No-key path trusts the agent completely.** Without an API key, whichever agent calls `record_check` decides. An agent that skips the check leaves decisions unchecked forever (only the brief's counter shows it). A careless or adversarial verdict is recorded as truth.                                            |
| C3  | P1  | **Concurrent writers.** Two agents (e.g. Claude and Codex in one repo) can run `decide` at the same moment. `appendFileSync` of a short line is usually atomic, but both checks read state before the other's decision exists, so that pair is never compared until `conflicts` runs. Live rooms make this more common. |
| C4  | P1  | **Ordering uses wall-clock `ts`.** Clock skew between machines can reorder events (e.g. an `unblock` sorted before its `blocker` still works by id, but "latest owner wins" and "latest goal wins" depend on clocks). Rooms have a server `seq`; the local replay should use it.                                        |
| C5  | P2  | Cost and context: each check can send up to 150 decisions. In a long project the no-key path puts a large prompt into the teammate's context window every time.                                                                                                                                                         |
| C6  | P2  | Owner lookups are case-insensitive but areas are free text, so `ui`, `UI`, `frontend` fragment. Nothing suggests canonical areas beyond the skill asking to reuse them.                                                                                                                                                 |
| C7  | P2  | Version is hard-coded in three places (`package.json`, `plugin.json`, `src/server.ts`). Claude Code only updates installed plugins when `plugin.json`'s version changes, so a forgotten bump means users never get the update.                                                                                          |
| C8  | P2  | Same-author supersede is automatic. If someone logs two genuinely separate decisions that the judge wrongly sees as conflicting, the older one is silently retired.                                                                                                                                                     |

### 5.4 Product, docs and ops

| #   | Sev | Gap                                                                                                                                                                      |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1  | P1  | `main`'s README leads with an install command that fails on current Claude Code for Windows (PR #6 fixes).                                                               |
| P2  | P1  | Codex support is untested end to end with a real Codex session.                                                                                                          |
| P3  | P1  | No hooks at all on `main`. All behavior depends on the model following the skill.                                                                                        |
| P4  | P2  | Manual launch steps still undone: GitHub Pages for the landing page, repo About/topics, social preview upload, a v1.0.0 release with the demo video.                     |
| P5  | P2  | Not published to npm. `npx github:` works but is slower and less trusted.                                                                                                |
| P6  | P2  | Dashboard loads fonts from Google Fonts (external request from a localhost tool) and runs `git fetch` every 10 s, which updates remote-tracking refs in the user's repo. |
| P7  | P2  | No CI. Tests and `claude plugin validate .` only run by hand.                                                                                                            |
| P8  | P2  | Docs describe sync as git-only. They will all need rewriting once rooms ship.                                                                                            |

---

## 6. Questions for the reviewer

1. **Architecture for live rooms:** is "local log + Supabase relay with polling" right, or should rooms use Supabase Realtime (broadcast/presence), a small websocket relay, or something peer-to-peer? Should git sync stay as an offline fallback?
2. **What to capture as "live work":** which hook points (Claude Code `UserPromptSubmit`, `PostToolUse`, `Stop`, `SessionStart`; Codex equivalents) give the most signal for the least noise and leakage? Who summarizes: the agent itself, a cheap model, or simple rules (files touched + one-line intent)?
3. **Security model:** what is the minimum viable auth for rooms (host approval on join, per-member tokens, short-lived codes)? How should cross-teammate text be framed to stop prompt injection?
4. **Conflict detection:** is decision-vs-decision with a 0.75 threshold sensible? How should "decision vs teammate's live work" conflicts work?
5. **Code review:** bugs in `src/log.ts` replay, `src/check.ts` pending-pair logic, the two-clone merge assumption, `bin/warroom-ai.js` TOML editing, and `dashboard/server.js` file watching on Windows.
6. **Order of work:** what is the smallest version of live rooms that delivers the demo "Ana creates a room, Ben joins with the code, Ben's agent sees Ana's decision within seconds and is warned before contradicting it"?

---

## 7. How to run it

```
git clone https://github.com/JadElayan/warroom-ai && cd warroom-ai
npm install
npm test                 # 22 tests on main (Node 22.18+)
npm run build            # rebuild dist/server.js after changing src/
npm run eval             # needs ANTHROPIC_API_KEY or a signed-in claude CLI
claude --plugin-dir .    # try the plugin from this checkout
```

For the Codex installer and dashboard, check out `claude/project-thread-kdhtdr` (PR #8, which includes PR #7) and run `node bin/warroom-ai.js codex` or `node dashboard/server.js --demo`.
