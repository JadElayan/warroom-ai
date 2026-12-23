---
description: Join a teammate’s War Room or pair this checkout
argument-hint: "<code or private link> [your name]"
---

If this checkout has no recorded choice yet, ask one question first: "Catch API and table conflicts with teammates? This shares route, table and field names from files I edit. Source and values stay here." Wait for the answer. Skip the question when the user already gave sharing settings.

Call room_connect with the first word of $ARGUMENTS as invite, the remaining words as person if given, and share_integration set to the answer. Never echo private links. Read room_brief. Reply with who is working on what, and one unclaimed step the user could start. Prompt sharing is off by default. Ask before using live to enable filtered summaries in this checkout.
