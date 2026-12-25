# Usage

English | [Chinese](usage.md)

This guide is for people who use or operate DSH-FortisLoop: installation, compatibility, configuration, everyday behaviour, cost and privacy, troubleshooting, and uninstall. Implementation details, protocol, and data fields are in [Architecture](architecture.en.md).

## <a id="compatibility"></a>Compatibility

| Component | Requirement |
| --- | --- |
| DeepSeek Harness | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` (`engines.dsh` declares that exact range). The minimum supported and verified version is `0.3.0-alpha.1`. `^0.3.0-alpha.1` covers the 0.3.0 range below 0.4.0; `0.4.0-alpha.1` is the only explicitly included, tested 0.4 alpha, and other 0.4 alphas are outside the range. Earlier DSH 0.2.x is not supported or runtime-verified. |
| Node.js | `^24.22.3 \|\| >=26.13.1` (from `engines.node`; Node 25 is excluded). |
| pnpm | `11.28.5` is the verified development and installation toolchain and the `packageManager` pin; it is not a plugin runtime requirement. |
| Verification services | Each round needs the profile's optional `subagents` service with a `spawn` provider. If the service or provider is unavailable, the round ends `unverified` with `request-failed`; there is no hidden fallback to a direct LLM call. The parent session needs its current preset and model route; the child inherits the parent's preset, model route, and tools. Its prompt restricts it to read-only inspection and non-mutating checks, and forbids edits, configuration changes, messages, or user questions. The tools are inherited, not a separate tool-less sandbox. |
| Web status history | Optional. Per-attempt verification rows and the completed-turn outcome exist only when the Web Connection service is present; headless and other profiles work without them and use log lines. |

These compatibility facts apply to the unreleased changes on current `main`. The published `v0.1.0-beta.1` GitHub prerelease is the earlier build: it requires exactly DSH `0.3.0-rc.5`, does not support the widened range, and uses the old icon, old `.zh-CN.md` docs layout, and English-only description. On current `main`, the declared `engines.dsh` range is `^0.3.0-alpha.1 || 0.4.0-alpha.1`, with `0.3.0-alpha.1` as the minimum supported and verified version. The verified development and installation toolchain is Node.js 24.22.3 and pnpm 11.28.5 (pnpm is a development and installation tool, not a plugin runtime requirement). On that toolchain, the Host integration suite passed 6/6 with DSH 0.3.0-alpha.1, 0.3.0-rc.1, 0.3.0-rc.5, and 0.4.0-alpha.1. Earlier DSH 0.2.x is not supported or runtime-verified. There is no npm publication, and the unreleased changes on current `main` have no new release tag or release page. The plugin's own runtime code has no OS-specific branch, but checks were run on Windows and no other platform run is claimed here.

Where the surfaces differ:

- **Web app** (including Desktop, which hosts the Web UI): **Plugins** manages bundles; a checked turn's assistant reply shows FortisLoop status-history rows while the verification runs and keeps them after the reply completes. Rows with captured activities are expandable.
- **Headless and other non-Web profiles**: the checks still run through the optional `subagents` service, but there is no Web status history; read the DSH process log for `FortisLoop` state lines.
- **Desktop profile**: it is reserved for the Desktop application. Install through **Plugins → Add plugin**; the CLI examples below use an ordinary profile such as `web`.

## Install and load

**Current main local build (unreleased).** The steps below apply to the unreleased post-beta.1 changes on current `main`; `package.json` `version` remains `0.1.0-beta.1` until the next release. To use the new DSH range, bilingual metadata, icon, and docs now, build and install from the repository root in PowerShell:

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`pnpm pack` writes `dsh-fortisloop-0.1.0-beta.1.tgz` in the repository root; the filename matches the old release tarball, but the contents come from current `main`. `dsh plugin --profile web add` forwards the install to pnpm in the `web` profile and selects the new bundle; substitute the CLI profile you actually use, and pass the absolute path if you are not in that directory. POSIX shells take `./dsh-fortisloop-0.1.0-beta.1.tgz`. Start the Web app from that profile with `dsh web`.

**Published `v0.1.0-beta.1` GitHub prerelease (earlier build).** The [v0.1.0-beta.1 release page](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) (tag `v0.1.0-beta.1`, 2026-12-26) provides the earlier `dsh-fortisloop-0.1.0-beta.1.tgz` and `dsh-fortisloop-0.1.0-beta.1.tgz.sha256`. Download them, verify the tarball's SHA-256 against the checksum file, and run the same `dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz` command above in the directory containing it. That asset requires exactly DSH `0.3.0-rc.5` and ships the old icon, old `.zh-CN.md` docs layout, and English-only description; it does not support current `main`'s widened range, bilingual metadata, or new icon. No new tag, release date, or release page exists, and npm is not published.

To preview the installed row without starting the app, run `dsh --profile web --dump-config` and look for the `id: fortisloop` entry with `name: dsh-fortisloop`.

Alternatively, in the Web UI open **Plugins → Add plugin** and enter the absolute path of the built checkout directory (install dependencies and build it first; linked local packages read the checkout's built `dist`). Plugin Manager installs and enables the bundle and reports whether the change applied. For the current `main` local build, use the `dsh plugin --profile <name> add <tarball>` command above; see the notes above for the earlier published asset.

**Restart.** A CLI install writes the profile for the next launch. Restart DSH after the command finishes, or start it if it was not running, then open a new conversation. A Plugins-page install is applied by Plugin Manager in the running process and reports if a restart is required; follow that result. If no FortisLoop status rows appear in a reply, reload the page; the client reads that turn's status history immediately and keeps refreshing it while the turn is open.

**Confirm it is active.** Open **Plugins → Installed**: DSH-FortisLoop 0.1.0-beta.1 should be listed and its `fortisloop` row enabled. Start a normal task. In a Web conversation, the assistant reply shows verification rows: `Reviewing evidence…` while verification runs, updating in place to `Check failed · repair requested` with a brief explanation when gaps are found and budget remains; terminal outcomes show as `Check passed · latest tests passed`, `Check passed · evidence supports completion`, `Not passed · intervention stopped`, a blocked explanation, or `Unverified · original flow continues`. There is no FortisLoop repair row; main-Agent remediation stays in DSH's native process summary. Rows with verifier activity can expand to show redacted summaries. See the sections below for states, costs, and logs, and [Architecture](architecture.en.md) for rendering details.

## <a id="configuration"></a>Configuration

No configuration is required. Missing, `null`, or empty config resolves to `enabled: true` and `timeoutMs: 120000`; the same defaults apply on first load and after a restart.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | When `false`, skip evidence collection, verification, and steering and keep the original stop behaviour. |
| `timeoutMs` | integer, 1–600000 | `120000` | Deadline in milliseconds for one complete verification subagent run/activation (start plus child work); default 120 seconds. |

Set them on the `fortisloop` row in your profile's patch file, `$DSH_HOME/profiles/<name>/cordis.patch.yml`. The row is inserted by the bundle's `cordis.patch.yml`; do not edit files under `node_modules`. A matching override replaces the row's whole config, so restate every key you want to keep. Target the row by `id` only and do not add a top-level `name`.

```yaml
- id: fortisloop
  config:
    enabled: true
    timeoutMs: 60000
```

The shipped profile patch is a top-level YAML list; a fresh file is `[]`. Replace that empty list with your override, or merge the entry into the existing list. Appending an item after `[]` is a YAML parse error. Save the file as UTF-8 without a BOM — Windows PowerShell 5.1 `Set-Content -Encoding utf8` adds a BOM, which makes the loader reject the file.

A non-boolean `enabled`, or a `timeoutMs` that is not an integer from 1 to 600000, fails at activation with a `dsh-fortisloop: config…` error rather than silently falling back. Apply patch edits as your profile applies configuration: with configuration reload enabled, a saved valid patch applies without a restart; otherwise restart DSH. The **Plugins** page can also switch the bundle off or uninstall it.

## <a id="status-and-logs"></a>What you will see

In a Web conversation, the assistant reply for a checked turn shows verification rows. While verification runs it shows `Reviewing evidence…`; if gaps are found and budget remains, that attempt updates in place to `Check failed · repair requested` with a brief explanation of the specific gaps. The gaps return to the same main Agent, and verification runs again after its next stop.

| State | UI wording and meaning |
| --- | --- |
| `reviewing` | `Reviewing evidence…`: evidence for this turn is being checked. |
| `remediating` | Internal state that is never a row; the plugin is preparing to return gaps to the same main Agent. Its `detail` field lists the known gaps. |
| `passed` | `Check passed · latest tests passed` or `Check passed · evidence supports completion`: visible evidence supports completion; when tests were requested, the test-pass requirement was also met. |
| `not-passed` | `Not passed · intervention stopped`: the last available round still found gaps, so automatic rechecks stop. |
| `blocked` | A blocked explanation: you need to supply a condition, credential, or permission; the plugin does not mark the turn passed. |
| `unverified` | `Unverified · original flow continues`: verification timed out, failed, or produced no valid verdict; the original flow continues, and this is not a pass. |

If a failed attempt is followed by a remediation request, the client displays that attempt as `revised` (`Check failed · repair requested`, with the corresponding `detail` field); it exists only in the client UI and does not change the Host's internal state. The final outcome appears on that attempt's row or on the completed-turn tail. There is no FortisLoop repair row; main-Agent remediation steps stay in DSH's native process summary and are not duplicated or collected as verification activity by FortisLoop.

Rows with verifier-child activity can expand into indented child rows such as `Thinking · …`, `Read · …`, `Edit file · …`, or `Run command · …`. Expanding a thinking row shows a redacted reasoning excerpt; expanding a tool row shows redacted input and output excerpts. Each child and its parent group collapse independently, and can be toggled with a click or the keyboard. Verification rows only report verification outcomes and never rewrite the answer the main Agent already streamed. Full UI rendering and refresh rules are in [Architecture](architecture.en.md).

## <a id="cost-and-privacy"></a>Cost and privacy

Each eligible normal user turn starts one fresh verifier subagent run. Each remediation adds the main Agent's model and tool work and leads to another verification round; a turn allows at most eight verifier runs and seven steering messages. The default timeout for one complete verification run is 120 seconds (`timeoutMs`, integer 1–600000 ms); a timeout or failure does not block the original flow and ends unverified.

The verifier uses the parent's preset, model route, and tools. It receives a bounded, redacted, truncated record of this turn's user text, assistant text, tool calls and results (the evidence snapshot), not the main Agent's reasoning trace. It uses inherited tools for read-only inspection and non-mutating checks; the prompt forbids editing files, changing configuration, sending messages, or asking the user, but the tools are not a separate sandbox. It uses the same configured model provider and sends nothing to another service; the child's own tool observations are not part of the evidence snapshot and do not satisfy the test-pass requirement.

Only `reviewing` entries carry activity rows (each verification group has a row cap); `remediating` entries carry `detail` only and no activities. Expanding an activity row shows bounded, redacted reasoning and tool input/output excerpts; excerpts are not guaranteed complete and raw full tool output is never sent as a whole. Pattern-based secret redaction is best effort and cannot guarantee removing every secret. The state `detail` field is length-bounded and redacted. Full data boundaries and limits are in [Architecture](architecture.en.md#data-boundaries).

## <a id="limits"></a>Limits

- A pass is a model judgement over selected evidence, possibly informed by the child's own read-only observations, not proof of correctness. It can accept a weak answer, miss a real gap, or ask for something the user did not require. Heuristic change/test recognition can misclassify tools, commands, and output; the deterministic test-evidence rule applies only when tests were requested; it is not a test runner.
- When the check is skipped or cannot settle, there is no pass. Cancellation, errors, and truncated output (`max-tokens`) of the main turn are skipped; subagents, side conversations, scheduled/goal-driven continuations without a real user message, and other turns without a real user message are skipped. Pure analysis requests do not require edits or tests.
- The verifier subagent inherits the parent's preset, model route, and tools. Its prompt restricts it to read-only inspection and non-mutating checks, but this is not a separate tool-less sandbox. If `subagents` or its `spawn` provider is unavailable, or the child cannot start, the round ends `unverified` with `request-failed`; there is no hidden fallback. A test the child runs itself does not replace the evidence recorded when the main flow stopped or its test-pass requirement.
- A timeout, provider failure, malformed or non-completed child result, bad JSON or verdict shape, or forged evidence id ends `unverified`; the original flow continues and the turn is not marked passed. `unverified` is terminal for that turn. There are at most **eight verifier runs (verification rounds) and seven steers per turn**, with no unbounded retry. A `revise` on the eighth round, or with no steer budget left, ends `not-passed` and the plugin stops trying. `blocked` is also terminal.
- `timeoutMs` defaults to **120 seconds** (120000 ms) and accepts integers 1–600000; it bounds one complete verification subagent run/activation. A slow child or tool run can produce `unverified`. The evidence kept for verification has a size limit; anything beyond it is omitted.
- If new user input, a turn end, or a change in session/plugin state occurs while verification is running, an unfinished check is cancelled or discarded and its result is not used for this turn. After a timeout or cancellation, the plugin waits for the verifier's cleanup (up to a one-second grace) before continuing. New user input cannot refund or extend the turn's budget.
- Verification status history is Web-only, requires the Web Connection service, and lives only in memory, retaining at most the latest 32 turns per session. Earlier attempts remain visible after a turn closes, and the final outcome appears on that attempt's row or the reply tail; disposing the session, unloading the plugin, or restarting DSH loses this in-memory state. The plugin never rewrites, retracts, or hides the answer the main Agent already streamed.
- Expanded activity rows are display-only and are not verification evidence. Excerpts are bounded and redacted, may be incomplete or omit context, and redaction is best effort and cannot guarantee removing every secret. Raw full tool output is never sent as a whole. See [Architecture](architecture.en.md#data-boundaries) for full fields, length limits, and data boundaries.
- There are only two configuration keys. There is no custom verifier prompt, alternate verifier model or preset, per-session switch, manual recheck, activity dashboard, planner, memory, or model routing.

## <a id="troubleshooting"></a>Troubleshooting

| Symptom | What to check |
| --- | --- |
| The plugin is not in **Plugins → Installed** | Confirm the install command exited successfully and used the profile you are viewing. Check `dsh --profile <name> --dump-config` for the `fortisloop` row. If you installed via the CLI, restart that DSH process. |
| The bundle is listed but does not run, or a restart is requested | Enable the bundle and its `fortisloop` row in **Plugins**, follow any compatibility message, and restart if requested. The `engines.dsh` range must match the current DSH version: `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` (minimum `0.3.0-alpha.1`; `0.4.0-alpha.1` is the only explicit 0.4 alpha, and earlier DSH 0.2.x is unsupported). This is the declared range for the unreleased changes on current `main`; the published v0.1.0-beta.1 asset accepts only exact DSH 0.3.0-rc.5. |
| No FortisLoop rows in a Web reply | Check that the plugin row is enabled and the Web Connection service is running. Rows appear only for an attempt that actually entered verification and published a status; skipped turns, a disabled plugin, a turn older than the latest 32, a disposed session, an unloaded plugin, or a restart leave none. Reload the page and try again; headless and other non-Web surfaces use the log line instead. |
| No child activity rows under a group | The verifier's activity events may be temporarily unavailable; verification still runs and shows the plain row. Activity collection is display-only and does not affect the verdict. |
| No FortisLoop remediation row in a reply | Intended. FortisLoop shows only verification rows; the main Agent's remediation thinking and tool calls stay in DSH's native process summary and are not duplicated or collected as verification activity by FortisLoop. |
| DSH's session panel **Subagents** lists `FortisLoop independent verification` | Intended and visible. The verifier is a real local DSH subagent that inherits the parent's preset, model route, and tools; its prompt asks for read-only checks, but it is not a separate sandbox. DSH's own Subagents section and child breadcrumb list it; the public API has no hide switch, so the plugin cannot hide it. |
| No `FortisLoop` log line | State lines are written at info level by the `fortisloop` logger. Check that the running profile surfaces info logs; a skipped or cancelled turn produces no line. |
| State is `unverified` with `timeout` | The verifier subagent did not finish within the run deadline. Increase `timeoutMs` within 1–600000 (default 120000) if appropriate for your provider and tools, then retry with a new turn. |
| State is `unverified` with `request-failed` | Check that the profile's optional `subagents` service is mounted with a `spawn` provider and that the session's current preset/model route and shared LLM service are available. Other codes such as `invalid-json`, `invalid-verdict`, or `invalid-references` mean the child's verdict could not be used; the original turn was allowed to continue. A new turn starts a new budget. |
| State is `blocked` | Read the `detail` in the reply row or the log. It names the condition, credential, or permission the user must provide. The plugin did not mark the turn passed. |
| State is `not-passed` | The last available round still found gaps. Read the `detail`, address them, and use a new turn if needed. The plugin does not issue a ninth verification round or an eighth steer in the original turn. |
| Config change is ignored or activation fails | The profile patch must be a top-level YAML list; replace/merge into `[]` rather than appending after it. Save UTF-8 without a BOM. Check that `enabled` is a boolean and `timeoutMs` is an integer in 1..600000 (default 120000). Use `id: fortisloop` only (no top-level `name`), and restart DSH if configuration reload is not active. |
| `pnpm docs:render` / contributor checks fail | Those are development commands, not runtime requirements. They need a detected Chrome or Edge executable (or `PUPPETEER_EXECUTABLE_PATH`) and the built docs/assets; see [Contributing](../CONTRIBUTING.en.md#tests-and-checks). |
| You want the old behaviour permanently | Set `enabled: false` (keep the code) or uninstall the bundle. See [Turn it off](../README.en.md#disable) and [Uninstall](#uninstall). |

## <a id="logs-and-diagnostics"></a>Logs and diagnostics

Headless and other non-Web surfaces write the same states to the DSH process log at info level. Each published state writes one line:

```text
FortisLoop turn=N state=<state> [tests=<verified|not-required>] [code=<unverified-code>] [detail=<JSON string>] session=<session-id>
```

- `state` is `reviewing`, `remediating`, `passed`, `not-passed`, `blocked`, or `unverified`.
- `tests` appears only on `passed`: `verified` when tests were requested and satisfied, `not-required` otherwise.
- `code` appears only on `unverified`, for example `timeout`, `request-failed`, `truncated-output`, `invalid-json`, `invalid-verdict`, `invalid-references`, or `steer-failed`.
- `detail` appears only for `remediating`, `not-passed`, and `blocked`; it is a JSON-quoted single-line string, the same bounded, redacted text as the route-history `detail`, carrying the verifier's short reason or remaining gaps.
- `session` is the session ID; the plugin writes no separate log file.

Examples:

```text
FortisLoop turn=1 state=reviewing session=example-session
FortisLoop turn=1 state=remediating detail="Run the relevant tests after the latest change and record a passing result." session=example-session
FortisLoop turn=1 state=passed tests=verified session=example-session
FortisLoop turn=1 state=unverified code=timeout session=example-session
```

Logs never contain activity summaries, activity-level `detail`, tool input/output, raw prompts, or full tool output. If the log level suppresses info messages, check the log settings for the running profile; for troubleshooting, see [Troubleshooting](#troubleshooting).

## <a id="uninstall"></a>Uninstall

To stop the plugin immediately, set `enabled: false` in the profile patch or switch the bundle off in **Plugins**. That keeps the package installed and leaves no evidence collection, verifier run, or steer.

To remove the package, use **Plugins → Uninstall**, or run:

```powershell
dsh plugin --profile <name> remove dsh-fortisloop
```

Then restart DSH. This removes the dependency and the bundle selection from that profile; check `dsh --profile <name> --dump-config` no longer lists `id: fortisloop`. If the profile patch still contains a `fortisloop` override, remove that list entry so it does not target a missing row. The plugin keeps no on-disk state of its own; latest statuses, histories, and activities are lost when the process restarts or unloads. Uninstalling does not delete DSH's conversation history, session data, or logs that DSH already wrote, and does not undo changes the main Agent made while working.
