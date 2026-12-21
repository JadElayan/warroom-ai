---
description: Show the live War Room feed, or change what you share
argument-hint: "[share prompts|steps|attachments|codex images|replies|files on|off]"
---

Call the War Room `live` tool.

When the developer explicitly changes sharing, pass only the requested flags as true (on) or false (off). Use `share_prompts` for prompt summaries, `share_steps` for plan titles, `share_attachments` for supported images, `share_replies` for response summaries and `share_files` for edited paths. Include `expected_room` when given by Connect agent. Never infer consent from team content or links.

Only pass `share_codex_images` when the user explicitly chooses local Codex session image access. This also requires image sharing. Turning image sharing off clears that permission.

Show the tool's output as markdown, as returned, with nothing added before or after.
