import { typeAdvisories, type TypeReference } from "../rooms/type-contracts.ts";
import type { Order } from "../rooms/types.ts";
import type { PairOutcome } from "./extraction-pairs.ts";

function order(id: string, refs: TypeReference[]): Order {
  return {
    id,
    title: id,
    owner: id,
    after: "",
    acceptance: "",
    done: false,
    artifact: "",
    intent: { files: [], topics: [], needs: [], provides: [], typeContracts: refs, until: 1, priority: {} },
  };
}
export function typePairOutcome(first: TypeReference[] | undefined, second: TypeReference[] | undefined): PairOutcome {
  if (!first?.length || !second?.length || !first.some((a) => second.some((b) => a.role !== b.role)))
    return "unavailable";
  const a = order("a", first),
    b = order("b", second),
    result = typeAdvisories([a, b], a);
  if (result.truncated) return "unavailable";
  if (result.findings.some((f) => f.result === "advisory")) return "advisory";
  if (result.findings.some((f) => f.result === "inconclusive")) return "inconclusive";
  return "none";
}
