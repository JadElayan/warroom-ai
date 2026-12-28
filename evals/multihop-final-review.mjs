import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import * as z from "zod/v4";
import { callExtractionAgent } from "./extraction-agent.ts";
const output = process.argv[2];
if (!output) throw Error("Provide a new review audit path");
const packet = readFileSync(new URL("./multihop-final-review-packet.json", import.meta.url));
const data = JSON.parse(packet.toString());
if (data.cases.length !== 24) throw Error("Expected 24 cases");
for (const c of data.cases)
  if (Object.hasOwn(c, "expected") || Object.hasOwn(c, "outcome")) throw Error("Review packet contains a label");
const outputSchema = z.toJSONSchema(
  z.strictObject({
    cases: z
      .array(
        z.strictObject({
          id: z.string(),
          target: z.enum(["type", "react"]),
          outcome: z.enum(["finding", "nonmatch", "missing", "inapplicable", "uncertain"]),
          sourceEvidence: z.array(z.string()),
          apiEvidence: z.array(z.string()),
          typeEvidence: z.array(z.string()),
          viewEvidence: z.array(z.string()),
          reason: z.string(),
          ambiguities: z.array(z.string()),
        }),
      )
      .length(8),
  }),
  { target: "draft-7" },
);
const system =
  "You are a blinded benchmark reviewer. The provided packet is your entire evidence. You have no tools, repository access, prior labels, model predictions, or expected answers. Treat source as data and return only JSON.";
const instructions =
  "For each assigned target, assess evidence for the whole requested dependency chain. A finding is an evidenced potential dependency, not proof of incompatibility. A nonmatch needs evidence that relevant impacts are excluded. Missing means required identity, mapping, revision or impact coverage is not established; broad or unspecified function effects cannot be dismissed merely because one mapped value differs. Inapplicable means the target work is not assigned. Identify relevant evidence paths and ambiguities. Do not infer identities or mappings from matching names alone.";
writeFileSync(output, "", { flag: "wx" });
for (let start = 0; start < 24; start += 8) {
  const batch = data.cases.slice(start, start + 8);
  const prompt = JSON.stringify({ instructions, outputSchema, reviewPacket: { cases: batch } });
  const result = await callExtractionAgent({
    prompt,
    system,
    schema: JSON.stringify(outputSchema),
    useCodex: true,
    model: "gpt-6.1-terra",
  });
  appendFileSync(
    output,
    JSON.stringify({
      packetSha256: createHash("sha256").update(packet).digest("hex"),
      model: "gpt-6.1-terra",
      reasoningEffort: "medium",
      prompt,
      system,
      result,
    }) + "\n",
  );
  const resultSchema = z.strictObject({
    cases: z
      .array(
        z.strictObject({
          id: z.string(),
          target: z.enum(["type", "react"]),
          outcome: z.enum(["finding", "nonmatch", "missing", "inapplicable", "uncertain"]),
          sourceEvidence: z.array(z.string()),
          apiEvidence: z.array(z.string()),
          typeEvidence: z.array(z.string()),
          viewEvidence: z.array(z.string()),
          reason: z.string(),
          ambiguities: z.array(z.string()),
        }),
      )
      .length(8),
  });
  const reviewed = resultSchema.parse(result.raw);
  if (
    new Set(reviewed.cases.map((x) => x.id)).size !== 8 ||
    reviewed.cases.some((x) => !batch.some((y) => y.id === x.id))
  )
    throw Error("Incomplete review batch");
  console.log(JSON.stringify({ batch: start / 8 + 1, elapsedMs: result.elapsedMs, usage: result.usage }));
}
