import type { Node } from "@babel/types";
const skipped = new Set(["loc", "extra", "errors", "comments", "leadingComments", "trailingComments", "innerComments"]);
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
// A small walker keeps the syntax-tree library out of the bundle every hook loads.
export function walk(node: Node, visit: (n: Node) => void) {
  visit(node);
  for (const [key, value] of Object.entries(node) as [string, unknown][]) {
    if (skipped.has(key)) continue;
    const children: unknown[] = Array.isArray(value) ? value : [value];
    for (const child of children) if (isNode(child)) walk(child, visit);
  }
}
