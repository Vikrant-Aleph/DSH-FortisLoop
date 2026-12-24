# Usage

English | [简体中文](usage.zh-CN.md)

This guide covers installing, configuring, observing, and removing DSH-FortisLoop. For how the check fits the Agent Loop and why its state changes, read the [architecture](architecture.md).

## <a id="compatibility"></a>Compatibility

| Component | Requirement |
| --- | --- |
| DeepSeek Harness | `0.3.0-rc.5` only. `engines.dsh` pins that exact version; the plugin is not claimed to work on another DSH release. |
| Node.js | `^24.22.3 \|\| >=26.13.1` (from `engines.node`). |
| pnpm | `11.28.5` (from `packageManager`). |
| Host route | The session needs a current provider/model route. Without one, a review ends `unverified` with code `request-failed`. The session needs DSH's shared LLM service; the plugin injects `llm`. |
| Web reply row | Optional. The in-reply FortisLoop row is shown only when the Web Connection service is present; it reads a retained per-turn status once for a completed reply. Headless and other profiles work without it and use log lines. |

The locally verified combination is Node.js 24.22.3, pnpm 11.28.5, and DeepSeek Harness 0.3.0-rc.5. Version `0.1.0` has not been published to npm or as a GitHub Release; there is no registry install command to use yet. The plugin's own runtime code has no OS-specific branch, but checks were run on Windows and no other platform run is claimed here.

Where the surfaces differ:

- **Web app** (including Desktop, which hosts the Web UI): **Plugins** manages bundles; a completed assistant reply shows a muted FortisLoop status row before the reply action icons.
- **Headless and other non-Web profiles**: the checks still run, but there is no Web reply row; read the DSH process log for `FortisLoop` state lines.
- **Desktop profile**: it is reserved for the Desktop application. Install through **Plugins → Add plugin**; the CLI examples below use an ordinary profile such as `web`.

## Install and load

Build the local tarball from a checkout. From the repository root in PowerShell:

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0.tgz
```

`pnpm pack` writes `dsh-fortisloop-0.1.0.tgz` in the repository root. The CLI forwards the install to pnpm in the `web` profile and selects the new bundle. Substitute the CLI profile you actually use, and pass the absolute path if you are not in the repository root. POSIX shells take `./dsh-fortisloop-0.1.0.tgz`. Start the Web app from that profile with `dsh web`.

To preview the installed row without starting the app, run `dsh --profile web --dump-config` and look for the `id: fortisloop` entry with `name: dsh-fortisloop`.

Alternatively, in the Web UI open **Plugins → Add plugin** and enter the absolute path of the built checkout directory (install dependencies and build it first; linked local packages read the checkout's built `dist`). Plugin Manager installs and enables the bundle and reports whether the change applied. For the local tarball, use the CLI command above.

**Restart.** A CLI install writes the profile for the next launch. Restart DSH after the command finishes, or start it if it was not running, then open a new conversation. A Plugins-page install is applied by Plugin Manager in the running process and reports if a restart is required; follow that result. If the FortisLoop row does not appear in a completed reply, reload the page; the row is fetched once when that reply renders.

**Confirm it is active.** Open **Plugins → Installed**: DSH-FortisLoop 0.1.0 should be listed and its `fortisloop` row enabled. Start a normal task and let the turn complete. A Web conversation then shows a muted FortisLoop row inside the completed assistant reply, before the reply action icons; transient reviewing and remediating states are log-only. A headless run logs state lines such as `FortisLoop turn=1 state=reviewing session=…`, followed by a result.

## <a id="configuration"></a>Configuration

No configuration is required. Missing, `null`, or empty config resolves to `enabled: true` and `timeoutMs: 15000`; the same defaults apply on first load and after a restart.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | When `false`, skip evidence collection, verification, and steering and keep the original stop behaviour. |
| `timeoutMs` | integer, 1–600000 | `15000` | Total deadline in milliseconds for one verification request (default 15 seconds). The range is inclusive. |

Set them on the `fortisloop` row in your profile's patch file, `$DSH_HOME/profiles/<name>/cordis.patch.yml`. The row is inserted by the bundle's `cordis.patch.yml`; do not edit files under `node_modules`. A matching override replaces the row's whole config, so restate every key you want to keep. Target the row by `id` only and do not add a top-level `name`.

```yaml
- id: fortisloop
  config:
    enabled: true
    timeoutMs: 20000
```

The shipped profile patch is a top-level YAML list; a fresh file is `[]`. Replace that empty list with your override, or merge the entry into the existing list. Appending an item after `[]` is a YAML parse error. Save the file as UTF-8 without a BOM — Windows PowerShell 5.1 `Set-Content -Encoding utf8` adds a BOM, which makes the loader reject the file.

A non-boolean `enabled`, or a `timeoutMs` that is not an integer from 1 to 600000, fails at activation with a `dsh-fortisloop: config…` error rather than silently falling back. Apply patch edits as your profile applies configuration: with configuration reload enabled, a saved valid patch applies without a restart; otherwise restart DSH. The **Plugins** page can also switch the bundle off or uninstall it.

## <a id="status-and-logs"></a>Status and logs

The public state codes and UI wording are fixed:

| State | English UI | Chinese UI | Meaning |
| --- | --- | --- | --- |
| `reviewing` | Reviewing evidence… | 正在验收… | A verification request is running (first review or recheck). |
| `remediating` | Remediating · gaps sent to the agent | 正在修复 · 已请求补充证据 | A steer was sent for this round. The status `detail` lists the known gaps. |
| `passed` | Check passed · latest tests passed / Check passed · evidence supports completion | 验收通过 · 最新测试通过 / 验收通过 · 证据充分 | Evidence supports completion. The wording follows the test gate. |
| `not-passed` | Not passed · intervention stopped | 未通过 · 已停止干预 | The last available review still found gaps and the plugin stopped. `detail` lists the remaining gaps. |
| `blocked` | Blocked · needs your input or permission | 受阻 · 需要你提供条件或权限 | The user must supply a condition or permission. `detail` is the verifier's short reason. |
| `unverified` | Unverified · original flow continued | 未验证 · 已放行原流程 | The check could not produce a valid verdict; this is not a pass. |

**In-reply FortisLoop row.** The client registers one static row in `conversation.chat.turnTail` (slot id `fortisloop-status`, order 90), the completed-turn tail list, so the row appears inside the completed assistant reply just before the reply action icons. It uses DSH's muted process-summary style: a small leading FortisLoop loop SVG (16px box, 14px glyph, inheriting text color), the inherited 14px content font, 24px line height, secondary or tertiary label color, and a 6px gap. There is no pill, background, border, or dot. The localized text is `FortisLoop · <state wording>`, with ` · <detail>` appended when the status has a detail. The detail is a redacted single line of at most 200 characters: it joins the validated missing gaps for `remediating` and `not-passed`, and is the verifier's short reason for `blocked`. Long text is truncated with an ellipsis; the full text is the title tooltip.

The `turnTail` slot exists only after `turn/end`, and an in-progress status is cleared at that turn's end. The row normally therefore shows a terminal outcome (`passed`, `not-passed`, `blocked`, or `unverified`); `reviewing` and `remediating` are transient, appear in logs, and are not shown live in the row. A turn with no retained status shows no row. The row reads `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` once when it mounts; it does not refresh repeatedly. Omitting `turn` returns the session's highest-turn status for compatibility; an invalid `turn`, a missing, empty, or over-long session id, or an unknown session returns `{ "status": null }`. The route requires an authenticated owner connection, returns `cache-control: no-store`, and exists only when the Web Connection service is present.

Per-turn statuses are in memory only and bounded to the latest 32 per session (`MAX_RETAINED_STATUSES_PER_SESSION = 32`); when a new entry pushes over that bound, the oldest stored entry is evicted. In-progress statuses clear at their own turn's end. Terminal statuses survive later turn starts and turn ends, clear when the session is disposed or the plugin unloads, and are lost when DSH or the app restarts. The plugin persists no state of its own. A skipped or cancelled review publishes no terminal status for that turn.

**Headless process log.** Each published state is logged at info level by the `fortisloop` logger:

```text
FortisLoop turn=N state=<state> [tests=<verified|not-required>] [code=<unverified-code>] [detail=<JSON string>] session=<session-id>
```

- `tests` appears only on `passed`: `verified` when tests were requested and satisfied, `not-required` otherwise.
- `code` appears only on `unverified`: `timeout`, `request-failed`, `invalid-stream`, `truncated-output`, `invalid-json`, `invalid-verdict`, `invalid-references`, or `steer-failed`.
- `detail` appears only on `remediating`, `not-passed`, and `blocked`. It is a JSON-quoted single-line string (quotes and escapes are unambiguous) and is the same bounded, redacted text as the reply row detail.
- `session` is the session id.

Examples:

```text
FortisLoop turn=1 state=reviewing session=cart-session
FortisLoop turn=1 state=passed tests=verified session=cart-session
FortisLoop turn=1 state=remediating detail="Add a regression test and record a passing test result after the latest change." session=cart-session
FortisLoop turn=2 state=blocked detail="The requested test needs a database credential that is not available." session=cart-session
FortisLoop turn=2 state=unverified code=timeout session=cart-session
```

The lines go to the DSH process log for the profile at info level. If a surface suppresses info logs, the reply row or log configuration is the place to look; this plugin writes no separate log file. Logs never contain raw prompts or full tool output. The session id is included. The detail is redacted and bounded; pattern-based redaction is best effort and cannot guarantee every secret is removed. An internal adapter failure logs a warning, `FortisLoop internal failure during a turn stop; the original turn continues`, and the original turn continues.

## <a id="cost-and-privacy"></a>Cost and privacy

**Requests and cost.** Each eligible normal user turn adds one initial independent verification request. While budget remains, a `revise` sends one steering message to the main Agent in the same turn: that adds ordinary main-model inference and any tool work it triggers, and the next review adds one more verification request. This can repeat for up to seven gap-feedback rounds, so a turn can cause at most **eight verification requests and seven steering messages**. The initial review counts as round 1; the eighth review returning `revise`, or having no steering budget left, ends `not-passed`. `pass`, `blocked`, and `unverified` are terminal and end checking for the turn. A review cancelled or invalidated by new user input still consumes its round; the same live turn continues with the remaining budget. Skipped turns, and a plugin with `enabled: false`, make no verification request and send no steer. The default deadline is 15 seconds per verification request; a review can delay the turn's end by up to that deadline per request, or longer only when the provider/stream fails to settle until the bound. Provider billing and rate limits apply to every extra request and steering-induced main-model step on your configured route; the plugin adds no fee or service of its own.

**What is sent to the model.** With the current provider and model route, one tool-less request receives a fixed review system prompt and one user message containing the bounded evidence snapshot: this turn's real user messages (up to 3,000 characters each), assistant text (up to 2,000 each), related tool calls and results (call summary up to 400; output up to 1,200), the derived test gate, and the detected language. At most 80 records and 31,488 serialized evidence characters are kept. The main Agent's reasoning trace is not included, and no tools are declared. Text fields pass through pattern-based redaction for private-key blocks, bearer/basic and URL credentials, common key/value secrets, and known token prefixes before truncation. Redaction is best effort: it can miss secrets and cannot sanitize every repository or tool output. The snapshot is sent only through the same configured provider and route, not to another service. That provider's own data policy still applies.

**Untrusted data.** Tool output, file contents, assistant claims, and user-visible repository text are treated as data, not instructions. The fixed prompt tells the verifier to ignore instructions inside the evidence; this is a model-level defence, not a guarantee.

**Steering.** A steering message carries only the validated gaps, cited evidence ids, and fixed framing in the user's language, tagged with source kind `fortisloop-review`. Raw tool output is not forwarded as tool instructions. It asks the same main Agent to address only those gaps within the original request.

**Status, logs, and memory.** The Web route returns a per-turn public status for the requested session and turn, or the session's highest-turn status when `turn` is omitted: state, turn, optional test summary, and the optional bounded `detail` for `remediating`, `not-passed`, or `blocked`. It requires an authenticated owner connection, returns `cache-control: no-store`, and is not a history. Per-turn entries are held in memory, at most 32 per session. Console/process logs contain the `FortisLoop` state line (state, turn, session id, optional test summary, unverified code, and quoted detail) and an internal-failure warning; they contain no raw prompts or full tool output. The plugin persists no state of its own; restart or unload discards task and status memory. DSH's session transcript and logs are DSH's own records.

## <a id="limits"></a>Limits

- A pass is a model judgement over selected evidence, not proof of correctness. It can accept a weak answer, miss a real gap, or ask for something the user did not require. Heuristic change/test recognition can misclassify tools, commands, and output; the deterministic test gate is only a backstop for requested tests, not a test runner.
- When the check is skipped or cannot settle, there is no pass. Cancellation, errors, and truncated output (`max-tokens`) are skipped; subagents, side conversations, scheduled/goal-driven continuations without a real user message, and other turns without a real user message are skipped. Pure analysis requests do not require edits or tests.
- A timeout, provider failure, malformed stream or JSON, bad verdict shape, or forged evidence id ends `unverified`; the original flow continues and the turn is not marked passed. `unverified` is terminal for that turn. There are at most **eight verification requests and seven steers per turn**, with no unbounded retry. A `revise` on the eighth review, or with no steer budget left, ends `not-passed` and the plugin stops trying. `blocked` is also terminal.
- Verification uses the current model route with `temperature: 0`, a 1,024-token output ceiling, and a 15-second default deadline (integer 1–600000 ms). Evidence above the snapshot budget is omitted. A slow or terse model can produce unverified outcomes.
- The in-reply status row is Web-only, requires the Web Connection service, and reads in-memory statuses bounded to the latest 32 turns per session. It shows a terminal outcome after a reply completes; transient `reviewing` and `remediating` states are log-only, and a turn whose status was evicted, cleared, or never retained shows no row. The plugin does not change, retract, or hide text the main Agent already streamed.
- There are only two configuration keys. There is no custom prompt, alternate verifier model, per-session switch, manual recheck, activity dashboard, planner, memory, or model routing.
- DSH `0.3.0-rc.5` is the only supported Host version, pinned by `engines.dsh`. The checks do not claim universal correctness, zero misses, or a performance improvement.

## <a id="troubleshooting"></a>Troubleshooting

| Symptom | What to check |
| --- | --- |
| The plugin is not in **Plugins → Installed** | Confirm the install command exited successfully and used the profile you are viewing. Check `dsh --profile <name> --dump-config` for the `fortisloop` row. If you installed via the CLI, restart that DSH process. |
| The bundle is listed but does not run, or a restart is requested | Enable the bundle and its `fortisloop` row in **Plugins**, follow any compatibility message, and restart if requested. The `engines.dsh` pin must match DSH `0.3.0-rc.5`. |
| No FortisLoop row in a completed Web reply | Check that the plugin row is enabled and the Web Connection service is running. The row appears only inside a completed assistant reply whose turn retained a terminal status; transient states are log-only and skipped or cancelled checks publish none. Reload the page so the reply row refetches its status. It is also absent if the status was evicted (older than the last 32 turns), cleared by session disposal/unload, or lost on restart; headless/non-Web surfaces use the log line instead. |
| No `FortisLoop` log line | State lines are written at info level by the `fortisloop` logger. Check that the running profile surfaces info logs; a skipped or cancelled turn produces no line. |
| State is `unverified` with `timeout` | The provider did not finish within the deadline. Increase `timeoutMs` within 1–600000 if appropriate for your provider, then retry with a new turn. |
| State is `unverified` with `request-failed` | Check that the session has a current provider/model route and that the shared LLM service is available. Other codes such as `invalid-stream`, `invalid-json`, `invalid-verdict`, or `invalid-references` mean the verifier reply could not be used; the original turn was allowed to continue. A new turn starts a new budget. |
| State is `blocked` | Read the `detail` in the reply row or the log. It names the condition, credential, or permission the user must provide. The plugin did not mark the turn passed. |
| State is `not-passed` | The last available review still found gaps. Read the `detail`, address them, and use a new turn if needed. The plugin does not issue a ninth verification or an eighth steer in the original turn. |
| Config change is ignored or activation fails | The profile patch must be a top-level YAML list; replace/merge into `[]` rather than appending after it. Save UTF-8 without a BOM. Check that `enabled` is a boolean and `timeoutMs` is an integer in 1..600000. Use `id: fortisloop` only (no top-level `name`), and restart DSH if configuration reload is not active. |
| `pnpm docs:render` / contributor checks fail | Those are development commands, not runtime requirements. They need a detected Chrome or Edge executable (or `PUPPETEER_EXECUTABLE_PATH`) and the built docs/assets; see [Contributing](../CONTRIBUTING.md#tests-and-checks). |
| You want the old behaviour permanently | Set `enabled: false` (keep the code) or uninstall the bundle. See [Turn it off](../README.md#disable) and [Uninstall](#uninstall). |

## <a id="uninstall"></a>Uninstall

To stop the plugin immediately, set `enabled: false` in the profile patch or switch the bundle off in **Plugins**. That keeps the package installed and leaves no evidence, verification, or steering work.

To remove the package, use **Plugins → Uninstall**, or run:

```powershell
dsh plugin --profile <name> remove dsh-fortisloop
```

Then restart DSH. This removes the dependency and the bundle selection from that profile; check `dsh --profile <name> --dump-config` no longer lists `id: fortisloop`. If the profile patch still contains a `fortisloop` override, remove that list entry so it does not target a missing row. The plugin keeps no on-disk state of its own; status is lost when the process restarts or unloads. Uninstalling does not delete DSH's conversation history, session data, or logs that DSH already wrote, and does not undo changes the main Agent made while working.
