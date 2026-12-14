---
description: Add a task to the room's plan, or mark one active or done
argument-hint: "<task> [for <person>] [done when <criterion>] | <id> active|done"
---

If $ARGUMENTS is a task id (such as `t-1a2b3c4d`) followed by `active`, `done` or `todo`, call the War Room `task_status` tool with them. Before marking a task done, check its acceptance criterion and say how you checked it.

Otherwise call the War Room `task` tool: `title` is the task, `assignee` the person after "for", and `acceptance` the criterion after "done when", if given. Read the brief first if you haven't this session, so you don't add a duplicate.

Arguments: $ARGUMENTS

Show the result in one line.
