# Function cross-contract held-out review decisions

Before freezing expectations or executing extraction, two isolated, tool-disabled AI calls reviewed the twenty synthetic cases. The packet contained only source snapshots, requests and revisions; it omitted provisional labels and predictions. The exact prompts, reviewer outputs, usage and packet hash are in `cross-function-heldout-review-audit.json`. This is blinded AI review using the same model family, not independent human validation.

The reviewer agreed with all provisional targets, relationships, expected findings, call or JSX locations and provider-order scopes. For h04, h07, h14 and h18 it returned the local import alias `selected` as the consumer symbol, while its own explanations identified the original exported symbol. The import declarations explicitly map that alias to the canonical exported function, so the provisional canonical declaration and symbol are retained. The reviewer often cited paths with line numbers; labels retain the underlying repository-relative file paths. The unspecified resulting signature in several change requests supports only an inconclusive potential dependency, not a definite incompatibility.

Expectations were frozen after this source-based reconciliation and before extraction. The fixtures are synthetic snapshots and their labels are not independent human judgments.
