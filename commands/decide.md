---
description: Log a team decision to the War Room
argument-hint: "<decision>"
---

Log this decision with the War Room `decide` tool, with `source` set to `decide`: $ARGUMENTS

If no area is obvious from the text, pick a short label (one or two words, such as `ui` or `backend`); reuse an area that already appears in the War Room brief when one fits. Then show the tool's result.

If the result says CONFLICT CHECK NEEDED, do the check it describes and call `record_check` with your verdict. If the result (or your check) reports a CONFLICT, tell the user plainly who decided what, and don't act on either decision until they resolve it with /warroom:resolve.
