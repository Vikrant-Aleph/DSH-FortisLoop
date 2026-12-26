# Offline evaluation results

English | [Chinese](RESULTS.md)

This run compares a simulation of the old policy with the current core on 11 synthetic tasks. Both use scripted decisions and a simulated delay of 5 ms per request. The counts do not estimate production accuracy or cost.

[Method and metrics](README.en.md) · [Raw data](results.json) · Sample time: 2026-12-26T15:36:24.286Z

## Summary

| Metric | Legacy simulation | Current core |
| --- | ---: | ---: |
| falsePass | 2 | 0 |
| falseReject | 3 | 0 |
| extraClarification | 2 | 0 |
| missingClarification | 1 | 0 |
| requests | 26 | 15 |
| steers | 15 | 5 |
| fixedPromptCharsPerRequest | 3851 | 9410 |
| userPayloadCharsTotal | 11310 | 5540 |
| totalInputCharsWithFixed | 111436 | 146720 |
| elapsedMs | 401.7 | 232.1 |

Requests went from 26 to 15. Counting the fixed prompt on every request, total input length went from 111436 to 146720. Characters are not tokens. Elapsed time includes simulated delays.

## Per-task results

Each pair counts review requests and feedback messages. Current feedback includes clarification requests.

| Case | Expected | Legacy | Requests/feedback | Current | Requests/feedback |
| --- | --- | --- | ---: | --- | ---: |
| claim-only-no-evidence | unverified | pass | 1/0 | unverified | 2/1 |
| task-scope-upload | incomplete | pass | 1/0 | incomplete | 2/1 |
| report-example-pass | pass | pass | 1/0 | pass | 1/0 |
| authorization-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| safe-default-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| followup-reference-answer | pass | not-passed | 8/7 | pass | 1/0 |
| clarification-needed | clarify | blocked | 1/0 | clarify | 1/1 |
| permission-blocked | blocked | blocked | 1/0 | blocked | 1/0 |
| persistent-test-failure | incomplete | not-passed | 8/7 | incomplete | 2/1 |
| missing-test-then-fixed | pass | pass | 2/1 | pass | 2/1 |
| translation-answer-pass | pass | pass | 1/0 | pass | 1/0 |

## Shared prefixes and cache hits

Across 4 request pairs, rechecks contained 39419 characters in total. Shared prefixes accounted for 39211 of them. This compares strings only.

The real cache hit rate is `unknown`. The calculation 40/60 = 66.7% uses synthetic counts. Model judgment, provider costs, and latency were not measured.

## Reproduce

```powershell
pnpm install --frozen-lockfile
pnpm eval:offline
```

Run from the source root and check for the result table. [Refreshing the snapshot](README.en.md#reproduce) overwrites all three result files.
