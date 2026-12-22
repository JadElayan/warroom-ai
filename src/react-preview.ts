import { z } from "zod/v4";
import { currentObservations } from "../rooms/integration.ts";
import { reactHints } from "../rooms/react-observations.ts";
import type { Order } from "../rooms/types.ts";
import { readJsx } from "./jsx-sites.ts";
import { reactScan } from "./react-scan.ts";
import { sourcePath } from "./discovery.ts";

const edit = z.object({ old_string: z.string().min(1), new_string: z.string(), replace_all: z.boolean().optional() });
function replaceOnce(source: string, old: string, next: string, all = false) {
  const index = source.indexOf(old);
  if (index < 0 || (!all && source.lastIndexOf(old) !== index)) return;
  return source.replaceAll(old, () => next);
}
// Only project unambiguous, exact hunks. Never run patch or write a draft to disk.
function patch(source: string, command: string) {
  const lines = command.replaceAll("\r\n", "\n").trimEnd().split("\n");
  if (
    lines.shift() !== "*** Begin Patch" ||
    !lines.shift()?.startsWith("*** Update File: ") ||
    lines.pop() !== "*** End Patch"
  )
    return;
  let before: string[] = [],
    after: string[] = [],
    count = 0;
  let value = "\n" + source.replaceAll("\r\n", "\n") + "\n";
  function flush() {
    if (!before.length || ++count > 32) return false;
    const changed = replaceOnce(
      value,
      "\n" + before.join("\n") + "\n",
      "\n" + after.join("\n") + (after.length ? "\n" : ""),
    );
    if (changed === undefined) return false;
    value = changed;
    before = [];
    after = [];
    return true;
  }
  for (const line of lines) {
    if (line.startsWith("@@")) {
      if ((before.length || after.length) && !flush()) return;
    } else if (line === "*** End of File") continue;
    else if (/^[ +-]/.test(line)) {
      if (!line.startsWith("+")) before.push(line.slice(1));
      if (!line.startsWith("-")) after.push(line.slice(1));
    } else return;
  }
  return flush() ? value.slice(1, -1) : undefined;
}

function project(source: string, tool: string | undefined, input: unknown) {
  if (tool === "Write") return z.object({ content: z.string().max(98304) }).safeParse(input).data?.content;
  if (tool === "apply_patch") {
    const command = z.object({ command: z.string().max(196608) }).safeParse(input).data?.command;
    return command ? patch(source, command) : undefined;
  }
  const edits =
    tool === "MultiEdit"
      ? z.object({ edits: z.array(edit).max(32) }).safeParse(input).data?.edits
      : tool === "Edit"
        ? z.array(edit).safeParse([input]).data
        : undefined;
  if (!edits) return;
  for (const e of edits) {
    const size =
      source.length +
      (e.new_string.length - e.old_string.length) * (e.replace_all ? source.split(e.old_string).length - 1 : 1);
    if (size > 98304) return;
    const next = replaceOnce(source, e.old_string, e.new_string, e.replace_all);
    if (next === undefined) return;
    source = next;
  }
  return source;
}

export function reactPreview(
  root: string,
  file: string,
  tool: string | undefined,
  input: unknown,
  orders: Order[],
  member: string,
  now: number,
) {
  try {
    const others = currentObservations(orders, now).filter(
      (row) => row.order.owner !== member && row.signals.react?.length,
    );
    if (!others.length || !sourcePath(root, file) || /\.(?:min|generated|bundle)\./i.test(file)) return [];
    const source = readJsx(root, file);
    const draft = project(source, tool, input);
    if (!draft || draft === source) return [];
    const next = reactScan(root, file, draft);
    const notes = new Set<string>();
    for (const { order, signals } of others) {
      for (const hint of [...reactHints(next, signals.react), ...reactHints(signals.react, next)])
        notes.add("Proposed edit · " + hint + " Coordinate with the owner of " + order.title + " before integrating.");
    }
    return [...notes].slice(0, 3);
  } catch {
    return [];
  }
}
