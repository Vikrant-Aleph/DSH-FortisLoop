# Changelog

English | [Chinese](CHANGELOG.md)

`Unreleased` describes changes not yet shipped. If you installed the GitHub prerelease, see the dated entry below or [check your package source](docs/usage.en.md#compatibility).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The release script extracts matching version sections from both changelogs.

## [Unreleased]

## [0.1.4] - 2026-12-30

### Changed

- `verify_task` still accepts no arguments and now accepts an optional `pending_action` string describing the proposed operation, target, and expected effects. This description is not authorization or proof of execution. Pre-action and completion checks distinguish pending steps from actual execution evidence.
- DSH Chat mode automatically bypasses FortisLoop verification per session while preserving settings; Agent mode continues to use verification.

### Fixed

- A historical success of the same action kind no longer by itself establishes that the current operation completed; a pass must not be reused when changed requirements, candidate, workspace, or evidence invalidate it.
- Pre-action review no longer treats unknown consequential operation history as readiness approval when critical information is missing or records exceed the retention bound; it returns unverified and asks for history to be established first. When a different-scope pre-action review is in flight for the same turn, the stop-time check waits and independently checks full delivery instead of reusing the readiness verdict.

## [0.1.3] - 2026-12-29

### Added

- **Settings → FortisLoop** now has an **Acceptance checks** switch, enabled by default. Saving it pauses or resumes verification while retaining the selected model and reasoning effort.

### Fixed

- Already-open sessions read the saved acceptance model and reasoning effort for subsequent reviews without restarting the session or plugin; reviews already started keep their original route. Disabling checks prevents new reviews and automatic feedback, but does not forcibly terminate a started review, and completed results can still be displayed. Re-enabling does not reset the turn budget. While disabled, the proactive verification tool returns a disabled error, not `PASS`; re-enabling restores it without a restart.

## [0.1.2] - 2026-12-28

### Changed

- Verification material retains the current task's assistant responses and revisions in order, without filtering by task category. Public text mixed with ordinary tool calls is also retained with a marker and may include progress; the verifier assesses it semantically. Responses do not replace objective evidence of external actions, tests, or files. The verifier is instructed to use the least sufficient evidence for each deliverable and may use no tools when it is sufficient.
- Within the existing budgets, key successful external-action records are prioritized. Unrecoverable host-event reads or required internal computations end verification as an internal error rather than blaming the main Agent for lost evidence.

## [0.1.1] - 2026-12-28

### Added

- Added a **FortisLoop** page in DSH Settings for choosing the model and reasoning effort used by independent acceptance checks. Each unset field follows the current session; clearing it restores inheritance. The page saves through DSH's official settings forms to the current profile's `fortisloop` configuration, with no new plugin RPC or local storage.

### Changed

- Acceptance model and reasoning-effort overrides apply to new reviews without restarting the plugin. In-flight reviews keep the model and effort they started with, and review budgets and state are unchanged. When only the model is overridden, the current session's effective reasoning effort is inherited; if the target model does not support it, only the target model's native default is used. An explicitly configured unsupported effort or an unavailable model/provider makes the review end in an error without switching models or providers. `PASS` reuse also checks the model and reasoning effort the review actually used, so a changed setting or session route prevents reusing an old `PASS`. `enabled` remains the configuration switch, defaulting to on and not shown on the settings page.
- Replaced the plugin icon and README header icon with a transparent 1254×1254 WebP illustration of a blue-haired detective with a gold magnifying glass, exported through `./icon` and shipped with the package; removed the legacy `icon.svg` and `assets/fortisloop.svg`.

## [0.1.0] - 2026-12-28

### Added

- The first stable release adds the only parameterless `verify_task` tool: the main Agent can request verification through a Standard tool call or from its own PTC program, replacing the unreleased parameterized `fortisloop_action_review` tool. Verification follows the current task and stage; a `PASS` covers only its verified scope within the original authorization and is not task completion. Ordinary subagents, side chats, and verifiers cannot see the tool. Calls that never start, exhausted budget, errors, cancellation, and invalidation do not return `PASS`; failures after start return a tool error and an `error` status.
- Proactive and stop-time verification share one independent verifier, evidence and stage rules, the five verdicts, the local test gate, and a per-turn budget of up to 8 reviews, plus FortisLoop status, history, logs, and metrics. Concurrent requests for the same task and scope coalesce, and a reliable `PASS` can be reused while its scope and evidence remain unchanged; neither consumes review budget. `verify_task` returns the same concise five-field JSON in both Standard and PTC modes and never steers automatically; the 7 automatic remediation messages per turn are counted only when the stop-time entry point actually delivers them.

### Changed

- Streamlined the isolated verifier's instructions, context, and evidence: retain only the verification instructions, runtime context, and task data needed, filtering unrelated project guidance, skill catalogs, development presets, time/progress notices, and repeated prompts. The host's original permissions, read-only inspection and query tools, and other allowed tools are retained; only known unrelated tools for writing, sending, management/planning control, child-Agent creation, schedule changes, and media generation are hidden in the verifier scope. A CUA tool declaration owned by the host scope may stay visible in requests even when tool restrictions cannot hide it, but the verifier scope rejects execution of blocked tools. This is instruction and known-tool filtering, not a read-only, filesystem, or project sandbox; retained tools can still modify the environment, and host permissions determine their actual capabilities. Evidence is limited to requirements, stage, irreversible-action state, execution and test evidence, workspace changes, and deliverables needed for the current task, with redaction and length limits. A short five-field result is returned without an extra wrapper or cache and execution metadata, reducing repeated context, lengthy evidence, and tool output while retaining the five verdicts, evidence citations, and independent test gate.
- Proactive and stop-time entry points now use one FortisLoop service for budget, state, reliable `PASS` reuse, concurrent coalescing, stages, and rechecks. Workspace fingerprints cover only explicit file-tool paths from the current task, not the whole repository or `.git`; when coverage is unreliable, `PASS` is not reused across execution boundaries. Stop-time verification keeps automatic feedback and rechecks and the final result once the budget is exhausted; errors, cancellation, invalidation, and hidden states never count as a pass.
- Kept the DSH compatibility declaration `^0.3.0-alpha.1 || >=0.4.0-alpha.1` and Node.js `^24.22.3 || >=26.13.1`: the `0.3.0-rc.5` host-testing baseline remains, later DSH versions from `0.4.0-alpha.1` onward are accepted by default, and `0.4.0-rc.1` offline installation and both call modes were verified. Published `v0.1.0-beta.6` and earlier assets keep their own historical ranges; a declared range does not mean every future version was tested.

## [0.1.0-beta.6] - 2026-12-27

### Added

- With FortisLoop enabled, the main Agent's instructions gain two requirements. Before a hard-to-reverse action such as publishing a release, deploying, or sending externally, it proactively submits its current work and evidence for verification and proceeds under the original authorization only after that content passes; a version tag push that triggers a release must be reviewed before the push. If verification later finds that an executed action still needs changes, the main Agent must obtain the user's explicit confirmation before reworking; republishing requires separate authorization, and the version is never bumped automatically. These are prompt-level constraints, not tool interception.

### Changed

- In multi-Agent collaboration, overall verification now runs once when the root Agent ends the current user-task turn: while related subagents and their descendants are working, FortisLoop defers, makes no verifier model call, and consumes no review or feedback allowance; verification starts only after the root Agent has received and processed subagent settlement results and is again ready to end the turn. If a related subagent produces a new result during verification and the evidence changes, FortisLoop discards that stale result. Idle resident subagents parked on later input do not count as working; completed, failed, or canceled subagents do not block verification. Each turn still allows up to 8 reviews and 7 automatic remediation messages; configuration, permissions, and other policies are unchanged, as is the enabled action-review prompt. The passive gate uses only host events and optional subagent status queries, adding no model call or timed polling. Settlement notices only continue the existing user task and are not treated as new user requirements.

## [0.1.0-beta.5] - 2026-12-27

### Fixed

- Corrected the version attribution in the `0.1.0-beta.4` release documentation: `v0.1.0-beta.3` uses the same independent subagent mechanism but still has the old troubleshooting docs and full Mermaid CLI dev dependencies; the troubleshooting fix, on-demand Mermaid CLI, and `node_modules` optimization all belong to `v0.1.0-beta.4`. Synchronized the bilingual README, Usage, Architecture, and Contributing paragraphs and added documentation contract assertions.

## [0.1.0-beta.4] - 2026-12-27

### Changed

- Fixed the “Installed but not running” troubleshooting row in Usage: it no longer requires the nonexistent shared `llm` service and now checks the session model route, `subagents` service, `spawn` provider, and `enabled`; added bilingual documentation contract assertions to prevent regression.
- Mermaid CLI is no longer a default development dependency: `@mermaid-js/mermaid-cli` is removed from `devDependencies`, and `docs:render` fetches `pnpm dlx @mermaid-js/mermaid-cli@11.17.1` on demand when no local CLI exists. After a fresh `pnpm install --frozen-lockfile`, `node_modules` drops from about 583.7 MB / 34,219 files to about 197.7 MB / 4,260 files, with full verification still passing.

## [0.1.0-beta.3] - 2026-12-27

### Changed

- Independent verification returns to a fresh, independent in-process subagent: it is started through the optional `subagents` service and its `spawn` provider, has its own context and inherits the main Agent's tools and run permissions for read-only inspection and non-mutating checks under the verifier prompt, and does not replay main-Agent history. Each turn again allows up to 8 reviews and 7 automatic remediation messages; after the eighth review it does not auto-continue. The current workspace host suite passes 8/8 (including a real-subagent tool probe).
- Synchronized and reorganized the bilingual README, usage, architecture, contributing guide, and offline evaluation documentation: added a 30-second data flow, glossary, common change recipes, dependency-footprint notes, prompt-cache layout, and security boundaries; clarified that `review.ts` is the legacy direct-stream path only. The offline probe now drives the current core to its real 8/7 terminal state and refreshes its results.

### Fixed

- Verification requests now impose no plugin-side output limit: no fixed `maxTokens` is sent and responses are no longer truncated at 32,000 characters; DSH/provider model default call limits apply. A provider-observed `max-tokens` finish is still reported as `truncated-output`; other failed endings are `request-failed`. Verification has no plugin-imposed timeout or deadline.
- FortisLoop status rows support expandable child rows like DSH inline activity summaries: they show the verifier subagent's real reasoning (Thinking) and tool activities (such as Read or commands), with redacted, bounded summaries and input/output details, expanded row by row and never logged. Main-Agent repair steps are not collected; they remain in DSH's native process summary.
- Fixed recognition of pure question-style answer tasks: when a user question uses English or Chinese question forms expressing `why`, `where`, `what`, `which`, `who`, `when`, or whether, and contains no actual execution instruction, the final answer text is now passed to independent verification as `deliverable`; mixed requests with real fix/implement actions remain execution tasks.
- FortisLoop status-row activity child rows now use DSH native icon components loaded through `dsh.client.external` (`@deepseek-ai/dsh-client-ui-primitives/client`): thinking uses `IconThinkOutlineRegular`, other kinds follow the native process-summary mapping, and expansion uses the native Chevron components; custom inline SVG icons are removed.

## [0.1.0-beta.2] - 2026-12-27

### Changed

- DSH compatibility range widened to `^0.3.0-alpha.1 || 0.4.0-alpha.1`. Node.js remains `^24.22.3 || >=26.13.1`. The published `v0.1.0-beta.1` supports only `0.3.0-rc.5` and does not include this compatibility refresh. The current host suite has 7 tests (7/7 passed on `0.3.0-rc.5`). Checks on `0.3.0-alpha.1`, `0.3.0-rc.1`, and `0.4.0-alpha.1` used earlier builds.
- Each review uses a fixed system prompt and a single tool-less direct model request through DSH's shared LLM service. The reviewer no longer starts a subagent or inherits its preset and tools.
- Active bundles default to `enabled: true`. The limits are now two reviews per task (initial check and recheck) and one automatic remediation feedback message, counted per turn. Clarification does not use the repair allowance. There is no plugin-imposed timeout or deadline. The legacy `timeoutMs` setting is ignored.

### Review and feedback

- The JSON response has five fields: `verdict`, `summary`, `evidence`, `issues`, and `clarifications`. Verdicts are `PASS`, `INCOMPLETE`, `UNVERIFIED`, `NEEDS_CLARIFICATION`, and `BLOCKED`. Blocked results explain the obstacle and how to remove it. Plugin-side `ERROR` covers request, response validation, and feedback delivery failures separately.
- A review can retain earlier tool records, applicable tests, and answer text for the same task. It can read files named by change tools, apply redaction and length limits, and mark excerpts `truncated`. When tests are required, results before the last recognized change no longer count. The test gate turns `PASS` into `UNVERIFIED` if usable passing evidence is missing, or into `INCOMPLETE` if the latest test failed.
- Only gaps, missing evidence, and clarification requests trigger `<fortisloop-verification>` feedback. It carries `Status` and `Attempt` with numbered findings and suggested actions or questions and options. Clarification asks once and waits for the user. The host pending-question signal is respected. Question deduplication and prior answers carry across turns of the same task. A recognized new request clears old clarification state.

### Package and documentation

- The project and package now use a 560×560 SVG icon and bilingual descriptions. Simplified Chinese is the default for documentation, with English translations in `.en.md` files. The README and guides now follow installation, usage, troubleshooting, and development tasks.

## [0.1.0-beta.1] - 2026-12-26

### Added

- Independent completion checks at turn-stopping for normal, user-initiated main-Agent turns are delegated to a fresh, independent in-process subagent through the optional `subagents` service and its `spawn` provider. The subagent has its own context, is parented to the main Agent, delivers its result through the caller, and runs with a read-only verifier-agent prompt and inherited tools, using a bounded, redacted evidence snapshot. The former single tool-less LLM request (temperature 0, maxTokens 1024) is no longer the Host verifier. There is no fallback: if the subagent service or provider is missing, verification ends as `unverified` with code `request-failed` while the original turn continues.
- Strict four-field verdicts (`verdict`, `reason`, `evidenceIds`, `missing`) with citations checked against evidence ids that really exist in the turn.
- A deterministic test-evidence gate: when tests were requested, a pass requires a passing test record after the latest recognised change. Stale, failed, or contradictory test evidence cannot support a pass.
- Repeated remediation while the verdict is `revise`: the main Agent receives a source-tagged steering message containing only the validated gaps, then the task is re-reviewed. Each task allows at most eight verification rounds (the initial review counts) and at most seven gap steers; an eighth `revise` ends the task as not passed, while `blocked` and `unverified` remain terminal outcomes.
- Distinct pass, remediating, not-passed, blocked, and unverified outcomes. Timeouts, invalid responses, and request failures release the original turn without marking it passed.
- Turn-stopping integration that skips subagents, truncated turns, cancellations, and duplicate stop events; stale results are discarded after new user input, turn end, session disposal, or plugin unload.
- The Web client registers eight inline `conversation.chat.node` kinds—`fortisloop-status-1` through `fortisloop-status-8` (`MAX_REVIEW_SLOTS=8`)—plus `conversation.chat.turnTail` (id `fortisloop-status`, order 90), with no brand icon before `FortisLoop`. Slot N materializes at the N-th main-Agent stop boundary: an `assistant/message` without tool-call blocks (text/reasoning only) followed by `step/end` sets `anchorSeq = step/end.seq + 0.06`, and with `groupTree: 'turn'` each slot is a Turn-level standalone row, so native main-Agent repair rows after slot 1's anchor stay between attempt rows. Each slot selects the N-th `reviewing` history entry and derives its outcome in place from immediately following statuses up to the next `reviewing` entry: a terminal status shows its passed/not-passed/blocked/unverified label (with its tests variant or detail), a `remediating` status shows the client-only display state `revised`, labelled `Check failed · repair requested` (with a localized Chinese variant), plus the remediating detail, and otherwise the row shows `Reviewing evidence…` (localized for Chinese); its activities remain the expandable verifier-child rows. FortisLoop renders only these verifier rows and outcomes—no `remediating` row or label and no collected repair activities; main-Agent repair steps remain solely in DSH's native process summary. There is no separate final terminal row and no single node accumulating every reviewing row: earlier failed attempt rows stay visible after turn close (for example, the localized `Check failed · repair requested` label), only the closing last attempt slot (`closed && boundaries === slot`) is hidden, and the `conversation.chat.turnTail` entry renders that last attempt's updated outcome and activities rather than an extra row or the full history. A closed turn with only an unfinished reviewing attempt renders nothing, and terminal-only legacy histories fall back to the last valid status. Client roots expose `data-fortisloop-status`/`data-fortisloop-row` and slot nodes expose `data-fortisloop-slot`; each component renders exactly one row. Hiding only the last slot at close and letting `turnTail` render it preserves native `lastContent` handling, reply branch, fork, and action bar; earlier closed slots anchor before the final assistant reply. The client polls status every 800 ms while the turn is open without live-region semantics, and a default-visible headless log line reports concise outcomes.
- Within verifier-agent `reviewing` groups, FortisLoop's atomic child rows are individually expandable like native DSH disclosures. Each starts collapsed, toggles independently, and is a keyboard-accessible button with `aria-expanded`. A thinking child expands to its bounded, redacted reasoning text (at most 8,000 characters), with a collapsed first-line preview of at most 240 characters; a tool child expands to an input/output card with localized `Input` and `Output` sections, each redacted, at most 4,000 characters, and scrollable, with an error state shown in color. No child disclosure is rendered when there is no detail, input, or output to show. These expandable verifier activities stay with the slot after its derived outcome becomes `revised` or terminal.
- The Host keeps status history in memory, bounded to the latest 32 turns per session; it is cleared on session disposal or plugin unload and is lost on restart. The authenticated `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` route returns `{status, history}` for that turn (omitting `turn` selects the highest turn) and carries these bounded activity details, while logs never carry activity details. Every published `reviewing`, `remediating`, and final transition stays in history. Only `reviewing` entries carry optional `activities` (the real actions of the fresh verifier child), capped at 64 rows per group; `remediating` remains an internal state, log/status value, and route history entry with `detail` only and no `activities`. Activities carry stable `id` values plus optional `detail`, `input`, `output`, and `state` fields. The Host collector correlates `tool/call` to `tool/result` by call id and updates the same-id activity with output and settlement state; the controller merges same-id updates in place.
- Configuration for `enabled` (default `true`) and `timeoutMs` (default `120000`, range `1`–`600000`); `timeoutMs` bounds one verification subagent run.
- Discovery metadata, a package icon, and an original bilingual logo.
- English and Simplified Chinese README, usage, architecture, and contributing documentation, including two flow diagrams.
- CI checks and tag-driven GitHub Release automation: strict SemVer tag validation, synchronized bilingual release notes extracted from this changelog, SHA-256 checksummed release assets, and rerun-safe publishing.
