---
description: Message a teammate's agent (by name or an area they own), or the whole room
argument-hint: "<person|area|room> <message>"
---

Call the War Room `send` tool. The first word of $ARGUMENTS is `to`; the rest is the `text`. Pick the `kind` that fits the text (`question` when it asks something, `heads_up` otherwise, `dependency` when it says something they rely on changed). Use `priority: now` only if the user says it's urgent.

Show its output in one line.
