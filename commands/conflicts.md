---
description: List unresolved conflicts between teammates' decisions
---

Call the War Room `conflicts` tool.

If it returns CONFLICT CHECK NEEDED, do the check it describes, call `record_check` with your verdict, and call `conflicts` again. Repeat until it lists the conflicts. Then show the list to the user as it is, and for each conflict suggest which side to keep if one is clearly better for the project, in one line.
