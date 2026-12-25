<p align="left">
  <img src="assets/fortisloop.svg" width="44" height="44" alt="DSH-FortisLoop icon: a blue and green flowing emblem">
</p>

# DSH-FortisLoop

**A stronger, more dependable Agent Loop.**

English | [Chinese](README.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](LICENSE)
[![DSH ^0.3.0-alpha.1 || 0.4.0-alpha.1](https://img.shields.io/badge/DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782)](docs/usage.en.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](docs/usage.en.md#compatibility)

## Overview

DSH-FortisLoop checks the evidence against your request before DeepSeek Harness ends a turn. It’s on by default. If you asked for a regression test and the agent only changed the code, FortisLoop flags the missing test result and returns the gap to the agent, rechecking after each remediation attempt until the turn's budget of eight verification rounds is spent.

This page is for DeepSeek Harness users and operators: installation, configuration, and what the plugin does in everyday use. Implementation and data boundaries are in [Architecture](docs/architecture.en.md); the full operator guide, compatibility, troubleshooting, and uninstall are in [Usage](docs/usage.en.md); development and release are in [Contributing](CONTRIBUTING.en.md).

## Installation

**Current main versus the published beta.1.** Choose your installation source:

| Source | Supported DSH version | Notes |
| --- | --- | --- |
| Current `main` (unreleased) | See the new range below | Contains unreleased post-beta.1 changes: new compatibility range, bilingual metadata, new icon, and current docs; `package.json` version remains `0.1.0-beta.1`. Build locally from source; npm is not published, and there is no new tag or release page yet. |
| Published [v0.1.0-beta.1 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) (tag `v0.1.0-beta.1`, 2026-12-26) | Only `0.3.0-rc.5` | Earlier build with the old 36×36 icon, old docs layout, and an English-only description; it does not include current `main`'s range, bilingual metadata, or new icon. |

**Build and install the unreleased changes on current main locally.** From the repository root in PowerShell:

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`pnpm pack` writes `dsh-fortisloop-0.1.0-beta.1.tgz` in the repository root; the filename matches the old release tarball, but the contents come from current `main` because the version has not been bumped yet. `dsh plugin --profile web add` forwards the install to pnpm in the `web` profile and selects the new bundle; replace `web` with the CLI profile you use, and pass an absolute tarball path if you are not in its directory. On POSIX shells the argument is `./dsh-fortisloop-0.1.0-beta.1.tgz`. To start the Web app from that profile, run `dsh web`.

Current `main` requires Node.js `^24.22.3 || >=26.13.1` and DeepSeek Harness `^0.3.0-alpha.1 || 0.4.0-alpha.1`; the minimum supported and verified DSH version is `0.3.0-alpha.1`, and `0.4.0-alpha.1` is the only explicitly included and verified exception; other 0.4 alphas are out of range, and earlier DSH 0.2.x is unsupported. See [Compatibility](docs/usage.en.md#compatibility) for the full compatibility matrix, verified versions, and the pnpm toolchain note.

**The published `v0.1.0-beta.1` asset (earlier build).** To install the earlier published build, download `dsh-fortisloop-0.1.0-beta.1.tgz` and `dsh-fortisloop-0.1.0-beta.1.tgz.sha256` from the [v0.1.0-beta.1 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1), verify the tarball's SHA-256 against the checksum file, and run the `dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz` command above in the directory containing it. That asset requires exactly DSH `0.3.0-rc.5` and ships the old icon, old docs layout, and English-only description; it does not include current `main`'s range, bilingual metadata, or new icon.

In a running DSH Web UI, including the Desktop app, you can instead open **Plugins → Add plugin** and enter the absolute path of the built checkout directory. Plugin Manager installs and enables the bundle and reports whether it applied. For the reserved Desktop profile, use the Plugins page. For the current `main` local build, use the `dsh plugin --profile <name> add <tarball>` command above; see the notes above for the earlier published asset.

**Restart guidance.** A CLI install writes the profile for the next launch: restart DSH after the command finishes, then open a new conversation. An install from the Plugins page is applied by Plugin Manager in the running process; if it reports that a restart is required, restart DSH. If no FortisLoop status rows appear in a reply, reload the page; the client reads that turn's status history immediately and keeps refreshing it while the turn is open.

**Confirm it is active.** In **Plugins → Installed**, DSH-FortisLoop 0.1.0-beta.1 should be listed with its `fortisloop` row enabled. In a Web conversation, a checked turn's assistant reply shows a `Reviewing evidence…` row while verification runs; if gaps are found and budget remains, that attempt updates in place to `Check failed · repair requested`, returns the gap to the same main Agent, and verifies again after the next stop. Terminal outcomes are `Check passed · latest tests passed`, `Check passed · evidence supports completion`, `Not passed · intervention stopped`, a blocked message, or `Unverified · original flow continues`. There is no FortisLoop repair row; main-Agent remediation steps stay in DSH's native process summary. Rows with verifier activity can expand to show redacted reasoning and tool input/output summaries. See [Usage](docs/usage.en.md#status-and-logs) for states and logs.

Cost note: each eligible user turn starts one fresh verifier subagent run; each remediation also adds main-Agent model and tool work and leads to another verifier run. At most eight verifier runs and seven steering messages occur per turn. The verifier inherits the parent's preset, model route, and tools, so one run can make several model and tool calls. You can [turn it off](#disable).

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
    E --> Q{Enabled and eligible?}
    Q -->|No| Z([Not eligible · original flow ends unchanged])
    Q -->|Yes| V{Independent check}
    V -->|Pass| F([Check passed])
    V -->|Actionable gap with budget remaining| R[Feedback gap · continue within budget]
    R --> B
    V -->|Eighth round still needs repair or steering budget exhausted| N([Not passed · intervention stopped])
    V -->|Blocked| K([Blocked · explain and end])
    V -->|Verification failed or could not finish - timeout, request failure, invalid conclusion, unavailable verifier| U([Unverified · original flow continues - not a pass])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E,Q base
    class V,F review
    class R retry
    class N,K,U,Z endNode
```

*Verification runs only when the plugin is enabled and this is an ordinary main-Agent turn with a real user message (not truncated and not cancelled); otherwise the original flow ends unchanged without verification. Every check that finds an actionable gap with budget remaining returns the gap to the same main Agent and triggers a recheck after the next stop: one initial review plus up to seven rechecks give eight reviews and seven steering messages. An eighth round that still finds an actionable gap, or running out of steering budget, ends not passed and stops intervention; when the user must supply a condition or permission, verification ends blocked and explains why, without retry. Check failures, timeouts, request failures, invalid verdicts, or an unavailable verifier end unverified: the original flow continues, and this is not a pass.*

## What the check looks like

For example, ask the main Agent to fix a bug, add a regression test, and run the relevant tests. If it only changes the code without running tests, verification points out the missing test evidence and returns the gap to the same main Agent. After the Agent adds the tests and they pass, the next stop rechecks and passes, and the turn ends.

| What you may see | Meaning |
| --- | --- |
| `Check passed · latest tests passed` / `Check passed · evidence supports completion` | The visible evidence supports completion; when tests were requested, the test-pass requirement was also met. |
| `Check failed · repair requested` | Verification found gaps and returned them to the same main Agent; the next stop checks again. |
| `Not passed · intervention stopped` | The last check still found gaps and the budget is spent; automatic retries stop. |
| A blocked message | You need to supply a condition or permission; the plugin stops intervening. |
| `Unverified · original flow continues` | Verification timed out, failed, or could not complete; the original flow continues, and this is not a pass. |

The verdict is a model judgement and can be wrong; a pass means visible evidence supports completion under the review rules, not that the work is correct. See [Usage](docs/usage.en.md#status-and-logs) for complete details and troubleshooting.

## Configuration

No configuration is required: the defaults apply on first load, with missing or empty config, and after a restart. Set keys on the `fortisloop` row in your profile patch (`$DSH_HOME/profiles/<name>/cordis.patch.yml`). An override replaces the row's whole config, so restate any keys you keep.

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | `false` skips evidence collection, verification, and steering, and keeps the original stop behaviour. |
| `timeoutMs` | integer, 1–600000 | `120000` | Deadline in milliseconds for one complete verification subagent run (default 120 seconds). |

For example, to allow 60 seconds for one verifier run:

```yaml
- id: fortisloop
  config:
    timeoutMs: 60000
```

Invalid values — a non-boolean `enabled`, or a `timeoutMs` that is not an integer in 1..600000 — fail at activation instead of silently falling back. See [Configuration](docs/usage.en.md#configuration) for details.

For the complete profile-patch YAML syntax, BOM, and reload rules, see [Configuration](docs/usage.en.md#configuration).

<a id="disable"></a>

## Turn it off

Set `enabled: false` on the `fortisloop` row in your profile patch:

```yaml
- id: fortisloop
  config:
    enabled: false
```

With the plugin disabled, no evidence is collected, no verifier subagent is started, and no steering message is sent; the original stopping behaviour is kept. Save the patch and reload the profile; with configuration reload enabled the change applies without a restart, otherwise restart DSH. Turning the bundle off in **Plugins** disables the whole bundle for that profile.

Use the same list shape as above: replace or merge into the profile patch's list, and save it as UTF-8 without a BOM.

To remove the code as well, use **Plugins → Uninstall**, or run `dsh plugin --profile <name> remove dsh-fortisloop` from a terminal and restart DSH. Reinstalling, or restoring the row without `enabled: false`, returns to the default-on behaviour.

## Cost and privacy

Each eligible normal user turn starts one fresh verifier subagent run; each remediation adds the main Agent's model and tool work and leads to another verification run. A turn allows at most eight verifier runs and seven steering messages; the default timeout for one verification run is 120 seconds (`timeoutMs`), configurable in the profile patch.

The verifier uses the parent's preset, model route, and tools. It receives a bounded, redacted, truncated record of the turn's user text, assistant text, tool calls and results (the evidence snapshot), not the main Agent's reasoning trace. Its prompt asks for read-only inspection and non-mutating checks, but its inherited tools are not a separate sandbox. The run uses the same configured model provider and sends nothing to another service.

Expanding an activity row shows redacted reasoning and tool input/output excerpts. Excerpts are length-bounded, redaction is best effort and cannot guarantee removing every secret, and raw full tool output is never sent as a whole. See [Cost and privacy](docs/usage.en.md#cost-and-privacy) and [Data boundaries](docs/architecture.en.md#data-boundaries).

## FAQ

- **What does DSH-FortisLoop do?** When the main Agent is about to finish an ordinary turn, it independently checks whether the request is actually complete; if gaps remain and budget is left, it returns specific gaps to the same main Agent to fix and rechecks. It is not a test runner or a second main Agent.
- **What is the verifier subagent, and can it be hidden?** Each verification round runs a fresh DSH subagent that inherits the parent's preset, model route, and tools. Its prompt asks for read-only inspection and non-mutating checks, but inherited tools are not a strict security sandbox. DSH's own Subagents panel lists it as `FortisLoop independent verification`; the plugin has no switch to hide that catalog entry.
- **Does a pass prove the work is correct?** No. A pass means visible evidence supports your request under the review rules; model judgement and evidence classification can be wrong. When tests were requested, a passing test record after the latest change is required.
- **What happens on a timeout, invalid reply, or unavailable verifier?** The state is unverified, the original flow continues, the turn is not marked passed, and there is no retry beyond that. Tests the verifier runs itself are only context; they do not replace the evidence recorded when the main flow stopped or its test-pass requirement.
- **How many checks can a turn get?** At most eight verifier subagent runs and seven steering messages. An eighth check that still finds gaps, or a turn with no steering budget left, ends as not passed and stops automatic retries; blocked explains the blocker and stops intervening; not passed, pass, blocked, and unverified are terminal.
- **Which turns are checked?** Ordinary main-Agent turns started by a real user message while the plugin is enabled and the turn is not truncated or cancelled. Subagents, side chats, and scheduled or automatic continuation turns without a real user message are skipped.
- **Can a manual prompt reproduce the failure→repair loop?** Not reliably with a real model: it may run tests itself on the first round, so a manual prompt does not guarantee a failure→repair loop. For the scripted test method, see [Contributing](CONTRIBUTING.en.md#tests-and-checks).
- **Which DSH versions are supported?** On current `main`, `engines.dsh` declares `^0.3.0-alpha.1 || 0.4.0-alpha.1`, with `0.3.0-alpha.1` as the minimum supported and verified version; `0.4.0-alpha.1` is the only explicitly included 0.4 alpha. The published `v0.1.0-beta.1` earlier asset still requires exact DSH `0.3.0-rc.5` and does not support the widened range; that range exists only in the unreleased changes on `main`. Earlier DSH 0.2.x is unsupported. See [Compatibility](docs/usage.en.md#compatibility).
- **Is it published on npm?** No. `0.1.0-beta.1` is published as a GitHub prerelease, but it is the earlier build; the [v0.1.0-beta.1 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) holds the earlier assets. The unreleased changes on `main` have not been released: no new tag, date, or release page exists. To use these changes now, build from current `main`; see [Installation](#installation).
- **Where is the FortisLoop status shown?** In a Web conversation, look for the verification rows and expandable child rows; headless and other non-Web surfaces write them to the DSH process log. See [Usage](docs/usage.en.md#status-and-logs) for the full guide and [Architecture](docs/architecture.en.md) for implementation details.

## Documentation

| Document | Audience | Contents |
| --- | --- | --- |
| [Usage](docs/usage.en.md) | Users and operators | Install, compatibility, configuration, everyday behaviour, cost and privacy, troubleshooting, uninstall |
| [Architecture](docs/architecture.en.md) | Maintainers and developers | Implementation structure, event order, data boundaries, and interfaces |
| [Contributing](CONTRIBUTING.en.md) | Contributors | Development setup, tests, documentation sync, and release process |
| [Plugin detail](docs/DETAIL.en.md) | Users evaluating or installing the plugin | Concise overview and key facts |
| [Changelog](CHANGELOG.en.md) | Anyone following version changes | Published prerelease and current unreleased entries |
