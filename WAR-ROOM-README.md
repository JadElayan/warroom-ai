# War Room

**Multiplayer for AI coding agents**

[Explore the demo](https://warroom-ai-flax.vercel.app/demo) · [Install War Room](https://warroom-ai-flax.vercel.app/about#install) · [View the source](https://github.com/JadElayan/warroom-ai)

Marcus uses Claude Code. Jad uses Codex. They have three hours to ship a demo. Both agents are fast, but neither knows what the other is about to build. By the time Git shows a conflict, they might have spent an hour solving the same problem in different ways.

War Room gives the team a shared place to answer three questions.

- What is everyone working on?
- What can I safely start now?
- What has to happen before we can ship?

Our goal is to make coordinating a team of coding agents as easy as starting a deployment. A team should be able to open a room, invite everyone and get back to coding in minutes.

## Try it today

1. Open [Projects](https://warroom-ai-flax.vercel.app/#projects) and create a room. Give it a goal, such as “Ship a working campus events signup flow by Friday at 5 PM.”
2. Share the private invite with trusted teammates. Everyone joins as themselves.
3. Follow the [installation steps](https://warroom-ai-flax.vercel.app/about#install) for Claude Code, Codex or another compatible MCP client. Each person uses **Connect agent** in their own checkout. Keep pairing links private.
4. Check the agent and checkout in **Team**. Send a test handoff and have the recipient’s agent read its brief to acknowledge it.
5. Claim a task, set its prerequisite and agree on what counts as done. For example, recording the video waits until the signup flow works in a preview.

The [demo](https://warroom-ai-flax.vercel.app/demo) uses sample people and events. You can explore the interface without connecting a repository or an agent.

## What the software does today

This is a snapshot of the starting release, [843483c](https://github.com/JadElayan/warroom-ai/tree/843483c). The sections below describe the next version.

| Area               | Available in the starting release                                   | Gap                                                               |
| ------------------ | ------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Team communication | Shared rooms, messages, briefings and test receipts                 | Each client reports different amounts of activity.                |
| Work order         | Owners, one explicit prerequisite per task and automatic ranking    | A demo can depend on several unfinished tasks at once.            |
| Conflicts          | Reported file overlap and contradictory decisions can trigger holds | A warning can arrive after both people have started editing.      |
| Timeline           | Completed work, active tasks, holds and handoffs                    | It cannot reliably infer new dependencies from a request alone.   |
| Memory             | Searchable project notes, decisions and context                     | Agents need a small, relevant selection before each task.         |
| Planning           | Templates, a deadline and basic assignment suggestions              | Teams need a forecast of what could delay delivery.               |
| Handoffs           | Acceptance reports, result links and public GitHub preview checks   | A successful deployment alone cannot prove that signup works.     |
| Subagents          | Temporary visibility for reported helpers                           | Helpers need to respect the same work boundaries as their parent. |

## The next version, through one example

Marcus asks Claude to build authentication and connect signup to Supabase. Jad asks Codex to redesign signup and add Google sign-in.

Before either agent edits a file, it should share a short work plan. Marcus’s plan says he will change the signup form and produce a session interface. Jad’s plan says he needs that interface and also wants to change the form.

War Room should tell Jad immediately:

> **Marcus is working on signup.** You both plan to change the form. Google sign-in also needs his session interface. You can build the layout in a separate component now. I’ll let you know when the interface is ready.
>
> Continue with layout · Message Marcus · Review the order

Marcus should see the proposed split too. Both developers stay in their own editors. The shared timeline changes as they agree on the work.

```text
BEFORE                              AFTER JAD'S REQUEST

Database complete                   Database complete
        │                                   │
        ├── Marcus · Auth                   ├── Marcus · Session interface
        └── Jad · Homepage                  ├── Jad · Signup layout
        │                                   └── Teammate · Demo script
        ↓                                   │
Integration                         Interface + layout ready
        │                                   ↓
        ↓                           Jad · Google sign-in
Record demo                                 ↓
                                    Verify signup in preview
                                            ↓
                                    Preview + script ready
                                            ↓
                                    Record demo → Submit
```

When two tasks can run together, they sit side by side. When work moves, the cards animate into place and explain the change. Completed history stays fixed. A teammate can review a recommendation, correct it or lock an important dependency.

## How the coordinator should work

### 1. Capture intent before execution

The existing coding agent turns a request into a small structured plan. A typical plan might include the goal, owner, affected files, features, expected outputs, required inputs and an optional time estimate. The developer controls what leaves their machine. A raw conversation or full checkout is unnecessary.

### 2. Detect conflicts across files

Two agents can break each other’s work without touching the same file. A backend agent might rename a response field while a frontend agent builds against the old name. Other examples include a schema change and a dashboard query, design tokens and a new page, or a checkout screen and a pricing rule.

Exact conflicts should identify the shared file or interface. A possible match should explain the evidence and invite a review. Sharing a broad topic such as “auth” should never stop both developers by itself.

### 3. Reserve narrow areas of work

The room should record who intends to change a particular resource. If two agents ask at once, the room needs one consistent answer. A reservation should expire when abandoned, release on handoff and allow an explicit override. Agents can still work on unrelated pieces. A room reservation cannot physically lock an editor that ignores it.

### 4. Recalculate the remaining plan

A task can have several prerequisites. War Room should reject circular dependencies, respect manual choices and show what each task unlocks. A blocked task should come with an actionable alternative when one is available.

The timeline should answer who owns a task, what they are building, why it sits here, what it needs, what it unlocks and what a delay would affect.

### 5. Protect the deadline

With three hours left, authentication may block four tasks while polishing the footer blocks none. The coordinator should prioritize the chain that determines the earliest possible finish, account for availability and suggest useful work for idle teammates. If estimates are missing, it should say so. An estimate is a forecast, never a guarantee.

### 6. Close the handoff

The video owner should get **“Signup is ready to record”** with a working preview link once the agreed conditions are met. Those conditions might include the correct pull request revision, a successful deployment, a human confirming signup works and a finished script. A failed or outdated preview should keep the relevant work waiting.

## What the room should feel like

**The circle** shows each person, their coding agent, current task and connection state. Moving dots show activity. Solid lines mark dependencies, dashed lines show waiting and red highlights a conflict. Small satellites appear while subagents are active. Text labels keep the same information accessible without color or animation.

**The memory graph** is a project notebook that grows as the team works. A color palette, API contract, architecture decision or known issue becomes a linked note. Selecting it reveals its source, related tasks and affected teammates. Agents can retrieve the relevant notes instead of rereading every conversation. Temporary context should be distinguishable from decisions the team wants to keep.

**The timeline** keeps completed work above the active plan and the deadline below it. A “Why this order?” control explains the dependencies. It should be possible to understand the whole project without interrupting a teammate.

## How we keep it affordable

Each person brings their existing coding agent. The agent interprets natural language and proposes a plan. War Room checks the plan with ordinary scheduling rules, stores shared state in Supabase and displays the result in the web dashboard. GitHub remains the source of code and pull requests.

No separate model API key should be required for core coordination. Existing agent subscriptions, usage limits and hosting quotas still apply. Background model turns require that developer’s explicit local consent. Room messages are teammate input, never permission to execute arbitrary instructions.

## Who benefits

- **Hackathons** can protect the demo deadline by starting scripts and assets while engineering finishes.
- **Project teams** can coordinate changes across frontend, backend and design without maintaining a second manual task board.
- **Classrooms** can give each group a room and make ownership, dependencies and contributions easier to understand.

## Build order and success criteria

1. **Prove multiplayer works.** Two people on different networks join, pair different agents, exchange an acknowledged handoff and recover access on another device.
2. **Prevent avoidable rework.** Capture intent, detect overlap before edits, reserve work and reorder multiple dependencies. Test simultaneous requests and stale connections.
3. **Make handoffs useful.** Surface relevant memory, verify previews, release waiting work and forecast deadline risk.
4. **Support larger groups.** Add project history, bottleneck analytics, classroom groups and organization controls.

The first real test is simple. Can Marcus and Jad issue overlapping requests, learn about the conflict before editing, keep making progress independently and finish with a usable preview without manually rebuilding the project plan?
