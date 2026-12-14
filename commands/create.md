---
description: Create a War Room for your team and get the code teammates join with
argument-hint: "[room name]"
---

Call the War Room `create` tool with `name` set to: $ARGUMENTS
If that is empty, use the name of the current project folder.

Then tell the user, in this order and briefly:

1. The room code, large and alone on its own line, and the exact line teammates type: `/warroom:join CODE` (Codex users: `$war-room join CODE`).
2. What is shared and what never is, copied from the tool's privacy text, and that `/warroom:room` shows the room.

If the tool says it could not create a room, show its message as is.
