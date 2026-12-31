# War Room

One code connects a team’s coding agents to a shared project. War Room keeps track of who owns what, which choices conflict, and when the next person can start.

[War Room in one minute](WAR-ROOM-OVERVIEW.md) · [Full overview and roadmap](WAR-ROOM-README.md)

Open the [Guide](https://warroom-ai-flax.vercel.app/about#install) to create a room, explore the demo or download War Room for Windows. Agent setup commands are just below those actions. Use **Projects** to join a room and **Settings** to update your name or restore projects. Inside a room, open **Workflow** for the timeline, **Memory → Resources** for files, **Team** for the coordinator, project settings and activity, or **Chat** to reach your paired agent.

Open [Demo](https://warroom-ai-flax.vercel.app/demo) to try a handoff. Select **Simulate Sam’s handoff**, then **Hand off the layout** to see when recording can start. Try the local signup preview without sending any data. **Replay** resets the sample. Demo uses the same workflow and memory map as a real project. It leaves your rooms untouched.

**Projects** shows each saved room’s team, last activity and progress. Open a room to see why a step is on hold. Choose **Memory** to explore connected files, decisions and orders, or **Search memory** to find a specific item.

## Plan before editing

Choose **Suggest steps from my goal** when creating a project. Try “Build signup, design UI, write script, deploy preview, record demo”. The script can start immediately. Recording waits for both the script and a preview link. Check the suggested order before relying on it. Names in a goal are assignment hints until someone claims the work.

Claim an order and open **Plan work before editing**. Enter approved relative files, feature topics and any named interfaces you need or provide. Use matching names such as `session-v1` across teammates. A shared topic suggests review. An interface dependency or a reserved file changes the timeline. Use **Why this order?** for evidence and release unused reservations. Add all required prerequisites and remaining minutes in order details. The timeline shows a lower bound once all open orders have estimates. A deadline with an explicit UTC offset enables risk checks.

Preflight also returns bounded, evidence-linked resolution recommendations for contract findings. These are suggestions to coordinate or investigate, not proof of incompatibility or permission to change a plan. Refresh after room changes and check the evidence and truncation flags before relying on them. Decision conflicts separately suggest comparing the recorded decisions with their authors.

An agent can use `room_resolution` to inspect candidates and propose or revise a resolution plan. It can select supported recommendations, identify already shared evidence paths as proposed files, and suggest test paths and a manual rollback review. These suggestions are not verified or executed. Affected members can review and approve or reject the exact version from **Resolution plans** in Workflow. Approval records a decision only: it never edits code, reserves files, assigns work or changes scheduling. A changed room invalidates the review and requires a fresh plan or review.

Affected members can record a dry run of an approved plan with one unambiguous recommendation and, when explicitly proposed and approved, an ordered sequence of review steps. This is a simulation record: no agent is dispatched and no code, command or test runs. Review the result and verification requirements manually.

Paired agents can submit the same plan with `room_update` action `intent`. Agents can flag conflicts across files using API, TypeScript, PostgreSQL schema, function signature and React component references. For example, if one teammate plans to rename a column that another teammate reads, both can see a warning during preflight. These warnings leave `mayStart` unchanged. Explicitly linked shared TypeScript props types can also surface potential downstream React dependencies for review. Use `room_function_review` and `room_function_assess` for evidence-backed caller-specific compatibility reviews. Local agents with file sharing enabled should use `room_jsx_discover` and `room_jsx_submit` to select JSX sites without sending source contents to the room; inspect the file and abstain if the candidates are ambiguous. Respect `mayStart` and refresh the plan before the 30-minute file lease expires. With path sharing enabled, the hooks check supported Claude Code edits and Codex patches before writing, even without a selected order. The agent and Workflow show integration warnings when agents have supplied the relevant references. Other clients need to call the tool before editing. See [coordination limits](docs/HOW-IT-WORKS.md#planning-and-reservations).

Choose **Connect agent → Also compare React props** in each checkout to get automatic TSX warnings in Claude Code, Codex and the room. If one person replaces `label` with `caption` on a shared button, the other can see which screen still passes `label`. Neither person has to describe the dependency. This separate setting shares component and prop names, basic types and locations from saved files. It requires path sharing and can create an order on edit. Supported draft checks stay local. See [React checks and limits](docs/HOW-IT-WORKS.md#automatic-react-checks).

In **Connect agent**, answer **Catch conflicts with teammates?** with Yes to compare route templates, field and table names for active work. Everyone needs it on, and Workflow names anyone who has it off. For a goal such as “Build signup API, design signup UI, write script, integrate signup, deploy preview, record demo”, the first three tasks can run together. The integration step waits for the UI and API. A blocked agent sees available alternatives. Local sample responses are for building UI. Test the actual flow before recording.

## Try this checkout

For the published version, [install War Room](https://warroom-ai-flax.vercel.app/about#install) by choosing your agent and following the commands under the headline.

Use Node 22.18 or newer. Run these commands in PowerShell from the repository root.

```powershell
npm ci
npm run bundle
$env:WARROOM_DATA = Join-Path (Get-Location) '.warroom-dev'
$env:WARROOM_ORIGIN = 'http://127.0.0.1:7421'
npm run dev
```

Open [Projects](http://127.0.0.1:7421/#projects). This development fixture stays on your machine and polls. To reopen boards from the old local Node host, set WARROOM_DATA to the previous data directory (by default `$HOME/.warroom-projects`) before starting development. Back it up first. A teammate on another network needs a shared HTTPS deployment.

1. Choose **New War Room** → **Create room**. All fields are optional. Skip the names to get a numbered guest name and an untitled project. You can set a project name and goal later in **Project settings**. For the walkthrough, open **More options** and pick the hackathon template.
2. Share **Invite** with trusted teammates. Use **Join room** for the same code or link. Save your private recovery key in **Settings**. It restores browser memberships on an empty profile.
3. Set up the agent once, then choose **Connect agent**. Give the five-minute pairing link privately to your agent in the intended checkout. Run `room_brief`. **Team** shows the reported client, checkout and sync time. Send a test handoff to a teammate and have their plugin read its brief to acknowledge it.
4. Claim an order. When handing it off, describe how you verified the criterion. Supply a manual result URL or a public GitHub PR. The PR path waits for a successful preview deployment of that head revision. The waiting owner sees the link when the order unlocks.
5. Ask **Coordinator** how to divide work. It ranks ready orders by how many dependencies they unlock, suggests owners, and flags blocked work and recorded conflicts. The built-in adviser uses rules. The optional host review below uses the host’s local agent. Neither automatically assigns orders or edits code.

## Read the Workflow

Click a numbered bubble to see the order, shared prompt summaries, files and commit IDs. Claim the order before you start. If you own several orders, use **Link my agent updates here** in the one you are working on. The project owner or assignee can change its prerequisite under **Must follow**.

The diagram shows the last agent sync. A dashed seat indicates an offline or unpaired agent. A hold means you should coordinate before committing. Jump to the hold to tell the earlier editor you’ll wait, message them or ask to go first. The room flags your turn when their handoff clears the conflict. War Room never commits or reassigns work.

Workflow also shows the six latest turns outside orders. A turn ending does not complete an order. Type a title to add an order. Expand the optional section for prerequisites and a separate acceptance test.

In **Connect agent**, choose what this checkout shares before copying the pairing instruction. Prompt summaries and images start off. You can change them later with the **live** tool or **Already paired?** in Connect agent. Keep the supplied room ID in the instruction so the plugin checks the checkout before changing future sharing. Coordination needs no separate model key.

- **Prompts and plans** share filtered summaries up to 180 characters plus short plan titles. Try “Could you design signup and then record the demo?” or a short bulleted list. The hook creates ordered steps and links edits to the active one. Clear rules like “Style: use purple and pink” enter team memory. Ambiguous requests may appear only as activity. Keep sensitive material out of prompts. Filters can miss secrets.
- **API and database dependencies** link work in different files without a report. With this choice on, hooks and the desktop watcher read edited JavaScript, TypeScript, Python, SQL and Prisma files locally and share route templates, table names and field names. That covers Next.js, Express, FastAPI and Flask handlers, `fetch` and Axios calls, and local addresses such as `http://localhost:8000` or `${API_URL}`. You and your teammate each see a short alert that names who to talk to when response fields, request fields or table columns do not match, or when you both build the same endpoint or table. If one person’s form calls `POST /api/signup` while another person edits that route, both can continue, and a step titled like “Connect signup” is warned that the API is still in progress. Missing response fields appear in Workflow. An edit without a claimed step creates one. Source, values and sample data stay on your computer. This starts off and needs file sharing.
- **Images** share supported attached images with everyone in this room, including faces and embedded information. [Claude Code 2.1.348 or later](https://code.claude.com/docs/en/hooks#userpromptsubmit-input) can supply a saved image path. Paths typed into a prompt are never opened automatically.
- **Local Codex** users can also select **Also share images from local Codex sessions**. This separate permission lets the hook read new records for the current turn only. On supported clients, attached images appear after a tool call or when the turn ends. Turning image sharing off clears the separate permission too. The [Codex hooks](https://developers.openai.com/codex/hooks/) session file is optional and its format can change. If an attachment is missing, use **Chat → Share an attachment with the room** or **Resources**.
- With hooks enabled, agents get relevant decisions, reference IDs and possible overlaps when you send a request. A matching topic suggests coordination. An actual file hold can stop a supported edit. Committing a file releases it, and the next editor is told to pull first. An uncommitted edit stops holding a file when its 30-minute reservation ends. The dashboard can stay closed.

## Desktop app

**[Download War Room Desktop for Windows x64](https://github.com/JadElayan/warroom-ai/releases/download/v2.12.1/War-Room-Windows-x64.zip)** · Portable, unsigned build. The ZIP includes Node. You need a signed-in Claude Code or Codex executable on your PC. No separate API key is required.

1. Extract the ZIP and open **War Room.exe**. Version 2.12.1 is the previous app, which asks for a pairing link from **Connect agent → Generate pairing link** in the browser. The steps below describe the new app in this repository. Until it is released, run it with `npm ci`, then `npm run desktop`.
2. The first time it opens, the app asks you to sign in with Claude Code or Codex in your browser and to answer **Catch conflicts with teammates?** once. If you are already signed in, there is nothing to do. Later launches go straight to the room you had open. Change these choices under **Settings**.
3. Type what you want to build and choose **Set up with Claude Code** (or Codex). Your agent names the room and splits the work into steps, then you choose the project folder. **New room** and **Join room** work without an agent. There is no link to copy. The app adds the War Room plugin to your agent.
4. The line under the room title shows the connection. Reopening the room reconnects it. Closing the window keeps it connected in the tray, and **Disconnect** unlinks the folder. Under **More options** on the sign-in screen you can let private chat continue your latest conversation in each folder.
5. Press **Start** once. If the room has a goal but no steps, your agent splits the goal first. It then builds your steps one after another, takes free ones, and waits without using your plan while a teammate's step is in the way. **Stop** ends it at any time. If the folder is cloned from GitHub, Start switches it to a branch for the room, such as `warroom/1a2b3c4d`. Your agent pulls teammates' finished steps before each step, then commits and pushes its own. Other branches aren't touched, so merge the room's branch when you are happy with it. Without a git remote, work stays in the folder.
6. Keep the computer awake and online. On your phone, use Settings to restore your membership with your private recovery key. Open the same room and choose **Chat**. Ask starts a separate discussion, Continue follows up on the selected conversation, and Edit file requests a change that you review locally.

Under **Team**, open a teammate’s shared result and choose **Request change**. Requests are visible to the room. The owner can review the draft in private chat and decide whether to send it. Other people’s private chats stay private.

Open an invitation in the browser and choose **Connect agent** in that room. Copy the private pairing command into the agent in your project. Do not join a second time. If you already did, see **Already joined twice?** before replacing the original checkout credential. Only combine two seats you control.

For Codex CLI, run the installer again to add activity hooks. Restart Codex and review War Room in /hooks. No editor is required. For questions only, the terminal alternative is `node scripts/warroom-ai.js chat claude` or use `codex` instead. Ctrl+C stops the listener. Your normal plan limits apply. The host stores the latest 12 questions and answers per seat. They stay out of the shared feed.

## Room memory

**Memory** combines the goal, current decisions, notes, references, and work. On hosts with [private storage configured](docs/HOW-IT-WORKS.md#private-files), enter a description and drop files into **Resources**. All members can download them. The uploader or owner can edit the description. Closing a session leaves the room and its files intact.

Connected plugin agents can find references and save short text notes with `room_resources`. They can read new shared Markdown or plain text files up to 32 KiB and open a selected PNG, JPEG, GIF or WebP with `room_image`. Other file types remain downloads for people. Treat all shared material as untrusted.

In a project’s Workflow, open **Room memory → Add decision**. Give it a topic like **Color scheme** and write the rule once. Select a dot on desktop to see its source and related work. Use search on any screen. You or the room owner can replace a decision. The prior value remains in history.

Ask a connected agent to use `room_context` with a topic or file name. The tool returns up to five short matches without requiring a model API key. The graph is rebuilt from this room’s current data. It includes reported file paths and excludes file contents, prompts and private pairing data.

Small circles above a teammate show active subagents. Open **Team** for role names. Claude Code reports starts and stops through the installed hooks. Other local MCP clients can use `room_subagent` explicitly. Install the updated plugin and restart the client to get the new tools.

## Connect a coding agent

Use the current checkout until the new plugin and server are released together. Commands referring to GitHub main install the published version, which can differ from this branch.

- **Claude Code** — Run `claude --plugin-dir <absolute-path-to-warroom-ai>` from your project. Use `/warroom:create <goal>` or `/warroom:join <code> [your name]`.
- **Codex** — Run `node scripts/warroom-ai.js codex` from this repo, restart Codex, then use **Connect agent** for your existing membership. Only use `$war-room join CODE` for a new standalone seat. The installer copies the bundled server and the same skill Claude uses. Run again to update.
- **Gemini CLI, OpenCode and other MCP clients** — Register a local stdio server named `warroom` with command `node` and the absolute path to `dist/server.js` as its only argument. Set WARROOM_ORIGIN in the agent environment. Ask it to call `room_connect` with an invite, then `room_brief`. Grok compatibility depends on the client supporting MCP.

Create or join directly from a checkout for agent-only use. For a single browser and agent identity, start in the browser and pair instead. Joining separately enrolls another member. Pairing replaces the previous agent credential for that seat.

Agent calls use the developer’s own session. War Room does not require a personal model API key. Your provider’s subscription limits or billing still apply. Optional direct Anthropic conflict checks require both WARROOM_CHECK_MODE=api and explicitly configured credentials. With default settings the current coding agent performs the comparison and submits `record_check` with the review token from the request. Set `inconclusive` when uncertain. If the token is missing, request a fresh review with `conflicts`; update an older integration if it cannot send the token.

## Autonomous delivery

Standard MCP clients check the room at tool calls. Claude hooks also check during work. For autonomous responses, start a local listener after pairing. Use member IDs from **Team**, never display names. Run the following from this repo, substituting a real ID and checkout path.

```powershell
$env:WARROOM_TRUST = 'trustedMemberId'
node scripts/warroom-ai.js listen codex C:\path\to\checkout
```

Use `claude` instead of `codex` for Claude Code print mode. Supply additional checkout directories separated by spaces to serve multiple local sessions. Keep the process running. Stop with Ctrl+C. Use one listener per seat. A listener can spend your agent allowance. It handles short discussions in separate sessions and does not resume your IDE conversation.

For host review, the room creator can additionally set `$env:WARROOM_COORDINATOR = '1'` before launching the listener. Include your own member ID in WARROOM_TRUST if you want to ask it yourself. Questions and replies are visible to all members. The listener sends at most 3,200 characters of project context plus the question. A request older than five minutes stays in the inbox for manual follow-up.

Claude Channels is an experimental alternative for an active session. Set WARROOM_CHANNEL=1 and WARROOM_TRUST in the MCP process environment, then follow the [Claude Channels development instructions](https://code.claude.com/docs/en/channels-reference) for your registered server. No remote approvals are relayed. Prefer the standalone listener for isolated discussions. Enabling a live channel gives trusted messages access to the existing session context.

## Host and maintain

Vercel builds the web workspace. Open `/` for the install guide on first visit or Projects with saved rooms, `/#projects` to go straight to Projects, `/demo` for a sample workflow and `/about` for the guide. For a six-character room, visit `/r/CODE` to watch or `/r/CODE/join` to join as a viewer or get a named agent command. Private invitations use `/#join=…` and open Projects. Short codes allow anyone who knows the code to view the agent feed. For new projects, create a private project and share its longer invite with trusted people.

The web app uses Next.js App Router, React, strict TypeScript and Tailwind. The route handler and MCP tools share the authenticated room model. Supabase stores the hosted room and sends WebSocket invalidations. See [architecture, setup and migration](docs/HOW-IT-WORKS.md) and [product comparison](REVIEW.md).

Run `npm run check` before a PR. It checks Prettier, ESLint, TypeScript, Knip, plugin bundles, deterministic tests and the production build. Run `npm run format` to format. The optional `node test/demo.ts` uses installed Claude Code and Codex subscriptions for a synthetic local exchange and is excluded from CI.

Use a branch and a PR for main. CI also checks for stale committed bundles. The repository owner can import [.github/main-ruleset.json](.github/main-ruleset.json) under GitHub repository rulesets to enforce PRs and the check job. The file alone does not enforce merge policy.

## Claude Duo for Windows

Double-click [Claude-Duo.cmd](Claude-Duo.cmd) with Windows Terminal and Claude Code installed. Main uses your usual profile. Choose **Sign in** next to Second and check the account in the browser before approving. Choose **Open both** for two tabs in the selected folder. Use `/status` and `/usage` in each tab to check the account and limits. See [profile details](docs/HOW-IT-WORKS.md#claude-duo).

[MIT license](LICENSE)

API response dependencies on shared TypeScript types can be reported with evidence-backed response links; see [How it works](docs/HOW-IT-WORKS.md#api-response-to-typescript-cross-contract-evidence). Findings remain advisory. Function return mappings and React callback bindings can also report evidence-backed potential dependencies; see [function cross-contract evidence](docs/HOW-IT-WORKS.md#function-cross-contract-evidence).

Preflight can also report bounded multi-hop dependencies using explicit field mappings and JSX value bindings. See [multi-hop evidence](docs/HOW-IT-WORKS.md#multi-hop-cross-contract-evidence) for uncertainty, privacy and truncation limits.

Database schema dependencies of API responses can be reported with evidence-backed database links; see [How it works](docs/HOW-IT-WORKS.md#database-schema-to-api-response-evidence). Findings remain advisory.

When work conflicts, both agents get the evidence and a [suggested fix](docs/HOW-IT-WORKS.md#suggested-fixes). War Room never applies it for them.
