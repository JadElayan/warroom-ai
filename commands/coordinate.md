---
description: Ask the room's coordinator what should happen next, and optionally send each suggestion to the person it's for
argument-hint: "[notify]"
---

Call the War Room `coordinate` tool. Pass `notify: true` only if $ARGUMENTS says `notify` (or the user asks to send the suggestions to the team).

Show its output exactly as returned. If it suggests assigning tasks, ask the user whether to apply them with the `assign` tool.
