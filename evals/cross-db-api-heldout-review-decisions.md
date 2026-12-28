# Database-to-API held-out review, before execution

The reviewer received only `cross-db-api-heldout-review-packet.json`: synthetic source files, requests, and revision. It received neither the provisional expectations nor predictions. It was an isolated AI reviewer, not a human or an independently trained model family. The complete review prompt, model configuration, response, token usage, and packet hash are in `cross-db-api-heldout-review-audit.json`. The review predates expectation freezing and extraction execution. Its evidence fields contain descriptions, not consistently literal paths; the paths in the labels were checked against the supplied snapshot, not independently verified by the reviewer.

The reviewer agreed on outcomes for h01–h13 and h16–h19. It identified ambiguities in h03, h04, h05, h06, h07, h08, h10, h11, h17 and h18; those prevent stronger compatibility conclusions and do not establish a different Phase 3 advisory outcome. In particular, some synthetic ORM/join examples do not specify result cardinality, and h06 omits an explicit handler argument. These are limitations of the synthetic examples.

The following judgments differ in terminology or concern incomplete evidence:

- **h13:** The reviewer calls the changed-table relationship missing because the changed table differs from the API query. The API-to-database link itself is established by the query and response, while the separate table identity establishes a non-match against the change. The expected relationship metric scores that link; the expected advisory is none.
- **h14–h15:** The reviewer calls the cross-order relationship and finding uncertain because the logical database alias is absent. The expected result is missing identity evidence and no emitted finding, not an established safe non-match. No resolved link should be credited.
- **h20:** The reviewer correctly notes that the opaque query does not establish the origin of `row.amount`. The source does establish that the query reads the identified table. The expected link therefore uses unknown operation, partial coverage, and no invented column-to-output mapping; the expected finding is inconclusive. Omitting this partial table-level link is an extraction disagreement, not proof that a mapping exists.

The labels are frozen after this reconciliation. An inconclusive advisory means review needed; it is not a definite incompatibility claim. The reviewer did not independently validate every schema attribute or exact evidence path, and its verdicts must not be treated as human validation.
