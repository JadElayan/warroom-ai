# API extraction comparison

These synthetic results use `gpt-6.1-terra`, medium reasoning, neutral order IDs, an ephemeral read-only sandbox, and the same cases for both instruction variants. Each split contains 12 labeled references and four abstention controls. Reference identity is service, method, route and role; fields, completeness, impact and evidence are separately scored. Labels were authored before the neutral-ID runs but are not independently reviewed.

| Split       | Instructions |  TP |  FP |  FN | Fields | Completeness | Evidence | Appropriate abstentions | Exact cases |
| ----------- | ------------ | --: | --: | --: | -----: | -----------: | -------: | ----------------------: | ----------: |
| Development | Original     |  12 |   8 |   0 |   8/12 |         9/12 |    12/12 |                     4/4 |        6/16 |
| Development | Improved     |  12 |   0 |   0 |  12/12 |        12/12 |    12/12 |                     4/4 |       16/16 |
| Held-out    | Original     |  12 |   8 |   0 |   5/12 |         7/12 |    12/12 |                     4/4 |        5/16 |
| Held-out    | Improved     |  12 |   0 |   0 |  12/12 |        12/12 |    11/12 |                     4/4 |       15/16 |

The original instructions commonly yielded extra consumer references during provider tasks, reported old and new consumer fields instead of only planned uses, and listed current fields for unchanged or unspecified provider impact. The held-out improved run's sole labeled mismatch was `shipping-consumer-existing`: it cited `shipping.ts` instead of `shipping-ui.ts`. That service file establishes the endpoint and response but does not establish the consumer's use. Schema failures, execution errors and inappropriate abstentions were zero in these 64 completed comparisons.

| Split       | Instructions | Input tokens | Cached input tokens | Output tokens | Median latency | p95 latency |
| ----------- | ------------ | -----------: | ------------------: | ------------: | -------------: | ----------: |
| Development | Original     |      194,536 |             163,840 |         2,005 |         5.35 s |      7.17 s |
| Development | Improved     |      198,004 |             161,536 |         1,035 |         4.33 s |     13.46 s |
| Held-out    | Original     |      194,549 |             161,536 |         1,960 |         5.46 s |      7.04 s |
| Held-out    | Improved     |      198,003 |             161,536 |         1,044 |         4.11 s |      5.01 s |

Cached input is part of input tokens, not additional usage. The earlier exploratory runs exposed answer-bearing case IDs and are excluded. Their 76 saved responses used 932,078 input tokens, including 757,504 cached input tokens, and 6,631 output tokens. Partial failed requests without usage records are not included.

The 32 cases reuse eight task patterns across four small services; held-out services differ, but task patterns are similar and some preliminary held-out outcomes were seen during the invalid ID-leaking run. They do not establish generalization or a 100% real-world accuracy claim. Raw synthetic predictions are in the adjacent JSONL files. The original four-case pilot did not retain raw predictions, so its individual errors cannot be reconstructed.

## Pending branch integration

The pending `chinmay/conflict-evals` branch and this branch both derive from `f1b31ef` and both bump the plugin to `2.7.1`. The pending branch head reviewed was `8b40316`. Both change generated `dist/hook.js` and `dist/server.js`, which conflict in a three-way file comparison. After the pending branch's integration order is decided, combine source changes, bump the installed plugin version beyond the version already merged, regenerate the committed bundles, and rerun all checks. Neither branch was merged or rebased for this work.

## Separate paired advisory evaluation

The frozen improved evaluation guidance was run on five pre-labeled consumer/provider pairs, with ten independent requests. The inputs contained synthetic fixture snapshots and neutral order IDs; pair labels and expected outcomes were not sent to the agent. Codex used `gpt-6.1-terra`, medium reasoning, an ephemeral read-only sandbox, disabled shell and web search, and no MCP servers. The local evaluator supplies an expanded guidance summary and an evaluation-only `abstained` field; it does not exercise the exact deployed prompt or a live room tool call.

| Pair                     | Expected     | Actual       |
| ------------------------ | ------------ | ------------ |
| Breaking dependency      | Advisory     | Advisory     |
| Compatible provider      | None         | None         |
| Compatible addition      | None         | None         |
| Unrelated endpoints      | None         | None         |
| Missing service identity | Inconclusive | Inconclusive |

All five end-to-end outcomes matched; zero pairs were unavailable. Separately, literal extraction identity precision and recall were 9/10. One consumer used `/profiles/{id}` where the label used `/profiles/:id`; both are accepted route-template syntaxes, but the matcher deliberately treats different notations as ambiguous. Service, method, role, fields, impact, completeness and evidence matched all ten labels. There were no schema failures or execution errors. The run used 123,544 input tokens (100,096 cached), 739 output tokens, and 43.610 seconds of summed request latency. Raw synthetic outputs and per-request usage are in `paired-improved.jsonl`.

These pairs are a small, manually labeled evaluation and do not establish broad accuracy. They do not eliminate the extraction-guidance and deployment-context differences described above. The existing 32-case extraction set contains no paired outcomes and its accuracy figures must not be read as end-to-end advisory accuracy.
