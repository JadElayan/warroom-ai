import { contractAdvisories, type ContractReference } from "../rooms/contracts.ts";
import type { Order } from "../rooms/types.ts";

export type PairOutcome = "advisory" | "none" | "inconclusive" | "unavailable";
function order(id: string, refs: ContractReference[]): Order {
  return {
    id,
    title: id,
    owner: id,
    after: "",
    acceptance: "",
    done: false,
    artifact: "",
    intent: { files: [], topics: [], needs: [], provides: [], contracts: refs, until: 1, priority: {} },
  };
}
export function pairOutcome(
  first: ContractReference[] | undefined,
  second: ContractReference[] | undefined,
): PairOutcome {
  if (!first?.length || !second?.length) return "unavailable";
  if (!first.some((a) => second.some((b) => a.role !== b.role))) return "unavailable";
  const a = order("a", first),
    b = order("b", second);
  const result = contractAdvisories([a, b], a);
  if (result.truncated) return "unavailable";
  if (result.findings.some((f) => f.result === "advisory")) return "advisory";
  if (result.findings.some((f) => f.result === "inconclusive")) return "inconclusive";
  return "none";
}
