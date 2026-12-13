---
name: war-room
description: Use in any project that has a .warroom/ folder, or when the War Room tools are available, whenever a teammate states a product, design, stack or scope choice ("make the button green", "let's use Supabase", "drop dark mode") or asks for a change that depends on one. Logs the choice, checks it against teammates' earlier decisions, and stops on conflicts.
---

# War Room

War Room is the team's shared record of decisions, owners and blockers. Teammates each work with their own agent, so the record is how you learn what the others decided.

## Before changing product behavior or design

Call the War Room `brief` tool once per session before your first product or design change, and follow what it says. If it lists a blocker in the area you're about to touch, or a decision your change would contradict, tell the user before editing.

## When the user states a decision

When the user tells you a choice the team should stick to (a color, a library, a data model, what's in or out of scope), call the War Room `decide` tool before you implement it:

- `text`: the choice as one short sentence in the user's words, such as "Make the signup button green".
- `area`: a short label such as `ui` or `backend`; reuse one from the brief when it fits.
- `source`: `agent`.

Don't log routine implementation details (variable names, refactors, bug fixes) or questions that aren't decided yet.

## Conflict checks

- If a War Room tool returns **CONFLICT CHECK NEEDED**, follow its instructions exactly, judge the decisions yourself, and call `record_check` with your verdict before doing anything else. Be strict: a false alarm interrupts the whole team.
- If a tool reports a **CONFLICT**, stop. Tell the user who decided what, and ask them to settle it with `/warroom:resolve <id> A|B|other` (or the `resolve` tool) before you implement either side.

## After pulling teammates' changes

After a `git pull` or merge that touched `.warroom/log.jsonl`, call the `conflicts` tool so decisions made on other branches get checked against each other.

## Coordinating assigned work

When the user asks to kick off a team workflow, read the brief, translate their goal and assignments into deliverables with observable acceptance criteria, and call kickoff. Ask for missing assignments. Before starting an assigned order, read the brief and mark it active with order_progress. Verify its criterion before marking it done. Report blockers with the order ID using blocked.
