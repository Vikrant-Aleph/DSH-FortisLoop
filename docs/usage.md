# Usage

English | [简体中文](usage.zh-CN.md)

This guide covers installing, configuring, observing, and removing DSH-FortisLoop. For how the check fits the Agent Loop and why its state changes, read the [architecture](architecture.md).

## <a id="compatibility"></a>Compatibility

| Component | Requirement |
| --- | --- |
| DeepSeek Harness | `0.3.0-rc.5` only. `engines.dsh` pins that exact version; the plugin is not claimed to work on another DSH release. |
| Node.js | `^24.22.3 \|\| >=26.13.1` (from `engines.node`). |
| pnpm | `11.28.5` (from `packageManager`). |
| Verification services | Each round needs the profile's optional `subagents` service with a `spawn` provider (`getProvider('spawn')` and `startActivation`). The Host adapter injects no services (`inject = []`). If the service or provider is unavailable, the round ends `unverified` with `request-failed`; there is no hidden fallback to a direct LLM call. The parent session needs its current preset and model route; the child inherits the parent's preset, model route, and tools. Its prompt restricts it to read-only inspection and non-mutating checks, and forbids edits, configuration changes, messages, or user questions. The tools are inherited, not a separate tool-less sandbox. |
| Web status history | Optional. A live custom FortisLoop Chat node plus a completed-turn tail entry and the status history exist only when the Web Connection service is present. Headless and other profiles work without them and use log lines. |

The locally verified combination is Node.js 24.22.3, pnpm 11.28.5, and DeepSeek Harness 0.3.0-rc.5. Version `0.1.0` has not been published to npm or as a GitHub Release; there is no registry install command to use yet. The plugin's own runtime code has no OS-specific branch, but checks were run on Windows and no other platform run is claimed here.

Where the surfaces differ:

- **Web app** (including Desktop, which hosts the Web UI): **Plugins** manages bundles; a checked turn's assistant reply shows FortisLoop status-history rows while the verification runs and keeps them after the reply completes. Rows with captured activities are expandable.
- **Headless and other non-Web profiles**: the checks still run through the optional `subagents` service, but there is no Web status history; read the DSH process log for `FortisLoop` state lines.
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

**Restart.** A CLI install writes the profile for the next launch. Restart DSH after the command finishes, or start it if it was not running, then open a new conversation. A Plugins-page install is applied by Plugin Manager in the running process and reports if a restart is required; follow that result. If no FortisLoop status rows appear in a reply, reload the page; the client reads that turn's status history immediately and keeps refreshing it while the turn is open.

**Confirm it is active.** Open **Plugins → Installed**: DSH-FortisLoop 0.1.0 should be listed and its `fortisloop` row enabled. Start a normal task. In the Web UI the assistant reply shows the turn's FortisLoop status history: `Reviewing evidence…` and `Remediating · gaps sent to the agent` rows appear while the verification runs, a row with captured activities is a collapsed button that expands to indented activity rows; expandable child rows show their own redacted reasoning detail or `Input` / `Output` card, and the final outcome remains after the reply completes. A headless run logs state lines such as `FortisLoop turn=1 state=reviewing session=…`, followed by a result.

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

## <a id="status-and-logs"></a>Status and logs

The public state codes and UI wording are fixed:

| State | English UI | Chinese UI | Meaning |
| --- | --- | --- | --- |
| `reviewing` | Reviewing evidence… | 正在验收… | A verifier subagent run is in flight (first round or recheck). |
| `remediating` | Remediating · gaps sent to the agent | 正在修复 · 已请求补充证据 | A steer was sent for this round. The status `detail` lists the known gaps; the history entry may carry the main Agent's repair activities. |
| `passed` | Check passed · latest tests passed / Check passed · evidence supports completion | 验收通过 · 最新测试通过 / 验收通过 · 证据充分 | Evidence supports completion. The wording follows the test gate. |
| `not-passed` | Not passed · intervention stopped | 未通过 · 已停止干预 | The last available round still found gaps and the plugin stopped. `detail` lists the remaining gaps. |
| `blocked` | Blocked · needs your input or permission | 受阻 · 需要你提供条件或权限 | The user must supply a condition or permission. `detail` is the verifier's short reason. |
| `unverified` | Unverified · original flow continued | 未验证 · 已放行原流程 | The check could not produce a valid verdict; this is not a pass. |

**In-reply status history.** While a turn is open, the client registers a custom Conversation event definition of kind `fortisloop-status` with `target: 'chat'` through `uiConversation.events.register`; its view node is anchored after the latest turn event at `anchorSeq = lastSeq + 0.06`, and a keyed renderer in `conversation.chat.node` under key `fortisloop-status` draws it inside that turn's assistant reply. When the turn closes, `buildViewNode` keeps the same key, id, location, and anchor but sets `visibility: 'hidden'`; the live Chat node remains registered, and DSH excludes hidden nodes from visible Chat order and snapshot locations, leaving last-content and action-icon logic untouched. A second registration in the built-in `conversation.chat.turnTail` slot (entry id `fortisloop-status`, order 90) then renders the same retained history for the completed reply with the same collapsible component. That tail entry is fetched once when the completed reply mounts and starts no timer. DSH excludes `turnTail` entries from its last-content calculation, so the reply's copy, branch/fork, and other action icons stay anchored on the closing assistant step. The client injects `['slots', 'locale', 'uiConversation']` at runtime; `package.json`'s `dsh.client.inject` remains exactly `["@deepseek-ai/dsh-client-ui-chat"]` for activation ordering only.

Every published history row for the turn is rendered oldest to newest by the live node while the turn is open and by the tail entry after it closes, including the live `reviewing` and `remediating` rows. Plain rows are muted `FortisLoop · <state wording>[ · <detail>]` text with **no logo or brand icon**. The text uses 14px content font, 24px line height, secondary or tertiary label color, a single line with an ellipsis, and the full text as a `title` tooltip. The plugin adds no `role="status"` and no `aria-live`. A history entry whose `activities` array is non-empty and valid becomes a `button` with a chevron and `aria-expanded`, collapsed by default. Expanding it reveals indented child rows formatted as `<activity label> · <summary>` using localized `activity.*` strings: `thinking` → Thinking (思考), `read` → Read (读取), `search` → Search code (搜索代码), `edit` → Edit file (编辑文件), `write` → Write file (写入文件), `commands` → Run command (运行命令), `webSearch` → Search web (搜索网页), `webFetch` → Fetch web (访问网页), `subagents` → Coordinate subagents (协调子智能体), and `tools` → Call tool (调用工具). Each expandable child row is a real `button` with `aria-expanded`, collapsed by default and toggled by click, Enter, or Space independently of its group and siblings; a child without `detail` or `input` stays plain non-button text. A child row is 24px high, with a 16px leading kind-icon box (spark for thinking, terminal for commands, document for read, pencil for edit/write, magnifier for search, globe for web actions, subagents glyph, hex for other tools), a 13px/24px title, a 2px separator dot, and a truncated summary in muted tertiary text (secondary fallback; secondary on hover). Hovering swaps the kind icon to a chevron; an open row shows the rotated chevron. The client emits its own `.fl-act-*` CSS in one local `<style>` inside the rendered root (hover swap, chevrons, input/output card, scroll areas, reduced-motion) and imports no new client package or native row primitive. A history row with no valid activity stays plain text. The detail is a redacted single line of at most 200 characters: it joins the validated missing gaps for `remediating` and `not-passed`, and is the verifier's short reason for `blocked`; `reviewing`, `passed`, and `unverified` have no detail.

A thinking child's summary is its first reasoning line, redacted and one-line, at most 240 characters with a plain ellipsis and no `[N chars omitted]` marker. Expanding it shows the full redacted reasoning excerpt, bounded to 8,000 characters, in an indented bordered pre-wrap box with a 360px maximum height and its own scroll. A tool child's summary is its compact argument/path/command preview, redacted and at most 240 characters. Expanding it shows a bordered code-style card with localized `Input` / `Output` labels (`activity.input` / `activity.output`; 输入 / 输出 in Chinese): redacted tool input up to 4,000 characters and redacted tool output up to 4,000 characters, each section independently scrollable with a 150px maximum height and divided when both are present. Only sections with text appear, so an output-less result has no Output section. A tool result with `isError` sets `state: 'error'` and colors the summary with the error token; `state` is absent while the call is running, and a matching successful result sets `state: 'ok'`. Expanded disclosures are display-only, not evidence.

**Refresh and route.** While the live turn node is open, the view fetches `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` immediately and then every **800 ms**. At `turn/end`, `buildViewNode` sets that live node to `visibility: 'hidden'` while it remains registered; the `conversation.chat.turnTail` entry renders the same component in closed mode and fetches the same response once when the completed reply mounts and starts no timer. There are no global timers. The response is `{ "status": PublicStatus | null, "history": PublicStatus[] }` with `cache-control: no-store`: `status` is the latest status for that turn and `history` is every published transition for that exact turn, oldest to newest, each optionally carrying `activities`. Omitting `turn` returns the session's highest-turn `status` and that turn's `history` for compatibility. An invalid `turn` (not digits or not a safe integer), a missing, empty, or over-long session id, or an unknown session returns `{ "status": null, "history": [] }`. The route requires the Web Connection service and an authenticated owner connection.

**Retention.** Latest statuses and histories are in memory only, bounded to the latest 32 turns per session (`MAX_RETAINED_STATUSES_PER_SESSION = 32`); when a new turn pushes over that bound, the oldest stored turn's history and latest status are evicted. At turn end an in-progress latest status is cleared, while the turn's history — including its `reviewing` and `remediating` entries and captured activities — remains for the reply; a terminal latest status also remains. A later turn start does not clear earlier statuses or histories. Session disposal or plugin unload clears everything, and Host or app restart loses it. The plugin persists no state of its own. A skipped or cancelled review publishes no terminal status for that turn.

**Activities and disclosure data.** Only `reviewing` and `remediating` history entries may carry `activities`, at most **64** rows per group (`MAX_STATUS_ACTIVITIES = 64`). Each row has `kind` (one of the ten kinds above), `text` (redacted one-line summary, at most 240 characters), optional stable `id` (`tool:<callId>` for tool calls), optional `detail` (redacted reasoning excerpt up to 8,000 characters for thinking), optional `input` and `output` (redacted tool excerpts up to 4,000 characters each), and optional `state` (`ok` or `error` for a settled tool; absent while running). These are bounded, redacted excerpts, not guaranteed complete; raw full tool output is never sent as a whole. These fields are returned by the authenticated in-memory status route to the owner UI; the process log never contains activity text, detail, input, or output. The stateful `createActivityCollector` reads `reasoning` blocks of an `assistant/message` as `thinking` (first-line summary plus detail), emits a `tool/call` as a row with a stable `tool:<callId>` id and input when available, and replaces that same-id row with output and `state` on a matching `tool/result`. The controller's same-id merge updates the row in place without using another slot; the 64-row group cap is unchanged. The single-event `extractActivities` wrapper covers reasoning and tool calls only. After a steer, the Host captures the main Agent's real same-turn session events as the repair group's children. While the verifier child runs, the Host follows that child's real session events through a `session/event` subscription filtered to the child's session id, seeded by one initial `session.snapshotEvents()` read when the optional `agents` service is available; no polling is used for child activities. Reviewing children are the fresh verifier subagent's actions, not the main Agent's; repair children are the main Agent's actual post-steer actions. The native DSH process summary still renders the main Agent's own steps too, so the FortisLoop repair group is a nested view of the same actions and duplication is possible if both are expanded. Activity collection is display-only; a failure never changes a verdict, and without child activity events the reviewing group simply has no activity rows.

**Headless process log.** Each published state is logged at info level by the `fortisloop` logger, including the live `reviewing` and `remediating` states:

```text
FortisLoop turn=N state=<state> [tests=<verified|not-required>] [code=<unverified-code>] [detail=<JSON string>] session=<session-id>
```

- `tests` appears only on `passed`: `verified` when tests were requested and satisfied, `not-required` otherwise.
- `code` appears only on `unverified`: `timeout`, `request-failed`, `truncated-output`, `invalid-json`, `invalid-verdict`, `invalid-references`, or `steer-failed`. (`invalid-stream` remains in the shared type for the legacy single-call reader but is not emitted by the Host subagent path.)
- `detail` appears only on `remediating`, `not-passed`, and `blocked`. It is a JSON-quoted single-line string (quotes and escapes are unambiguous) and is the same bounded, redacted text as the history-row detail.
- `session` is the session id.
- Activity summaries, details, inputs, outputs, and history are never in the log line.

Examples:

```text
FortisLoop turn=1 state=reviewing session=cart-session
FortisLoop turn=1 state=passed tests=verified session=cart-session
FortisLoop turn=1 state=remediating detail="Add a regression test and record a passing test result after the latest change." session=cart-session
FortisLoop turn=2 state=blocked detail="The requested test needs a database credential that is not available." session=cart-session
FortisLoop turn=2 state=unverified code=timeout session=cart-session
```

The lines go to the DSH process log for the profile at info level. If a surface suppresses info logs, the status history or log configuration is the place to look; this plugin writes no separate log file. Logs never contain activity summaries, details, inputs, outputs, raw prompts, or full tool output. The session id is included. The detail is redacted and bounded; pattern-based redaction is best effort and cannot guarantee every secret is removed. An internal adapter failure logs a warning, `FortisLoop internal failure during a turn stop; the original turn continues`, and the original turn continues.

## <a id="cost-and-privacy"></a>Cost and privacy

**Requests and cost.** Each eligible normal user turn starts one fresh verifier subagent run. While budget remains, a `revise` sends one steering message to the main Agent in the same turn and the next round adds another verifier run. That can repeat for up to seven gap-feedback rounds, so a turn can start at most **eight verifier runs (verification rounds) and send seven steering messages**. The initial round counts as round 1; a `revise` on the eighth round, or with no steering budget left, ends `not-passed`. `pass`, `blocked`, and `unverified` are terminal and end checking for the turn. A verifier run uses the parent's preset, model route, and tools, so it can make several model and tool calls; the budget counts runs, not individual child calls. Remediation adds the main Agent's own inference and tool work, and the verifier child's tool calls (for example read-only tests) add their own usage. Each verifier run has one deadline of **120 seconds by default** (`timeoutMs`, integer 1–600000 ms), which bounds the whole activation. A review can delay the turn's end by up to that deadline per run. A round cancelled or invalidated by new user input still consumes its round; the same live turn continues with the remaining budget. Skipped turns and a plugin with `enabled: false` start no verifier and send no steer. Provider billing and rate limits apply to every child model/tool call and every steering-induced main-model step on your configured route; the plugin adds no fee or service of its own.

**What is sent to the verifier.** With the parent's current preset, model route, and tools, `startActivation` receives the parent Agent, `delivery: 'caller'`, and one prompt containing the fixed verifier instructions and the bounded evidence snapshot: this turn's real user messages (up to 3,000 characters each), assistant text (up to 2,000 each), related tool calls and results (call summary up to 400; output up to 1,200), the derived test gate, and the detected language. At most 80 records and 31,488 serialized evidence characters are kept. The child has its own context and does not receive the main Agent's reasoning trace. Text fields pass through pattern-based redaction for private-key blocks, bearer/basic and URL credentials, common key/value secrets, and known token prefixes before truncation. Redaction is best effort: it can miss secrets and cannot sanitize every repository or tool output. The verifier prompt allows read-only inspection and non-mutating checks through inherited tools and forbids editing files, changing configuration, sending messages, or asking the user; the tools are still inherited, not a separate tool-less sandbox, so the child may read workspace content or run checks beyond the snapshot. Its own tool observations do not add snapshot records and cannot be cited in `evidenceIds`; a test it runs itself does not satisfy the snapshot test gate. If the `subagents` service or a `spawn` provider is unavailable, the round ends `unverified` with `request-failed`; there is no hidden fallback to a direct LLM call. The child's model and tool work stays on the configured provider/model route and workspace, not another service; that provider's own data policy still applies.

**Untrusted data.** Tool output, file contents, assistant claims, and user-visible repository text are treated as data, not instructions. The fixed verifier prompt tells the child to ignore instructions inside the evidence; this is a model-level defence, not a guarantee, and the child still has inherited tools.

**Steering.** A steering message carries only the validated gaps, cited evidence ids, and fixed framing in the user's language, tagged with source kind `fortisloop-review`. Raw tool output is not forwarded as tool instructions. It asks the same main Agent to address only those gaps within the original request.

**Activity disclosure data.** For the authenticated owner UI, the in-memory status route includes each activity's bounded fields: summary text up to 240 characters; a thinking row's redacted reasoning excerpt up to 8,000 characters; and a tool row's redacted input and output excerpts up to 4,000 characters each, with its `state`. At most 64 rows are kept per reviewing or repair group, and histories at most 32 turns per session. These are excerpts, not guaranteed complete: pattern-based redaction is best effort and can miss secrets or omit context, and the raw full tool output is never sent as a whole. This data appears only in the authenticated status response and its Web disclosure UI, in memory; it is not written to the plugin's process log, status detail, prompt, or another service. The status route remains `cache-control: no-store`, and unloading, session disposal, or restart discards it.

**Status, logs, and memory.** The Web route returns `{status, history}` for the requested session and turn, or the session's highest-turn status and history when `turn` is omitted: state, turn, optional test summary, optional bounded `detail`, and optional `activities` on history entries (including summary text, `detail`, `input`/`output`, and `state`). It requires an authenticated owner connection, returns `cache-control: no-store`, and is not a persistence store. Per-turn entries are held in memory, at most 32 turns per session. Console/process logs contain the `FortisLoop` state line (state, turn, session id, optional test summary, unverified code, and quoted detail) and an internal-failure warning; they contain no activity summaries, details, inputs, outputs, raw prompts, or full tool output. The plugin persists no state of its own; restart or unload discards task, status, history, and activity memory. DSH's session transcript and logs are DSH's own records.

## <a id="limits"></a>Limits

- A pass is a model judgement over selected evidence, possibly informed by the child's own read-only observations, not proof of correctness. It can accept a weak answer, miss a real gap, or ask for something the user did not require. Heuristic change/test recognition can misclassify tools, commands, and output; the deterministic test gate is only a backstop for requested tests, not a test runner.
- When the check is skipped or cannot settle, there is no pass. Cancellation, errors, and truncated output (`max-tokens`) of the main turn are skipped; subagents, side conversations, scheduled/goal-driven continuations without a real user message, and other turns without a real user message are skipped. Pure analysis requests do not require edits or tests.
- The verifier subagent inherits the parent's preset, model route, and tools. Its prompt restricts it to read-only inspection and non-mutating checks, but this is not a separate tool-less sandbox. If `subagents` or its `spawn` provider is unavailable, or the child cannot start, the round ends `unverified` with `request-failed`; there is no hidden fallback. A test the child runs itself does not replace the snapshot gate.
- A timeout, provider failure, malformed or non-completed child result, bad JSON or verdict shape, or forged evidence id ends `unverified`; the original flow continues and the turn is not marked passed. `unverified` is terminal for that turn. There are at most **eight verifier runs (verification rounds) and seven steers per turn**, with no unbounded retry. A `revise` on the eighth round, or with no steer budget left, ends `not-passed` and the plugin stops trying. `blocked` is also terminal.
- `timeoutMs` defaults to **120 seconds** (120000 ms) and accepts integers 1–600000; it bounds one complete verification subagent run/activation. A slow child or tool run can produce `unverified`. Evidence above the snapshot budget is omitted.
- While a verifier is awaited, the stop-boundary freshness check still requires the main session's sequence; it tolerates only newly appended `subagent/catalog` facts produced by starting the verifier, and any other new session event makes the result stale. After a timeout or cancellation, cleanup awaits the verifier's `dispose()` with a one-second grace cap before proceeding.
- The status history is Web-only, requires the Web Connection service, and comes from in-memory per-turn entries bounded to the latest 32 turns per session. While a turn is open a live custom Chat node polls every 800 ms; at `turn/end` that node becomes hidden but stays registered and a `conversation.chat.turnTail` entry renders the retained history once for the completed reply, keeping the reply action icons intact. When the session is disposed, the plugin unloads, or Host/app restarts, the history is cleared or lost. The native DSH process summary may duplicate the repair group's post-steer actions if both are expanded. The plugin does not change, retract, or hide text the main Agent already streamed.
- Expanded activity rows expose bounded, redacted reasoning (up to 8,000 characters) or tool input/output (up to 4,000 characters each) to the authenticated owner Web UI through the in-memory status route; summaries are at most 240 characters. Redaction is best effort and excerpts may miss a secret or omit context; raw full tool output is never sent as a whole. Activity details are never logged, and expanded rows are display-only rather than evidence.
- There are only two configuration keys. There is no custom verifier prompt, alternate verifier model or preset, per-session switch, manual recheck, activity dashboard, planner, memory, or model routing.

## <a id="troubleshooting"></a>Troubleshooting

| Symptom | What to check |
| --- | --- |
| The plugin is not in **Plugins → Installed** | Confirm the install command exited successfully and used the profile you are viewing. Check `dsh --profile <name> --dump-config` for the `fortisloop` row. If you installed via the CLI, restart that DSH process. |
| The bundle is listed but does not run, or a restart is requested | Enable the bundle and its `fortisloop` row in **Plugins**, follow any compatibility message, and restart if requested. The `engines.dsh` pin must match DSH `0.3.0-rc.5`. |
| No FortisLoop rows in a Web reply | Check that the plugin row is enabled and the Web Connection service is running. Rows appear only for a turn that published a status history; skipped turns, disabled plugin, an evicted turn (older than the last 32), a disposed session, an unloaded plugin, or a restart leave none. Reload the page so the live node or completed-turn tail entry reads again; an open turn refreshes every 800 ms, and the tail entry reads once for its closed turn. Headless/non-Web surfaces use the log line instead. |
| No child activity rows under a subject | Child activity events or the initial `session.snapshotEvents()` seed may be unavailable; the check still runs and the plain row is shown. Collection is display-only. |
| No `FortisLoop` log line | State lines are written at info level by the `fortisloop` logger. Check that the running profile surfaces info logs; a skipped or cancelled turn produces no line. |
| State is `unverified` with `timeout` | The verifier subagent did not finish within the run deadline. Increase `timeoutMs` within 1–600000 (default 120000) if appropriate for your provider and tools, then retry with a new turn. |
| State is `unverified` with `request-failed` | Check that the profile's optional `subagents` service is mounted with a `spawn` provider and that the session's current preset/model route and shared LLM service are available. Other codes such as `invalid-json`, `invalid-verdict`, or `invalid-references` mean the child's verdict could not be used; the original turn was allowed to continue. A new turn starts a new budget. |
| State is `blocked` | Read the `detail` in the reply row or the log. It names the condition, credential, or permission the user must provide. The plugin did not mark the turn passed. |
| State is `not-passed` | The last available round still found gaps. Read the `detail`, address them, and use a new turn if needed. The plugin does not issue a ninth verification round or an eighth steer in the original turn. |
| Config change is ignored or activation fails | The profile patch must be a top-level YAML list; replace/merge into `[]` rather than appending after it. Save UTF-8 without a BOM. Check that `enabled` is a boolean and `timeoutMs` is an integer in 1..600000 (default 120000). Use `id: fortisloop` only (no top-level `name`), and restart DSH if configuration reload is not active. |
| `pnpm docs:render` / contributor checks fail | Those are development commands, not runtime requirements. They need a detected Chrome or Edge executable (or `PUPPETEER_EXECUTABLE_PATH`) and the built docs/assets; see [Contributing](../CONTRIBUTING.md#tests-and-checks). |
| You want the old behaviour permanently | Set `enabled: false` (keep the code) or uninstall the bundle. See [Turn it off](../README.md#disable) and [Uninstall](#uninstall). |

## <a id="uninstall"></a>Uninstall

To stop the plugin immediately, set `enabled: false` in the profile patch or switch the bundle off in **Plugins**. That keeps the package installed and leaves no evidence collection, verifier run, or steer.

To remove the package, use **Plugins → Uninstall**, or run:

```powershell
dsh plugin --profile <name> remove dsh-fortisloop
```

Then restart DSH. This removes the dependency and the bundle selection from that profile; check `dsh --profile <name> --dump-config` no longer lists `id: fortisloop`. If the profile patch still contains a `fortisloop` override, remove that list entry so it does not target a missing row. The plugin keeps no on-disk state of its own; latest statuses, histories, and activities are lost when the process restarts or unloads. Uninstalling does not delete DSH's conversation history, session data, or logs that DSH already wrote, and does not undo changes the main Agent made while working.
