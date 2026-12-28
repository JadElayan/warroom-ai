import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import * as z from "zod/v4";

const [originalResults, originalAudit, retryResults, retryAudit, outputResults, outputAudit, outputManifest, mode] =
  process.argv.slice(2);
if (
  !originalResults ||
  !originalAudit ||
  !retryResults ||
  !retryAudit ||
  !outputResults ||
  !outputAudit ||
  !outputManifest
)
  throw Error("Supply original results/audit, retry results/audit, and three new output paths");
const lines = (file: string) =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown);
const row = z.object({ id: z.string(), pipelineError: z.string().nullable() });
const event = z.object({ id: z.string(), stage: z.string(), value: z.unknown() });
const originals = lines(originalResults).map((value) => ({ value, parsed: row.parse(value) }));
const retries = lines(retryResults).map((value) => ({ value, parsed: row.parse(value) }));
const oldEvents = lines(originalAudit).map((value) => event.parse(value));
const newEvents = lines(retryAudit).map((value) => event.parse(value));
const failed = originals
  .filter((r) => r.parsed.pipelineError !== null)
  .map((r) => r.parsed.id)
  .sort();
const retried = retries.map((r) => r.parsed.id).sort();
if (
  new Set(originals.map((r) => r.parsed.id)).size !== originals.length ||
  new Set(retried).size !== retried.length ||
  JSON.stringify(failed) !== JSON.stringify(retried)
)
  throw Error("Retry must contain exactly the unavailable original cases");
const stages = mode === "function" ? ["consumerPrompt", "providerPrompt"] : ["apiPrompt", "databasePrompt"];
if (mode !== undefined && mode !== "function") throw Error("Invalid retry mode");
for (const id of retried)
  for (const stage of stages) {
    const oldPrompt = oldEvents.filter((e) => e.id === id && e.stage === stage),
      newPrompt = newEvents.filter((e) => e.id === id && e.stage === stage);
    if (
      oldPrompt.length !== 1 ||
      newPrompt.length !== 1 ||
      JSON.stringify(oldPrompt[0]?.value) !== JSON.stringify(newPrompt[0]?.value)
    )
      throw Error("Retry prompt or model configuration differs");
  }
const combined = originals.map((r) => retries.find((v) => v.parsed.id === r.parsed.id)?.value ?? r.value);
const combinedAudit = [
  ...oldEvents.map((value) => ({ attempt: "original", ...value })),
  ...newEvents.map((value) => ({ attempt: "retry", ...value })),
];
const resultText = combined.map((value) => JSON.stringify(value)).join("\n") + "\n";
const auditText = combinedAudit.map((value) => JSON.stringify(value)).join("\n") + "\n";
const hashFile = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const manifest = {
  originalResultsSha256: hashFile(originalResults),
  originalAuditSha256: hashFile(originalAudit),
  retryResultsSha256: hashFile(retryResults),
  retryAuditSha256: hashFile(retryAudit),
  combinedResultsSha256: hash(resultText),
  combinedAuditSha256: hash(auditText),
  retried,
};
writeFileSync(outputResults, resultText, { flag: "wx" });
writeFileSync(outputAudit, auditText, { flag: "wx" });
writeFileSync(outputManifest, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ cases: combined.length, retried }));
