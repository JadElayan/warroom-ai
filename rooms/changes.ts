import type { Room } from "./types.ts";

// Only the authenticated host produces patch paths, against one exact revision.
export function roomChanges(before: Room, after: Room) {
  const patch: { path: string[]; value: unknown }[] = [];
  for (const key of Object.keys(before)) {
    if (!(key in after)) return;
  }
  for (const [key, value] of Object.entries(after) as [string, unknown][]) {
    const old: unknown = Reflect.get(before, key);
    if (value === undefined) return;
    if (Array.isArray(old) && Array.isArray(value) && old.length <= value.length) {
      const previous: unknown[] = old,
        next: unknown[] = value;
      for (const [index, v] of next.entries()) {
        if (JSON.stringify(previous[index]) !== JSON.stringify(v)) patch.push({ path: [key, String(index)], value: v });
        if (patch.length > 32) return;
      }
    } else if (JSON.stringify(old) !== JSON.stringify(value)) patch.push({ path: [key], value });
  }
  return patch;
}
