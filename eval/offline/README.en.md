# Offline evaluation: how two review policies handle the same tasks

English | [Chinese](README.md)

[Per-task results](RESULTS.en.md) · [Raw data](results.json) · [Review protocol](../../docs/architecture.en.md#protocol) · [Project home](../../README.en.md)

Given the same conversation and tool records, would the old policy simulation and the current core accept the work, request evidence, or ask the user for a decision? All 11 tasks are synthetic. The evaluation needs no model provider or API key.

In `missing-test-then-fixed`, both sides pass after two requests and one feedback message. In `persistent-test-failure`, the legacy policy uses all 8 requests and 7 feedback messages and ends `not-passed`; the current core also exhausts 8 reviews and 7 feedback messages and retains the more specific `incomplete` verdict. The runner drives the current core to its real terminal state; compare **the final decision**, **the evidence quality behind it**, and **the requests spent**. In this snapshot the current core totals 33 requests/23 feedback messages versus the legacy 26/15; it keeps gathering evidence and reduces false passes and rejects. This is not a live cost comparison.

## <a id="reproduce"></a>Run the evaluation or refresh the snapshot

Use Node.js 24.22.3 and pnpm 11.28.5 in a source checkout containing `eval/offline-evaluate.mjs`. From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm eval:offline
```

| Goal | Command | Result |
| --- | --- | --- |
| Inspect a fresh run | `pnpm eval:offline` | Builds and prints the Chinese Markdown report followed by `JSON_RESULT` and JSON. Leaves snapshots unchanged. |
| Check an existing build | `pnpm eval:offline:check` | Reads `dist/core/` directly. `--quiet` suppresses JSON only. Run `pnpm build` first after source changes. |
| Refresh the saved results | `pnpm eval:offline:report` | Builds and overwrites `results.json`, `RESULTS.md`, and `RESULTS.en.md` in this directory. Review all three diffs before committing. |

**Check that a table actually appears.** The script compares file URLs as strings and can exit without running on POSIX or in paths that need URL encoding. If you get a successful exit without a table, run `pnpm build` and invoke the evaluation and assertions explicitly:

```sh
node --input-type=module -e "import { runOfflineEvaluation, assertOfflineEvaluation } from './eval/offline-evaluate.mjs'; const result = await runOfflineEvaluation(); assertOfflineEvaluation(result); console.log(result.corpusSize, result.after)"
```

This prints the case count and current totals without writing snapshots. Set `FORTISLOOP_OFFLINE_LATENCY_MS` to change the simulated delay from its default of 5 ms per request. Compare decisions and counts across runs. Expect `generatedAt` and `elapsedMs` to vary.

## What runs on each side

| | `before`: legacy simulation | `after`: current core |
| --- | --- | --- |
| Input | Requirements come only from current-turn `source=user` text. Tool records still use the current snapshot logic. | `buildEvidenceSnapshot` selects the task scope. `buildVerifierUserMessage` builds the model input. |
| Decision | `legacyJudge` simulates `pass`, `revise`, and `blocked`. It has no clarification verdict or special handling for a user delegating a choice. | `newJudge` reads the serialized input and scripts a response. `runVerification` parses the five fields and applies the test evidence rules. |
| Loop | The script allows 8 reviews and 7 feedback messages. | `FortisLoopController` runs up to 8 reviews and 7 automatic remediation messages in one turn until a pass, another terminal state, or budget exhaustion; clarification waiting follows the controller rules. |

This comparison does not run two released plugins. The decision policies differ, so a change cannot be attributed to a prompt alone. The `after` side invokes the current core's `runVerification` direct-stream protocol path, not the Host's spawned-subagent path. No real main Agent runs the example commands, and the script does not supply the host file reader. Use the [host tests](../../CONTRIBUTING.en.md#tests-and-checks) to exercise the subagent tools/permissions, packaged entry, and DSH integration.

## Read the results

Cases cover unsupported claims of success, failing tests, a passing rerun, translation, and a multi-turn report export with an option reference, monthly scope, a switch back to CSV, an upload restriction, and an unrelated earlier task. Other cases distinguish delegated choices and safe defaults from missing decisions and external permissions.

| Metric | Counting rule |
| --- | --- |
| `falsePass` / `falseReject` | A non-pass expectation ends in `pass` / an expected `pass` is not accepted. |
| `extraClarification` | The current core returns `clarify` when not expected. A legacy `blocked` counts only if the expected result is neither `clarify` nor `blocked`. |
| `missingClarification` | The expected result is `clarify` but the final state differs. A legacy `blocked` is not a clarification. |
| `requests` / `steers` | Review requests / messages to the main Agent. Current messages include clarification requests as well as repairs. |
| `fixedPromptCharsPerRequest` / `userPayloadCharsTotal` | Fixed prompt length per request / sum of all user payload lengths. The legacy prompt length is a constant. |
| `totalInputCharsWithFixed` | Includes the fixed prompt on every request. The current side also counts two separating newlines. These are JavaScript string lengths, not bytes, tokens, or charges. |
| `elapsedMs` | Local elapsed time including simulated waits, not live model latency. |

`prefixOnly` measures how much of each recheck string matches the beginning of the preceding request. The real cache hit rate is `unknown` offline. At runtime, `FortisLoop review cache summary` divides cache reads by the sum of cache reads, writes, and uncached input. A zero denominator or missing input bucket gives `unknown`. See [logs and diagnostics](../../docs/usage.en.md#logs-and-diagnostics).

The assertions check the four error counts, relative request and feedback totals, shared prefixes, and markers for unmeasured results. They do not check every non-pass state against its exact expected label. Inspect `groundTruth`, `state`, and `outcome` by case ID in `rows`. Zero counted errors do not establish live model accuracy.
