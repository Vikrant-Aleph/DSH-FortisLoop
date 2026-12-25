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

## Installation

DSH-FortisLoop `0.1.0-beta.1` is published as a GitHub prerelease in [Vikrant-Aleph/DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop), not on npm. Download `dsh-fortisloop-0.1.0-beta.1.tgz` and `dsh-fortisloop-0.1.0-beta.1.tgz.sha256` from the [v0.1.0-beta.1 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1), verify the tarball's SHA-256 against the checksum file, and install it in PowerShell from the directory containing the tarball:

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`dsh plugin --profile web add` forwards the install to pnpm in the `web` profile and selects the new bundle; replace `web` with the CLI profile you use, and pass an absolute tarball path if you are not in its directory. On POSIX shells the tarball argument is `./dsh-fortisloop-0.1.0-beta.1.tgz`. To start the Web app from that profile, run `dsh web`. The release is built by the repository's tag-driven Release workflow for tag `v0.1.0-beta.1` (released 2026-12-26) and is marked as a prerelease; the release page lists the tarball and its checksum. The supported environment is Node.js `^24.22.3 || >=26.13.1`, pnpm `11.28.5`, and DeepSeek Harness `^0.3.0-alpha.1 || 0.4.0-alpha.1` (`engines.dsh` declares that exact range). The minimum supported and verified DSH version is `0.3.0-alpha.1`; `^0.3.0-alpha.1` covers the 0.3.0 range below 0.4.0, while `0.4.0-alpha.1` is included explicitly as a tested exception and other 0.4 alpha versions are not matched. On the verified Node.js 24.22.3 and pnpm 11.28.5 toolchain, the Host integration suite passed 6/6 on DSH 0.3.0-alpha.1, 0.3.0-rc.1, 0.3.0-rc.5, and 0.4.0-alpha.1; `devDependencies` remain pinned to 0.3.0-rc.5. Earlier DSH versions (0.2.x) and other future DSH versions are not supported or runtime-verified. Verification uses the profile's optional `subagents` service through its `spawn` provider and the parent's current model route; when either is unavailable, the check ends `unverified` with `request-failed` and the original turn continues.

**Local build (development alternative).** From the repository root in PowerShell:

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`pnpm pack` writes `dsh-fortisloop-0.1.0-beta.1.tgz` in the repository root. The restart, confirmation, and configuration steps below apply to either install source.

In a running DSH Web UI, including the Desktop app, you can instead open **Plugins → Add plugin** and enter the absolute path of the built checkout directory. Plugin Manager installs and enables the bundle and reports whether it applied. For the reserved Desktop profile, use the Plugins page. For the released tarball or a local build tarball, use the `dsh plugin --profile <name> add <tarball>` CLI command above.

**Restart guidance.** A CLI install writes the profile for the next launch: restart DSH after the command finishes, then open a new conversation. An install from the Plugins page is applied by Plugin Manager in the running process; if it reports that a restart is required, restart DSH. If no FortisLoop status rows appear in a reply, reload the page; the client reads that turn's status history immediately and keeps refreshing it while the turn is open.

**Confirm it is active.** In **Plugins → Installed**, DSH-FortisLoop 0.1.0-beta.1 should be listed with its `fortisloop` row enabled. In a Web conversation, a checked turn's assistant reply shows chronological per-attempt slots: `Reviewing evidence…` rows appear while the verifier runs; a failed attempt updates in place to `Check failed · repair requested` with its `detail`; a terminal outcome appears on that attempt's row or on the completed-turn tail. There is no FortisLoop repair row. Each slot is a Turn-level peer (`groupTree: 'turn'`) of DSH's native process summary, not a child inside it. When the turn ends, earlier failed attempts stay visible at their own boundaries, only the last attempt slot becomes hidden, and a FortisLoop entry in the completed-turn tail (`conversation.chat.turnTail`) shows that last attempt's updated outcome. Main-Agent remediation steps stay in DSH's native process summary and are not duplicated by FortisLoop. A row with captured activities is a collapsed button; expand it to see indented rows such as `Thinking · …`, `Read · …`, or `Run command · …`. Each child row is itself expandable: an expanded thinking row shows its full redacted reasoning excerpt in a bordered scrollable box, and an expanded tool row shows the bounded redacted `Input` and `Output` sections that have text. Child rows and their parent group collapse independently. In headless and other non-Web surfaces, the same transitions are written to the DSH process log at info level, for example `FortisLoop turn=1 state=reviewing session=…` and then `state=passed tests=verified`. A blocked line adds a quoted, bounded reason such as `detail="…"`. The rows and logs report outcomes; they do not rewrite the answer the main Agent already streamed.

Cost note: each eligible user turn starts with one fresh verifier subagent run; up to seven gap-feedback rounds each add a main-Agent remediation (with its tool cost) and another verifier run, for at most eight verifier runs per turn. The verifier inherits the parent's preset, model route, and tools, so one run can make several model and tool calls. You can [turn it off](#disable).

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

The judgement is model-based and can be wrong; when tests were requested, a deterministic test gate also rejects a `pass` without a later passing test record. Each verification round runs as a fresh subagent that inherits the parent's preset, model route, and tools; its prompt restricts it to read-only inspection and non-mutating checks and forbids edits, configuration changes, messages, or user questions. A test the verifier runs itself is context only and does not replace the snapshot test gate. If gaps remain, the feedback-and-recheck loop repeats while budget lasts; a `revise` on the eighth review ends as `not-passed` and the plugin stops intervening. If the test needs credentials the user did not supply, the expected result is `blocked`: the plugin reports the condition and ends its intervention without inventing a pass or retrying indefinitely.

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

The shipped profile `cordis.patch.yml` is a YAML list (an empty one is `[]`). Replace that empty list with the override, or merge the override into the existing top-level list; appending a list item after `[]` is a YAML parse error. Save the patch as UTF-8 without a BOM (PowerShell 5.1 `Set-Content -Encoding utf8` adds one). Target the row with `id` only; do not add a top-level `name` to the override.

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

Each eligible normal user turn starts with one fresh verifier subagent run. While budget remains, a `revise` can send the main Agent one steering message in the same turn and the next review adds another verifier run; that can repeat for up to seven gap-feedback rounds, so a turn can start at most eight verifier runs (verification rounds) and send seven steering messages. `pass`, `blocked`, and `unverified` end checking for the turn. Skipped turns and a disabled plugin make no verifier run. A verifier run uses the parent's preset, model route, and tools and can make several model and tool calls; remediation adds the main Agent's own inference and tool work. Each verifier run has one deadline of 120 seconds by default (`timeoutMs`, integer 1–600000 ms).

The verifier is a fresh DSH subagent launched through the profile's optional `subagents` service with the `spawn` provider. It has its own context and does not receive the main Agent's reasoning trace. One prompt combines the read-only verifier instructions with a bounded, redacted snapshot of this turn's user messages, assistant text, related tool calls and results, and derived test evidence. The prompt allows read-only inspection and non-mutating checks through inherited tools, and forbids editing files, changing configuration, sending messages, or asking the user; the tools are inherited, not a separate tool-less sandbox. If the service or a `spawn` provider is unavailable, the check ends `unverified` with `request-failed`; there is no hidden fallback. The run uses the same configured provider and model route, not another service. Logs carry state transitions, the session id, and a short bounded, redacted `detail` for remediating, not-passed, and blocked; they contain no activity summaries or details, raw prompts, or full tool output. Only `reviewing` entries carry activity rows; internal `remediating` entries carry `detail` only. Activity rows are redacted, single-line summaries of at most 240 characters (at most 64 per reviewing group). Main-Agent remediation thinking and tool calls are not FortisLoop activity rows; they stay in DSH's native process summary. In the authenticated owner Web UI, expanding a thinking row also shows its redacted reasoning excerpt up to 8,000 characters; expanding a tool row shows its redacted input and output excerpts, each up to 4,000 characters. These bounded excerpts are also returned by the authenticated status route to the owner UI; redaction is best effort and the excerpts are not guaranteed complete, and the raw full tool output is never sent as a whole. Pattern-based secret redaction is best effort and cannot guarantee that every secret is removed. See [Cost and privacy](docs/usage.en.md#cost-and-privacy) and [Data boundaries](docs/architecture.en.md#data-boundaries).

## FAQ

- **Is this a test runner or a second main Agent?** No. The default Agent Loop, main-model settings, tool permissions, approvals, and sandbox stay as configured. For each verification round the plugin launches a fresh verifier subagent through the profile's optional `subagents` service (`spawn` provider). The child has its own context and inherits the parent's preset, model route, and tools; its prompt restricts it to read-only inspection and non-mutating checks, and forbids edits, configuration changes, messages, or user questions. That is not a separate tool-less sandbox. If `subagents` or its `spawn` provider is unavailable, the round ends `unverified` with `request-failed`.
- **Is the verifier visible in DSH's own Subagents panel?** Yes. It is a real local DSH subagent launched through the profile's optional `subagents` service and `spawn` provider with the main Agent as parent. It inherits the parent's preset, model route, and tools (like other development subagents spawned through that provider), and its prompt restricts those inherited tools to read-only checks rather than a separate tool-less sandbox. It does not add a subagent tool-call or card to the main conversation reply; its actions appear only as FortisLoop `reviewing` activity rows. DSH catalogs local children, so DSH's own Session panel **Subagents** section (and the child breadcrumb for a child conversation) automatically lists this child with label `FortisLoop independent verification` while/when it exists as a local subagent. The public subagent API has no hide-from-catalog switch; no hiding is promised for that native panel. Hiding that entry would require bypassing the subagent manager with an internal direct Agent, which would not inherit the normal subagent approval/policy seed automatically; this implementation prioritizes the requested same-tools/permissions behavior and reply-UI hygiene.
- **Does a pass prove the work is correct?** No. A pass means the visible evidence supports the request under the review instructions. Model judgement and evidence classification can be wrong.
- **Can I reproduce the failure → repair loop by hand?** Not reliably with a real model: it may run the tests itself on the first pass even when a prompt asks it not to, so a manual prompt is not guaranteed to produce a `revise` → repair cycle. The deterministic failure → repair evidence is exercised by the scripted `pnpm test:host` suite; see [Contributing](CONTRIBUTING.en.md#tests-and-checks).
- **What happens after a timeout or an invalid reply?** The state is unverified, the original flow continues, and the turn is not marked passed. `unverified` is terminal for that turn, so there is no retry beyond it; the per-turn cap is eight verifier runs, not an unbounded loop.
- **How many checks can a turn get?** The initial verifier run counts as round 1; a `revise` with budget remaining sends one steer and leads to another verifier run after the next stop. There can be at most eight verifier runs (verification rounds) and seven steering messages in a turn. A revise on the eighth round, or with no steering budget left, ends as `not-passed`; `pass`, `blocked`, and `unverified` are terminal. A round cancelled or invalidated by new user input still consumes its round; the same live turn continues with the remaining budget.
- **Which turns are checked?** Normal main-Agent turns started by real user input. Subagents, side chats, scheduled or goal-driven continuations without a real user message, canceled or errored turns, and turns with truncated output are skipped. A turn where the user only asked for analysis needs no tests or file changes.
- **Where is the FortisLoop status shown?** In the Web UI, the client registers eight per-attempt Conversation slot definitions, kinds `fortisloop-status-1` through `fortisloop-status-8` (prefix `fortisloop-status`, `MAX_REVIEW_SLOTS = 8`), each with a keyed `conversation.chat.node` renderer; the ninth registration is the completed-turn `conversation.chat.turnTail` entry (id `fortisloop-status`, order 90). A slot materializes only at its attempt's stop boundary: an `assistant/message` with non-empty content and no tool-call block is a stop candidate, and the following `step/end` increments `boundaries`; when `boundaries === slot`, it anchors at `step/end.seq + 0.06`. So slot N's row sits after the N-th main-Agent reply and before later repair events, with native main-Agent repair process rows between verification attempts. Each slot sets `groupTree: 'turn'`, making it a Turn-level peer of DSH's native process summary, not a child inside it. Each slot polls the exact turn's history immediately and every 800 ms while open; closed slots stop polling, closed visible earlier slots re-read once, and the `turnTail` entry reads once when the completed reply mounts. Inline slot N selects the N-th `reviewing` history entry (1-based) and resolves its outcome from the immediately following statuses up to the next `reviewing` entry: a terminal state (`passed`, `not-passed`, `blocked`, `unverified`) gives the terminal label, tests variant and detail; a `remediating` state gives the client-only display state `revised` with label `Check failed · repair requested` and its `detail`; otherwise it stays `Reviewing evidence…`. `revised` is synthesized only by the client; `remediating` stays internal, has no activities and is never a row, and each component renders exactly one row (not a list). Its root `data-fortisloop-status` and `data-fortisloop-row` reflect the current row/outcome state; slot roots also carry `data-fortisloop-slot` (1..8). Each row keeps its reviewing entry's verifier-child activities. There is no separate FortisLoop terminal status row. When the turn closes, earlier failed attempt slots stay visible at their chronological boundaries; only the closing last attempt slot (`state.closed && boundaries === slot`) becomes `visibility: 'hidden'`, while the built-in `conversation.chat.turnTail` entry renders just that last attempt's updated outcome (success/failure prompt and its activities), not the full history. `tailView` is the outcome of the last `reviewing` entry, or the last valid status fallback for legacy/terminal-only history; a closed turn whose last attempt is still `reviewing` with no terminal or remediating outcome renders no stale reviewing row. Hiding the last slot preserves DSH's native lastContent/fork reply-action anchoring on the final assistant step, and `turnTail` is excluded from that calculation; the deliberate tradeoff is that the last attempt moves to the reply tail at close while earlier failed attempts remain between native repair rows. Plain rows are muted text with no icon; a row with captured activities is a collapsed button with `aria-expanded` that expands to indented child rows such as `Thinking · …` or `Run command · …`. Each child row is itself a disclosure: 24px high, with a leading kind icon, a muted title, a 2px separator dot and a truncated summary capped at 240 characters. Hovering swaps the icon to a chevron; an open row keeps the rotated chevron visible. An expandable child is a real button with `aria-expanded`, toggled by click, Enter or Space; rows without detail or input stay plain text. A thinking child expands to its bounded redacted reasoning excerpt (up to 8,000 characters) in an indented bordered box; a tool child expands to a code-style `Input` / `Output` card whose redacted excerpts are up to 4,000 characters each and scroll independently. A failed tool result (`state: 'error'`) colors the summary with the error token, and an absent output text means no Output section. Every child and its parent group collapses independently, all initially collapsed. History entries live in memory, bounded to the latest 32 turns per session, cleared when the session is disposed or the plugin unloads, and lost when DSH restarts. The completed-turn entry is fetched once for that closed turn, and the tail is excluded from DSH's last-content calculation so the reply action icons stay anchored on the closing assistant step. Headless and other surfaces show log lines instead.
- **Why is there no FortisLoop remediation row in the reply?** The reply shows per-attempt verification rows; a failed attempt followed by a remediation request updates in place to the client-only `revised` state, `Check failed · repair requested`, with its detail. `remediating` itself remains internal, has no activities and is never a row; its route-history/log entry still exists with detail only. Main-Agent remediation thinking and tool calls stay in DSH's native process summary, so FortisLoop neither duplicates them nor collects them as status activities.
- **Which DSH versions are supported?** `engines.dsh` declares `^0.3.0-alpha.1 || 0.4.0-alpha.1`; the minimum supported and verified version is 0.3.0-alpha.1. Host integration tests (6/6) passed on DSH 0.3.0-alpha.1, 0.3.0-rc.1, 0.3.0-rc.5, and 0.4.0-alpha.1; 0.4.0-alpha.1 is the only explicitly included 0.4 alpha and other 0.4 alphas are not claimed. Earlier DSH 0.2.x is incompatible or unverified and is not supported; see [Compatibility](docs/usage.en.md#compatibility). Node.js `^24.22.3 || >=26.13.1` is unchanged (Node 25 is excluded).
- **Is DSH-FortisLoop published, and is it on npm?** Version `0.1.0-beta.1` is published as a GitHub prerelease in [Vikrant-Aleph/DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop); install the tarball and checksum from the [v0.1.0-beta.1 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1). It is not published on npm, and no npm publish workflow exists; the release assets are the GitHub Release tarball and checksum.

## Documentation

| File | Contents |
| --- | --- |
| [Architecture](docs/architecture.en.md) | Event sequence, state transitions, budgets, data boundaries, failure and recovery |
| [Usage](docs/usage.en.md) | Install, configuration, status and logs, cost, privacy, limits, troubleshooting, uninstall |
| [Contributing](CONTRIBUTING.en.md) | Local development, test layers, documentation sync, release steps |
| [Changelog](CHANGELOG.en.md) | Published prerelease changes and current unreleased entries |
| [Plugin detail](docs/DETAIL.en.md) | Concise in-app bundle description |
