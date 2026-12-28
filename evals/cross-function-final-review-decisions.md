# Final function cross-contract held-out review decisions

Before freezing and extraction, two isolated tool-disabled AI sessions reviewed the twenty synthetic source snapshots and requests without provisional labels or historical predictions. The review packet, exact prompts, raw judgments and usage are retained in `cross-function-final-review-audit.json`. This is blinded AI review using the same model family, not independent human validation.

The reviewer agreed with the provisional function identities, direct/transformed/wrapper relationships, expected findings, request scope and site locations in f01–f18. Several planned changes leave their resulting signatures unspecified; the appropriate matched outcome is an inconclusive potential dependency, not a definite incompatibility. The reviewer cited supporting paths, sometimes with line numbers; the final labels use repository-relative paths.

In f19 and f20 the callback resolver and resulting identity are unavailable. The reviewer classified each relationship as missing and its finding as uncertain. The matcher emits no cross finding without an evidenced link; the final expectation therefore records no emitted finding with missing evidence, not an established non-match or proof of safety. The `functionSymbol` field in these labels identifies the provider's changed function for scoring the provider order, not a claimed callback identity. The component use may omit a callback link or report an unresolved identity without an invented symbol.

Expectations were frozen after this source-based reconciliation and before extraction. Synthetic examples and AI judgments are not independent human validation and do not verify real deployments.
