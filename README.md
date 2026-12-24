<p align="left">
  <img src="assets/fortisloop.svg" width="44" height="44" alt="FortisLoop emblem: an ocean-blue execution loop and an emerald acceptance loop interlocked into the outline of a shield">
</p>

# DSH-FortisLoop

**A stronger, more dependable Agent Loop.**

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](LICENSE)
[![DSH 0.3.0-rc.5](https://img.shields.io/badge/DSH-0.3.0--rc.5-0A9782)](docs/usage.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](docs/usage.md#compatibility)

## Overview

DSH-FortisLoop checks the evidence against your request before DeepSeek Harness ends a turn. It’s on by default. If you asked for a regression test and the agent only changed the code, FortisLoop flags the missing test result and returns the gap to the agent, rechecking after each remediation attempt until the turn's budget of eight verification rounds is spent.

## Installation

DSH-FortisLoop 0.1.0 has not been released to npm or as a GitHub Release, so install the local package built from this checkout. The supported environment is Node.js `^24.22.3 || >=26.13.1`, pnpm `11.28.5`, and DeepSeek Harness `0.3.0-rc.5`. `engines.dsh` accepts that exact DSH version only. The locally verified combination is Node.js 24.22.3, pnpm 11.28.5, and DSH 0.3.0-rc.5.

From the repository root in PowerShell:

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0.tgz
```

`pnpm pack` writes `dsh-fortisloop-0.1.0.tgz` in the repository root. `dsh plugin --profile web add` forwards the install to pnpm in the `web` profile and selects the new bundle; replace `web` with the CLI profile you use, and pass an absolute tarball path if you are not in the repository root. On POSIX shells the tarball argument is `./dsh-fortisloop-0.1.0.tgz`. To start the Web app from that profile, run `dsh web`.

In a running DSH Web UI, including the Desktop app, you can instead open **Plugins → Add plugin** and enter the absolute path of the built checkout directory. Plugin Manager installs and enables the bundle and reports whether it applied. For the reserved Desktop profile, use the Plugins page. For the local tarball, use the verified `dsh plugin --profile <name> add <tarball>` CLI command above.

**Restart guidance.** A CLI install writes the profile for the next launch: restart DSH after the command finishes, then open a new conversation. An install from the Plugins page is applied by Plugin Manager in the running process; if it reports that a restart is required, restart DSH. If the FortisLoop row does not appear in a completed reply, reload the page; the row is fetched once when that reply renders.

**Confirm it is active.** In **Plugins → Installed**, DSH-FortisLoop 0.1.0 should be listed with its `fortisloop` row enabled. After a Web conversation completes a checked turn, a muted `FortisLoop · …` row appears inside that completed assistant reply, just before the reply action icons, for example `FortisLoop · Check passed · latest tests passed`; after a blocked or not-passed outcome it appends a short reason or the remaining gaps. The reply row shows the terminal outcome (passed, not-passed, blocked, or unverified); transient reviewing and remediating states are written only to logs, not shown live in the UI. In headless and other non-Web surfaces, the same transitions are written to the DSH process log at info level, for example `FortisLoop turn=1 state=reviewing session=…` and then `state=passed tests=verified`. A blocked line adds a quoted, bounded reason such as `detail="…"`. These lines and the row report outcomes; they do not rewrite the answer the main Agent already streamed.

Cost note: each eligible user turn adds one verification inference request; each of up to seven gap-feedback rounds also causes a main-Agent remediation (with its tool cost) and at most one more verification, for at most eight verification requests per turn. You can [turn it off](#disable).

## How the loop changes

With DSH-FortisLoop loaded, a normal user turn gains an independent check that keeps returning actionable gaps to the same Agent while its verification budget lasts.

### Figure 1 · DeepSeek Harness default loop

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

*This is a simplified path for an ordinary user turn, assuming no other plugin or pending input intervenes. The main Agent can run tests on its own; the default flow has no independent completion check added by this plugin.*

### Figure 2 · The loop with DSH-FortisLoop loaded

```mermaid
flowchart TD
    A([User task]) --> B[Main Agent decides]
    B --> C{Calls a tool?}
    C -->|Yes| D[Run the tool and return its result]
    D --> B
    C -->|No| E[Ready to finish]
    E --> V{Independent check}
    V -->|Evidence is sufficient| F([Check passed])
    V -->|First actionable gap| R[Feedback on the gap · repeat within budget]
    R --> B
    F ~~~ S
    R ~~~ U
    V -->|Blocked or recheck not passed| S([Explain and end])
    V -->|Check could not complete| U([Unverified · let through])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E base
    class V,F review
    class R retry
    class S,U endNode
```

*The check runs when the Agent is ready to finish. Feedback returns to the same main Agent, and each remediation is rechecked while the turn's budget allows: one initial review plus up to seven rechecks, eight verification rounds in total. Letting a check that could not complete through does not mean it passed.*

## What the check looks like

**The shopping-cart example (illustrative).** This is an illustration, not a claim that the default DeepSeek Harness loop always misses tests; a capable main Agent often runs the tests itself. The check matters when a completion claim and the visible evidence do not match.

```text
Fix the cart so shipping is not charged when the quantity is 0.
Add a regression test, run the relevant tests, and report the result.
```

| | Claim and evidence | FortisLoop outcome |
| --- | --- | --- |
| **Before remediation** | The main Agent says the cart fix is complete. The evidence shows a file change but no test record after it, although the request asked for a regression test and a test run. | `revise`. The check names the missing test evidence and returns the gap to the same Agent, which gets another attempt within the budget. |
| **After remediation** | The same main Agent adds a regression test and runs the relevant tests. A passing test record now exists after the latest recognised change. | `pass`. The recheck ends the turn with `Check passed · latest tests passed`. |

The judgement is model-based and can be wrong; when tests were requested, a deterministic test gate also rejects a `pass` without a later passing test record. If gaps remain, the feedback-and-recheck loop repeats while budget lasts; a `revise` on the eighth review ends as `not-passed` and the plugin stops intervening. If the test needs credentials the user did not supply, the expected result is `blocked`: the plugin reports the condition and ends its intervention without inventing a pass or retrying indefinitely.

## Configuration

No configuration is required: the defaults apply on first load, with missing or empty config, and after a restart. Set keys on the `fortisloop` row in your profile patch (`$DSH_HOME/profiles/<name>/cordis.patch.yml`). An override replaces the row's whole config, so restate any keys you keep.

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | `false` skips evidence collection, verification, and steering, and keeps the original stop behaviour. |
| `timeoutMs` | integer, 1–600000 | `15000` | Total deadline in milliseconds for one verification request. |

For example, to allow 20 seconds for each verification request:

```yaml
- id: fortisloop
  config:
    timeoutMs: 20000
```

Invalid values — a non-boolean `enabled`, or a `timeoutMs` that is not an integer in 1..600000 — fail at activation instead of silently falling back. See [Configuration](docs/usage.md#configuration) for details.

The shipped profile `cordis.patch.yml` is a YAML list (an empty one is `[]`). Replace that empty list with the override, or merge the override into the existing top-level list; appending a list item after `[]` is a YAML parse error. Save the patch as UTF-8 without a BOM (PowerShell 5.1 `Set-Content -Encoding utf8` adds one). Target the row with `id` only; do not add a top-level `name` to the override.

<a id="disable"></a>

## Turn it off

Set `enabled: false` on the `fortisloop` row in your profile patch:

```yaml
- id: fortisloop
  config:
    enabled: false
```

With the plugin disabled, no evidence is collected, no verification request is made, and no steering message is sent; the original stopping behaviour is kept. Save the patch and reload the profile; with configuration reload enabled the change applies without a restart, otherwise restart DSH. Turning the bundle off in **Plugins** disables the whole bundle for that profile.

Use the same list shape as above: replace or merge into the profile patch's list, and save it as UTF-8 without a BOM.

To remove the code as well, use **Plugins → Uninstall**, or run `dsh plugin --profile <name> remove dsh-fortisloop` from a terminal and restart DSH. Reinstalling, or restoring the row without `enabled: false`, returns to the default-on behaviour.

## Cost and privacy

Each eligible normal user turn makes one initial independent verification request. A `revise` can send the main Agent one steering message in the same turn, which adds main-Agent and tool cost, and the next review adds one more verification request. That can repeat for up to seven gap-feedback rounds: at most eight verification requests and seven steering messages per turn. `pass`, `blocked`, and `unverified` end checking for the turn. Skipped turns and a disabled plugin make no requests. The default per-request deadline is 15 seconds, so the checking can delay the turn's end by up to that deadline per request.

The verification request has no tools and uses the current provider and model route. It receives a bounded, redacted snapshot of this turn's user messages, assistant text, related tool calls and results, and derived test evidence; it does not receive the main Agent's reasoning trace. That data goes to the same configured provider, not to another service. Logs carry state transitions, the session id, and — for remediating, not-passed, and blocked states — a short, bounded, redacted `detail`; they contain no raw prompts or full tool output. Pattern-based secret redaction is best effort and cannot guarantee that every secret is removed. See [Cost and privacy](docs/usage.md#cost-and-privacy) and [Data boundaries](docs/architecture.md#data-boundaries).

## FAQ

- **Is this a test runner or a second agent?** No. It never runs tools and does not create another Agent. Each review is one tool-less model request; a `revise` can send a gap message to the same main Agent, for at most eight verification requests and seven steers per turn. Main-model settings, tool permissions, approvals, and sandbox stay as configured.
- **Does a pass prove the work is correct?** No. A pass means the visible evidence supports the request under the review instructions. Model judgement and evidence classification can be wrong.
- **What happens after a timeout or an invalid reply?** The state is unverified, the original flow continues, and the turn is not marked passed. `unverified` is terminal for that turn, so there is no retry beyond it; the per-turn cap is eight verification requests, not an unbounded loop.
- **How many checks can a turn get?** The initial review counts as round 1; a `revise` with budget remaining sends one steer and leads to another review after the next stop. There can be at most eight verification requests and seven steering messages in a turn. A revise on the eighth review, or with no steering budget left, ends as `not-passed`; `pass`, `blocked`, and `unverified` are terminal. A review cancelled or invalidated by new user input still consumes its round; the same live turn continues with the remaining budget.
- **Which turns are checked?** Normal main-Agent turns started by real user input. Subagents, side chats, scheduled or goal-driven continuations without a real user message, canceled or errored turns, and turns with truncated output are skipped. A turn where the user only asked for analysis needs no tests or file changes.
- **Where is the FortisLoop status shown?** After a checked turn ends, a muted single-line in-reply status row appears inside the completed assistant reply, just before the reply action icons. It shows the terminal outcome (passed, not-passed, blocked, or unverified), with a short reason or remaining gaps appended for blocked and not-passed. The row is fetched once when that reply renders; it does not refresh repeatedly. Transient reviewing and remediating states appear only in logs. Per-turn statuses live in memory, bounded to the latest 32 turns per session, cleared on session disposal or plugin unload, and lost when DSH restarts. If no retained status applies, the row is absent. Headless and other surfaces show log lines instead.
- **Which DSH versions are supported?** DeepSeek Harness 0.3.0-rc.5 only, as pinned by `engines.dsh`. No compatibility with other DSH versions is claimed.
- **Is v0.1.0 released yet?** No. The package is built and installed locally; there is no registry or hosted-release install source yet.

## Documentation

| English | 简体中文 | Contents |
| --- | --- | --- |
| [Architecture](docs/architecture.md) | [架构](docs/architecture.zh-CN.md) | Event sequence, state transitions, budgets, data boundaries, failure and recovery |
| [Usage](docs/usage.md) | [使用指南](docs/usage.zh-CN.md) | Install, configuration, status and logs, cost, privacy, limits, troubleshooting, uninstall |
| [Contributing](CONTRIBUTING.md) | [贡献指南](CONTRIBUTING.zh-CN.md) | Local development, test layers, documentation sync, release steps |
| [Changelog](CHANGELOG.md) | [更新日志](CHANGELOG.zh-CN.md) | Released changes and the current unreleased entries |
| [Plugin detail](docs/DETAIL.md) | [插件详情](docs/DETAIL.zh-CN.md) | Concise in-app bundle description |
