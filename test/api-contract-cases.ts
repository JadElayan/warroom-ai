// Human-labeled examples. Structured references are supplied as evaluation input;
// this does not measure an agent's ability to extract them.
export type Reference = {
  method: string;
  route: string;
  service?: string;
  role: "consumer" | "provider";
  impact: "breaking" | "additive" | "unchanged" | "unknown";
  fields: string[];
  evidenceFile: string;
};
const client: Reference = {
  method: "get",
  route: "/users/:id",
  service: "accounts",
  role: "consumer",
  impact: "unknown",
  fields: ["profile.name"],
  evidenceFile: "web/client.ts",
};
const server: Reference = {
  method: "GET",
  route: "/users/:userId",
  service: "accounts",
  role: "provider",
  impact: "breaking",
  fields: ["profile.name"],
  evidenceFile: "server/routes.ts",
};
export const contractCases: {
  id: string;
  client: Reference;
  server: Reference;
  expected: "advisory" | "none" | "inconclusive";
}[] = [
  { id: "parameter names normalize", client, server, expected: "advisory" },
  { id: "bracket parameter", client, server: { ...server, route: "/users/[user]" }, expected: "inconclusive" },
  {
    id: "static segment differs from parameter",
    client,
    server: { ...server, route: "/users/current" },
    expected: "inconclusive",
  },
  { id: "nested parent affected", client, server: { ...server, fields: ["profile"] }, expected: "advisory" },
  { id: "nested sibling unaffected", client, server: { ...server, fields: ["profile.age"] }, expected: "inconclusive" },
  { id: "additive field consumed", client, server: { ...server, impact: "additive" }, expected: "advisory" },
  {
    id: "additive field unused",
    client,
    server: { ...server, impact: "additive", fields: ["profile.age"] },
    expected: "inconclusive",
  },
  { id: "unchanged contract", client, server: { ...server, impact: "unchanged" }, expected: "none" },
  { id: "unknown impact", client, server: { ...server, impact: "unknown" }, expected: "inconclusive" },
  { id: "missing affected fields", client, server: { ...server, fields: [] }, expected: "inconclusive" },
  { id: "different service", client, server: { ...server, service: "billing" }, expected: "inconclusive" },
  { id: "missing service identity", client, server: { ...server, service: undefined }, expected: "inconclusive" },
  { id: "different method", client, server: { ...server, method: "post" }, expected: "none" },
];
