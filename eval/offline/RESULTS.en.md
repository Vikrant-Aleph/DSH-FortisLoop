# Offline evaluation results

English | [Chinese](RESULTS.md)

This run compares a simulation of the old policy with the core build used at runtime on 11 synthetic tasks. Both use scripted decisions and a simulated delay of 5 ms per request. The results apply to the build and cases sampled; they do not estimate real-model accuracy or production cost.

[Method and metrics](README.en.md) · [Raw data](results.json) · Sample time: 2026-12-27T20:07:18.824Z

## Summary

The four error counts use all tasks as the denominator; categories can overlap. Requests and feedback are totals. See the [metric definitions](README.en.md#read-the-results) for characters and elapsed time.

| Metric | Legacy simulation | Core in snapshot |
| --- | ---: | ---: |
| falsePass | 2/11 | 0/11 |
| falseReject | 3/11 | 0/11 |
| extraClarification | 2/11 | 0/11 |
| missingClarification | 1/11 | 0/11 |
| requests | 26 | 33 |
| steers | 15 | 23 |
| fixedPromptCharsPerRequest | 3851 | 5332 |
| userPayloadCharsTotal | 11310 | 28928 |
| totalInputCharsWithFixed | 111436 | 204950 |
| elapsedMs | 389.4 | 507.9 |

Requests went from 26 to 33 and feedback messages from 15 to 23. Counting the fixed prompt on every request, total input length went from 111436 to 204950. Characters are not tokens. Elapsed time includes simulated delays.

## Per-task results

Each pair counts review requests and feedback messages. Current feedback includes clarification requests.

| Case | Expected | Legacy | Requests/feedback | Current | Requests/feedback |
| --- | --- | --- | ---: | --- | ---: |
| claim-only-no-evidence | unverified | pass | 1/0 | unverified | 8/7 |
| task-scope-upload | incomplete | pass | 1/0 | incomplete | 8/7 |
| report-example-pass | pass | pass | 1/0 | pass | 1/0 |
| authorization-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| safe-default-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| followup-reference-answer | pass | not-passed | 8/7 | pass | 1/0 |
| clarification-needed | clarify | blocked | 1/0 | clarify | 1/1 |
| permission-blocked | blocked | blocked | 1/0 | blocked | 1/0 |
| persistent-test-failure | incomplete | not-passed | 8/7 | incomplete | 8/7 |
| missing-test-then-fixed | pass | pass | 2/1 | pass | 2/1 |
| translation-answer-pass | pass | pass | 1/0 | pass | 1/0 |

## Shared prefixes and cache hits

Across 22 request pairs, rechecks contained 138678 characters in total. Shared prefixes accounted for 135823 of them. This compares strings only.

The real cache hit rate is `unknown`. The calculation 40/60 = 66.7% uses synthetic counts. Model judgment, provider costs, and latency were not measured.

## Reproduce

```powershell
pnpm install --frozen-lockfile
pnpm eval:offline
```

Run from the source root and check for the result table. [Refreshing the snapshot](README.en.md#reproduce) overwrites all three result files.
