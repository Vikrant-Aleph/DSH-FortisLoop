English | [Chinese](DETAIL.md)

# DSH-FortisLoop

DSH-FortisLoop independently checks whether a normal main-Agent turn really did what you asked before DeepSeek Harness lets it finish. When gaps remain, it returns them to the same main Agent to fix and rechecks; a turn allows at most eight verification rounds and seven steering messages.

## What it does

- Starts a fresh DSH subagent each round. It inherits the parent's preset, model route, and tools; its prompt asks for read-only inspection and non-mutating checks, but the tools are not a separate sandbox.
- Pass, blocked, and unverified end the turn. Unverified means verification failed, a request failed, output was invalid or truncated, the verdict was invalid, or the verifier was unavailable; the original flow continues, and this is not a pass. A final round that still finds gaps ends as not passed.
- The verifier appears in DSH's own Subagents panel under `FortisLoop independent verification`; the plugin cannot hide it.

## What you will see

- A reply shows `Reviewing evidence…`; if gaps remain and budget allows, it updates to `Check failed · repair requested`. A pass shows `Check passed · latest tests passed` or `Check passed · evidence supports completion`; a final failed round shows `Not passed · intervention stopped`; missing input or permission shows a blocked explanation; an incomplete check shows `Unverified · original flow continues`.
- There is no repair row; remediation steps stay in DSH's native process summary. Rows with activity expand to show redacted excerpts; excerpts may be incomplete, and raw full tool output is never sent as a whole.

## Compatibility and installation

- The unreleased changes on current `main` declare DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`; the minimum supported and verified version is `0.3.0-alpha.1`, and `0.3.0-alpha.1`, `0.3.0-rc.1`, `0.3.0-rc.5`, and `0.4.0-alpha.1` have been verified. Other 0.4 alphas and DSH 0.2.x are unsupported.
- The published [v0.1.0-beta.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) is the earlier build: it supports only exact `0.3.0-rc.5` and uses the old icon, old docs, and English-only description; the current `main` range and new icon are unreleased. See [Usage](usage.en.md) to install.

## Cost and privacy

- At most eight verification rounds and seven steering messages per turn; each verification run incurs model calls and, when tools are used, tool work; each remediation also adds main-Agent work. The plugin sets no verification timeout; a check may run for a long time until it completes or fails, or is interrupted by new user input, cancellation, disposal, or unload.
- The child receives a bounded, redacted, truncated record of the turn (the evidence snapshot) and does not receive the main Agent's reasoning trace. It uses the same configured model provider and sends nothing to another service; redaction cannot guarantee removing every secret.

## Disable and uninstall

- Set `enabled: false` on the `fortisloop` row in your profile patch, or turn the bundle off on the Plugins page.
- Uninstall on the Plugins page or run `dsh plugin --profile <name> remove dsh-fortisloop`. See [Usage](usage.en.md#uninstall) for details.

## Further reading

[README](../README.en.md) · [Usage](usage.en.md) · [Architecture](architecture.en.md) · [Contributing](../CONTRIBUTING.en.md)
