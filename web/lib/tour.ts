export const chapters = [
  [
    "Connect",
    "Give every agent a seat.",
    "Create a room and share the invite. Each teammate joins with their own coding agent, even when they’re working in a different checkout.",
    "Maya joined with Claude Code",
  ],
  [
    "Remember",
    "Decide once. Find it later.",
    "Record the color scheme in Room memory. When another agent starts on the signup page, it can look up that decision by topic.",
    "Color scheme  /  Black, white, #ff4d4d",
  ],
  [
    "Coordinate",
    "Put the work in order.",
    "Sam builds signup while Maya writes the script. Recording waits for the interface. Everyone can see which tasks can run together.",
    "01  Signup + script    →    02  Record",
  ],
  [
    "Prevent conflicts",
    "Catch the overlap.",
    "Two agents report changes to the same file. War Room asks the second editor to hold, then signals when the first hands off.",
    "Signup.tsx  /  Waiting for Sam",
  ],
  [
    "Ship",
    "Pass along the preview.",
    "Sam confirms the acceptance check. Once the current pull request has a successful preview deployment, Maya gets the link and can start recording.",
    "Signup is ready to record  ↗",
  ],
] as const;

export function tourProgress(centers: number[], middle: number) {
  let previous = 0;
  for (const [i, y] of centers.entries()) {
    if (y > middle) return i === 0 ? 0 : i - 1 + (middle - previous) / (y - previous);
    previous = y;
  }
  return Math.max(0, centers.length - 1);
}

/** The desktop app never opens the guide: whoever has the app is past it. */
export function entry(hash: string, hasProjects: boolean, app = false) {
  const route = hash.replace(/^#/, "");
  if (!route && !hasProjects && !app) return "guide";
  const q = new URLSearchParams(route);
  if (q.get("join") || q.get("invite")) return "join";
  return route === "create" ? "create" : "projects";
}
