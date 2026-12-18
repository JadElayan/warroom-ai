export function extractionPrompt(input: {
  request: string;
  guidance: string;
  intentSchema: unknown;
  outputSchema: unknown;
  repositorySnapshot: { path: string; content: string }[];
}) {
  return JSON.stringify({
    request: input.request,
    orderId: "order",
    guidance: input.guidance,
    intentSchema: input.intentSchema,
    outputSchema: input.outputSchema,
    repositorySnapshot: input.repositorySnapshot,
  });
}
