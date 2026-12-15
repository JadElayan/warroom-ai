---
description: Hand off verified work and its deployment preview
argument-hint: "<order ID> <GitHub PR URL>"
---

Use room_brief to check the order in $ARGUMENTS, its owner, workflowAlerts and acceptance criteria. Pause for the human if on hold. Once verified, use room_update with action finish, id, the verification summary as message and the supplied public GitHub URL as pr. Report pending preview checks accurately.
