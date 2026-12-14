---
description: Start or join a shared project and coordinate work inside Claude Code
argument-hint: "[project goal, invite link, or request about the current room]"
allowed-tools: Bash, mcp__plugin_warroom_warroom__room_connect, mcp__plugin_warroom_warroom__room_brief, mcp__plugin_warroom_warroom__room_update
---

Work in the current repository. Use the shared room tools for shared project orders and handoffs.

- For an invitation, call room_connect with the full invitation. For a new project, pass its goal, name and any stated deadline. Use the demo template only when its three deliverables match the user's plan. Otherwise create an empty plan and add the requested orders, adding prerequisites first. Reuse an existing connection unless the user requested a different room.
- If local creation fails because the default host is offline, start the packaged host with the Bash tool in the background using `node "${CLAUDE_PLUGIN_ROOT}/rooms/server.js"`, wait for its listening message and retry. For a remote host failure report the unavailable address.
- When the user wants the repository dashboard or asks to link the checkout, pass share_repository=true to room_connect on the host. This shares the War Room log with room members.
- Use room_brief to identify the current member, assignments and prerequisites. Use room_update for claims, progress notes and verified handoffs. Explain what became ready in chat. Keep the existing decision and conflict tools for repository decisions.
- Return the next actionable order. On kickoff also show the invitation and explain that a loopback address works on this computer only.

$ARGUMENTS
