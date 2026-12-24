# Changelog

All notable changes to DSH-FortisLoop are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and release versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Release notes for a version are extracted
from the matching `## [<version>]` sections of this file and `CHANGELOG.zh-CN.md`.

## [Unreleased]

No unreleased changes.

## [0.1.0]

### Added

- Independent completion checks at turn-stopping for normal, user-initiated main-Agent turns: one tool-less LLM request on the current route, with independent instructions and a bounded, redacted evidence snapshot.
- Strict four-field verdicts (`verdict`, `reason`, `evidenceIds`, `missing`) with citations checked against evidence ids that really exist in the turn.
- A deterministic test-evidence gate: when tests were requested, a pass requires a passing test record after the latest recognised change. Stale, failed, or contradictory test evidence cannot support a pass.
- Repeated remediation while the verdict is `revise`: the main Agent receives a source-tagged steering message containing only the validated gaps, then the task is re-reviewed. Each task allows at most eight verification rounds (the initial review counts) and at most seven gap steers; an eighth `revise` ends the task as not passed, while `blocked` and `unverified` remain terminal outcomes.
- Distinct pass, remediating, not-passed, blocked, and unverified outcomes. Timeouts, invalid responses, and request failures release the original turn without marking it passed.
- Turn-stopping integration that skips subagents, truncated turns, cancellations, and duplicate stop events; stale results are discarded after new user input, turn end, session disposal, or plugin unload.
- A Web status strip and a default-visible headless log line for concise review outcomes.
- Configuration for `enabled` (default `true`) and `timeoutMs` (default `15000`, range `1`–`600000`).
- Discovery metadata, a package icon, and an original bilingual logo.
- English and Simplified Chinese README, usage, architecture, and contributing documentation, including two flow diagrams.
- CI checks and tag-driven GitHub Release automation: strict SemVer tag validation, synchronized bilingual release notes extracted from this changelog, SHA-256 checksummed release assets, and rerun-safe publishing.
