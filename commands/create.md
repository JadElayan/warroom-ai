---
description: Create a live War Room and get a code teammates join with
argument-hint: "[self-hosted relay address]"
---

Call the War Room `live_create` tool. If $ARGUMENTS is an address (such as `http://192.168.1.20:7422`), pass it as `relay`; otherwise pass nothing.

Then tell the user, in this order and briefly:

1. The room code, large and alone on its own line, and the exact line teammates type: `/warroom:join CODE` (Codex users: `$war-room join CODE`).
2. What is shared and what never is, copied from the tool's privacy text, and that `/warroom:live` shows the live feed.

If the tool says it could not create a room, show its message as is.
