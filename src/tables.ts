import { enclosed, topLevel } from "./python.ts";
import type { TableReference } from "../rooms/integration.ts";

const plain = (name: string) => name.replaceAll('"', "").split(".").at(-1) ?? "";
/** Tables created or extended by simple SQL statements. */
export function sqlTables(file: string, source: string): TableReference[] {
  const text = source.replace(/\$(\w*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, " ");
  const found: TableReference[] = [];
  for (const m of text.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?\w+"?\.)?"?\w+"?)\s*\(/gi)) {
    const body = enclosed(text, m.index + m[0].length - 1);
    if (body === undefined) continue;
    const columns = topLevel(body)
      .filter((c) => !/^(?:constraint|primary|foreign|unique|check|exclude|like)\b/i.test(c))
      .map((c) => plain(c.split(/\s/)[0] ?? "").toLowerCase());
    found.push({ role: "defines", table: plain(m[1] ?? "").toLowerCase(), columns, evidenceFile: file });
  }
  for (const statement of text.split(";")) {
    const table = /^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:"?\w+"?\.)?"?\w+"?)/i.exec(statement)?.[1];
    const columns = [
      ...statement.matchAll(/\badd\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?!constraint\b)("?\w+"?)\s+\w/gi),
      ...statement.matchAll(/\brename\s+(?:column\s+)?"?\w+"?\s+to\s+("?\w+"?)/gi),
    ].map((c) => plain(c[1] ?? "").toLowerCase());
    if (table && columns.length)
      found.push({ role: "extends", table: plain(table).toLowerCase(), columns, evidenceFile: file });
  }
  return found;
}
/** Prisma models, matched to prisma.user style calls by lower-case name. */
export function prismaTables(file: string, source: string): TableReference[] {
  return [...source.replace(/\/\/[^\n]*/g, "").matchAll(/^\s*model\s+(\w+)\s*\{([^}]*)\}/gm)].map((m) => ({
    role: "defines",
    table: "prisma_" + (m[1] ?? "").toLowerCase(),
    columns: (m[2] ?? "")
      .split("\n")
      .map((line) => /^\s*(\w+)\s+\w/.exec(line)?.[1] ?? "")
      .filter(Boolean),
    evidenceFile: file,
  }));
}
