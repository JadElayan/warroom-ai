import { appendFileSync, writeFileSync } from "node:fs";
export function createJsxAudit(path: string) {
  writeFileSync(path, "", { flag: "wx" });
  return (id: string, stage: string, data: unknown) => {
    appendFileSync(path, JSON.stringify({ id, stage, data }) + "\n");
  };
}
