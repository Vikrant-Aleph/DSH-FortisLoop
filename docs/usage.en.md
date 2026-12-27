# DSH-FortisLoop usage guide

English | [Chinese](usage.md)

When the main Agent is about to finish an ordinary turn, FortisLoop starts an independent verifier subagent to check your requirements against the evidence. If work or evidence is missing and the turn still has review and feedback budget, it can ask the same main Agent to continue and then check again; each turn allows up to 8 reviews and 7 automatic remediation messages, and after the eighth review the verdict is final. In multi-Agent collaboration, related subagents and their descendants still working defer overall verification; the check runs after the root Agent has processed their settlement results and is again ready to end the current user-task turn, and idle resident subagents parked on input do not count as working.

[Choose a build](#compatibility) · [Install](#install) · [Verify installation](#verify-installation) · [Read a result](#status-and-logs) · [Configure](#configuration) · [Troubleshoot](#troubleshooting) · [Read logs](#logs-and-diagnostics) · [Cost and privacy](#cost-and-privacy) · [Limits](#limits) · [Uninstall](#uninstall)

## <a id="compatibility"></a>Choose a build and check version compatibility

The current GitHub prerelease is [v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6), shown as `DSH-FortisLoop 0.1.0-beta.6` in the Plugins page. The `package.json` version on current `main` is also `0.1.0-beta.6`. Earlier prereleases use different mechanisms; choose by version and source.

| Source | DSH requirement | Mechanism and use case |
| --- | --- | --- |
| [v0.1.0-beta.6 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6) (2026-12-27) | `engines.dsh` is `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | Recommended install. An independent `spawn` subagent inherits the main Agent's tools and run permissions; includes the action-review prompt and passive verification gating in multi-Agent collaboration, with up to 8 reviews and 7 feedback messages per turn. |
| `v0.1.0-beta.6` source built locally from current `main` | Same | For source changes or local validation. The version matches the published package, but repacking may produce a different checksum; never check a local build against the release-page checksum. |
| [v0.1.0-beta.5 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.5) (2026-12-27) | Same | Previous build; same independent subagent mechanism, with the corrected version attribution for the `0.1.0-beta.4` release documentation. |
| [v0.1.0-beta.4 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.4) (2026-12-27) | Same | Earlier build; same independent subagent mechanism, with the troubleshooting fix, on-demand Mermaid CLI, and `node_modules` optimization. |
| [v0.1.0-beta.3 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3) (2026-12-27) | Same | Earlier build; same independent subagent mechanism but with the old troubleshooting docs and full Mermaid CLI dev dependencies. |
| [v0.1.0-beta.2 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2) (2026-12-27) | Same | Earlier build; direct shared-`llm` request and older budget, without the current subagent tool inheritance and activity child rows. |
| [v0.1.0-beta.1 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) (2026-12-26) | Only `0.3.0-rc.5` | Earlier build with the old review flow, old icon, and `.zh-CN.md` Chinese docs. |

The plugin is not published on npm. Cloning the [repository](https://github.com/Vikrant-Aleph/DSH-FortisLoop) fetches committed source from the remote. To use uncommitted local changes, build in the working tree that contains them. Check that `src/index.ts` declares `inject = []` and starts the independent verifier subagent through the optional `subagents` service and its `spawn` provider; the version and compatibility range alone do not identify the verification flow.

### Check your environment and the test record

Run `dsh --version` to check the CLI you plan to use. `v0.1.0-beta.6` declares DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`: the minimum is `0.3.0-alpha.1`, followed by the rest of the 0.3 series. Only `0.4.0-alpha.1` is included from the 0.4 series. DSH 0.2.x is unsupported.

| DSH version | Verification recorded by the project |
| --- | --- |
| `0.3.0-rc.5` | The current Host integration suite has 14 tests across 2 files, with a recorded result of 14/14 passing. The tests use scripted model responses and don't measure a live provider's success rate. |
| `0.3.0-alpha.1`, `0.3.0-rc.1`, `0.4.0-alpha.1` | Earlier installation and runtime checks. The complete current suite was not rerun on each version. |
| `0.2.x`, other 0.4 versions | Outside the declared range. There is no runtime verification for 0.2.x. |

`v0.1.0-beta.6` requires Node.js `^24.22.3 || >=26.13.1` (not Node 25). The project ran checks on Windows with Node.js 24.22.3 and pnpm 11.28.5. The runtime has no OS-specific branches, but these results do not establish behavior on other platforms. The `packageManager` pin, pnpm 11.28.5, is for development and installation. The plugin does not need pnpm at runtime.

## Glossary

- **Turn**: the main Agent execution interval driven by one real user message. Review and automatic-feedback budgets are independent per turn, and task counters are released when the turn ends.
- **Task**: the currently effective requirements and clarification context. Answered and pending clarification memory persists per session across turns, and earlier requirement turns are pulled back in when needed to scope the task.
- **Profile / `$DSH_HOME/profiles/<name>/cordis.patch.yml`**: DSH's profile and plugin-configuration entry point. `desktop` belongs to the desktop app; `web` is used for ordinary Web/CLI profiles; they are independent.
- **`subagents` / `spawn`**: DSH's subagent service and its in-process start provider. Every review starts a fresh child inheriting the parent's preset, model route, tools, and run permissions.
- **`agent.steer()`**: adds a plugin-sourced (`fortisloop-review`) message to the same main Agent. It is not new user authorization and never counts as a requirement.
- **Web Connection**: DSH's Web connection service. The status route is registered only when it exists; process logs remain available without it.

## <a id="install"></a>Install and load

Installation affects every session in the selected profile. Install trusted code only: Host plugins run in the DSH process. Once enabled, verification can send tool output and file contents to the session's model provider. See [Cost and privacy](#cost-and-privacy).

`v0.1.0-beta.6` requires a working session model route; each review starts an independent subagent through the `subagents` service and its `spawn` provider and inherits the main Agent's tools and run permissions. The plugin declares no required service dependency (`inject = []`); when the subagent service or provider is missing, verification ends with `request-failed` and does not fall back to another request path. Status rows also need the Web Connection service. In headless mode, use logs instead. If an older or locally built copy is already installed, check its source. To switch builds, keep a copy of the original package and configuration, [uninstall](#uninstall) the old package, then install the one you want.

### Install the v0.1.0-beta.6 GitHub prerelease

Download `dsh-fortisloop-0.1.0-beta.6.tgz` and `dsh-fortisloop-0.1.0-beta.6.tgz.sha256` from the [v0.1.0-beta.6 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6) into the same directory. Verify them in PowerShell from that directory:

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.0-beta.6.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.0-beta.6.tgz.sha256
```

Compare `Hash` with the SHA-256 at the start of the checksum file, ignoring case. Do not install if they differ. Once they match, **Desktop or Web UI** users can open **Plugins → Add plugin**, enter the absolute path to the downloaded `.tgz`, and select **Enable now**. Closing the dialog instead leaves the bundle off. **CLI** users should follow [Install a tarball from the CLI](#cli-install). Restart if prompted.

### Build from local source

To modify or check the source yourself, run the following in PowerShell at the repository root. Stop if any step fails so you don't install a leftover tarball from an earlier build.

```powershell
pnpm install --frozen-lockfile
pnpm build
```

- **Desktop or a running Web app**: open **Plugins → Add plugin**. Enter the absolute path to the checkout root on the DSH host machine, not the `dist` directory. After installation, select **Enable now**. Closing the dialog instead leaves the bundle off. Restart if prompted. This links the directory, so keep it and the build output in place. Rebuild after editing the source.
- **CLI with an ordinary profile**: run `pnpm pack` at the checkout root, confirm it produced a fresh `.tgz`, then follow [Install a tarball from the CLI](#cli-install).

Desktop uses the reserved `desktop` profile, separate from `web`. Prefer the Plugins page in Desktop. The npm CLI cannot manage `desktop`. If you use the command bundled with Desktop to manage that profile, first launch the app to initialize it, then fully quit the app.

### Install an earlier prerelease

Use these only to reproduce old behavior. `v0.1.0-beta.5` (same subagent mechanism, with the corrected version attribution for the `0.1.0-beta.4` release documentation), `v0.1.0-beta.4` (with the troubleshooting fix, on-demand Mermaid CLI, and `node_modules` optimization), `v0.1.0-beta.3` (same subagent mechanism with old troubleshooting docs and full Mermaid dev dependencies), `v0.1.0-beta.2` (shared-`llm` direct request and older budget), and `v0.1.0-beta.1` (DSH `0.3.0-rc.5` only, old review flow and old docs) are available from their [releases](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases) pages as `.tgz` and matching `.tgz.sha256`. Verify the hash in the same directory, install, and read the documentation bundled with that package. This guide describes `v0.1.0-beta.6` only.

### <a id="cli-install"></a>Install a tarball from the CLI

Run these commands in the directory containing the tarball you chose. Replace `web` throughout with the same ordinary profile name if you use another one.

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.6.tgz
dsh --profile web --dump-config
```

Use `./dsh-fortisloop-0.1.0-beta.6.tgz` in a POSIX shell or an absolute path from a different directory. For a local build or older package, substitute its filename. The first command asks DSH to install the package with pnpm and select the new bundle in that profile. The second previews the composed configuration. Look for `id: fortisloop` and `name: dsh-fortisloop` in the same entry. Keep the full dump private. `--dump-config` is unavailable for `desktop`.

After a successful CLI install, start or restart that DSH process (for example, `dsh web`).

## <a id="verify-installation"></a>Verify installation without changing files

1. If you have the Web UI, check that DSH-FortisLoop and its `fortisloop` row are enabled under **Plugins → Installed plugins**. A package listing or configuration row alone only confirms saved state.
2. Start an ordinary conversation in that profile and send: “Translate Good morning into French. Reply with the translation only.” This uses the model and may incur charges.
3. Look for `FortisLoop` in the assistant reply. You may briefly see `Reviewing evidence…`, followed by a result such as `Check passed`. A fast check may show only the result. In headless mode, look for `state=reviewing` and the next state for the same session and turn in the [DSH process log](#logs-and-diagnostics).

Any of `passed`, `incomplete`, `unverified`, `needs-clarification` or `blocked` confirms the check completed. An `error` means it started but did not complete. If no state appears, see [Troubleshooting](#troubleshooting). A live model may give a different verdict and may never trigger an automatic repair.

## <a id="status-and-logs"></a>What you will see and what to do next

Web and Desktop show the result of each attempt in the assistant reply. If a recheck occurs, the main Agent's work stays in DSH's native process summary. The last result appears at the end of the reply. FortisLoop does not rewrite text already streamed. Hover over a clipped row to see its tooltip.

| In the reply | Log `state` | What to do |
| --- | --- | --- |
| `Reviewing evidence…` | `reviewing` | A check is starting or in progress. Wait for the result rather than resending the task. |
| `Check passed` | `passed` | The model found evidence supporting your requirements. Still review important changes yourself. |
| `Incomplete · gaps remain` | `incomplete` | A specific omission or error remains. Read the finding and let the main Agent work. If a gap remains after the eighth review, name it in a new turn. |
| `Unverified · evidence is insufficient` | `unverified` | Verify the existing work first. If test evidence is missing, ask the main Agent to run the relevant tests after the last change. |
| `Needs clarification · waiting for your answer` | `needs-clarification` | Answer the main Agent's question. If it didn't ask, you can reply directly to the question in the status row. |
| `Blocked · needs your input or permission` | `blocked` | Read the reason and the condition for proceeding. Arrange access or resources through a secure channel, then start a new turn. Don't paste credentials into chat. |
| `Independent verification did not complete` | `error` | The original flow continues without a pass or an automatic retry. Look up the [error code](#error-codes) in the log. |

A task gets up to 8 reviews in the same turn (the initial check and up to seven rechecks) and 7 automatic remediation messages. Only `incomplete` and `unverified` trigger repair feedback, and only while both budgets remain. The same main Agent handles the feedback. A recheck runs at the next eligible stop; after the eighth review no automatic continuation occurs. Neither `passed` nor `blocked` sends feedback. The verifier runs as an independent subagent inheriting the parent's tools and run permissions, but its prompt permits only read/search inspection and non-mutating checks such as tests.

### When does verification run in multi-Agent collaboration?

In multi-Agent collaboration, overall verification runs only when the root Agent is ready to end the current user-task turn, and only after related subagents and their descendants have stopped working:

- While related subagents and their descendants are still running, starting up, or settling, FortisLoop defers: it makes no verifier model call and consumes no review or feedback allowance.
- If the root Agent's inbox still holds unprocessed `subagent-settled` or `agent-message` results, FortisLoop also defers; verification starts only after the root Agent has received and processed those results and is again ready to end the turn.
- Idle resident subagents parked while waiting for later input do not count as working; completed, failed, or canceled subagents do not block verification either.
- If a related subagent produces a new result during verification (for example, a new subagent starts or the root Agent receives a new message) and the evidence changes, FortisLoop voids and discards that stale result. The attempt already started is not refunded; when the root Agent has handled the new result and is ready to end again, verification runs again.

Settlement notices continue the current user task, but they never become new user requirements; the verification snapshot remains anchored to the most recent real user task requirements. Root tool, change, and test records from intermediate handling turns are included in the snapshot; the plugin does not aggregate a subagent's own tool and test records. This gate only affects when passive verification runs. The budget of 8 reviews and 7 automatic remediation messages per turn, the `enabled` setting, and the enabled action-review prompt are unchanged, and no extra model call or timed polling is added.

### <a id="test-evidence"></a>Why isn't “the tests passed” enough?

Suppose you ask the main Agent to fix a shopping cart total and run the regression tests. If it runs the tests and then changes the code, the earlier pass is stale. Ask it to run a separate test command after the last change and retain the tool result.

When FortisLoop detects a test requirement, it also checks the last test record after the latest recognized change. Even if the model says the work passed, a failed test changes that verdict to `incomplete`. Missing usable passing evidence changes it to `unverified`. Passing tests alone do not establish that other requirements were met. The verifier subagent may use inherited tools to run inspection or non-mutating tests; the main Agent makes repairs. Read-only behavior is a prompt-level constraint, not a plugin-enforced sandbox.

### <a id="clarifications"></a>Answer a question or amend a request

FortisLoop asks the main Agent to raise outstanding decisions together, one to three questions at a time. Clarification counts as a review but does not use the repair message. There is no automatic recheck while waiting. An answer in the same turn can use any remaining reviews; an answer in a new turn starts a fresh budget.

For example, ask to export a report with Chinese headers and no upload. If the main Agent offers “1. CSV, 2. JSON” and you reply “the second,” FortisLoop attaches the selected JSON option to that reply. If you then say “only export this month” and “switch back to CSV,” the model should keep the header and upload constraints and change just the format. While a clarification is pending, direct replies like “JSON,” “this month” or “please use English headers” can continue the same task.

FortisLoop deduplicates questions by text within the session. If the model repeats the same batch after your answer, it won't ask again. If it returns only a subset, those questions remain open. Other verdicts end the wait. A pass, a blocked result, a recognized task switch or cancellation clears the old task's clarification record.

## <a id="configuration"></a>Configuration: pause or resume verification

The only setting is `enabled`, a boolean that defaults to `true`. Missing configuration, `null` and `{}` all enable checks on first load and after a restart. To pause checks without uninstalling, switch off the bundle in **Plugins** or edit the profile patch at `$DSH_HOME/profiles/<name>/cordis.patch.yml`:

```yaml
- id: fortisloop
  config:
    enabled: false
```

- The bundle already inserts the `fortisloop` row. Target it by `id` without a top-level `name`. Don't edit `node_modules`. An override replaces the row's entire `config`.
- The file must be a YAML list. Replace an empty `[]` or merge the entry into the existing list, updating the matching item if present. Save as UTF-8 without a BOM. Windows PowerShell 5.1 adds a BOM with `Set-Content -Encoding utf8`.
- With configuration hot reload enabled, save a valid patch to apply it. Otherwise restart DSH. To resume, change `false` to `true` and make sure both the bundle and its row are enabled.

`enabled: false` skips the verification evidence snapshot, model request and feedback, leaving the original stop behavior intact; it also skips multi-Agent gate queries and gate warnings. While loaded, the Host adapter still listens to session events and records tool-result metadata. To stop those listeners, switch off the bundle and confirm the change took effect.

## <a id="troubleshooting"></a>Troubleshooting

| Symptom | What to check, in order |
| --- | --- |
| Missing plugin or unexpected old behavior | Check the package source, host and profile. Installing in `web` does not change Desktop. Restart the right process after a CLI install. For a directory link, check that you rebuilt `dist/index.js`. |
| Installed but not running | Check the bundle switch, the plugin row and `enabled`. Check [build compatibility](#compatibility), startup diagnostics, the session model route, and whether the `subagents` service and `spawn` provider are available; the child must also inherit the main Agent's tools and run permissions. Current builds have no required service dependency (`inject = []`); when those runtime conditions are missing, verification shows `request-failed`. If prompted to restart, do so and verify again. |
| Logs present but no Web row | Check the Web Connection service and chat UI. Look for a client sync warning on the Plugins page, retry synchronization or reload the page. Rows lost to history limits, session disposal or plugin reload cannot be restored. |
| Root Agent finished but no verification record appears | In multi-Agent collaboration, related subagents and their descendants still working, not yet started up or settled, or unprocessed subagent settlement messages in the root Agent's inbox all defer verification: no verifier model call is made and no allowance is consumed. Wait for the subagents to finish and for the root Agent to process them, then end the turn again. Idle resident subagents parked on input do not count as working; if no record appears, check the [skipped-turn conditions](#limits). |
| No row or log | Make sure the running profile shows `info` logs from `fortisloop`. Try the [installation check](#verify-installation) to rule out [skipped turns](#limits). |
| Stuck on `Reviewing evidence…` | Check the model service and network. The plugin waits for the provider; changing `timeoutMs` has no effect. If you cancel, inspect work already done before repeating the task. |
| The row won't expand | When verifier subagent activities exist, the status row should show expandable Thinking or tool child rows; click one to see the redacted, bounded reasoning excerpt or tool input/output summary. Without activities the row stays plain; refresh the page or restart Desktop to load the new build. Main-Agent repair steps remain in DSH's native process summary. |
| Patch ignored or `dsh-fortisloop: config…` error | Check the list structure, encoding and boolean value. Don't use the string `"false"`. Check for a higher-priority home patch or launch override, then [reload the configuration](#configuration). |
| `pnpm docs:render` or contributor checks fail | These aren't runtime requirements. Check Chrome, Edge or `PUPPETEER_EXECUTABLE_PATH`, plus the docs and assets. See [Contributing](../CONTRIBUTING.en.md#tests-and-checks). |

### <a id="error-codes"></a>Look up an `error` code

Only `error` carries a `code`. The Web row gives a short explanation; the process log has the code. FortisLoop won't switch providers or redirect a failed check through the main Agent.

| `code` | Meaning and next check |
| --- | --- |
| `request-failed` | The verifier subagent could not start or finish: the `subagents` service or `spawn` provider is missing, activation or result waiting failed, it ended `aborted` without external cancellation, or it ended with `error`, `refusal`, or another non-`completed` reason. Check the DSH subagent service, parent tools and run permissions, and the session's model route. |
| `truncated-output` | The verifier subagent ended with `max-tokens` (provider default output budget exhausted). The plugin imposes no fixed `maxTokens` or character cap; other failed endings map to `request-failed`. Truncation of the main Agent's turn instead skips verification. |
| `invalid-json` | The verifier returned empty text or unparseable JSON. |
| `invalid-verdict` | The JSON violates the five-field protocol or the verdict contradicts its issues. See [Architecture](architecture.en.md). |
| `steer-failed` | Feedback could not be prepared or delivered to the main Agent. Check that the conversation is still active and inspect what the Agent actually did before continuing. |

## <a id="logs-and-diagnostics"></a>Logs and diagnostics

Search the DSH process log for `FortisLoop` at `info` level. Match state lines by `session` and `turn`. Metrics carry a turn number but no session ID. This example shows a passing check with illustrative numbers:

```text
FortisLoop turn=1 state=reviewing session=example-session
FortisLoop review metrics turn=1 attempt=1 requests=1 latencyMs=842 cacheReadTokens=800 cacheWriteTokens=0 uncachedInputTokens=200 outputTokens=180
FortisLoop turn=1 state=passed session=example-session
FortisLoop review cache summary turn=1 attempts=1 requests=1 latencyMs=842 cacheReadTokens=800 cacheWriteTokens=0 uncachedInputTokens=200 outputTokens=180 totalInputTokens=1000 cacheHitRate=80.0%
FortisLoop main flow usage turn=1 requests=unknown latencyMs=unknown cacheReadTokens=unknown cacheWriteTokens=unknown uncachedInputTokens=1200 outputTokens=180 totalInputTokens=unknown cacheHitRate=unknown
```

Example failure: `FortisLoop turn=2 state=error code=request-failed session=example-session`.

- `review metrics`: request count, elapsed time and provider-reported usage for one attempt. Failed checks may have metrics. Canceled checks and attempts without a model route may have none.
- `review cache summary`: at the end of a turn with verification attempts, totals the recorded review metrics. `attempts` counts attempts, which can differ from the request count.
- `main flow usage`: at the end of the same turn, reports changes in the optional `tokenUsage` projection since the turn began. It cannot supply request count or latency, so both are always `unknown`.

In both summaries, `totalInputTokens` adds cache reads, cache writes and uncached input. `cacheHitRate` is `cacheReadTokens / totalInputTokens` as a percentage. A missing input count or a zero denominator gives `unknown`. Unknown usage is not zero and does not indicate whether you were billed.

## <a id="cost-and-privacy"></a>Cost and privacy

Each check starts a fresh independent subagent through the optional `subagents` service and its `spawn` provider. It uses the inherited session's provider and model route; it is parented to the main Agent, has its own context, inherits the parent's tools and run permissions for read/search inspection and non-mutating checks such as tests, and does not replay the main Agent's conversation history. The plugin passes one initial task message: the fixed verifier instructions first, followed by the serialized material; DSH's own child system prompt, tool definitions, and run context are supplied separately by the host. This adds usage and waiting time. The main Agent's model and tool calls for repairs may also incur charges. In multi-Agent collaboration, the passive gate before a root stop only queries host state; it makes no model call and sends no extra material. There is no plugin-imposed timeout or deadline. The legacy `timeoutMs` setting is ignored.

### What goes to the model?

The Host selects material from session events. It does not replay the main Agent's full history, reasoning trace, or main system prompt, and it does not add session IDs, turn or attempt numbers, timestamps, or usage statistics to the verification input. The verifier subagent inherits the main Agent's tool definitions and run permissions as part of its DSH child context. Evidence is not shared across sessions.

| Material | What the request can contain |
| --- | --- |
| Requirements | The latest 24 requirements for this task, up to 4,000 characters each plus up to 1,600 characters of reference context. Sources include `user`, `user-question-reply` and successful `ask_user_question` answers. The plugin's own `fortisloop-review` feedback does not count. |
| Clarifications | Structured replies retain selected answers, custom text and matching question text. Skipping is not consent. Pending questions may accompany the next request as `priorClarifications`. |
| Tool records | `tool`, `call`, `ok`, `change`, `test`, `testOutcome`, `output`. Call summaries are limited to 400 characters and outputs to 1,200. They can include commands, paths, returned text and still-relevant records from earlier turns of the same task. |
| Files | The Host can read current file contents within the session workspace, using paths from tool arguments classified as changes. It reads without writing and includes up to 6 files, 4,000 characters each, with `truncated` when cut. A failed write may still expose existing contents. A file with no recognized path may be missing. |
| Answer text | For tasks identified as writing, translation, explanation or Q&A, the request can include the latest assistant answer for the task, up to 12,000 characters. |

Short outputs or files may fit in full. Pattern-based redaction can miss secrets. If you can't share this material with the configured model provider, [disable checks](#configuration) before starting the task. This doesn't change how the main Agent handles data.

### What stays behind?

Status records contain `state` and `turn`, with optional `detail`, `code` and `activities`. `reviewing` history entries carry the verifier subagent's activities: `thinking` shows redacted, bounded reasoning, and tool activities (for example `commands` and `read`) show redacted input/output summaries; the Web status row expands them row by row like DSH inline activity summaries. The verifier subagent inherits the main Agent's tools and run permissions, but read-only behavior is a prompt-level constraint, not a plugin-enforced sandbox; main-Agent repair steps remain in DSH's native process summary. The Web `detail` can include a summary, findings, questions or conditions for proceeding, up to 600 characters. It keeps the last 32 turns with status records per session in memory. Agent or session disposal, plugin unload and process restart clear them.

FortisLoop state logs include turn number, state, optional error code and session ID. They omit `detail`, prompts, tool output, file contents and clarification questions. Remove session IDs from shared diagnostics. Don't attach entire conversations, configuration dumps or sensitive screenshots. DSH session records and provider retention policies are separate. See [Data boundaries](architecture.en.md#data-boundaries).

## <a id="limits"></a>When can a check or a requirement be missed?

- Checks apply to ordinary main Agent sessions and stay anchored to real user requirements. They skip subagents' own sessions, side chats, scheduled or goal continuations without real user input, and turns that were canceled, errored or truncated (`max-tokens`). A root turn continued to handle a subagent's `subagent-settled` or `agent-message` result can be checked, still anchored to the most recent real user task requirements; these notices do not count as user requirements, and no check runs without a real user requirement. New input can invalidate a running check. A start log does not guarantee a final verdict.
- In multi-Agent collaboration, FortisLoop defers without consuming allowance while related subagents and their descendants are still working (including running, starting up, or settling) or the root Agent's inbox still holds unprocessed subagent settlement messages; verification runs only after the root Agent has received and processed the results and is again ready to end the current user-task turn. Idle resident subagents parked on input do not count as working; completed, failed, or canceled subagents do not block verification. If a related subagent produces a new result during verification and the evidence changes, that stale result is voided and discarded (the attempt already started is not refunded).
- Known limits of the multi-Agent gate: DSH still reports a local subagent waiting for a user answer as `running`, so the verification verdict for the root turn may be delayed (the UI is not locked and the root Agent can still end the turn); if optional DSH APIs are missing or a query fails, the previous stop-time verification behavior applies; a run started before a plugin reload may lack lifecycle events, and external subagents can only be tracked through start/end events; a subagent's own tool and test records are not aggregated into verification, so overall verification relies on the root Agent's final answer, root-session records, and the workspace. See [Architecture](architecture.en.md#multi-agent-gate) for implementation and verification scope.
- The optional `sessionProjections` service can report through `userQuestions` that the main Agent is waiting for an answer. An `open` question skips verification. With `continued`, the Agent has moved on even though you can answer later. A question mark alone doesn't signal a wait.
- Selection starts with all eligible input from the current turn. Only if every entry continues, amends, references or answers an earlier request does FortisLoop follow that chain back to its first substantive request. A shared topic alone doesn't link tasks. A standalone request can leave earlier constraints and tool evidence behind. Use wording like “only,” “also,” “keep” or “switch back,” or restate important constraints.
- The plugin uses wording to identify task boundaries. It makes no extra model call to rewrite requirements. For a reply like “as you suggested,” it attaches a recommendation only if it can identify the sentence in the preceding question or options. Rules for identifying tasks, changes and tests can be wrong. The model may miss a defect or ask for unnecessary work. A pass is not proof of correctness.
- There is no per-session switch, manual recheck, custom verification prompt, alternate verification model or preset, separate activity dashboard, planner or cross-session memory; verifier activities are inline expandable child rows on the status row.

## <a id="uninstall"></a>Uninstall

To pause checks and keep the package installed, [turn it off](../README.en.md#disable). To remove it, select DSH-FortisLoop under **Plugins** and confirm uninstallation, or run this for an ordinary profile:

```powershell
dsh plugin --profile web remove dsh-fortisloop
```

Restart the corresponding process after a CLI removal. For a UI removal, follow the prompt. Remove only the obsolete `fortisloop` override from the profile patch, leaving `[]` if the list is now empty. Check the Plugins page or confirm that `dsh --profile web --dump-config` no longer lists `id: fortisloop`.

Uninstalling does not delete conversations, session data or logs saved by DSH. It does not undo the main Agent's changes to files or external systems.
