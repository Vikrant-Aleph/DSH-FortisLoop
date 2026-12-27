# Architecture

English | [Chinese](architecture.md)

DSH-FortisLoop is a DeepSeek Harness Host plugin that runs when the main Agent is ready to end a turn normally. It selects evidence from session events and the workspace, then starts an independent verifier subagent through DSH's `subagents` service and its `spawn` provider. The subagent inherits the main Agent's tools and run permissions, does not replay the main Agent's history, and performs no task edits; it judges the evidence, the plugin validates that judgment and decides whether to send feedback, and the same main Agent still makes changes and asks the user questions.

**Available since v0.1.0-beta.6:** While enabled, the plugin adds an action-review prompt (`fortisloop-action-review`) to the main Agent through DSH's native `systemPrompt.section`. It asks the main Agent to submit work for verification before a hard-to-reverse action such as publishing a release, deploying, or sending externally, and to proceed under the original authorization only after that content passes; a version tag push that triggers a release must also be reviewed beforehand. If an executed action needs changes, the user must confirm before rework, republishing requires separate authorization, and the version is never bumped automatically. The verifier subagent does not receive this prompt. It is a soft prompt-level constraint, not tool interception; it adds no manual review API and does not replace the existing stop-time verification flow; existing budgets and permissions are unchanged.

Consider the scripted cart scenario in `tests/host/fortisloop-host.test.ts`: the user asks for a shipping fix and a regression test. There is one `turn/start` and one `turn/end`:

| Event within the turn | Decision | Entries added to the history |
| --- | --- | --- |
| The main Agent writes a file and says the fix is complete at its first stop. | No test follows the change. The verifier returns `UNVERIFIED` and the controller sends feedback to verify first. | `reviewing` → `unverified` |
| The main Agent runs the test and stops again. | A fresh snapshot is checked against all requirements still in force. The model returns `PASS`, the test evidence qualifies, and the controller sends no further message. | `reviewing` → `passed` |

The **next normal stop** triggers the recheck. Even if the first response had been `PASS`, the local [test gate](#test-gate) would have caught the missing evidence. A pass means the selected evidence supports the request. It does not prove correctness.

### 30-second data flow

1. **Stop entry**: `agent/turn-stopping` reaches the Host adapter; the adapter first evaluates the [multi-Agent passive gate](#multi-agent-gate) with the optional `subagents.rootOf`, `listDescendants`, `agents.get`, and active runs, deferring without consuming allowance while related work remains; `FortisLoopController` then checks the main-Agent identity, turn, real user input, budgets, and waiting state.
2. **Evidence snapshot**: `src/core/evidence.ts` selects current-task requirements, tool records, and answer text and reads changed files on demand; `src/core/prompt.ts` serializes them in a fixed order without volatile session, turn, or attempt metadata.
3. **Independent check**: `verifyWithHost` starts a fresh child through `subagents.startActivation` on `spawn`. It inherits the parent's tools, run permissions, preset, and model route, and receives one initial task message beginning with the fixed `VERIFIER_SYSTEM_PROMPT` followed by the `<fortisloop-verification-input>` material fence. The main-Agent history is not replayed.
4. **Activity and verdict**: the child's real reasoning and tool actions enter `reviewing` activities through `session/event`. When it finishes, `src/core/verdict.ts` validates the five-field JSON and applies the test gate. The controller publishes status and, while budget remains, uses `agent.steer()` to have the same main Agent repair or obtain evidence; only the next normal stop triggers a recheck.
5. **Presentation and telemetry**: `GET /api/fortisloop.status` supplies Web status rows with status and history; `FortisLoop review metrics` and `review cache summary` log only counters, durations, and cache metrics, never payload text.

**Core invariants (confirm before changing code)**: each turn allows at most 8 reviews and 7 automatic remediation messages; business verdicts are only `PASS` / `INCOMPLETE` / `UNVERIFIED` / `NEEDS_CLARIFICATION` / `BLOCKED`; there is no plugin-imposed timeout or output-character cap; every review is a fresh child Agent; inherited tools/permissions and read-only checks are prompt-level constraints, not a plugin-enforced read-only sandbox; per-turn budgets are released with `(sessionId, turn)`, while clarification memory persists per session across turns. The multi-Agent passive gate only decides when overall verification runs; it changes none of these budgets, the `enabled` setting, or the action-review prompt.

| Question | Code entry points | Related tests under `tests/unit/` |
| --- | --- | --- |
| [Why was a review skipped or discarded?](#stop-hook) | `src/index.ts`, `src/core/config.ts`, `FortisLoopController.handleTurnStopping` | `host-waiting.test.ts`, `controller-lifecycle.test.ts` |
| [Why is verification deferred or discarded in multi-Agent collaboration?](#multi-agent-gate) | `src/index.ts` (`classifyPassiveGate`, `selectRelevantSubagentRuns`, `evaluatePassiveGate`), `src/core/evidence.ts`, `src/core/controller.ts` (`invalidateInFlight`) | `passive-gate.test.ts`, `evidence.test.ts`, `controller.test.ts` |
| [Which requirements and files reached the model?](#snapshot) | `src/core/evidence.ts`, `src/core/prompt.ts` | `evidence.test.ts`, `prompt.test.ts` |
| [How does a verdict become a public status?](#protocol) | `src/index.ts` (`verifyWithHost`), `src/core/prompt.ts`, `src/core/verdict.ts`, `src/core/types.ts`; `src/core/review.ts` is the legacy direct-stream path kept for offline/unit tests | `verdict.test.ts`, `review.test.ts` (legacy direct-stream parsing), `host/fortisloop-host.test.ts` |
| [Why did repairs stop or another question appear?](#controller) | `src/core/controller.ts`, `src/core/feedback.ts` | `controller.test.ts`, `feedback.test.ts` |
| [Where did the review fail?](#failures) [Which text leaves the workspace?](#data-boundaries) | `src/index.ts`, `src/core/redact.ts`, `src/core/text.ts` | `review.test.ts`, `text.test.ts` |
| How do I check the [Web rows](#status-route) and [usage logs](#metrics)? | `client/client.js`, `src/core/metrics.ts` | `client.test.ts`, `metrics.test.ts` |

See the [README](../README.en.md) for installation, [Usage](usage.en.md) for day-to-day operation, and [Compatibility](#compatibility) for version and test coverage.

## <a id="stop-hook"></a>Stop hook and result lifetime

The Host adapter in `src/index.ts` registers Cordis listeners in `apply`. It passes events, a read-only file reader, `verify`, `steer`, and `isCurrent` to the DSH-independent controller. The plugin declares no required dependency (`inject = []`); at verification time it looks up the optional `subagents` service and its `spawn` provider to start a child Agent, and the optional `agents` registry to read its activity and usage. The optional `connection` service supplies the Web route; optional `sessionProjections` supplies waiting and usage signals. When the subagent service or provider is missing, verification ends with a `request-failed` error and does not fall back to a shared request.

`resolveConfig` recognizes one boolean key, `enabled`. Missing config, `null`, and `{}` enable the plugin by default. An invalid config type or a non-boolean `enabled` fails activation. With `enabled: false`, the controller returns before building the verification snapshot, making a request, publishing review status, or sending feedback. Host listeners remain mounted and can still observe events and cache tool outcome metadata.

### Event sources

| Event | Adapter behavior |
| --- | --- |
| `session/event` | Handles lifecycle and usage readings at `turn/start` and `turn/end`. Matches `tool/call` with `tool/result` by call ID. A successful `ask_user_question` result not marked `pending` signals a reply. |
| `tools/result` | Caches final `isError` and optional `exitCode` by Agent and call ID, up to 512 entries per Agent. These supplement session records; they do not supply question text. |
| `agent/inbox/inserted` | `user` and `user-question-reply` invalidate an in-flight review and enter [clarification handling](#clarification). The plugin's own `fortisloop-review` source does not count as user input. |
| `agent/turn-stopping` | Awaited before `turn/end`. Captures `agent.session.seq` as `boundarySeq`, reads `snapshotEvents()`, and hands the decision to the controller. |
| `agent/disposed`, `session/disposed` | Abort work and clear the session's tasks, clarifications, latest statuses, and histories. On unload the plugin stops accepting work, aborts all requests, and awaits active hooks. The optional route is unregistered with its Cordis scope. |

### When a stop is skipped

1. `isMainAgentHeader` excludes sessions with `origin` set to `subagent` or `side`, or `delegationDepth > 0`. Missing optional header fields are allowed. Cancelled and errored main turns bypass the normal stop path. An aborted stop signal or `max-tokens` in this turn's `assistant/message` or `assistant/attempt` stream also skips review.
2. A non-empty question in `userQuestions.active` with `state: 'open'` (or no `state` in a legacy entry) means the main Agent is waiting for the user. A `continued` entry, missing projection, or failed lookup does not signal a wait. The plugin checks its own pending questions separately. A question mark in the reply does not start a wait.
3. An ordinary turn still needs a matching `turn/start` and real user input for this turn; plugin feedback, scheduled or goal continuations, and similar automatic continuations do not count as real user input. A settlement-continuation turn containing only `subagent-settled`/`agent-message` notices and no human input may build a snapshot under the [multi-Agent gate](#multi-agent-gate), anchored to the most recent real user task requirements. If snapshot construction throws or returns `null`, the controller skips the review. An existing task must also pass the [budget and duplicate-stop checks](#controller).
4. In multi-Agent collaboration, a root-Agent stop must also pass the [passive gate](#multi-agent-gate): related subagents or descendants still working, unprocessed settlement messages in the root inbox, or an async recheck after review that finds new events or working state defer the turn or discard the attempt; when gate queries fail, the existing flow applies.

The controller increments `reviewCount` and publishes `reviewing` before awaiting the request. New user input, a turn ending, a later turn starting, or disposal can abort it. Starting the verifier appends `subagent/catalog` bookkeeping events to the parent session; `isCurrent()` is async, re-runs the gate query after verification returns, and tolerates only the `subagent/catalog` addition for this review's reserved verifier `childId`; any other new main-session event invalidates the result. On return, the controller also checks task identity, cancellation signals, and `isCurrent()`, so an old judgment cannot steer new work.

## <a id="multi-agent-gate"></a>Passive verification gating in multi-Agent collaboration (v0.1.0-beta.6)

The passive gate is attached only to the root Agent's `agent/turn-stopping`. It starts no child, changes no budget, and does not clear subagents that have already started; an already-started review still counts against the budget. Each stop first reads the optional `subagents.rootOf(agent)` (when present, requiring `rootOf(agent) === agent`) and `subagents.listDescendants(rootSessionId, signal)`; subagent, side-chat, and `delegationDepth > 0` sessions remain excluded by `isMainAgentHeader`.

To decide whether to defer, the adapter combines:

- **Unprocessed root inbox**: while the root Agent's inbox (`nextStep`, `nextTurn`) still holds messages sourced from `subagent-settled` or `agent-message`, defer.
- **Active run tracking**: while enabled, the plugin maintains runs from `subagent/start` and `subagent/end` (`runId`, direct child id, parent session, and whether local). Only runs and descendants under this root's subtree, and not the child reserved by this review or its descendants, participate; external runs (`local: false`) count as working.
- **Local Agent status**: for relevant local runs, read status through the optional `ctx.agents.get(id)`. `idle` with parked `nextStep`/`nextTurn` input in the inbox does not count as working; `idle` without parked input counts as settling and defers; `running` or starting (an active run published before its Agent is registered or found) also defers. Cataloged local descendants still `running` also defer, covering missed lifecycle events; a directory row that is only an idle resident does not count as working. Completed, failed, or canceled subagents no longer have active runs and do not block verification.
- **Allow**: when no related work remains and the root inbox has none of those unprocessed messages, continue into the existing verification flow.

`isCurrent()` supports an asynchronous implementation. After verification returns, the controller awaits it again before ruling: the adapter first confirms the root session has no new events other than the `subagent/catalog` of this review's reserved `childId`, then runs the same gate query again. If new events, an aborted signal, or gate state showing work arrives during the wait or after the query, the result is discarded. `session/event` invalidates an in-flight review early: a new root-session event other than the reserved verifier `subagent/catalog` calls `invalidateInFlight`; `agent/inbox/inserted` sourced from `subagent-settled` or `agent-message` invalidates it too. An attempt already started is not refunded on invalidation, and a stale verdict is never published. The verifier child's `childId` is reserved with `randomUUID()`, registered before `startActivation`, and removed after the async recheck; it and its descendants do not participate in the gate, and only this reserved child's `subagent/catalog` is tolerated by `isCurrent()`.

When the root Agent handles a subagent settlement result, the turn may contain only `subagent-settled` or `agent-message` messages and no new human input. `buildEvidenceSnapshot` allows evidence for such a turn and follows the task's most recent real-user requirement chain; settlement notices are not requirements, and the snapshot still returns `null` when history contains no real user requirement. For such a settlement-continuation snapshot, the contiguous `taskTurns` from the selected chain's earliest anchored turn through the current turn are all included: an intermediate root handling turn with only settlement notices and no requirement entry still contributes its root tool, change, and test records. Verification starts a fresh subagent through `verifyWithHost`; the plugin does not merge the subagents' own tool and test records, so overall verification relies on the root Agent's final answer, root-session records, and the workspace. The gate adds no model call or timed polling; it reads only host events and optional queries. The budget of 8 reviews and 7 feedbacks per turn, the `enabled` setting, permissions, and the action-review prompt are unchanged; disabled plugins run no gate query.

Limits:

- Only empirically verified on DSH `0.3.0-rc.5`, the pinned dev dependency. DSH has no public API listing subagents that are still starting; the gate only sees published `subagent/start`/`subagent/end` active runs and the `listDescendants()` directory. A normal `subagent` tool call awaits startup before returning, so an ordinary stop boundary does not fall in this window; if a host triggers a stop there, the gate cannot see a starting session not yet in events or the directory.
- DSH still reports a local subagent waiting for a user answer as `status: 'running'`. The gate treats it as working and defers verification for the root turn; this does not lock the UI or stop the root Agent from ending the turn, but it can delay the verdict.
- When optional DSH APIs are missing, a call fails, or it throws (`listDescendants`, `agents.get`, `rootOf`, etc.), the plugin logs one fixed warning and falls back to the existing stop-time verification behavior. This applies to the gating query before the stop and to the `isCurrent()` recheck after verification returns: when the gate is unavailable during the recheck, it does not block the verdict from being ruled on, so the gate offers no absolute guarantee. If `rootOf` is missing or throws, only `isMainAgentHeader` and the existing flow apply. A failed query never rejects the original flow.
- Active runs are maintained only from `subagent/start`/`subagent/end` events observed while the plugin is enabled, and only in memory. Runs started before a plugin reload may lack their start event; external subagents have no local Agent state to inspect and rely on those two event kinds. Cataloged local descendants still `running` are found by status lookup; other reload or cold-resume windows remain known residuals.

## <a id="snapshot"></a>From session events to model input

### How requirements carry across turns

`buildEvidenceSnapshot` takes the current turn from its last matching `turn/start` up to, but excluding, the corresponding `turn/end`. Real input includes `user` and `user-question-reply` messages and successful `ask_user_question` results with matching question definitions and usable answers. Structured replies contribute selections and custom text, with question text matched by ID. Empty skips are not choices. If no structured answer can be extracted from a `user-question-reply`, the original message text is used.

`selectCurrentTaskEntries` starts with all requirements from this turn. Only if every entry is a continuation, correction, reference, or answer does it walk back to the first substantive request, then sort by event sequence. The controller can include plain-text clarification answers in this chain via `answerTurns`. Otherwise, shared topic words do not bring earlier turns into scope. On the ordinary path, the turns represented by the selected entries plus the current turn define where to look for tools and deliverable text; for a settlement-continuation snapshot containing only `subagent-settled`/`agent-message` subagent notices/messages, the lookup uses the contiguous range (`taskTurns`) from the selected requirement chain's earliest anchored turn through the current turn, so root tool, change, and test evidence from intermediate settlement-handling turns is included without bringing in earlier tasks.

For example, the user says “export the report with Chinese headers and no upload.” The main Agent offers “1. CSV, 2. JSON”. The user replies “the second”, adds “also, export only this month”, then switches the format back to CSV. The plugin preserves the user's words in order and attaches `Selected from the preceding main-Agent options: option 2 = JSON` to “the second”. The system prompt tells the model to replace only the conflicting format choice and keep the month, Chinese headers, and prohibition on uploading.

`context` explains a reference; it cannot impose a requirement. A recognized ordinal retains only the selected option. For a reply like “as you suggested”, the plugin looks for an explicit proposal sentence in the immediately preceding question or options message and omits the context if it cannot isolate one. A follow-up written as a standalone request can lose earlier constraints. Use continuation markers such as “only”, “also”, or “keep”, or restate the constraints. The plugin does not claim perfect semantic requirement rewriting and makes no extra model call to merge history.

### Snapshot and transmitted fields

`buildVerifierUserMessage` serializes the fields in this order. It does not forward the internal `EvidenceSnapshot` wholesale: event sequences, evidence IDs, language, and the test gate stay local.

| Field | Source and limits |
| --- | --- |
| `requirements` | The last 24 selected requirements, each with up to 4,000 characters of `text` and an optional `context` of up to 1,600 characters. Falls back to internal user records if the snapshot lacks this field. |
| `priorClarifications` (optional) | Outstanding questions, reasons, options, and optional recommendations that help interpret the latest answer. |
| `objectiveEvidence` | Only `tool`, `call`, `ok`, `change`, `test`, `testOutcome`, and `output` from tool records. Call summaries are capped at 400 characters, outputs at 1,200. Counts replace non-text blocks. |
| `artifacts` (optional) | At most 6 files, each with a `path` of up to 500 characters and `content` of up to 4,000. `truncated: true` marks a partial read or clipped content. |
| `deliverable` (optional, last) | For writing, translation, explanation, or Q&A, the last non-empty assistant text in scope, up to 12,000 characters. Actual execution instructions take precedence in `isAnswerTask`; the Agent's self-assessment is not execution evidence. |

The internal evidence list also includes current-turn user and assistant excerpts capped at 3,000 and 2,000 characters respectively. Trimming targets at most 80 records and reserves 512 characters out of a 32,000-character serialization budget. This budget applies to internal records, **not the entire model input**. Requirements, files, and deliverable text have separate limits.

`classifyToolCall` recognizes changes by tool name and arguments. Artifact candidates come from the first non-empty path field of a change call (`path`, `file_path`, `filePath`, `file`, `filename`, `target`), deduplicated by path string. The plugin does not scan the workspace, extract arbitrary paths from shell commands, or require a successful call to select a file. The snapshot shows content at read time; it cannot establish which call wrote it.

`makeArtifactReader` uses the real path of the session `cwd` as its root and checks the resolved target. It rejects paths and symlinks that escape that root. It reads only the first 128 KiB of a regular file, decodes UTF-8, and skips files with NUL characters, unknown paths, or read errors. A NUL check does not detect every binary format. Rechecks read the files again. A truncated excerpt says nothing about the omitted content.

## <a id="protocol"></a>Verifier subagent, protocol, and local checks

`verifyWithHost` calls `subagents.startActivation` on the `spawn` provider to start a fresh subagent with the main Agent as `parent`, `delivery: 'caller'`, label `FortisLoop independent verification`, and the cancellation `signal`. The subagent has its own session and context and inherits the parent's model route, tools, and run permissions; its initial user message combines the fixed `VERIFIER_SYSTEM_PROMPT` with the `buildVerifierUserMessage` input fence. Startup or run failures map to plugin `ERROR` (`request-failed` or `truncated-output`) and never fall back to a shared request or the main loop.

| Request field | Value |
| --- | --- |
| Prompt | The Host passes **one initial task message** `buildVerifierPrompt(snapshot)` through `startActivation.prompt`: the fixed `VERIFIER_SYSTEM_PROMPT` first, then the `buildVerifierUserMessage` fenced material. DSH supplies the child system prompt, tool definitions, and run context separately. The prompt interpolates no session data and requires the verifier to judge only; inherited tools are for read/search inspection and non-mutating checks, never file/config edits, messages, or user questions. |
| Input material | JSON inside the `<fortisloop-verification-input>` fence in one user-material message escapes `<`, `>`, U+2028, and U+2029. Files, tool output, and deliverables are data to inspect. |
| Tools and run permissions | The `spawn` child inherits the main Agent's tools and run permissions (including test commands) and its model route. The prompt limits it to non-mutating inspection; the plugin grants no extra write access, approval bypass, or privilege escalation. |
| Output budget, signal and timeout | The plugin passes no fixed `temperature`, `purpose`, `maxTokens`, or character truncation limit to the child; DSH/provider default output limits apply. The child activation is tied to external cancellation, so stopping or cancelling the task aborts it; cleanup waits at most 1 second. Legacy `timeoutMs` is ignored and the plugin sets no verification timeout or deadline. |

Read-only inspection is a prompt-level constraint, **not a plugin-enforced sandbox or tool filter**: the parent's tools and run permissions determine what the child can actually do, and the plugin does not automatically drop privileges. The prompt forbids actively modifying task files or configuration or sending messages, but behavior should still be reviewed with this boundary in mind on hosts with write permissions.

The Host reads the child session through `ctx.on('session/event')` and the `agents` registry, and `createActivityCollector` reports the child's real `thinking` and tool activities (for example `read`, `commands`) to the `reviewing` status row with bounded, redacted details; main-Agent repair steps and parent `subagent/catalog` records are not verifier activities. Only final subagent output with `stopReason = completed` is parsed as the five-field JSON verdict; `max-tokens` maps to `truncated-output`, other non-completed endings and startup/result failures map to `request-failed`, and external cancellation discards late results. Usage from the child's `assistant/message` and `assistant/attempt` events is aggregated into review metrics. `runVerification` in `src/core/review.ts` is the legacy direct-stream parser kept for unit tests and the offline protocol probe; it is not the Host runtime path, and `invalid-stream` belongs only to that legacy path.

### Five-field JSON and public statuses

`parseVerificationResult` requires one JSON object with exactly the fields below. It counts top-level members separately to detect duplicate keys that `JSON.parse` would overwrite. Nested objects are checked for their parsed field sets. Enums must match exactly; all other strings must be non-empty after trimming.

| Field | Shape |
| --- | --- |
| `verdict` | One of the five business verdicts below. `ERROR` is not a model verdict. |
| `summary` | At most 600 characters. |
| `evidence` | At most 8 factual statements of up to 500 characters each, not internal evidence IDs. |
| `issues` | At most 5 items, each with exactly `type` (`missing`, `incorrect`, `unverified`, or `blocked`), `requirement`, `finding`, and `suggestion` (up to 500 characters per text field). |
| `clarifications` | At most 3 items. Each requires `question`, `reason`, `options` and may include `recommendation`. Text fields allow 500 characters each; `options` may be empty or have up to 8 strings of 200 characters each. |

| Valid verdict → public state | `issues` | `clarifications` | Controller action |
| --- | --- | --- | --- |
| `PASS` → `passed` | `[]` | `[]` | Stop without feedback if the local gate allows the pass. |
| `INCOMPLETE` → `incomplete` | At least one `missing` or `incorrect`; other types may coexist | `[]` | A concrete defect is fixable. Request a fix and verification within budget. |
| `UNVERIFIED` → `unverified` | Non-empty, all `unverified` | `[]` | Evidence is missing. Request verification of the existing work first, within budget. |
| `NEEDS_CLARIFICATION` → `needs-clarification` | `[]` | 1 to 3 items | Filter answered questions, ask the main Agent to put the remaining questions to the user once, then wait. |
| `BLOCKED` → `blocked` | Non-empty, all `blocked` | `[]` | A necessary external condition is unavailable with no authorized alternative. Show what would unblock the task, without feedback. |

The prompt asks the model to check first whether progress depends on a user decision. Ask only when a missing decision cannot be resolved from existing materials, the choice materially changes the outcome, and there is no safe, reversible default. For independent items, address known defects before collecting obtainable evidence. Missing credentials or permissions are external constraints; users should not be asked to paste secrets into chat. These distinctions rely on model judgment. Schema checks cannot establish whether a claim is true.

### <a id="test-gate"></a>How the test gate changes `PASS`

`detectTestRequirement` scans user clauses in order. “Do not skip tests” counts as a request, a later “no need to run tests” can withdraw one, and merely asking why a test failed does not require a run. `classifyToolCall` identifies test commands and mutations. Tool `ok` prefers the error flag from `tools/result`. Only an `ok` mutation record sets `change: true`.

`buildEvidenceSnapshot` discards tests whose sequence is at or before the latest recognized change, including stale tests from earlier turns. `computeTestGate` checks the last remaining test, or the last test overall if there was no change. `inferTestOutcome` uses tool errors, exit codes, interruption markers, and failure summaries. Without an exit code or failure signal, it can infer a pass from a successful tool call. These heuristics cannot establish whether a test covered the requested behavior.

`enforceTestGate` changes **only a model `PASS` when tests were requested**:

| Latest applicable test | Final result |
| --- | --- |
| `ok` and `testOutcome = 'passed'` | Keep `PASS`. |
| `testOutcome = 'failed'` | Return `INCOMPLETE` with one `incorrect` issue. |
| No record or no usable passing evidence | Return `UNVERIFIED` with one `unverified` issue. |

The replacement result has all five fields, with empty `evidence` and `clarifications`. It does not retain the rejected pass's rationale. A passing test never upgrades another verdict automatically.

## <a id="controller"></a>Budgets, clarification, and feedback

`FortisLoopController` separates state by lifetime. Requirements can carry across turns without sharing a budget across those turns.

| State | Scope and cleanup |
| --- | --- |
| `TaskState` | Counters, boundary, in-flight and waiting flags, and `AbortController` per session and turn. Released at turn end; counters start fresh next turn. |
| `ClarificationState` | Per-session `pending`, `answered`, `awaitingUser`, `userResponded`, and `answerTurns` for the current task. Survives normal turn boundaries. |
| `statuses`, `histories` | Latest status and published transitions by session and turn, independent of the budget. See the [status route](#status-route). |

Each turn's task state allows up to 8 reviews (`MAX_REVIEWS_PER_TASK = 8`) and at most 7 automatic remediation messages (`MAX_STEERS_PER_TASK = 7`). The controller rejects concurrent or invalidated work, a non-increasing `boundarySeq`, stops still waiting for a reply, stops with no recheck due, and exhausted budgets. An attempt already started is not refunded on invalidation. A later boundary in the same state can use only the remaining budget.

`INCOMPLETE` and `UNVERIFIED` send feedback only when `reviewCount < 8` and `steerCount < 7`. A successful send increments `steerCount` and sets `awaitingNextReview` before the outcome is published. Without budget, only the outcome is published. `PASS`, `BLOCKED`, and `error` never trigger automatic retries.

### <a id="clarification"></a>How repeated questions are suppressed

1. `handleClarificationResult` deduplicates by sanitized, lowercased question text, filters `answered`, then publishes `needs-clarification` before sending anything. It sends a request to ask only if questions remain and the Host has not reported a wait. Clarification counts as a review but does not increment `steerCount`, so it can still be requested through the eighth review. If nothing remains, the state stays visible without another question or an inferred pass.
2. The controller skips review if the main Agent stops again while waiting. A real reply sets `userResponded`. The next eligible review includes `priorClarifications` and draws requirements and evidence from the turns containing answers. In the same turn it needs a remaining attempt; a new turn starts fresh. The reply itself does not issue a request.
3. If the same set of questions comes back after a reply, the controller treats the whole set as answered. If a proper subset comes back, the omitted questions count as answered and the remaining ones stay pending. `INCOMPLETE` and `UNVERIFIED` clear the queue but retain answered keys. `PASS` and `BLOCKED` also clear those keys. `error` ends review for this turn without necessarily clearing the session's clarification record.
4. When clarification state exists, `startsNewTask` separately checks whether `source=user` starts a standalone task. It considers request verbs, continuation markers, short option replies, and refinements. A recognized switch or an explicit non-`completed` reason at `turn/end` clears the old task and clarification state so neither pending questions nor old deduplication keys affect the next task.

### What the main Agent receives

`formatVerificationFeedback` renders only three actionable verdicts. The adapter calls `agent.steer()` with `role: 'user'` and `source.kind: 'fortisloop-review'`. Labels are in English. The hint is in Chinese if the requirements contain Han characters, otherwise in English. These examples distinguish a known defect, missing evidence, and a decision:

```text
<fortisloop-verification>
Status: INCOMPLETE
Attempt: 1/8

1. Requirement: charge no shipping for zero quantity
   Finding: the regression test expected 0 but got 5
   Suggested action: fix the zero-quantity branch and rerun the regression test

Address only the unresolved requirements above, preserve work that is already complete, and verify the fix.
</fortisloop-verification>
```

```text
<fortisloop-verification>
Status: UNVERIFIED
Attempt: 1/8

1. Requirement: run the regression test after the fix
   Missing evidence: no test record follows the latest change
   Suggested action: run the relevant tests first and confirm the result

Verify the existing implementation first. Modify code only if verification reveals a real problem.
</fortisloop-verification>
```

```text
<fortisloop-verification>
Status: NEEDS_CLARIFICATION
Attempt: 1/8

1. Question: Which format should the report use?
   Reason: the downstream importer accepts one format and the available materials do not specify it
   Options:
   - CSV
   - JSON
   Recommendation: choose the format required by the downstream importer

Ask the user the unanswered key questions once, in the user’s language, then wait for an answer. Do not decide on the user’s behalf or continue work that depends on that decision.
</fortisloop-verification>
```

Issues deduplicate by `type + requirement + finding`, keeping the first occurrence. An `unverified` issue uses `Missing evidence:` even inside `INCOMPLETE`. Empty options and absent recommendations produce no lines. Controls, newlines, and whitespace runs collapse to spaces in dynamic values. `<` and `>` become `‹` and `›` to prevent forged lines or closing tags. The whole message is capped at 12,000 characters.

## <a id="failures"></a>Failures, cancellation, and recovery

Request, protocol, and feedback failures publish `error` with a fixed `detail`. They do not count as a pass, fall back, or trigger an automatic retry. Use the `code` in the logs or route to locate the failing stage:

| `code` | Check |
| --- | --- |
| `request-failed` | The verifier subagent could not start or finish: the `subagents` service or `spawn` provider is missing, activation or result waiting failed, it ended `aborted` without external cancellation, or it ended with `error`, `refusal`, or another non-`completed` reason. Missing optional services do not prevent mounting; this error appears when verification tries to use them. |
| `truncated-output` | The verifier subagent ended with `max-tokens` (provider default output budget exhausted). The plugin sets no fixed `maxTokens` or character cap; other failed endings map to `request-failed`. Truncation of the main turn instead skips review. |
| `invalid-json` | Empty, whitespace-only, or unparseable output. |
| `invalid-verdict` | Valid JSON with a wrong field set, duplicate top-level key, invalid enum, field limit violation, or cross-field contradiction. |
| `steer-failed` | Feedback formatting failed or `agent.steer()` threw. Since clarification status is published before delivery, history may show `needs-clarification` followed by `error`. |

`cancelled` is internal and publishes no terminal state. The controller removes an unfinished `reviewing` from the current status, but history may still contain that start entry. For an unhandled adapter exception, the stop listener logs a fixed warning and lets the original turn continue. If there is no status, check activation and then [eligibility and invalidation](#stop-hook). Empty history does not imply a pass.

## <a id="data-boundaries"></a>Data boundaries

| Destination | What it receives | Limits |
| --- | --- | --- |
| Verifier subagent's provider and model | The plugin's fixed instruction prefix and [selected input](#snapshot), potentially including user text, prior questions, commands, tool output, file paths and content, and the final answer; DSH also injects the inherited tool definitions and run context into the child. Short text can be sent in full. | No main-Agent full conversation, reasoning, or main system prompt replay, and no added session ID, turn, attempt, timestamp, or usage metadata in the input. Free text can itself contain identifiers; the child can use inherited tools for workspace inspection and non-mutating checks. |
| Main Agent | Validated, templated feedback that can enter the main session's message history. | No raw model response and no changes to tool permissions, approvals, sandbox, model settings, or `/goal`. |
| Web connection | Session status, history, and bounded `detail`, which may include model-generated requirements, findings, or questions. | Schema checks and single-line formatting do not detect secrets. The route does not expose the full input snapshot. |
| Plugin logs | Status lines contain session ID, turn, state, and optional error code. Metrics contain counts, durations, rates, or `unknown`. | No `detail`, raw prompts, model text, tool output, file content, or clarification text. |

`redactSecrets` matches common credential patterns before clipping requirements, context, call summaries, tool output, file paths and content, and deliverable text. It can miss unfamiliar formats. Model fields in `priorClarifications`, Web details, and feedback do not uniformly pass through that scrubber again. Truncation, escaping, and model instructions do not guarantee confidentiality.

The plugin neither persists its own task state nor shares it across sessions. Unloading or restarting loses in-memory state but does not erase DSH session events, process logs, or data already received by the provider.

## <a id="status-route"></a>Status route and Web rows

The optional `connection` service registers `GET /api/fortisloop.status?sessionId=<id>&turn=<n>`. The Host connection layer handles authentication. The handler validates query parameters and reads memory without a separate per-session authorization check. It returns `{ status: PublicStatus | null, history: PublicStatus[] }` with `cache-control: no-store`.

- `sessionId` must be 1 to 200 characters. If supplied, `turn` must be a non-negative safe integer in decimal digits. Invalid parameters or missing records return `{ status: null, history: [] }`. Without `turn`, status and history each use their own highest turn. These can differ after cancellation, so specify `turn` to inspect a particular turn.
- `MAX_RETAINED_STATUSES_PER_SESSION = 32` limits the number of recorded turns per session, not the number of status entries. History follows publication order within each turn. The earliest inserted turn is evicted first.
- `PublicStatus` requires `state` and `turn`. Optional `detail` is a single-line summary of at most 600 characters, with findings or questions as appropriate. `BLOCKED` includes the `suggestion` as an unblock condition; the end may be clipped. Only `error` has a `code`. `activities` are the verifier subagent's activities on `reviewing` history entries, with controller capacity `MAX_STATUS_ACTIVITIES = 64`; the Host reports the child's real reasoning (`thinking`) and tool activities (for example `read`, `commands`, with redacted input/output), which the client expands row by row like DSH inline activity summaries. Activity text is redacted and bounded by kind (240-character preview, 8,000-character reasoning detail, 4,000-character input/output detail), never logged; main-Agent repair steps remain in DSH's native process summary and are not verifier activities.

`client/client.js` injects `['slots', 'locale', 'uiConversation']` at runtime. The manifest sets `dsh.client.inject` to `["@deepseek-ai/dsh-client-ui-chat"]` and `dsh.client.external` to `["@deepseek-ai/dsh-client-ui-primitives/client"]` (loading native UI components through the DSH module table). Web rows combine FortisLoop, a status label, and optional `detail`, without a separate `code`; `activities` on `reviewing` history entries render as expandable Thinking/tool child rows (`aria-expanded`, each toggled independently), with details taken from redacted, bounded fields and never from logs. Activity child rows use DSH native icon components with the same mapping as the native process summary: `thinking`→`IconThinkOutlineRegular`, `read`/`webFetch`→`IconBrowseOutlineRegular`, `search`→`IconSearchOutlineRegular`, `edit`/`write`→`IconEditOutlineRegular`, `commands`→`IconApiOutlineRegular`, `webSearch`→`IconGlobeOutlineRegular`, subagents→`IconAgentsOutlineRegular`, `tools`→`IconSparkleRegular`; expansion uses `IconChevronDownOutlineRegular`/`IconChevronUpOutlineRegular`, with no custom inline SVG icons. Process logs remain available without the Web connection.

1. The client registers `conversation.chat.node` renderers for `fortisloop-status-1` through `fortisloop-status-8`. `MAX_REVIEW_SLOTS = 8` matches the eight-review limit. A normal task uses at most the first 8 slots.
2. A non-empty `assistant/message` without tool-call blocks is a stop candidate. The following `step/end` increments `boundaries`. When `boundaries === slot`, the node takes `anchorSeq = step/end.seq + 0.06`. With `groupTree: 'turn'`, rows are peers of the native process summary, leaving repair steps between attempts.
3. The client polls every 800 ms while open and reads once on close. Slot N looks for the first terminal state between the Nth `reviewing` and the next `reviewing`. A failed clarification send can therefore leave a clarification row on screen. Check the route's latest status and logs for the error.
4. On close the slot with `closed && boundaries === slot` gets `visibility: 'hidden'`; earlier results stay in place. `conversation.chat.turnTail` (id `fortisloop-status`, order 90) uses `tailView` to show only the last attempt's result, preserving native `lastContent`, fork, and reply-action anchors. A closed attempt with only `reviewing` is hidden. UI tests can inspect `data-fortisloop-status`, `data-fortisloop-row`, and `data-fortisloop-slot`.

## <a id="metrics"></a>Logs and usage

The `fortisloop` logger writes to DSH process logs at info level. These are format examples, not billing measurements:

```text
FortisLoop turn=1 state=unverified session=example-session
FortisLoop review metrics turn=1 attempt=1 requests=1 latencyMs=842 cacheReadTokens=20 cacheWriteTokens=0 uncachedInputTokens=10 outputTokens=5
FortisLoop review cache summary turn=1 attempts=2 requests=2 latencyMs=1700 cacheReadTokens=40 cacheWriteTokens=0 uncachedInputTokens=20 outputTokens=10 totalInputTokens=60 cacheHitRate=66.7%
FortisLoop main flow usage turn=1 requests=unknown latencyMs=unknown cacheReadTokens=unknown cacheWriteTokens=unknown uncachedInputTokens=1200 outputTokens=180 totalInputTokens=unknown cacheHitRate=unknown
```

- An `error` status line adds `code=<error-code>` before `session`. A non-cancelled review result with metrics produces a separate per-attempt line. `attempt` starts at 1 and `usage.inputTokens` maps to `uncachedInputTokens`.
- For turns with review attempts, `turn/end` aggregates the collected review metrics. `attempts` counts starts, while `requests` sums request counts from available metrics. Cancellation or a missing route can make them differ.
- Main-flow usage is the difference between optional `tokenUsage` projection readings at `turn/start` and `turn/end`. A missing reading or a counter that went backwards yields `unknown`. Request count and latency cannot be derived from that projection.

`totalInputTokens = cacheReadTokens + cacheWriteTokens + uncachedInputTokens`. `cacheHitRate` uses `cacheReadTokens / totalInputTokens` after aggregation, displayed as a percentage to one decimal place. A missing input bucket makes both total and rate `unknown`. A zero total makes the rate `unknown`. The plugin neither fills gaps with zeros nor averages per-attempt percentages.

## <a id="compatibility"></a>Compatibility and verification scope

`v0.1.0-beta.6` (2026-12-27) declares DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`, with a minimum of `0.3.0-alpha.1`. This excludes 0.2.x and other 0.4 alphas. The previous `v0.1.0-beta.5` uses the same independent subagent mechanism and corrected the version attribution in the `0.1.0-beta.4` release documentation; the earlier `v0.1.0-beta.4` includes the troubleshooting fix, on-demand Mermaid CLI, and `node_modules` optimization; `v0.1.0-beta.3` uses the same subagent mechanism but still has the old troubleshooting docs and full Mermaid CLI dev dependencies; `v0.1.0-beta.2` used a shared-`llm` direct request and older budget; the `v0.1.0-beta.1` asset supports only exact `0.3.0-rc.5`. A local rebuild can also differ from a published asset; check the source, version, and actual artifact rather than inferring behavior from the package version alone. See the [environment matrix](usage.en.md#compatibility).

The current workspace host suite has 14 tests across 2 files (`tests/host/fortisloop-host.test.ts` 8 tests, `tests/host/fortisloop-subagent-gate.test.ts` 6 tests), with the latest record on DSH `0.3.0-rc.5`, the pinned development version, at 14/14 passing; the 8/8 in the [changelog](../CHANGELOG.en.md) is the historical beta.3 result. Both host files load the packed entry in the real Agent Loop with a scripted model, fixture tools, and a test double for the connection route. Evidence for `0.3.0-alpha.1`, `0.3.0-rc.1`, and `0.4.0-alpha.1` comes from earlier installation and runtime checks, not a full run of all 14 tests on each version.

See [Contributing](../CONTRIBUTING.en.md#tests-and-checks) for verification commands. The [offline evaluation](../eval/offline/README.en.md) reproduces protocol decisions and input-prefix comparisons on synthetic tasks. It cannot measure live model accuracy, provider cache hits, cost, or latency.
