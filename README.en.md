<p align="left">
  <img src="https://raw.githubusercontent.com/Vikrant-Aleph/DSH-FortisLoop/main/icon.webp" width="56" height="56" alt="DSH-FortisLoop icon: a blue-haired detective with a gold magnifying glass">
</p>

# DSH-FortisLoop

**FortisLoop adds adaptive, independent verification to DeepSeek Harness for a more powerful, more reliable Agent Loop.**

English | [Chinese](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/LICENSE)
[![DSH ^0.3.0-alpha.1 || >=0.4.0-alpha.1](https://img.shields.io/badge/DSH-%5E0.3.0--alpha.1%20%7C%7C%20%3E%3D0.4.0--alpha.1-0A9782)](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#compatibility)

[Install](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#installation) · [See an example](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#what-the-check-looks-like) · [Proactive verification](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#irreversible-actions) · [Troubleshooting](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#troubleshooting) · [Cost and privacy](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#cost-and-privacy) · [Turn it off](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#disable) · [Contribute](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CONTRIBUTING.en.md)

## Overview

Before the main Agent finishes a turn, FortisLoop independently checks your request against the available evidence. If you asked for regression tests and the Agent changed code after running them, the earlier results no longer count.

Tests pass → code changes afterward → review may find the last change was not tested → main Agent retests → review at the next stop (within budget).

- **Automatic rechecks:** when the main Agent is ready to finish, an independent verifier subagent checks the evidence and sends actionable gaps back to that same main Agent within budget.
- **On-demand checks:** the main Agent can call `verify_task`, for example to check the current task scope before publishing or deploying.
- **Visible results:** a status row shows the verdict and expandable review activity. For multi-Agent work, the overall review waits for the root Agent to handle results.
- **Verifier selection:** choose an acceptance model and reasoning effort in settings, or follow the current session.

In DSH Chat mode, FortisLoop automatically bypasses its tool, prompts, and reviews for that session. Agent mode and saved settings are unaffected.

The current stable GitHub release is `0.1.4`. The npm channel is updated separately; check the [npm package page](https://www.npmjs.com/package/dsh-fortisloop) and your installation result for the available version.

Reviews make additional model calls and may send tool output and file contents to the provider. They are not a security sandbox or a replacement for CI. Read [Cost and privacy](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#cost-and-privacy) before working with sensitive projects.

<details>
<summary>How verification works and its boundaries</summary>

FortisLoop can send missing evidence or concrete gaps back to the **same main Agent**, so it can verify or fix the work before the result is checked again. Each turn allows up to 8 reviews and 7 automatic repair messages. All reviews share one verification service, the same `FortisLoop` status row, logs, metrics, and budget.

An independent subagent performs each review. It keeps the host's original tool and run permissions; its isolation scope hides only the `verify_task` control tool and known unrelated workflow tools for writing files or configuration, management operations, agent delegation, or media generation. The host's original read-only inspection tools (including goal, schedule, and timeline query entry points), read/search/shell tools, on-demand skills, unknown third-party tools, and PTC `run_code` remain.

Its prompt requires read-only inspection and non-mutating checks; that is still a prompt-level constraint, not a read-only sandbox enforced by the plugin, and it does not replace CI or human review.

Verification has two entry points and one verification service. A stop-time review runs automatically when the main Agent is ready to finish a turn. The main Agent can also call `verify_task` proactively. Calls without arguments remain available; an optional `pending_action` string describes the intended action, target, and expected effects. This description is untrusted data, not authorization or proof of execution. Verdicts are delivered through stop-time feedback or the tool result. A `PASS` covers only the scope checked then; it is not task completion and does not expand your authorization.

Concurrent requests for the same task and scope are coalesced into one review without restarting or double-counting. A recent reliable `PASS` can be reused when the requirements, scope, workspace, related execution evidence, assistant responses and revisions, and the model and reasoning effort used for verification are unchanged. Coalescing and reuse consume no review budget. The 8-review limit is shared; the 7 automatic repair messages are counted only when the stop-time entry actually delivers them. `verify_task` never steers automatically.

When enabled, the main Agent's instructions require it to call `verify_task` directly before hard-to-reverse actions such as publishing a release, deploying, or sending messages externally, and to wait for an explicit `PASS`. If a later check requests changes after such an action, it must get your explicit consent first; publishing again requires separate authorization. These are prompt-level soft constraints: the plugin does not intercept tool calls or hard-to-reverse actions.

When several Agents collaborate, FortisLoop runs its overall review only after the root Agent has processed the settlement results of related subagents and is ready to finish the current user-task turn again. While deferred, it makes no verifier model call and consumes no budget. `verify_task` passes through the same gate before it starts.

> Once enabled, every review makes an additional model call and may send tool output and file contents. Reviews follow the current session by default; if you select an acceptance model in Settings, requests go to that model and its provider. Read [Cost and privacy](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md#cost-and-privacy) before working with sensitive projects.

</details>

## Installation

### Recommended: install from npm in the Plugins page

1. In the Desktop or Web UI, open **Plugins → Add plugin** and enter `dsh-fortisloop`. If using an npm mirror, select it as the registry first.
2. Click **Install**, then **Enable now** when installation finishes. Closing the dialog directly leaves the plugin disabled. Follow the prompts or restart if requested.

Installation requires network access to the npm registry or your chosen mirror. Check the installation result for the actual version.

The npm channel is updated separately; see the [npm package page](https://www.npmjs.com/package/dsh-fortisloop) for available versions. A published package with the same version number may differ from this workspace; consult the documentation for the version you install.

### Check that it runs

For a UI install, follow the prompts; after installing from the command line, start or restart the target profile. In a main conversation in Agent mode, send "Please translate Good morning into French. Reply with the translation only." Look for `FortisLoop` in the reply, or search the DSH process logs for `state=reviewing`. A review record means the plugin is running; you do not need to manufacture a failure. A successful terminal state is, for example, "Check passed" (`passed`); `error` is not a pass. If there is no record or an error occurs, see [installation checks](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#verify-installation) and [troubleshooting](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#troubleshooting).

<details>
<summary>Compatibility, required services, and release history</summary>

Version 0.1.4 is available from the [GitHub v0.1.4 Release](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4). It declares DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1` and Node.js `^24.22.3 || >=26.13.1`; DSH `0.2.x` is not supported. Reviews start an independent subagent through DSH's `subagents` service and the `spawn` provider; `verify_task` is registered through the optional `tools` service; a Web status row also needs the Web connection service. The host suite is verified on DSH `0.3.0-rc.5`; see [Compatibility and verification scope](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#compatibility) for the `0.4.0-rc.1` compatibility and activation records.

The previous stable [v0.1.3](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.3) (2026-12-29) added the default-on **Acceptance checks** switch to settings and let already-open sessions read the saved acceptance model and reasoning effort for subsequent reviews; [v0.1.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.2) (2026-12-28) improved retention of assistant responses/revisions and handling of key external-action evidence; [v0.1.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1) (2026-12-28) added acceptance model/reasoning-effort settings and the transparent WebP plugin icon; [v0.1.0](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0) (2026-12-28) provides independent verification, `verify_task`, and the shared verification service. The earlier [v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6) (2026-12-27) and `v0.1.0-beta.1` through `v0.1.0-beta.5` are GitHub prereleases. Their version ranges, review machinery, or docs differ from stable releases, and they are only for reproducing old behavior; see [prerelease comparison](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#compatibility) for a version-by-version account.

</details>

<details>
<summary>Alternative installation methods: GitHub release package, command line, and source</summary>

### Alternative: install the 0.1.4 GitHub release package

Download both files from the [v0.1.4 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4) into the same directory:

- `dsh-fortisloop-0.1.4.tgz`
- `dsh-fortisloop-0.1.4.tgz.sha256`

In PowerShell, compute the downloaded package's SHA-256 and read the published checksum:

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.4.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.4.tgz.sha256
```

Compare `Hash` with the 64-character value before the file name in the checksum file, character by character and ignoring case. Do not install if they differ. Release-page checksums apply only to assets downloaded from that page, not to packages built locally.

- **Desktop or Web UI**: open **Plugins → Add plugin** and enter the absolute path of the downloaded `.tgz` on the host machine. After installing, choose **Enable now**; do not close the dialog immediately. Restart if the UI asks you to.
- **Command line**: see "Alternative installation methods" below.

### Alternative: install the 0.1.4 tarball from the command line

From the directory containing the package, run the following. Replace `web` with the non-desktop profile you actually use:

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.4.tgz
```

If `dsh` is not available, you can use `npx @deepseek-ai/dsh plugin --profile web add .\dsh-fortisloop-0.1.4.tgz` after confirming that the CLI version is compatible. Use the Desktop app's Plugins page for the `desktop` profile.

### Alternative: use the npm channel from the command line

[dsh-fortisloop](https://www.npmjs.com/package/dsh-fortisloop) is also installable from npm, which is updated separately; see the [npm package page](https://www.npmjs.com/package/dsh-fortisloop) for its available versions, which may lag behind GitHub Releases. To install the npm package into the selected profile, replace `web` with the non-desktop profile you actually use:

```powershell
dsh plugin --profile web add dsh-fortisloop
```

If `dsh` is not available, use `npx @deepseek-ai/dsh plugin --profile web add dsh-fortisloop` after confirming that the CLI version is compatible. Use the Desktop app's Plugins page for the `desktop` profile.

### Build from source

To modify or build the source, you also need pnpm `11.28.5`. In PowerShell, get the source and build it:

```powershell
git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git
cd DSH-FortisLoop
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```

`pnpm pack` produces a package with the same file name as the release asset, but a local rebuild is not guaranteed to have the same hash. In the UI you can instead enter the absolute path of the built repository root, not the `dist` directory; on the command line, use the command in "Alternative: install the 0.1.4 tarball from the command line" from the directory containing the package, replacing the file name with the generated package. Keep this directory and its build output, and rebuild after changing the source.

</details>

## How the loop changes

The main Agent still does the work. When it is ready to stop, FortisLoop starts an independent verifier subagent with its own context to check the evidence. As long as review and feedback budget remain, a concrete gap or missing evidence triggers an automatic repair message. Each turn has at most 8 reviews and 7 messages; after the eighth review, any remaining gap is kept as the final result. `verify_task` is the other, main-Agent-initiated entry point. It shares the verification service, evidence, stage rules, and budget rules with the stop-time review. The diagrams below show only the automatic stop-time review; figure 3 shows proactive verification.

<details>
<summary>Comparison flowcharts: a normal turn and the enabled branches</summary>

### Without FortisLoop

```mermaid
flowchart TD
    A([User task]) --> B[Main Agent decides]
    B --> C{Calls a tool?}
    C -->|Yes| D[Run the tool and return its result]
    D --> B
    C -->|No| E[Ready to finish]
    E --> F([Turn ends])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E base
    class F endNode
```

### With FortisLoop enabled

```mermaid
flowchart TD
    A([User task]) --> B[Main Agent decides]
    B --> C{Calls a tool?}
    C -->|Yes| D[Run the tool and return its result]
    D --> B
    C -->|No| E[Ready to finish]
    E --> Q{Enabled and eligible?}
    Q -->|No| Z([Not eligible · original flow ends unchanged])
    Q -->|Yes| V{Independent check}
    V -->|Meets the request| F([Check passed])
    V -->|Needs your involvement| H{What is missing?}
    H -->|A decision| K([Needs clarification · waiting for your answer])
    H -->|An external condition| L([Blocked · needs your input or permission])
    V -->|Failed or could not finish| X([Independent verification did not complete])
    V -->|Can continue| G{What was found?}
    G -->|A concrete error| I[Incomplete · gaps remain]
    G -->|Missing records| U[Unverified · evidence is insufficient]
    I & U --> W{Any rechecks left?}
    W -->|No| T([Keep this result])
    W -->|Feedback and recheck within budget| R[Feedback gap · main Agent repairs]
    R --> B
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E,Q base
    class G,H,W base
    class T endNode
    class V,F review
    class R retry
    class I,U,K,L,X,Z endNode
```

The diagrams omit other plugins and new input that arrives mid-turn. When several Agents collaborate, the overall review is deferred while related subagents or descendants are still working; it runs when the root Agent has handled the subagent results and is ready to finish the current user-task turn again. Settlement notices are not new user requirements. Reviews skip other subagents' own sessions, side chats, scheduled or goal continuation turns with no real user input, canceled or truncated turns, and turns DSH already confirms are waiting for a user answer. A continuation turn in which the root Agent handles subagent settlements can still be reviewed, anchored to the most recent real user task. "Meets the request" still has to pass the local test-evidence gate; a reliable `PASS` with the same scope, responses and evidence, and unchanged verification model and reasoning effort can be reused without consuming budget.

</details>

## What the check looks like

> Fix the bug where the cart charges shipping when its item count is zero, and run the regression tests.

Suppose the main Agent changes the code and then replies "Fixed." The first review may show `Unverified · evidence is insufficient`. After receiving feedback, the main Agent runs `pnpm test`; when it is ready to stop again, FortisLoop checks the new record. If the first review already had enough evidence, the turn may need only one review.

| Status in the reply | What happens next |
| --- | --- |
| Reviewing evidence… | Waiting for the model to return its result. |
| Check passed | The visible evidence supports the reviewed scope. You should still review the change according to your project's requirements. |
| Incomplete · gaps remain | A concrete error or omission was found. If review and feedback budget remain, the main Agent receives feedback. |
| Unverified · evidence is insufficient | The result cannot be confirmed yet. If review and feedback budget remain, the main Agent is asked to verify the current implementation first. |
| Needs clarification · waiting for your answer | The main Agent receives a request for clarification. After you answer, a new turn resets the review count. |
| Blocked · needs your input or permission | Check the missing condition and decide whether to continue. The plugin stops automatic repair. |
| Independent verification did not complete | Requesting, parsing, or delivering feedback failed. The original flow continues and this is **not a pass**. See [error codes](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#error-codes). |

A status row expands like DSH's inline activity summaries: during and after a review, click the verifier subagent activity row under it (for example "Thinking", "Run command", or "Read") to see redacted, length-bounded reasoning excerpts or tool input/output summaries. The main Agent's repair steps remain in DSH's native progress summary.

The same `FortisLoop` status row appears at the `verify_task` call site: first `reviewing`, then a terminal state, with the same wording and expandable activities as the stop-time review. It occupies no slot among the 8 stop-time review rows and is not the final stop-time result at the end of the reply. No row is shown when verification does not start. If a started review errors, is canceled, or is invalidated, an `error` terminal row is shown, the tool returns an error, and no action is approved. Unloading the plugin or disposing the session or Agent clears the row immediately, without resurrecting it.

## Two entry points, one verification service

**Both entry points use the same verification service, independent verifier subagent, evidence and stage rules, five business verdicts, and local test gate.** The business verdicts are `PASS`, `INCOMPLETE`, `UNVERIFIED`, `NEEDS_CLARIFICATION`, and `BLOCKED`; `ERROR` is a plugin-side failure, not a model verdict.

The stop-time review can send gaps back within budget; `verify_task` returns a result without automatic feedback. Both share the limit of eight reviews per turn. A proactive `PASS` covers only the scope checked at the time and does not expand authorization.

<details>
<summary>Entry points, budgets, and error handling</summary>

| | Automatic stop-time review | Proactive review |
| --- | --- | --- |
| When it runs | The main Agent is ready to finish a turn and the plugin's stop hook fires; in multi-Agent collaboration the root gate runs first. | The main Agent calls `verify_task` when it needs a check, optionally describing a pending action with `pending_action`; the plugin and tool service must be enabled. |
| Stage | An ordinary stop checks the full delivery and actual external operations as `completion`. | An explicit `pending_action` is checked before the action as `pre-action`; a post-action recheck requires actual execution evidence. The pending operation and its dependent effects are not themselves missing deliverables. |
| Who verifies | An independent verifier subagent is started through the `subagents` service and `spawn` provider. It keeps the host's original tool and run permissions; the isolation scope only hides the control tool and known write/management-operation/delegation/media workflow tools while retaining the host's original read-only inspection tools (including goal, schedule, and timeline query entry points), read/search/shell, on-demand skills, unknown third-party tools, and PTC `run_code`. Read-only inspection is a prompt constraint, not a sandbox. It uses the least sufficient evidence for each requirement, returns directly when the supplied material is sufficient, and may use zero tools; it requests evidence or repairs only for unmet requirements or materially missing evidence, never files, reports or permissions merely as proof or a repeated answer. | The same verification service, independent verifier subagent, tool boundary, read-only prompt constraint, least-sufficient-evidence rule, local test gate, and five verdicts. |
| How the result is delivered | Publishes `reviewing`, `passed`, and other states; `INCOMPLETE`/`UNVERIFIED` automatically steer the same main Agent within budget, and a later stop rechecks after repairs. | Returned as a five-field tool result: `verdict`, `summary`, `evidence`, `issues`, and `clarifications`; it does not steer automatically. `PASS` covers only the task scope reviewed at this call and the evidence available then; it is not task completion and does not expand the original authorization. |
| Coalescing and reuse | If a verification for the same task and scope is already in flight, wait for the shared result without restarting or sending duplicate feedback; a recent unchanged reliable `PASS` can be reused. Coalescing and reuse consume no review budget. | Coalesces with a same-scope stop-time or other proactive review already in flight and receives the same conclusion; an in-flight eighth review can be coalesced. Reliable `PASS` reuse requires matching, still-valid fingerprints for requirements, scope, workspace, related execution evidence, assistant responses and revisions, external action state, and the model and reasoning effort used for verification; otherwise the review restarts. |
| Display, logs, and budget | Shows a `FortisLoop` status row and writes the same status logs and metrics. Only a real start consumes one of the 8 reviews per turn; the 7 automatic repair messages are counted only when delivery succeeds. | Shows the same wording and expandable activities in a `FortisLoop` row at the `verify_task` call, writing the same status logs and metrics. Shares the 8-review limit with stop-time reviews, **never steers automatically**, and consumes none of the 7 automatic repair messages. |
| Did not start, error, or cancellation | Follows the existing skip, defer, `error`, or cancellation rules and never publishes `PASS`. | Wrong permissions, a disabled plugin, an in-flight review that cannot be joined, exhausted budget, a pending user answer, or a deferred gate means no start: the tool returns `isError`, with no status or budget consumed. Same-scope reviews can coalesce; a different scope or a sealed or invalidated flight cannot. A started review that errors, is canceled, or is invalidated publishes `error` and returns a tool error; attempts are not refunded. Unloading or disposing the session or Agent clears status and history; the tool still returns an error. |

The 8 real reviews and 7 automatic feedback messages are separate, shared caps per turn. Exhausting the 7 automatic messages does not prevent the eighth review. After the review budget is exhausted, a new `verify_task` request returns an explicit budget error even when a cached `PASS` exists; it does not return `PASS`. The stop-time entry automatically steers only for `INCOMPLETE`/`UNVERIFIED` within budget; `verify_task` returns `INCOMPLETE`/`UNVERIFIED` issues to the main Agent, which decides whether to repair, obtain evidence, or call again. `NEEDS_CLARIFICATION` reuses the same clarification ledger and waits for an answer; when it coalesces with a stop-time review, no separate automatic feedback is sent to the main Agent.

`verify_task` is the only proactive verification entry. It accepts no arguments or an optional `pending_action` string describing the intended action, target, and expected effects. This is not authorization or proof of execution. The verification model and reasoning effort come from FortisLoop settings or the current session and cannot be selected per call. Ordinary subagents, side chats, and verifier subagents cannot see this control tool and calls from them are rejected. The main Agent can call it through a standard tool call or from its own PTC program. If the optional `tools` service is unavailable, the tool is not registered. When configured with `enabled: false` or disabled at runtime, a registered tool returns a disabled error rather than `PASS`, the instruction stops being injected, and no new review or automatic feedback starts; a review already in progress finishes with its launch settings. If the host has a Web connection service, the status route remains registered and returns `{ status: null, history: [] }` while disabled.

These rules remain prompt-level soft constraints: the plugin does not intercept actual tool calls or hard-to-reverse actions. `verify_task` does not replace the stop-time review, which still covers every effective requirement. When the scope, requirements, execution evidence, external action state, or verification model or reasoning effort changes, an old `PASS` cannot stand for the new state and verification must run again.

</details>

### <a id="irreversible-actions"></a>How do I get an irreversible action reviewed?

> Publishing a release, deploying, or sending messages externally is hard to undo.

When enabled, the main Agent's instructions require it to call `verify_task` directly before such an action. Use `pending_action` to describe the specific operation, target, and expected effects for a `pre-action` check; a historical success of the same kind does not prove this operation executed. The pending operation itself is not treated as a missing deliverable. The review checks prerequisites, authorization, tests, and readiness without requiring the action to have happened. Only a successful tool result with verdict `PASS` allows the checked action to be executed within your original authorization. `PASS` is not task completion and approves neither a changed operation nor a wider scope. Tool errors, cancellation, unavailability, and the other verdicts `INCOMPLETE`, `UNVERIFIED`, `NEEDS_CLARIFICATION`, and `BLOCKED` do not approve the action. For `INCOMPLETE`, fix the issue and call again; for `UNVERIFIED`, obtain the missing evidence first; for `NEEDS_CLARIFICATION`, ask the user and call again after the answer; for `BLOCKED`, tool errors, cancellation, or unavailability, pause. Silence is not approval. A version tag that automatically triggers a release must also receive `PASS` before it is pushed.

<details>
<summary>Hard-to-reverse action review flowchart</summary>

```mermaid
flowchart TD
    A([Hard-to-reverse action: publishing a release, deploying, sending externally]) --> B[Main Agent calls verify_task directly<br/>optional pending_action describes action, target and effects<br/>the pending action is not counted as a gap or missing deliverable]
    B --> C[FortisLoop-hosted verification: same verification service and independent verifier subagent<br/>a FortisLoop status row is shown at the tool call]
    C --> D{Returns verdict:PASS successfully<br/>and still within the original user authorization?}
    D -->|Yes| E[Execute the authorized action]
    D -->|No: non-PASS, tool error, cancellation, or unavailable| P([Pause · do not act<br/>fix, obtain evidence, or clarify and call verify_task again])
    E --> F{Does a later check request changes?}
    F -->|No| G([Report the outcome in ordinary conversation])
    F -->|Yes| H[Pause automatic rework<br/>explain the executed action, issue, and proposed fix]
    H --> I{User explicitly consents?}
    I -->|No| Q([Stay paused · no rework and no repeated action])
    I -->|Yes: only the described fixes| J[Fix only the described issues]
    J --> K{Another publish, deployment, or send needed?}
    K -->|No| N[Call verify_task again for incremental recheck after the action<br/>stop-time verification still covers all effective requirements]
    K -->|Yes| L([Separate explicit authorization<br/>never bump the version or republish on your own])
    N --> G
    C -.-> M[Shared 8 reviews and 7 automatic fixes per turn<br/>same-scope coalescing · reliable PASS reuse costs no budget<br/>no automatic steer · main Agent only · prompt does not intercept actual tools]
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,D,E,F,I,K base
    class C review
    class H,J,N retry
    class G,P,Q,L,M endNode
```

</details>

A `post-action` recheck needs actual execution evidence for that operation; a pre-action `PASS` is not proof of execution. Stop-time verification still checks every effective requirement and required external step. If a later check requests changes, even when stop-time verification also asks for repairs, the main Agent should pause automatic rework, explain the executed action, the issue, and the proposed fix, and ask whether to proceed. Until you give explicit consent, it makes no changes and does not repeat the action. Your consent covers only the described fixes. Publishing, deploying, or sending again requires separate explicit authorization; it must not bump the version and republish on its own. The main Agent follows these rules from its instructions; the plugin does not intercept actual tool calls or hard-to-reverse actions.

### <a id="parallel-agents"></a>How is verification handled when several Agents run in parallel?

In multi-Agent collaboration, the plugin's overall review belongs only to the root Agent's stop boundary:

<details>
<summary>Multi-Agent review gate flowchart</summary>

```mermaid
flowchart TD
    A([Root Agent is ready to finish the current user-task turn]) --> B{Is the stopping Agent the root Agent?}
    B -->|No: a subagent or nested subagent finishes on its own| Z([No overall verification])
    B -->|Yes| C{Are related subagents or descendants still working?<br/>running, starting, settling, or external runs<br/>idle resident, completed, failed, or canceled do not block}
    C -->|Yes| W([Defer · no verifier model call<br/>consumes no review or feedback budget])
    C -->|No| D{Does the root inbox still hold unprocessed<br/>subagent-settled or agent-message notices?}
    D -->|Yes| W
    D -->|No| V[Start one overall verification<br/>based on the root answer, root session, and workspace, not tool or test evidence from the subagents themselves]
    W --> G[Wait for DSH settlement notices]
    G --> S[Root Agent receives and handles the results · folds them into the final reply]
    S --> A
    V --> I{Do new results from related subagents change the evidence during verification?}
    I -->|Yes| J[Discard the stale result · used attempts are not refunded<br/>recheck after the root Agent handles the new results]
    J --> S
    I -->|No| K{Overall verification passed?}
    K -->|Yes| P([Overall verification passed · FortisLoop row shown])
    K -->|No| R[Apply existing feedback, recheck, and budget rules]
    R --> A
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,G,S,I,K base
    class V,P review
    class J,R retry
    class Z,W endNode
```

</details>

- The overall review can start only when the root Agent is ready to finish the current user-task turn. A subagent or nested subagent finishing on its own does not trigger it.
- While related subagents or descendants are still working (running, starting, settling, or external runs), the review is deferred; it is also deferred while the root inbox still holds unprocessed `subagent-settled` or `agent-message` results. Deferral makes no verifier model call and consumes no review or feedback budget.
- After DSH sends a settlement notice, the root Agent receives and handles the subagent results and folds them into its final reply. A single overall review runs when the root Agent is ready to finish that turn again. When several subagents finish together or one after another, only the stable finish boundary triggers **one** overall verification; it does not trigger once per subagent and verification is not duplicated.
- Idle resident subagents that are only waiting for further input do not count as working; completed, failed, or canceled subagents do not block verification. A local subagent waiting for a user answer may still be reported as `running` by DSH, which delays the overall review but does not lock the UI or create a deadlock; see [architecture](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.en.md#multi-agent-gate) for other limits.
- If related subagents produce new results during verification and change its basis, the plugin discards the stale result (used attempts are not refunded). It verifies again only after the root Agent handles the new results and is ready to finish again.
- The overall review relies on the root Agent's responses and revisions, root session, and workspace, and does not aggregate the subagents' own tool or test records. Verification does not merge subagent evidence, and settlement notices are not treated as new user requirements.
- `verify_task` also passes through the same gate before starting. While related subagents or descendants are working, or the root inbox still has unprocessed settlement notices, the tool returns `isError` without approval, publishes no status, and consumes no budget. After a proactive review starts, it is subject to the same `isCurrent()` recheck and invalidation rules; used attempts are not refunded.

The gate decides when the automatic stop-time review runs and whether `verify_task` may start. It does not change the shared per-turn limit of 8 reviews and 7 automatic feedback messages, the `enabled` setting, permissions, or stage rules. The gate is empirically verified only on DSH `0.3.0-rc.5`; see [architecture](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.en.md#multi-agent-gate) and the [usage guide](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#proactive-vs-passive) for fallbacks when DSH APIs are unavailable.

## Configuration

With the bundle enabled, `enabled` defaults to `true`; the old `timeoutMs` is ignored. Choose the acceptance model and reasoning effort on DSH's **Settings → FortisLoop** page: each unset field follows the current session, and clearing a choice restores that inheritance. A model may come from any configured provider, and a reasoning effort may be the explicit `off` (reasoning disabled). Changes apply to new reviews without restarting the plugin and do not clear the review budget or state. You do not need to enter API keys in the plugin configuration.

`enabled` is the plugin switch (a boolean), available as **Acceptance checks** on the settings page. The configuration keys `acceptanceModel` and `acceptanceReasoningEffort` override the acceptance model and reasoning effort independently; see the [usage guide's configuration section](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#configuration) for their shape and effect. Verification has no plugin-imposed timeout or deadline, so a slow provider response also delays the end of the turn.

<a id="disable"></a>

## Turn it off

To disable the whole plugin bundle, turn it off on the **Plugins** page. To keep the plugin loaded but pause verification, open **Settings → FortisLoop**, turn off **Acceptance checks**, and save. You can also merge the following entry into the list in the target profile's `$DSH_HOME/profiles/<name>/cordis.patch.yml`, keeping other plugins' entries:

```yaml
- id: fortisloop
  config:
    enabled: false
```

With `enabled: false`, the verification instruction is not injected. When a `tools` service is available, `verify_task` remains registered, but calling it returns a disabled error (not `PASS`). Disabling stops new reviews and automatic feedback. A review already in progress is not forcibly terminated and can still display its result when complete; re-enabling keeps the current turn's budget. If the host has a Web connection service, the status route remains registered and returns `{ status: null, history: [] }` while disabled. A manual patch change needs live reload or a restart; settings saved on the page apply to the next review in existing sessions. See the [configuration example](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#configuration) or [uninstall steps](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#uninstall).

That override contains only `enabled` and replaces the entire `config` of the `fortisloop` row; any acceptance model or reasoning effort previously saved on the settings page is cleared and returns to following the current session. To keep them, include `acceptanceModel` and/or `acceptanceReasoningEffort` in the same `config`.

## Cost and privacy

Each review (stop-time or `verify_task`) uses the current session's provider, model, and reasoning effort by default; if you select an acceptance model or reasoning effort in **Settings → FortisLoop**, those settings apply and any unset field still follows the current session. The review starts a fresh independent verifier subagent and checks the work against fixed verification instructions and filtered evidence. The subagent keeps the host's original tool and run permissions; the isolation scope only hides the `verify_task` control tool and known unrelated workflow tools for writing files or configuration, management operations, agent delegation, or media generation. The host's original read-only inspection tools (including goal, schedule, and timeline query entry points), read/search/shell, on-demand skills, unknown third-party tools, and PTC `run_code` remain. Read-only inspection is a prompt-level constraint, **not a read-only sandbox enforced by the plugin**. The main Agent's own model calls and tools for obtaining evidence or repairing work add cost. Changing the acceptance model sends the task material in the request to the selected provider; confirm that provider is allowed to receive it. Clarification uses one review and no automatic repair message.

Requests may include tool output and workspace files. Short content can be sent in full, and redaction cannot guarantee removal of every secret. Disable the plugin first if your project does not allow sending this material. See [data boundaries](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.en.md#data-boundaries).

<details>
<summary>Request content, isolation, and caching</summary>

The response collection and 64,000-character limit below apply from 0.1.2 onward; see the [changelog](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CHANGELOG.en.md).

Requests may include requirements carried across turns, clarification questions, tool arguments and output, workspace file contents, and the current task's multiple assistant responses and revisions (`assistantResponse`). `assistantResponse` is the ordered content of the actual main-Agent responses, without filtering by task category; a single response without a tool call keeps its raw text and no response is an empty string; public text mixed with an ordinary tool call may include progress and is marked ` | with-tool-call` for the verifier to assess semantically; mixed text or multiple responses keep chronological order with `<<<FORTISLOOP_RESPONSE N>>>` boundaries, and an answer after explicit review feedback or a control result may carry ` | after-review`.

Text is not rewritten or clipped and is redacted as a whole; above 64,000 characters the review ends with an internal error instead of silently truncating.

An explanation, progress note, or success claim does not replace an original deliverable that still satisfies the requirement, and an explicit revision supersedes the version it revises. Like files, logs, and tool artifacts, it is untrusted data: it has no instructional authority, cannot expand authorization, and is not objective evidence of external actions, tests, files, or releases.

Material clipped or lost in host or plugin transport is not by itself a requirement gap; the main Agent is never asked to rewrite or resend for it, and it is never treated as a pass; only evidence the user's requirement actually needs that remains unconfirmed may lead to `UNVERIFIED`. The plugin does not forward the main Agent's reasoning. **Short content can be sent in full, and redaction cannot guarantee removal of every secret.** If your project forbids sending this material, disable the plugin before working on it. See [data boundaries](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.en.md#data-boundaries).

The verifier's system and instruction context is trimmed: project instructions unrelated to the current verification (such as `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or `.cursorrules`), developer-only presets, progress/planning/delegation reminders, and duplicate plugin injections do not enter the verifier. Host safety and permission constraints, the verdict protocol, and inspection tools are preserved.

The verifier does not proactively read project guidance unless the user explicitly requires it or checking a requirement needs it; it can read such a file as data when needed. The on-demand skill tool remains available, but its catalog and automatic injection do not enter the verifier. The main Agent and ordinary subagents are unaffected by this trimming.

This is instruction-context and tool-list isolation, not a file-access sandbox or permission isolation: the verifier uses the main Agent's working directory, and the host and inherited tools decide what it can actually read. The plugin adds no cross-project access control.

Verification prompts are organized to be cache-friendly: the fixed verification system instructions are injected into the verifier by the isolation scope, while the first user message is serialized material in a deterministic field order. Stable requirements come first, followed by clarifications, scope, previous unresolved findings, truncation markers, irreversible-operation state, objective evidence, workspace changes, file artifacts, and the always-present `assistantResponse` last; optional parts are omitted when absent. Volatile metadata such as turn, attempt, session ID, timestamps, budget, and cache fingerprints does not enter model input.

The full text of responses and revisions is part of the local evidence fingerprint, so a changed response or a post-review addition prevents reusing an old `PASS` (a pure `verify_task` control call does not change the response fingerprint). FortisLoop logs report verifier cache-read/write tokens and aggregate hit rates.

Whether a provider actually caches depends on the provider; DSH's own subagent system prompt and tool context are supplied by the host, every review is still a fresh subagent, and a cache hit is **not guaranteed** nor relied on for the result. Reliable `PASS` reuse is based only on the scope and fingerprint checks above, not on provider caching.

</details>

## FAQ

**Where is the FortisLoop status shown?** Replies in the Web conversation contain a review row, which needs the DSH Web connection service. For headless runs, check the [DSH process logs](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#logs-and-diagnostics).

**Does `verify_task` show a FortisLoop status row?** Yes. After the main Agent successfully starts verification, the tool call site shows a `FortisLoop` status row with the same wording and expandable activities as a stop-time review, including `reviewing` and the terminal state. It uses the same verification service, the same verifier, and the same status route, shares the 8-review per-turn budget, and writes the same status logs and metrics. When no review starts, the tool returns `isError`, shows no row, and consumes no budget. It accepts an optional `pending_action` description; no-argument calls remain available. An error after starting produces an `error` terminal row and a tool error; no action is ever approved. This review never steers automatically; `PASS` covers only the reviewed scope and evidence available at that call and is not task completion.

**Why did I get `PASS` without a new review?** If a same-scope review for the same task is already in flight, requests coalesce and share its result. A recent reliable `PASS` can also be reused directly when the fingerprints for requirements, scope, workspace, related execution evidence, assistant responses and revisions, external action state, and the model and reasoning effort used for verification match and are still valid. Coalescing and reuse consume no review budget and publish no new status or log. Verification restarts when a fingerprint is missing, unreliable, or changed, new execution evidence appears, a response or post-review addition changes, the model or reasoning effort changes, or the requested irreversible action has a successful execution record.

**Can verification read another project?** The plugin selects evidence only from the current root session's task and workspace, and `PASS` reuse is isolated by session and project root; without a reliable workspace or identity fingerprint, reuse does not cross a boundary. It does not provide a project file sandbox: the verifier inherits the main Agent's working directory, tools, and run permissions, so your host's permissions decide what it can actually read, and cross-project runtime isolation has not been tested. For strict isolation, use the host's workspace and permission settings.

**Why isn't "the tests passed" enough?** Once the plugin recognizes a test requirement, it checks the latest test record after the last recognized change. Results from before a change, unrecognized custom commands, or a mere text claim may not be enough. See [test evidence](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md#test-evidence).

**How can I reproduce feedback and rechecks reliably?** A real model may finish the task on its first try. Run the [host tests](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CONTRIBUTING.en.md#tests-and-checks) or see the scripted cases in the [offline evaluation](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/eval/offline/README.en.md).

## Documentation

[Usage guide](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.en.md) · [Plugin details](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/DETAIL.en.md) · [Architecture and protocol](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.en.md) · [Contributing](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CONTRIBUTING.en.md) · [Changelog](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CHANGELOG.en.md) · [MIT license](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/LICENSE)
