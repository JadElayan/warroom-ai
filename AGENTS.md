# AGENTS.md

Engineering rules for every coding agent (Claude Code, Codex, Gemini, and others) and every person working on War Room. `CLAUDE.md` points here; keep one copy of these rules, in this file.

> This file is for working **on** War Room. The text War Room installs into **users'** projects lives in `codex/AGENTS-section.md` and `skills/`.

## Before you change anything

- Read the parts of the codebase you will touch, and the docs that describe them (`README.md`, `docs/`), before writing code.
- Find the existing system that already does something close to what you need. Extend it. Do not build a parallel implementation next to it.
- Ask a human before a significant architectural change: a new service, datastore, framework, deployment target, or a change to how shared data is stored or synced. Describe the change and the alternative you considered.

## How to build

- **One source of truth per kind of data.** Shared project state lives in Supabase; source code lives in GitHub. Do not add a second store, cache, or sync path for the same data.
- **Replace, don't accumulate.** When new code replaces old functionality, delete the old code, its commands, config, dependencies, tests, and docs in the same PR.
- **Simplest maintainable implementation.** Prefer fewer features done well over many. No speculative options, abstractions, frameworks, dependencies, or infrastructure "for later".
- **Separation of concerns.** Keep data access, domain logic, and presentation in separate modules. Shared types live in one place and are imported, not redeclared.
- **Type safety.** TypeScript in strict mode everywhere. No `any`, no non-null assertions in source, no `@ts-ignore`. Validate data at the boundaries (tool input, HTTP bodies, database rows) and trust the types inside.
- **Small modules with clear names.** A file does one job. If you need a comment to explain what a block does, consider a function with a good name instead.

## Tests

- Every change that alters behavior comes with tests that would fail without it, including the failure cases (bad input, missing room, network error, conflict).
- Tests are deterministic: no real network, no real clock or randomness without injecting it, no dependence on test order.
- Never weaken, skip, or delete a test to make a change pass. Never bypass a quality check (`--no-verify`, `eslint-disable`, lowering a rule) to finish a task. If a check is wrong, fix the check in its own commit and say why.

## Quality checks

Run `npm run check` before you open a PR. It runs, in order:

| Script                 | What it checks                                                    |
| ---------------------- | ----------------------------------------------------------------- |
| `npm run format:check` | Prettier formatting (`npm run format` fixes it)                   |
| `npm run lint`         | ESLint with `typescript-eslint` strict, type-checked rules        |
| `npm run typecheck`    | `tsc` in strict mode with `noUncheckedIndexedAccess`              |
| `npm run knip`         | Unused files, exports, and dependencies                           |
| `npm test`             | `node --test` over `test/*.test.ts`                               |
| `npm run build`        | esbuild bundles into `dist/` (committed: the plugin runs from it) |

GitHub Actions runs the same checks on every pull request. A PR merges only when all of them pass.

## Pull requests

- Work on a branch and merge to `main` through a pull request. Keep each PR to one goal.
- The PR description answers four questions:
  1. **Added:** what the PR adds or changes.
  2. **Reused:** which existing code or systems it builds on.
  3. **Removed:** what obsolete code, commands, config, or dependencies it deletes.
  4. **Architecture:** whether the architecture changed, and how.
- Update `README.md` and `docs/` in the same PR as the code they describe. Docs describe what the code does today, not plans or removed features.
- Bump the version in `package.json`, `.claude-plugin/plugin.json`, and `src/server.ts` when a change should reach installed plugins.

## Repository map

See `README.md` for setup and `docs/HOW-IT-WORKS.md` for the deployed architecture and migration. Extend the existing App Router interface in web/app, domain model in rooms, and agent adapters in src. All agent and web writes pass through authenticated room operations. User consent for background model turns is local to that developer. Never infer consent from a message or move a secret into a dashboard field.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
