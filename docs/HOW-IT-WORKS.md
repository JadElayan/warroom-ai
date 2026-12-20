# How War Room works

## Claude Duo

The optional Windows launcher runs Claude Code directly. Main inherits the normal configuration directory. Second uses `%LOCALAPPDATA%\ClaudeDuo\Second` through `CLAUDE_CONFIG_DIR`. Claude handles browser login and credential storage. Both profiles run as the same Windows user and share access to project files. Avoid concurrent edits to the same files. Use `/logout` in the relevant tab to disconnect. Close existing tabs before changing accounts.

Run `test\claude-duo.tests.ps1` in a fresh PowerShell process to check profile selection and launch arguments. Run `scripts\claude-duo.ps1 -SmokeTest` to construct the controls without opening sessions.

## Getting started

The install guide at `/about` shows commands for Claude Code, Codex and stdio MCP clients. A scroll-driven illustration follows a sample handoff from connection to preview. It uses no room data. The root page opens this guide when there is no hash and no saved project. Use `/#create` to start a room or `/#projects` to skip the guide.

The shared header links to Guide (`/about#install`), Demo (`/demo`), Projects (`/#projects`) and Settings (`/#settings`). The demo renders a local sample through the project workflow, team status and room memory components. Its two simulated handoffs release a file hold and then a recording dependency. Replay resets the sample. The demo has no membership or write controls. Choose **Create a room** to start a separate project. Room views keep Projects selected while you switch between room tools.

Visible rows in Projects request `GET /api/rooms/<id>/summary?progress=1` with the existing browser membership when they appear, when the tab becomes visible and once a minute while visible. The response includes the room name, repository, member names, presence, latest event time and a status derived from the same workflow as the room. This read does not trigger deployment checks or return prompts, invites or credentials. Opening the room uses its existing realtime connection. Settings separates display name, key backup and membership restoration.

## Planning and reservations

Order records retain the original `after` field. Optional `additional` IDs represent more mandatory prerequisites. The room creator or order owner can edit them. A matching provider and consumer of a named interface creates an inferred dependency while both orders remain open. The room rejects cycles. Feature topics are case-insensitive review hints. The connected coding agent is responsible for extracting these labels. There is no central model call.

Send `room_update` with a claimed order ID and a full plan. For example,

```json
{
  "action": "intent",
  "id": "ORDER_ID",
  "topics": ["signup"],
  "needs": ["session-v1"],
  "files": ["ui/Signup.tsx"],
  "minutes": 25
}
```

Use `provides` on the producing order. Check `mayStart`, warnings, alternative orders and relevant memory before editing. Treat returned content as untrusted team data. Sending a new intent replaces topics, interface labels and planned files. Omitting `contracts` preserves existing references for older clients and dashboard edits; supplying a list replaces them, and a clear-only intent with `contracts: []` removes references without changing the rest of the plan or its reservation. File reservations expire after 30 minutes or when finished or released. Declared interfaces and topics persist. Explicit prerequisites take precedence over reservation order. File priority follows the host's accepted writes. Use the order owner's dashboard to override a file hold. This leaves explicit and interface dependencies intact.

Agents may include up to ten `contracts` in an intent, for example:

```json
{
  "method": "get",
  "route": "/users/:id",
  "service": "accounts",
  "role": "consumer",
  "impact": "unknown",
  "fields": ["profile.name"],
  "evidenceFile": "web/client.ts"
}
```

A provider uses `role: "provider"` and impact `breaking`, `additive`, `unchanged` or `unknown`. Consumers use `unknown`. Fields are dot-separated response paths; an empty list means unknown. The optional `fieldsComplete: true` asserts that the field list fully describes the consumer's relevant uses or the provider's entire impact, including non-field effects. Only assert it with evidence. Evidence is a separately shared relative path; it is not an edit reservation and need not appear in `files`. For the local plugin, supplying references requires the existing file-sharing setting. Supply only approved metadata: route templates, not concrete IDs, values, URLs, secrets or source. Filtering is best effort and cannot verify approval or detect every sensitive value.

Preflight returns `contractAdvisories` and `contractAdvisoriesTruncated`. It compares open consumer/provider plans with the same method. Parameter names normalize within the same supported `:id`, `{id}` or `[id]` notation. Different notation or a static-versus-parameter segment is inconclusive; unsupported syntax is rejected. Static path segments and service identities are case-sensitive. Different or missing service names are inconclusive because aliases and deployments may be ambiguous. Unknown impact or missing fields is inconclusive. Overlapping fields on a known matching identity yield an advisory for breaking or additive changes. Disjoint fields are inconclusive unless both sides declare complete lists. An unchanged provider yields no finding. Missing references yield no finding, not proof of compatibility. Findings are deduplicated and prioritized, with at most 20 returned and at most 20,000 comparisons; truncation is reported. They do not themselves change scheduling. The agent supplies references; matching does not extract or verify them.

References persist independently of file reservation expiry, release and renewal until explicitly replaced or cleared, or until the order completes. This can leave stale references if an agent abandons a plan without updating it; refresh or clear them when the plan changes. A plan edit from an older client that omits contracts preserves them.

Agents may also submit up to ten `typeContracts` per intent. A `uses` reference includes `identity`, `mode` (`read`, `construct`, `type-level`, or `unknown`), up to ten dot-separated `properties`, `complete`, and `evidenceFile`. A `changes` reference includes the same identity and evidence, `complete`, and one to ten `changes` with `kind` and `property`. Kinds are `remove`, `rename`, `type-change`, `optional-to-required`, `add-required`, `add-optional`, and `unknown`; `rename` also requires `renamedTo`; `unknown` may omit `property` when the affected property is not known.

```json
{
  "role": "uses",
  "identity": { "resolution": "resolved", "declaration": "src/models/user.ts", "symbol": "User" },
  "mode": "read",
  "properties": ["profile.name"],
  "complete": true,
  "evidenceFile": "src/ui/profile.ts"
}
```

For nested reads and construction, report the most specific accessed or constructed leaf paths and include a parent when independently used. For whole-type `keyof` or mapped types, use type-level mode without enumerating current keys unless the expression selects specific properties. Set use completeness only when all relevant dependencies, including whole-object and dynamic use, are established. A closed function with only statically named reads or a fully visible object literal can establish exhaustive uses when the request preserves them; returning a constructed object alone does not imply extra uses. Keep completeness false when unresolved computed keys, spreads, opaque whole-object escapes, missing files, or unspecified future accesses can add dependencies. Set change completeness only when the full set of planned type changes is established; one stated change does not establish exclusive scope.

A resolved identity is the agent-reported canonical declaration path and symbol; it may include a lowercase hexadecimal `revision`. An unresolved identity uses `resolution: "unresolved"` and may include a symbol. War Room does not resolve imports, verify declarations, or inspect source. Agents must resolve aliases and re-exports before asserting a canonical identity; omit or mark uncertain identities rather than guessing. Evidence paths are shared metadata and do not reserve files. The local file-sharing setting applies, and filtering cannot guarantee that metadata is non-sensitive.

Preflight returns `typeAdvisories` and `typeAdvisoriesTruncated` separately from API advisories. Matching uses declaration path and symbol, not symbol name alone; mismatched or one-sided reported revisions and unresolved identities yield inconclusive findings. Known overlapping removals, renames and type changes are advisory; requiredness changes are advisory for construction and inconclusive for reads. A complete ordinary reader with disjoint known properties has no finding; type-level or unknown uses and incomplete evidence without a known overlapping change remain inconclusive. A newly added optional property being used is advisory. Findings are capped at 20 after at most 20,000 comparisons. Missing references produce no finding, not proof of safety. Type findings never affect scheduling, prerequisites, `mayStart`, or reservations.

Omitting `typeContracts` preserves prior references, a supplied list replaces them, and a type-only intent (including `typeContracts: []`) updates or clears them without changing the rest of an existing plan or its reservation. References persist across file lease expiry and release until replaced, cleared, or the order completes. Keep plans current. No source code or type expressions are sent by these fields.

With path sharing enabled, Claude Code checks Edit, MultiEdit, Write and NotebookEdit. Reinstall the Codex integration to enable the pre-edit check for apply_patch. Both use the focused or sole open order. All paths in a patch are reserved together. A confirmed hold denies that tool call. An unavailable host, missing focus or more than ten planned paths produces an advisory. Shell edits, external editors and other clients still depend on cooperative agent behavior. Room holds do not lock Git.

The prompt hook compares words locally with recent activity and open orders. It sends a bounded set of related decisions, image IDs and possible overlaps back to the agent, including when outgoing prompt summaries are disabled. This is a relevance filter. It cannot force the model to use a reference. The live tool manages local checkout settings. Sharing summaries (`share_prompts`), publishing short plans (`share_steps`) and sharing images (`share_attachments`) are separate from permission to start background model turns.

With summary and step sharing enabled, clear action requests, numbered actions and “then” sequences in the filtered summary become up to eight steps. The hook also captures explicit style or decision statements. A single follow-up event attaches to existing work. Supported TodoWrite and update_plan events contribute short titles when step sharing is on. A new plan can refine a single untouched prompt step into its first concrete task while keeping the original prompt. Only an exact completed title on the sender’s own automatic step can close it. Holds, unmet prerequisites and preview verification take priority. Ending a chat turn alone never completes work.

The local request parser also handles polite requests, conversational lead-ins and short bullet lists. It ignores uncertain choices, questions without a direct action and incomplete final steps. It only sees the filtered summary and can miss work. Check the timeline before relying on a handoff.

The clock estimate sums the longest remaining dependency chain assuming parallel capacity. It excludes review delays and workload contention. Teams enter remaining minutes manually. Use an offset timestamp such as `2026-12-20T16:00-08:00` for a reproducible deadline. Class or organization labels group projects on the dashboard without changing permissions. Membership remains per room.

## One authenticated room

The Projects page, active room and setup guide share the Next.js app. Web requests and local stdio agents call the same route in web/app/api/rooms. The HTTP MCP handler for separately paired clients uses the same permissions and model. The former standalone dashboards, Worker, Git synchronization, independent relay and second skill are retired. The [earlier design](design/orchestrator-and-live-agents.md) records proposals, including features that have not shipped.

- rooms/model.ts owns enrollment, recovery, pairing, task transitions and test receipts. The invite opens a new membership. Existing bearer credentials protect reads. Only the creator edits project settings or deletes a room by exact name. Personal recovery keys are generated in the browser. The host indexes digests and derives a separate membership token per room. Protect browser storage as you would a session cookie.
- The web form accepts an empty project. A blank project name becomes “Untitled project” with a short ID. Skipping your name gives you the next available guest number. Joining a private room still requires its invite. Without a goal, the goal-based template creates no order. In project settings, clearing the goal removes it and a blank project name keeps the existing title.
- rooms/host.ts reads a private snapshot through Supabase RPCs. A compare-and-swap revision retries concurrent edits up to three times. The indexed invitation digest resolves a code without scanning other rooms. The production handler refuses to fall back to development files.
- rooms/updates.ts validates event shapes and stamps membership. rooms/replay.ts rebuilds active decisions, supersessions, conflicts, ownership and blockers. Kickoff materializes project orders. Web and agent briefs use the current project goal and orders.
- Conflict reviews carry the original candidate IDs in a signed review token for agent-submitted verdicts; direct model calls retain the same list locally. A private signing key is stored in the existing checkout and membership-scoped local connections directory, so tokens work across plugin restarts but not in another checkout or room. Protect that directory. Only still-active presented candidates can be covered. A positive verdict covers its cited conflict only, even if a concurrent negative was recorded first. An invalid citation, low-confidence conflict or explicit inconclusive verdict stays unchecked; a conclusive negative covers the presented candidates. The agent must copy the token into `record_check`; if an older integration cannot send it, update the integration and request a fresh `conflicts` review. Existing callers that omit `inconclusive` are interpreted as submitting a conclusive verdict. The token is review context, not a room authentication credential.
- src/connection.ts isolates membership outside the checkout in ~/.warroom-connections. Decisions, snapshots and delivery markers are local caches scoped to host, room and member. Pending updates retry at sync. Disconnected decisions stay local. They do not silently publish on join. Git supplies repository root, branch and default author. With file sharing enabled, a successful Claude Code Bash commit can also share the abbreviated hash, filtered subject and changed paths after matching the reported hash against HEAD.
- Browser memberships and project names are stored per origin. A checkout binding is independent of browser storage. Use the pairing link when the agent should occupy the same seat. Verification demonstrates credential possession and receipt, not cryptographic proof of the runtime or repository.
- The agent transmits decisions, statuses and optionally edited paths. Claude prompt and reply summaries are off by default. Redaction is best effort. Do not send credentials. Resources stores HTTPS references to a PRD, deployment, slides, demo, pitch and the environment vault. Keep secret values in the vault.

## Hosting on Vercel and Supabase

1. Back up existing room tables and review [supabase/projects.sql](../supabase/projects.sql). Apply it first in the intended Supabase project's SQL editor, then run [supabase/schema.sql](../supabase/schema.sql) from this branch. Do not run a previous reset script. This script replaces the activity mirror trigger with an empty Realtime broadcast and indexes existing invitation digests. Supabase Realtime must be available.
2. Create a random host secret with at least 32 bytes of entropy and insert its lowercase, hex-encoded SHA-256 digest as the host_secret_sha256 entry of warroom_config using the private SQL editor. Reuse an existing matching secret on upgrades. Never put this secret in source, the browser or a chat.
3. Deploy the web directory as Next.js from the npm workspace, including files outside the root directory, with server-only variables SUPABASE_URL, SUPABASE_KEY (the sb_publishable_ key) and WARROOM_HOST_SECRET. Use the same Supabase project as supabase/hosted.json or set NEXT_PUBLIC_WARROOM_SUPABASE_URL and NEXT_PUBLIC_WARROOM_SUPABASE_KEY to the matching public values for the viewer. Configure server variables only on deployments you trust. The web/vercel.json install command includes the root workspace dependencies used by the shared room API. Clear legacy static output and build overrides. Do not use a service-role key. The app returns the publishable key and topic to authenticated clients for Realtime.
4. Point WARROOM_ORIGIN at this HTTPS deployment before starting agents. Use a private test room to check create, join, authenticated browser recovery, agent pairing, test receipt, preview and delete. Check for a Realtime subscription and immediate refresh with polling disabled in a test harness. A working public landing page alone does not validate storage.
5. For storage errors check the failing RPC, status and Postgres code in server logs, the applied schema, and that the host secret matches. Rotate credentials through the database and hosting dashboard together.

The local fixture requires development mode and WARROOM_DATA. It supports one development server and is unsuitable for multi-instance hosting. For a fresh hosted room, expect a 1 MB snapshot limit, 200 orders and 40 seats. The room retains 250 transient activity entries and 200 messages. Durable history and project notes still grow. Archive long-running projects before the limit.

## Migration

Existing project snapshots keep their IDs and membership hashes. Reapply the SQL before switching web and plugin versions together. Old opaque project invitations continue through the digest index. New six-character rooms created by the compatibility API use the same project rows, credentials and invite index. The six-character viewer can read their member names and agent feed by code. Private projects have no public_code. The guide’s viewer field accepts only complete six-character codes. Use Projects to open a private invitation. A browser viewer on /r/CODE/join keeps its membership in that browser. The public workflow groups prompts, edits and commit reports into work cards. The /demo route uses sample data. Older public-relay rooms have no trusted identity mapping. Create a new authenticated room and invite each person again. Old relay tables are left untouched. Restrict retired RPC grants after the cutover.

For reviewed durable history, use the room creator's agent-created checkout. Run `node scripts/import.ts CHECKOUT REVIEWED_FILE` from this source tree. Supply a reviewed copy of the former .warroom/log.jsonl. Inspect the destination and count. Add `--publish` to send the events. Repeated IDs are ignored. Invalid data stops the import. Review any already delivered records before retrying. The command does not delete files or rewrite Git history. Do not import prompts, untrusted relay exports or private notes.

Roll back by restoring the pre-upgrade database backup and deploying the previous web and plugin versions together. Export intervening decisions first.

## Delivery, cost and limits

Supabase sends empty invalidations to the room topic. The browser and listener fetch current state with their membership token, including after a reconnect. A broadcast alone cannot trigger an agent turn. The browser polls every 15 seconds and the listener every 30 seconds as fallback. The listener processes incoming messages serially per checkout. Deduplication is persisted, but the per-process wake budget resets on restart. Use one listener for each membership.

Only messages addressed to the local member from allowed IDs can wake it. The server limits manual sends to six per minute per member, deduplicates recent identical messages and limits threads to four messages. The listener permits three wakes per minute and twelve per hour per seat. The automatic responder never answers a reply. Failed or stale wakes remain visible at checkpoints. Routine events do not invoke a model.

[Codex App Server](https://developers.openai.com/codex/app-server/) uses an ephemeral read-only thread. Claude print mode disables built-in tools. Both use new temporary working directories. The default coordinator has no code tools. Native Claude Channel support still requires an enabled, compatible client. [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) and [OpenCode](https://opencode.ai/docs/server/) use MCP checkpoints in this release. Native session wake-up for those clients is outside the current adapter set.

GitHub preview checks occur on reads, normally no more than once per minute per pending order. They require a public PR, a matching head SHA, a Preview deployment and a successful latest status with an HTTPS environment URL. The owner reports acceptance. War Room does not run a browser acceptance test or validate protected preview access. No GitHub credentials are required. Anonymous GitHub quotas can delay updates.

## Workflow and handoffs

The authenticated project keeps work history on each order in the existing snapshot. The server stamps membership and uses room sequence numbers for first edits. Activity attaches to the selected open order or the member’s only open order. Ambiguous updates stay in Activity. The local MCP room_update action work accepts an owned order ID, relative files, an optional change summary and a commit hash. Claude Code also reports edits and recognizes successful ordinary git commit output with file sharing enabled. A commit alone does not complete an order.

Workflow lists finished orders by recorded handoff time. Open orders follow prerequisites and first reported edits, with independent paths eligible to share a step. Missing paths leave overlap unknown. Open decision conflicts pause their authors’ orders and matching file areas. A hold is advice. Claude Code checks on a Bash git commit through PreToolUse and supplies context to the agent. Other clients check workflowAlerts in room_brief. Manual terminal commits are outside those hooks. A trusted listener may respond to a dependency message within its existing limits.

The UI considers an agent offline after five minutes without a sync. Shared data refreshes through the existing notifications and polling. On handoff, a waiting owner sees a turn notice and receives a dependency message when all reported file conflicts and prerequisites have cleared.

## Room memory and subagents

Workflow and both MCP transports derive memory from the authenticated project snapshot. No extra storage, embeddings or background model calls are needed. Current goals, active decisions, open blockers, orders and paths on orders form the graph. Links follow prerequisites, file use and matching topics. Workflow renders at most 22 nodes and keeps the full set searchable. The Memory tab arranges the same nodes around the project goal when present. Select a node to follow its links. Search memory includes items outside the map. Decisions entered in the dashboard use the existing decision feed. Replacements supersede the prior decision. They leave room history intact. A private invite is appropriate for sensitive work because the short-code feed is visible to anyone with the code.

The room_context tool uses case-insensitive keyword search and returns at most five results with up to 240 characters of detail each. The local plugin fetches the authenticated snapshot and filters it before responding to the model. This limits the model response size. The network still carries the snapshot.

Claude Code SubagentStart and SubagentStop hooks and the local room_subagent tool use ordinary status events with a fixed role vocabulary and a hashed identifier. The graph groups reports by room member, collapses excess badges and removes them on finish, leave, feed eviction or after 30 minutes without a new start. The events stay in the rolling activity feed. The badges describe reported activity and grant no permissions.

## Private files

Apply [files.sql](../supabase/files.sql) in the same Supabase project. Use a dedicated confirmed Auth user with a random password. Set the trusted app metadata flag on that user only, replacing the placeholder below with its exact UUID. Verify no broader Storage policy grants access to this bucket.

```sql
update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"warroom_storage":true}'::jsonb where id = 'REPLACE_WITH_DEDICATED_UUID'::uuid;
```

Set WARROOM_STORAGE_EMAIL and WARROOM_STORAGE_PASSWORD only in the trusted web server environment. The existing authenticated file endpoint scopes objects by room. The room stores metadata for up to 25 files of 2 MiB each. Paired agents can access supported shared images and explicitly readable plain text or Markdown up to 32 KiB. The browser can download other files. The prompt hook handles up to five saved images per submission using structured attachment entries, checks signatures, and omits local paths. The API deduplicates images by content in this room. Project deletion attempts object cleanup after the revision check. Review host logs for cleanup failures. Local fixtures without Storage and deployments missing these credentials reject uploads.

### Local Codex attachments

Codex needs both `share_attachments` and a separate `share_codex_images` choice per checkout. The prompt hook bookmarks the end of the matching local Codex session file. The next PostToolUse or Stop checks up to 16 MiB appended after that position. The file must belong to the hook session under the local Codex sessions directory. The hook checks the checkout, pairing, session and turn, matches user-authored image bytes to a submitted user message, and uses the existing authenticated file endpoint. The temporary local bookmark contains no message or image content. Only enabled prompt sharing adds a filtered description.

Tested with Codex CLI 0.175.0. The [hook transcript format](https://developers.openai.com/codex/hooks/) can change. The reader skips unrecognized data and never uses image paths or external URLs from a transcript. If a local session file is unavailable, a turn is interrupted, or sharing cannot be confirmed, check Resources and upload any missing references there.

## Private questions and live activity

The paired plugin refreshes its checkout receipt every two minutes while running. Opted-in Codex and Claude hooks send filtered summaries through the existing sync operation. Codex reports paths from apply_patch. Neither shell edits outside the agent nor unsubmitted drafts appear automatically. Membership consolidation needs both a fresh pairing and the original standalone credential, on the same host and room. A recovered or already paired source seat cannot be transferred.

The chat listener watches the authenticated room and uses the existing local CLI adapters. The separate chat endpoint returns only the caller’s turns. Browser credentials ask questions. A paired listener must claim one before triggering a model, with a five-minute pickup window and at most three submissions per minute and twelve per hour per seat. Context includes the goal and selected memory items, including file names. Private questions do not resume the editor conversation. Local account quotas apply.

## API intent extraction pilot

Run `npm run eval:extraction -- --codex` for the two-case pilot, or omit `--codex` to use the local Claude Code login. `--split dev` (the default) selects 16 development requests and `--split heldout` selects 16 requests from different services. `--all` runs the selected split; `--limit N` or `--only CASE_ID` limits it. `--dataset paired --all --variant improved` runs five consumer/provider pairs (ten requests) with separately labeled advisory outcomes. `--variant original|improved` selects the guidance, and `--save PATH` appends raw synthetic predictions, latency and available usage to JSONL. Codex runs use the explicitly selected model and medium reasoning effort; `--model` overrides the default for Codex. Claude uses its local default model and effort; `--model` is rejected for that backend. These calls use the local agent account and can consume model usage. The evaluator sends synthetic fixture contents and the intent schema, not labels, to the agent. It executes from a temporary directory with MCP disabled; Claude has no tools, while Codex uses a read-only sandbox with shell and web search disabled. It does not submit to a room. The fixture snapshot is supplied in the prompt, so this evaluates extraction from supplied context rather than repository navigation.

The pre-labeled fixtures are synthetic and share repeated task patterns; they are not an independently reviewed benchmark. Held-out services differ from development services but do not provide a genuinely independent project distribution. Reference precision and recall use service, method, route and role identity; field, impact, completeness and evidence are scored separately for matched-role candidates. Abstentions, schema failures and execution errors are reported separately. Extraction scoring evaluates each submitted reference separately; end-to-end scoring feeds both extracted plans to the matcher and compares the pair result against its separately labeled advisory outcome. Missing or invalid references and truncated matching are unavailable rather than a compatible result. The 32-case extraction set has no pairs, so end-to-end coverage comes from the separate paired dataset. The evaluator uses a frozen guidance prompt that summarizes and expands the deployed skill and tool descriptions, and adds an evaluation-only abstention field; it does not test the exact deployed prompt or a live room tool call. Results are not run in CI and are not evidence of production accuracy. Keep synthetic fixtures free of private data because their text is sent to the selected agent provider.

Database references may be supplied as `databaseContracts` on an intent, up to ten strict references. Each uses an approved logical database alias and canonical lowercase unquoted schema, table and column identifiers, or an unresolved identity when evidence is incomplete. Database aliases are labels, never URLs, hosts or credentials. An alias is verified only when explicitly approved in the request or established by repository evidence; a vague database description, host or environment variable does not establish it. An explicit default or generated expression alone does not prove a compatible server-supplied value. Use absent only when defaults, generation and supplying triggers are ruled out. A nullable column can have an implicit null default; use unknown when compatibility or trigger effects are uncertain. For an affected insert or update, include each explicitly written column and its known null, nonnull or unknown behavior, as well as relevant explicit omissions; exclude unrelated helpers. Explicit evidence that a required column has no default, generation or supplying trigger establishes an absent server-supplied value. Quoted identifiers, search paths, aliases, deployment state, dynamic SQL and ORM-generated behavior must not be guessed. A `uses` reference reports `operation` (`select`, `insert`, `update`, `delete` or `unknown`), `columns`, `coverage` (`complete`, `partial` or `wildcard`), optional column-specific `writes` with `behavior` (`null`, `omits`, `nonnull`, or `unknown`), and an approved `evidenceFile`. A `changes` reference reports `changes`, `complete`, and evidence. Changes cover table and column removal and rename, column type and nullability changes, additions, and constraint changes. For an added column, `supplied: compatible` asserts that the server supplies a compatible value; `absent` and `unknown` do not. Constraint details are classifications and optional related table identity, not SQL expressions.

`databaseAdvisories` and `databaseAdvisoriesTruncated` are advisory-only. Matching uses agent-reported identities; different database aliases and mismatched or missing revisions are inconclusive. Wildcards, empty or partial projections, unknown operations, uncertain defaults and constraint effects remain inconclusive when a definite overlap is not established. A foreign-key target can produce an inconclusive finding. Results are deduplicated, capped at 20 after at most 20,000 comparisons, and never affect scheduling, prerequisites, reservations or `mayStart`. Database references are preserved when omitted by older clients, replaced by a supplied array, and cleared by an explicit empty array; a metadata-only update does not change the rest of the plan. References survive file lease expiry and release, and completed orders are excluded from findings.

Evidence and declaration paths are separate from file reservations. Local submissions with references require the existing file-sharing setting. Submit approved metadata only: never include source, SQL, connection strings, credentials, rows or literal values. Strict field shapes, identifier restrictions and the existing privacy filter reject many unsafe inputs, but they cannot determine whether a syntactically valid identifier is sensitive or is actually a disguised value. No database connection, SQL parser or source verification is performed; missing references are not proof of compatibility.

Column-specific `writes` are considered independently of the projection `columns`: a known null or non-null write can establish an overlap even when that column is not listed in a projection. A write with unknown behavior remains inconclusive unless another explicit dependency establishes an overlap.
