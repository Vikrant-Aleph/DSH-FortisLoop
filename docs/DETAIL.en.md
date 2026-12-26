English | [Chinese](DETAIL.md)

# DSH-FortisLoop

When the main Agent says “Fixed,” did the regression tests run before or after the last edit? FortisLoop starts an independent verifier subagent to check your request against the available evidence before an ordinary main conversation turn ends. Reviews are on by default once the bundle is active.

## What it does

- When FortisLoop recognizes a test requirement, a pass needs a valid passing test record after the last recognized change. The verifier runs as an independent subagent with inherited tools and run permissions for inspection and non-mutating checks. The original Agent makes repairs.
- Each turn allows up to 8 reviews and 7 automatic remediation messages. If a gap remains after the eighth review, FortisLoop reports it without requesting another repair.
- If a decision is missing, FortisLoop asks the Agent to put one to three questions to you together. Clarification does not use the repair allowance or trigger an automatic recheck. FortisLoop skips review if DSH confirms the Agent is already waiting for your answer.

## What you will see

`FortisLoop · Reviewing evidence…` in a Web reply means a check has started. Look for its result in the same turn:

- **Check passed:** The visible evidence supports completion. The model can still be wrong.
- **Incomplete** or **Unverified:** The first indicates a specific problem, the second missing evidence. While review and feedback budgets remain, the Agent gets a request to repair the gap or verify the existing work first, respectively; after the eighth review the verdict is retained.
- **Needs clarification** or **Blocked:** Answer the question or check the required conditions and permissions.
- **Independent verification did not complete:** The request, response validation, or feedback delivery failed. The original flow continues without a pass. For headless use, see [status and error logs](usage.en.md#logs-and-diagnostics).

## Before enabling the bundle

Each review can add cost and has no plugin-imposed timeout or deadline. Requests use the session's current provider and model. They can include requirements from previous turns, tool output, workspace file contents, or an answer, but exclude the main Agent's reasoning trace. Redaction may miss secrets. Check [what gets sent](usage.en.md#cost-and-privacy) before using sensitive data.

The current version requires DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1` and Node.js `^24.22.3 || >=26.13.1`; verification starts an independent subagent through the `subagents` service and its `spawn` provider. Web status rows also need the Web Connection service. Host tests pin `0.3.0-rc.5`. Checks on `0.3.0-alpha.1`, `0.3.0-rc.1`, and `0.4.0-alpha.1` used earlier builds. The older `v0.1.0-beta.1` supports only `0.3.0-rc.5` and uses a different review mechanism; check and uninstall the old package before switching.

## Pause or remove

Disable or uninstall the bundle under **Plugins**. To pause reviews alone, set `enabled: false` under `config` on the profile's `fortisloop` row and reload the profile. See [configuration examples](usage.en.md#configuration) and [uninstall steps](usage.en.md#uninstall).

[Installation and example](../README.en.md) · [Usage](usage.en.md) · [Architecture and protocol](architecture.en.md) · [Contributing](../CONTRIBUTING.en.md)
