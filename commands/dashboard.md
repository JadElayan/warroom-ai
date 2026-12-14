---
description: Open the live War Room dashboard in your browser
argument-hint: "[--demo]"
allowed-tools: Bash
---

Start the War Room live dashboard for this project with the Bash tool, **in the background** (it is a long-running local server, so do not wait for it to exit):

```
node "${CLAUDE_PLUGIN_ROOT}/dashboard/server.js" --dir "${CLAUDE_PROJECT_DIR:-.}" $ARGUMENTS
```

If that file is not found, run `npx -y github:JadElayan/warroom-ai dashboard $ARGUMENTS` in the background instead.

After a couple of seconds, read its output and tell the user, in one or two lines, the `http://localhost:...` address it printed (it opens the browser by itself) and that it updates live as teammates and their agents log decisions. Nothing else.
