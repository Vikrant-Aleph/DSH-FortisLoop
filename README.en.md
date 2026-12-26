<p align="left">
  <img src="assets/fortisloop.svg" width="56" height="56" alt="DSH-FortisLoop icon: a blue and green loop">
</p>

# DSH-FortisLoop

**An independent completion check for DeepSeek Harness.**

English | [Chinese](README.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](LICENSE)
[![DSH ^0.3.0-alpha.1 || 0.4.0-alpha.1](https://img.shields.io/badge/DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782)](docs/usage.en.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](docs/usage.en.md#compatibility)

[Install](#installation) · [Example](#what-the-check-looks-like) · [Troubleshoot](docs/usage.en.md#troubleshooting) · [Disable](#disable) · [Contribute](CONTRIBUTING.en.md)

## Overview

Before the main Agent finishes a turn, FortisLoop independently checks your request against the available evidence. If you asked for regression tests and the Agent changed code after running them, the earlier results no longer count.

FortisLoop can ask **the same Agent** to run the tests again and review the new results. Each turn allows at most two reviews and one automatic remediation message. The reviewer has no tools and cannot replace CI or human review.

> Enabling the plugin adds model requests that may include tool output and file contents. Read [Cost and privacy](#cost-and-privacy) before using it on sensitive projects.

## Installation

The current GitHub prerelease is [v0.1.0-beta.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2). It requires DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1` and Node.js `^24.22.3 || >=26.13.1`. The target profile needs the shared `llm` service; Web status rows also require the Web Connection service. DSH 0.2.x is unsupported, and the package for npm is not published. The earlier `v0.1.0-beta.1` (2026-12-26) is an earlier build that requires exactly DSH `0.3.0-rc.5` and uses a different review mechanism. See [compatibility and test coverage](docs/usage.en.md#compatibility).

### Install the GitHub prerelease

Download both files from the [v0.1.0-beta.2 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2) into the same directory:

- `dsh-fortisloop-0.1.0-beta.2.tgz`
- `dsh-fortisloop-0.1.0-beta.2.tgz.sha256`

In PowerShell, compute the downloaded package's SHA-256 and display the published checksum:

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.0-beta.2.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.0-beta.2.tgz.sha256
```

Compare `Hash` with the 64-character value before the filename in the checksum file, ignoring case. Do not install if they differ. Published checksums cover assets downloaded from that page, not files you repack locally.

- **Desktop or Web:** Open **Plugins → Add plugin** and enter the absolute path to the downloaded `.tgz` on the host machine. Select **Enable now** rather than closing the dialog. Restart if prompted.
- **CLI:** Run the following in the directory containing the tarball. Replace `web` with the non-Desktop profile you use.

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.2.tgz
```

If `dsh` is unavailable, check CLI compatibility before using `npx @deepseek-ai/dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.2.tgz` instead.

### Build from source

To modify the plugin or build it yourself, you also need pnpm `11.28.5`. Fetch the source containing `v0.1.0-beta.2` and build it in PowerShell:

```powershell
git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git
cd DSH-FortisLoop
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```

The tarball from `pnpm pack` has the same name as the prerelease asset, but a fresh build may have a different hash. For a UI install, enter the absolute path to the built repository root instead, not its `dist` directory. For a CLI install, run the command above in the directory containing your generated tarball. Keep the directory and build output in place and rebuild after editing the source.

### Check that it runs

Start or restart the target profile after a CLI install. For a UI install, follow the prompts. In a regular main conversation, ask "Translate Good morning into French. Reply with just the translation." Look for `FortisLoop` in the reply or `state=reviewing` in the DSH process log. Any review record confirms that the plugin ran. If you see none, follow the [installation checks](docs/usage.en.md#verify-installation).

## How the loop changes

The main Agent still does the work. When it tries to stop, FortisLoop checks the evidence in a separate model request. Only a specific gap or insufficient evidence prompts automatic repair or verification. A gap that persists after the recheck does not trigger another repair message.

<details>
<summary>Compare the ordinary turn with the review and feedback branches</summary>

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
    V -->|Meets requirements| F([Check passed])
    V -->|User input needed| H{What is missing?}
    H -->|Decision| K([Needs clarification · waiting for your answer])
    H -->|Prerequisite| L([Blocked · needs your input or permission])
    V -->|Failed or could not finish| X([Independent verification did not complete])
    V -->|Agent can act| G{What did the check find?}
    G -->|Specific problem| I[Incomplete · gaps remain]
    G -->|Missing proof| U[Unverified · evidence is insufficient]
    I & U --> W{Recheck available?}
    W -->|No| T([Keep the verdict])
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

The diagrams omit other plugins and new input during the turn. FortisLoop skips subagents, side chats, automatic continuations without real user input, cancelled or truncated turns, and turns where DSH confirms the Agent is waiting for an answer.

</details>

## What the check looks like

> Fix the shipping charge when the cart quantity is zero and run the regression tests.

Suppose the main Agent edits the code and replies “Fixed.” The first check might show `Unverified · evidence is insufficient`. The Agent gets feedback and runs `pnpm test`. When it next tries to stop, FortisLoop checks the new evidence. A turn with sufficient evidence from the start may need just one review.

| Status in the reply | What happens next |
| --- | --- |
| Reviewing evidence… | Wait for the model to respond. |
| Check passed | The available evidence supports completion. Follow your project's usual review process. |
| Incomplete · gaps remain | A requirement is missing or incorrect. On the first review, the Agent gets the specific gaps. |
| Unverified · evidence is insufficient | The result is uncertain. On the first review, the Agent is asked to verify the existing work first. |
| Needs clarification · waiting for your answer | FortisLoop asks the Agent to put the question to you. A new turn after your answer gets a fresh budget. |
| Blocked · needs your input or permission | Check the missing prerequisite and decide whether to proceed. No automatic repair follows. |
| Independent verification did not complete | A request, response check, or feedback delivery failed. The original flow continues, but **this is not a pass**. See [error codes](docs/usage.en.md#error-codes). |

## Configuration

Once the bundle is active, its only setting, `enabled`, defaults to `true`. You do not need another model or API key. Use a boolean value. The plugin ignores the legacy `timeoutMs` setting. There is no plugin-imposed timeout or deadline, so a slow provider can delay the end of a turn.

<a id="disable"></a>

## Turn it off

Switch off the whole bundle under **Plugins**. To leave it loaded but suspend reviews, merge this entry into the list in `$DSH_HOME/profiles/<name>/cordis.patch.yml` for the target profile. Keep the other entries intact.

```yaml
- id: fortisloop
  config:
    enabled: false
```

After a reload or profile restart, FortisLoop skips evidence assembly, review requests, and feedback. Set the value back to `true` to resume. See the [configuration examples](docs/usage.en.md#configuration) or [uninstall instructions](docs/usage.en.md#uninstall).

## Cost and privacy

Each review uses the current session's provider and model with a separate fixed system prompt and selected evidence. Tests and repairs can add main-Agent model and tool costs. Clarification uses a review attempt but does not consume the repair allowance.

A request can include requirements from earlier turns, clarification questions, tool arguments and output, workspace file contents, and answers to tasks such as translation. FortisLoop excludes the main Agent's reasoning trace. **Short inputs may be sent in full, and redaction can miss secrets.** Disable the plugin before working on projects that prohibit sending this material. See [data boundaries](docs/architecture.en.md#data-boundaries).

## FAQ

**Where is the FortisLoop status shown?** Look in the Web conversation reply. The row requires the DSH Web Connection service. For headless use, see the [DSH process logs](docs/usage.en.md#logs-and-diagnostics).

**Why is my work unverified if I ran the tests?** When FortisLoop detects a test requirement, it checks the latest test record after the last recognized change. Earlier results, unrecognized wrappers, or a written claim alone may not count. See [test evidence](docs/usage.en.md#test-evidence).

**How can I reproduce a recheck?** A live model may finish the work on its first try. Run the [host tests](CONTRIBUTING.en.md#tests-and-checks) or inspect the scripted cases in the [offline evaluation](eval/offline/README.en.md).

## Documentation

[Usage](docs/usage.en.md) · [Plugin details](docs/DETAIL.en.md) · [Architecture and protocol](docs/architecture.en.md) · [Contributing](CONTRIBUTING.en.md) · [Changelog](CHANGELOG.en.md) · [MIT license](LICENSE)
