# Changelog

All notable changes to DSH-FortisLoop are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and release versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Release notes for a version are extracted
from the matching `## [<version>]` sections of this file and `CHANGELOG.zh-CN.md`.

## [Unreleased]

No unreleased changes.

## [0.1.0]

### Added

- Independent completion checks at turn-stopping for normal, user-initiated main-Agent turns are delegated to a fresh, independent in-process subagent through the optional `subagents` service and its `spawn` provider. The subagent has its own context, is parented to the main Agent, delivers its result through the caller, and runs with a read-only verifier-agent prompt and inherited tools, using a bounded, redacted evidence snapshot. The former single tool-less LLM request (temperature 0, maxTokens 1024) is no longer the Host verifier. There is no fallback: if the subagent service or provider is missing, verification ends as `unverified` with code `request-failed` while the original turn continues.
- Strict four-field verdicts (`verdict`, `reason`, `evidenceIds`, `missing`) with citations checked against evidence ids that really exist in the turn.
- A deterministic test-evidence gate: when tests were requested, a pass requires a passing test record after the latest recognised change. Stale, failed, or contradictory test evidence cannot support a pass.
- Repeated remediation while the verdict is `revise`: the main Agent receives a source-tagged steering message containing only the validated gaps, then the task is re-reviewed. Each task allows at most eight verification rounds (the initial review counts) and at most seven gap steers; an eighth `revise` ends the task as not passed, while `blocked` and `unverified` remain terminal outcomes.
- Distinct pass, remediating, not-passed, blocked, and unverified outcomes. Timeouts, invalid responses, and request failures release the original turn without marking it passed.
- Turn-stopping integration that skips subagents, truncated turns, cancellations, and duplicate stop events; stale results are discarded after new user input, turn end, session disposal, or plugin unload.
- The Web client registers both `conversation.chat.node` (key `fortisloop-status`) and `conversation.chat.turnTail` (id `fortisloop-status`, order 90), and shows no brand icon before `FortisLoop`. While a turn is open, the custom Chat node renders live status history and polls status every 800 ms without live-region semantics. At turn/end that node is hidden, and the same full in-memory history is rendered through the built-in `conversation.chat.turnTail` list entry, read once, using the same collapsible groups. Reviewing and remediating rows with activities are collapsible buttons with a chevron, `aria-expanded`, and a default-collapsed state, like DSH process summaries; nested child rows show those real actions, such as `思考` (thinking), `读取` (reading), and `运行命令` (running commands). The remediating label remains `Remediating · gaps sent to the agent` (Chinese: `正在修复 · 已请求补充证据`). Because `turnTail` entries are excluded from `lastContent`, the native reply branch, fork, and action bar remain available. The native DSH process summary still also shows the main Agent's repair actions, and a default-visible headless log line reports concise outcomes.
- FortisLoop's atomic child rows are individually expandable like native DSH disclosures. Each starts collapsed, toggles independently, and is a keyboard-accessible button with `aria-expanded`. A thinking child expands to its bounded, redacted reasoning text (at most 8,000 characters), with a collapsed first-line preview of at most 240 characters; a tool child expands to an input/output card with `输入` (Input) and `输出` (Output) sections, each redacted, at most 4,000 characters, and scrollable, with an error state shown in color. No child disclosure is rendered when there is no detail, input, or output to show.
- The Host keeps status history in memory, bounded to the latest 32 turns per session; it is cleared on session disposal or plugin unload and is lost on restart. The authenticated `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` route returns `{status, history}` for that turn (omitting `turn` selects the highest turn) and carries these bounded activity details, while logs never carry activity details. Every published `reviewing`, `remediating`, and final transition stays in history. History entries carry optional `activities` for `reviewing` (the real actions of the fresh verifier child) and `remediating` (the main Agent's real post-steer actions), capped at 64 rows per group. Activities carry stable `id` values plus optional `detail`, `input`, `output`, and `state` fields. The Host collector correlates `tool/call` to `tool/result` by call id and updates the same-id activity with output and settlement state; the controller merges same-id updates in place.
- Configuration for `enabled` (default `true`) and `timeoutMs` (default `120000`, range `1`–`600000`); `timeoutMs` bounds one verification subagent run.
- Discovery metadata, a package icon, and an original bilingual logo.
- English and Simplified Chinese README, usage, architecture, and contributing documentation, including two flow diagrams.
- CI checks and tag-driven GitHub Release automation: strict SemVer tag validation, synchronized bilingual release notes extracted from this changelog, SHA-256 checksummed release assets, and rerun-safe publishing.
