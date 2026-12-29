English | [Chinese](DETAIL.md)

# DSH-FortisLoop

FortisLoop adds adaptive, independent verification to DeepSeek Harness for a more powerful, more reliable Agent Loop.

If the main Agent changes code after running tests, the earlier results do not establish that the final change passed. FortisLoop starts an independent verifier subagent to check your request against the execution record before an ordinary main conversation ends. Verification is on by default when the bundle is enabled.

Each review may add cost and send task material to the selected model provider. Verification is not a read-only sandbox; a `PASS` does not guarantee correctness or authorize an irreversible action. Read [cost and privacy](usage.en.md#cost-and-privacy) before working with sensitive material.

| Goal | Where to go |
| --- | --- |
| Install and confirm it runs | [Install and try it](usage.en.md#install) |
| Toggle checks or change the model or reasoning effort | DSH **Settings → FortisLoop** |
| Diagnose, pause, or remove | [Troubleshooting](usage.en.md#troubleshooting) · [Configuration](usage.en.md#configuration) · [Uninstall](usage.en.md#uninstall) |

The current stable GitHub release is `0.1.4`; npm is updated separately, so check your installed version. See the [changelog](../CHANGELOG.en.md) for version changes.

Relative links may appear as plain text in the detail view. Open the full guide in a browser: https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md. This link points to the latest repository version; consult the documentation for your installed version and its tag for applicable behavior. After installation, send a simple translation request in a new Agent-mode conversation in the same profile and look for the `FortisLoop` row; if it is absent, check the DSH process logs.

## What it does

DSH Chat mode automatically bypasses FortisLoop verification per session; Agent mode and saved settings are unaffected.

- Each turn allows up to 8 reviews and 7 automatic repair messages, counted separately. Both entries share one verification service, the `FortisLoop` status row, logs, metrics, and budget. The main Agent performs repairs.
- The main Agent can call `verify_task` with an optional `pending_action` string describing an intended action, its target, and expected effects; calls without arguments remain available. The description is untrusted data, not authorization or proof of execution. The task and stage (`completion`, `pre-action`, `post-action`) determine the evidence and verdict rules. A pre-action review checks authorization and readiness without treating the pending operation or its dependent effects as missing. The verifier may return without a tool call when evidence is sufficient; it does not request files, reports, or permissions merely as proof unless the original request requires them.
- Requests for the same task and scope coalesce. A reliable `PASS` can be reused while requirements, scope, workspace, evidence, external action state, model, and reasoning effort fingerprints remain unchanged. Neither consumes budget. After budget exhaustion, a new request returns an error even with a cached `PASS`.
- `verify_task` returns a five-field tool result (`verdict`, `summary`, `evidence`, `issues`, `clarifications`). It does not steer automatically or consume repair messages. The stop-time entry sends feedback for `INCOMPLETE`/`UNVERIFIED` only while both budgets remain; the main Agent can then repair or gather evidence before a later recheck. `PASS`, `BLOCKED`, errors, and cancellation do not trigger repair. A `PASS` covers only the reviewed scope and evidence; it is not task completion or expanded authorization.
- If a key decision is missing, the plugin asks the main Agent to gather 1 to 3 questions in one batch. Clarification uses no automatic repair feedback and does not trigger an automatic recheck. When DSH confirms that it is already waiting for your answer, verification is skipped. Proactive and passive verification share the same clarification ledger.
- Reviews follow the current session's provider, model, and reasoning effort by default. In **Settings → FortisLoop**, choose the acceptance model and reasoning effort separately (including explicit `off`); clear a field to follow the session again. New reviews in already-open sessions use saved settings without restart; in-flight reviews keep their launch settings. An unsupported explicit effort or unavailable model/provider produces an error without switching routes. Changing the route or effort in use invalidates old `PASS` reuse.
- In multi-Agent work, the review waits for related subagents and descendants to stop working and for the root Agent to handle subagent settlement results. If new results change the basis during verification, the stale result is discarded. Idle subagents waiting for input do not block; `verify_task` uses the same gate.
- When enabled, the main Agent's instructions require it to call `verify_task` and wait for an explicit `PASS` before hard-to-reverse actions such as publishing a release, deploying, or sending externally. If changes are needed after such an action, it must first obtain your explicit consent; publishing again requires separate authorization and must not bump the version automatically. These are prompt-level soft constraints: the plugin does not intercept tool calls or irreversible actions; errors, cancellation, unavailability, and non-`PASS` verdicts never approve an action.
- The verifier's instructions omit unrelated project guidance such as `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.cursorrules`, skill catalogs and automatic injection, planning reminders, and developer presets. Host safety constraints and tools remain, including read/search/shell, on-demand skills, unknown third-party tools, PTC `run_code`, and goal/schedule/timeline read-only query entry points. Known write, management, delegation, and media-generation workflow tools are hidden. The main Agent and ordinary subagents are unaffected. This is not a file, read-only, or project sandbox, nor permission isolation: the verifier inherits the working directory and permissions, and retained tools can still modify the environment. Verification material and `PASS` caches are separated by session and project root; cross-project runtime isolation has not been tested.

## What you will see

`FortisLoop · Reviewing evidence…` in a Web reply or at a `verify_task` call means a check has started. A call that does not start shows no row. An error, cancellation, or invalidation after starting shows `error`; unloading the plugin or disposing the session or Agent clears the row. Check the result for the same turn:

- **Check passed**: visible evidence supports the reviewed scope, but the model can still be wrong.
- **Incomplete** or **Unverified**: the former found a concrete problem, the latter lacks evidence. While review and feedback budget remain, the plugin asks for repairs or verification first; after the eighth review it keeps the result.
- **Needs clarification** or **Blocked**: answer the question, or check the required condition and permissions.
- **Independent verification did not complete**: requesting, response parsing, or feedback delivery failed. The original flow continues, and this is not a pass. For headless runs, check the [status and error logs](usage.en.md#logs-and-diagnostics).

## Before enabling

There is no plugin-imposed timeout or deadline. Requests use the session route by default; **Settings → FortisLoop** can override the acceptance model or reasoning effort independently. Requests may include requirements, clarifications, scope, external-action state, filtered tool evidence, workspace changes and files, and assistant responses and revisions. `assistantResponse` has a 64,000-character cap; exceeding it ends the review with an internal error. Responses and other material are untrusted data, not authorization or objective evidence of actions, tests, files, or releases. Main-Agent reasoning is not included and cache fingerprints stay local. Redaction can miss secrets; check [data scope](usage.en.md#cost-and-privacy).

The plugin declares DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1` and Node.js `^24.22.3 || >=26.13.1`. Verification needs `subagents`/`spawn`; `verify_task` needs optional `tools`, and the Web row needs the Web connection service. Host tests pin `0.3.0-rc.5`; earlier builds were checked on `0.3.0-alpha.1`, `0.3.0-rc.1`, and `0.4.0-alpha.1`. On `0.4.0-rc.1`, offline installation of the 0.1.0 package using the official CLI and Standard/PTC operation were checked, but not the full host suite or Windows GUI. The historical `v0.1.0-beta.6` range is `^0.3.0-alpha.1 || 0.4.0-alpha.1`; it and earlier prereleases lack `verify_task` and the shared service. A declared range is not a test of every version; see [compatibility](usage.en.md#compatibility).

## Pause or remove

Turn off or uninstall the plugin bundle on the **Plugins** page. To pause verification only, turn off **Acceptance checks** in **Settings → FortisLoop** and save; the model and reasoning-effort selections remain. Started reviews are not forcibly terminated by disabling checks. No new review or automatic feedback starts while disabled, and the proactive tool returns a disabled error rather than `PASS`. Clear the model or effort on the same page and save to follow the current session again. The corresponding configuration fields are `enabled`, `acceptanceModel`, and `acceptanceReasoningEffort`; handwritten configuration can pause checks with `enabled: false`, but an entry containing only `enabled` replaces the whole `config`, so keep the saved model and effort fields when needed. See the [configuration example](usage.en.md#configuration) and [uninstall steps](usage.en.md#uninstall).

[Install and examples](../README.en.md) · [Usage guide](usage.en.md) · [Architecture and protocol](architecture.en.md) · [Contributing](../CONTRIBUTING.en.md)
