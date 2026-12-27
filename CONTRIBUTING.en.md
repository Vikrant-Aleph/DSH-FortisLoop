# Contributing to DSH-FortisLoop

English | [Chinese](CONTRIBUTING.md)

## Quick start

From the [DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop) repository root, use Node.js `24.22.3` and pnpm `11.28.5`. The full check also needs `npm`, `tar`, Chrome or Edge, and network access on the first Mermaid render (`pnpm docs:render` fetches the pinned Mermaid CLI on demand).

```powershell
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` includes the build. During development, [pick tests for your change](#tests-and-checks). In your PR, describe the problem, how to reproduce it, and the expected and actual results. Include the commands you ran, the environment, results, and anything you could not verify. For a bug fix, add a regression test that reproduces the original problem. Keep secrets and private conversations out of fixtures and logs.

### Dependencies and disk footprint

The release tarball ships built `dist/`, the client, docs, and the single runtime dependency `@deepseek-ai/schemastery`; it does not contain `node_modules`. Default development dependencies no longer include the Mermaid CLI/render stack used only by `docs:render` (ELK, ZenUML, Canvas, and related packages once took roughly 386 MB). A fresh `pnpm install --frozen-lockfile` therefore reduces `node_modules` from about 583.7 MB / 34,219 files to about 197.7 MB / 4,260 files. `docs:render` still works directly: it uses a local CLI when present, otherwise fetches `@mermaid-js/mermaid-cli@11.17.1` through `pnpm dlx` into pnpm's cache outside the project; you can explicitly `pnpm add -D @mermaid-js/mermaid-cli@11.17.1` for offline rendering, at the cost of restoring that development footprint. To run from an existing build or reclaim disk temporarily, `pnpm install --prod --frozen-lockfile` installs production dependencies only; run `pnpm install --frozen-lockfile` again before development or verification.

## Development setup

The `engines` field in `package.json` declares Node.js `^24.22.3 || >=26.13.1` and DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`. The minimum DSH version is `0.3.0-alpha.1`. `packageManager` pins pnpm for development and installation, not for the plugin runtime. DSH development dependencies use `0.3.0-rc.5`. A local build can share a version number with a published package but support different hosts. See the [release process](#release).

Keep DSH calls in the Host adapter and decision logic in `src/core/`. The plugin checks completion when an eligible main Agent turn is about to stop. Do not edit the installed DSH, add another `AgentFactory`, or change the main Agent's model routing, tool permissions, approvals, sandbox, or `/goal` behavior.

Biome uses two spaces, single quotes, semicolons as needed, and a 110-column line width. Format only files you changed, for example `pnpm exec biome format --write src/core/feedback.ts`. Biome excludes Markdown. Save it as UTF-8 with LF and no BOM.

### Repository map

| Change | Start here |
| --- | --- |
| DSH integration | `src/index.ts` declares `inject = []`, starts the independent verifier subagent through the `subagents` service and its `spawn` provider, and listens on `agent/turn-stopping`, reads session events, tool results and changed files in the workspace, and handles user replies, the status route, and logs. |
| Evidence and verification | `verifyWithHost` in `src/index.ts` starts the independent subagent; `src/core/evidence.ts` identifies the task, `prompt.ts` builds the input, and `verdict.ts` validates the verdict and checks test evidence. `review.ts` is a legacy direct-stream path used only by unit tests and the offline protocol probe. |
| Rechecks and feedback | `src/core/controller.ts` handles budgets, clarification, cancellation, and status history. `feedback.ts` renders messages and public details. `metrics.ts` aggregates usage. |
| Web UI, configuration, and plugin details | `client/client.js` renders status. `cordis.patch.yml` inserts the `fortisloop` row. `src/core/config.ts` parses configuration. `meta.detail` in `locale/{zh,en}.json` points to the localized detail page. |
| Checks and releases | `tests/` holds suites and fixtures. `scripts/` handles docs, rendering, packaging, and releases. `eval/` contains the offline evaluation. `.github/workflows/` defines the automated steps. |

### Common change recipes

- **Change the verdict protocol or decision rules**: update `src/core/types.ts`, `prompt.ts`, the test gate in `evidence.ts`, `verdict.ts`, `feedback.ts`, and `controller.ts` together with `tests/unit/{prompt,verdict,review,feedback,controller}.test.ts`, `tests/integration/decision.test.ts`, the client mapping, the `docs/architecture` and `docs/usage` tables. Regenerate the offline results and release notes last.
- **Add a verifier activity kind**: extend `StatusActivityKind` in `src/core/types.ts`, parsing and bounds in `src/core/activity.ts`, the native `ACTIVITY_ICONS` mapping in `client/client.js`, and `tests/unit/{activity,client}.test.ts`; sync the activity limits in Architecture and the expandable-row descriptions in README/Usage.
- **Add a setting**: update the Host `Config` schema in `src/index.ts`, `src/core/config.ts`, the default in `cordis.patch.yml`, `tests/unit/config.test.ts`, docs, and configuration examples. Do not turn optional services into required `inject` entries; the plugin currently has no required dependency.
- **Change the verifier prompt or cache layout**: keep `VERIFIER_SYSTEM_PROMPT` stable without request metadata, and keep the deterministic field order in `buildVerifierUserMessage` (requirements → clarifications → tool evidence → artifacts → deliverable) because that is the cache order. Add stable-prefix assertions in `tests/unit/prompt.test.ts` and recheck the README cache paragraph.
- **Change Host integration or subagent behavior**: start from the real DSH Agent Loop and `spawn` child probe in `tests/host/fortisloop-host.test.ts`, then add unit coverage for budgets, invalidation, and cancellation. For passive verification in multi-Agent collaboration, also inspect `tests/host/fortisloop-subagent-gate.test.ts` and `tests/unit/passive-gate.test.ts`, which cover deferral, recovery, invalidation, and self-exclusion at root-Agent stop boundaries. Do not restore the old shared-LLM direct request as the Host path; it is kept only for the legacy protocol parser and offline evaluation.

## <a id="tests-and-checks"></a>Tests and checks

To reproduce a missing test followed by a successful recheck, run `pnpm test:host`. The current host suite has 14 tests across 2 files. The first test in `tests/host/fortisloop-host.test.ts` asserts `reviewing → unverified → reviewing → passed`, two independent verification requests, and one feedback message in the same turn, and an additional real-subagent tool probe proves inherited tools and run permissions; the 6 tests in `tests/host/fortisloop-subagent-gate.test.ts` cover passive verification in multi-Agent collaboration: waiting for a background subagent and its settlement, one overall review for several subagents, evidence changes invalidating an in-flight verdict, an idle resident child not counting as work, a subagent's own stop not triggering verification, and a stable stop after sequential settlements. A live model may run the tests on its own, so a manual prompt cannot guarantee this path.

| Change | Command and scope |
| --- | --- |
| One test file | `pnpm exec vitest run tests/unit/feedback.test.ts` runs one file. Substitute your target. Both `pnpm test` and `pnpm test:unit` run unit, integration, release, and docs tests, excluding the host suite. |
| Core logic or release library | `pnpm test:coverage` runs unit, integration, and release tests with V8 coverage checks. |
| Host or package entry | `pnpm test:host` builds first, then runs 14 tests through the real DSH Agent Loop with `vitest.host.config.ts` (2 files). |
| Docs or brand assets | `pnpm test:docs` checks structure, links, bilingual contracts, and assets. `pnpm docs:render` renders the diagrams in a headless browser and validates the PNGs. |
| Offline protocol comparison | `pnpm eval:offline` builds and prints Markdown and JSON. `pnpm eval:offline:check` uses an existing build, runs assertions, and omits the JSON output. |
| Release scripts or package contents | `pnpm test:release` checks extraction, workflows, packaging, and release conflicts. Also run `pnpm build` followed by `pnpm pack:check` to inspect the actual tarball. |

Run `pnpm verify` before handoff. It runs these commands in order and stops on the first failure:

```text
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build
  && pnpm test:coverage && pnpm test:docs && pnpm test:host
  && pnpm docs:render && pnpm pack:check && pnpm release:verify
  && pnpm eval:offline:check
```

`vitest.config.ts` requires 90% line and 90% branch coverage across `src/core/**/*.ts` (excluding `types.ts`) and `scripts/release-lib.mjs` together, not per file. A historical `coverage/coverage-summary.json` snapshot recorded 99.29% lines (1,695/1,707) and 93.61% branches (1,510/1,613). These figures cover neither the whole repository nor your current change. Rerun the check before reporting results and add meaningful assertions for new branches.

The [offline evaluation](eval/offline/README.en.md) compares a frozen policy fixture with the current core on 11 synthetic tasks. Check that the terminal actually shows the evaluation table. A successful exit without a report does not confirm that the probe ran. Run `pnpm eval:offline:report` only to refresh the [results](eval/offline/RESULTS.en.md). It rebuilds and overwrites `results.json`, `RESULTS.md`, and `RESULTS.en.md` in `eval/offline/`. Probe counts, matching prefixes, and local timings do not measure live model accuracy, cache hits, provider charges, or latency.

## Test layers

- `tests/unit/`: Use controlled clocks and fake streams for parsing, limits, redaction, feedback deduplication, concurrency, cancellation, disposal, status history, and client compatibility. The default is `enabled: true`. Verification ignores legacy `timeoutMs` and has no plugin-imposed timeout or deadline.
- `tests/integration/`: Exercise the controller with the real parser and test evidence rules. When tests are required, missing valid pass evidence after the latest change converts a model `PASS` to `UNVERIFIED`. An explicit failure in the latest test converts it to `INCOMPLETE`. Cover gaps after budget exhaustion, clarification waits, answers in a new turn, and skips when the host is waiting.
- `tests/host/`: `npm pack` creates a temporary tarball. The suite unpacks it with `tar` and imports `dist/index.js`. The official `@deepseek-ai/dsh-agent-loop-testkit` mounts the production loop. A scripted fake `LlmAdapter` and local tools replace online inference. The 8 tests in `tests/host/fortisloop-host.test.ts` cover the recheck, a first-try pass, explicit disable, an explanation as the deliverable, continuation after clarification, blocking `ask_user_question` results and reply-only `user-question-reply` turns, a new task clearing old questions, a real subagent tool probe, and the main-Agent-only action-review prompt. The 6 tests in `tests/host/fortisloop-subagent-gate.test.ts` use the real DSH Agent Loop and `subagents` lifecycle to cover the passive gate in multi-Agent collaboration: a related child running, settlement notices driving the root Agent, multiple or sequential settlements, an in-flight review invalidated by changing evidence, an idle resident waiting on input, and only root-Agent stops triggering overall verification. Check the per-turn status route, usage, and connection cleanup.
- `tests/release/`: Use fake `git` and `gh` runners to test tags, notes, checksums, reruns, and conflicts without touching a remote.
- `tests/docs/`: Check the documentation contract against the implementation. Structural checks cannot establish that diagrams render.

The default tests need no model credentials or online inference. Report the DSH version alongside the 14 host tests. The current workspace host suite's latest local record is 14/14 across 2 files on DSH `0.3.0-rc.5`; the [changelog](CHANGELOG.en.md) records 7/7 and 8/8 as historical results for beta.2 and beta.3 respectively. Earlier installation or runtime checks on `0.3.0-alpha.1`, `0.3.0-rc.1`, and `0.4.0-alpha.1` do not establish that the full suite passed on each version.

When changing verification, check these boundaries against the [architecture](docs/architecture.en.md):

1. Each review starts a fresh independent subagent through the optional `subagents` service and its `spawn` provider: `startActivation` passes the main Agent as `parent`, `delivery: 'caller'`, label `FortisLoop independent verification`, and the cancellation signal. The child has its own context and inherits the main Agent's tools and run permissions, preset, and model route. The plugin passes one initial task message, `buildVerifierPrompt(snapshot)`, with the fixed `VERIFIER_SYSTEM_PROMPT` instructions first and the `buildVerifierUserMessage` material fence after, without replaying the main Agent's history; DSH supplies the child system prompt, tool definitions, and run context separately. The prompt limits tools to read/search inspection and non-mutating checks, not a plugin-enforced sandbox. Input order is `requirements` (optional `context`), optional `priorClarifications`, `objectiveEvidence`, optional `artifacts`, then optional `deliverable`. Test read-only access to changed files, redaction, truncation, and task isolation.
2. The five output fields are `verdict`, `summary`, `evidence`, `issues`, and `clarifications`. Each turn allows up to 8 reviews and 7 feedback messages for automatic repair. Only `INCOMPLETE` and `UNVERIFIED` can trigger a repair and recheck within budget. `NEEDS_CLARIFICATION` counts as a review but does not use the repair budget. Ask the main Agent to raise the questions once and wait, with no automatic recheck. A new turn after the user's answer resets the budget. `PASS`, `BLOCKED`, errors, and cancellation do not trigger repair.
3. `agent.steer()` returns a plugin-rendered message to the same main Agent with `role: user` and source `fortisloop-review`. Never count it as a user requirement. Keep `Status:`, `Attempt: n/8`, numbered items, and a hint inside `<fortisloop-verification>`. Collapse newlines and control characters in dynamic text, replace `<` and `>` with `‹` and `›`, and enforce the 12,000-character message limit.
4. `error` (Independent verification did not complete) is not a pass. Host runtime codes are `request-failed`, `truncated-output`, `invalid-json`, `invalid-verdict`, and `steer-failed`; `invalid-stream` belongs only to the legacy direct-stream `runVerification` path. Status logs carry the turn, state, optional code, and session ID. Never log model text, evidence, questions, or secrets. Distinguish per-attempt `FortisLoop review metrics` from `FortisLoop review cache summary` and `FortisLoop main flow usage` at the end of turns with review attempts. Main-flow usage comes from optional `tokenUsage` deltas. Its request count, latency, and unavailable counters are `unknown`.
5. Retain at most 32 turns of status per session. `conversation.chat.node` keeps `fortisloop-status-1` through `fortisloop-status-8` (`MAX_REVIEW_SLOTS = 8`) for compatibility. Normally only up to the first 8 slots are used. Check placement against `step/end`, `boundaries`, `anchorSeq = step/end.seq + 0.06`, and `groupTree: 'turn'`. On close, the last slot gets `visibility: 'hidden'` and `conversation.chat.turnTail` uses `tailView` to show the result. Preserve `data-fortisloop-status`, `data-fortisloop-row`, `data-fortisloop-slot`, and 800 ms polling during open turns. The Host reports the verifier subagent's real reasoning (`thinking`) and tool activities (for example `read`, `commands`, with redacted input/output) as expandable activities on `reviewing` history entries; child details are redacted, bounded, and never logged, and main-Agent repair steps are not collected.
6. In multi-Agent collaboration, the passive gate hangs only on the root Agent's `agent/turn-stopping` and defers using optional `subagents.rootOf`, `listDescendants`, `agents.get` status, and active run tracking from `subagent/start`/`subagent/end`. While the root inbox holds unprocessed `subagent-settled`/`agent-message` messages, related subagents or descendants are still working, or startup or settlement is unfinished, no verifier model call is made and no allowance is consumed. After verification returns, an async `isCurrent()` queries again; new events or results that change the evidence during the wait use `invalidateInFlight` to abort early and discard the stale result; an attempt already started is not refunded. The verifier's reserved `childId` and its descendants do not participate in the gate, and only its `subagent/catalog` event is tolerated. A settlement-continuation turn may build an evidence snapshot anchored to the most recent real user-task requirements, and settlement notices are not requirements. The 8 reviews and 7 feedbacks per turn, `enabled`, permissions, and the action-review prompt are unchanged; the gate adds no model call or timed polling, and missing or failing DSH APIs fall back to the existing stop-time verification behavior.

## Documentation sync

Use `.md` for the Chinese default and `.en.md` for English. Update both languages together. Match heading levels and order, examples, defaults, limitations, and versions. Keep the language switch at the top, link to the same language in the body, and preserve referenced anchors. English docs must contain no Han characters (U+3400 to U+9FFF).

- [README](README.en.md): Keep the local logo, H1, tagline, language switch, and three static badges for MIT, DSH, and Node. Start with Overview, Installation, and How the loop changes. Keep exactly two localized Mermaid diagrams comparing the default and installed loops, with feedback returning to the same main Agent. See `scripts/validate-docs.mjs` and `tests/docs/contract.test.ts` for fixed wording, shapes, and colors.
- Put installation, configuration, status, and troubleshooting in [Usage](docs/usage.en.md). Keep the protocol, templates, data boundaries, and slot details in [Architecture](docs/architecture.en.md). The [plugin detail page](docs/DETAIL.en.md) is text only, 200 to 10,000 characters and at most 1 MiB. Coordinate user-visible changes with the release owner and record them in both changelogs. Skip changelog entries for editorial changes alone.
- `assets/fortisloop.svg` and `icon.svg` must be byte-identical. Keep the 560×560 canvas, `viewBox="25 31 560 560"`, and accessible title. Do not add visible text, scripts, styles, or external resources. For new packaged docs or assets, check `files` in `package.json`, `scripts/verify-pack.mjs`, and the associated tests.

Run `pnpm test:docs`, then `pnpm docs:render`. If browser detection fails, point `PUPPETEER_EXECUTABLE_PATH` at the Chrome or Edge executable. After diagram changes, use `pnpm docs:render --out-dir docs/previews` to keep four PNGs. Check readability at different sizes on light and dark backgrounds. Commit only the Mermaid source in the READMEs, not the previews.

## <a id="release"></a>Release process

Neither ordinary commits nor version bumps publish a release. `.github/workflows/ci.yml` checks PRs and pushes to `main`, excludes `v*` tags, and uploads a `release-preview` artifact for review. Only a `v*` tag push triggers `.github/workflows/release.yml`. It publishes to GitHub, not npm.

Both workflows use `ubuntu-latest`, the toolchain above, and a frozen lockfile. They run formatting, lint, type checks, build, coverage, docs tests, host tests, pack checks, and rendering in that order. They call individual scripts and omit the final `pnpm eval:offline:check` step of local `pnpm verify`.

### Release runbook (example: v0.1.0-beta.6)

[DSH-FortisLoop v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6) is the GitHub prerelease dated 2026-12-27 and requires DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`; verification runs through an independent `spawn` subagent inheriting tools and run permissions, with up to 8 reviews and 7 feedback messages per turn; this release adds the main-Agent action-review prompt and passive verification gating in multi-Agent collaboration. Its assets are `dsh-fortisloop-0.1.0-beta.6.tgz` and `dsh-fortisloop-0.1.0-beta.6.tgz.sha256`. The previous [v0.1.0-beta.5](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.5) (2026-12-27) uses the same independent subagent mechanism and corrected the version attribution for beta.4; the earlier [v0.1.0-beta.4](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.4) (2026-12-27) includes the troubleshooting fix, on-demand Mermaid CLI, and `node_modules` optimization; [v0.1.0-beta.3](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3) (2026-12-27) uses the same subagent mechanism but still has the old troubleshooting docs and full Mermaid CLI dev dependencies; [v0.1.0-beta.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2) (2026-12-27) used a shared-`llm` direct request and old budget; [v0.1.0-beta.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) (2026-12-26) supports only DSH `0.3.0-rc.5`. A release-page checksum applies only to its original asset. **Never reuse or move a published tag.**

1. Choose a new full SemVer `X.Y.Z`, optionally with a prerelease suffix but no build metadata. Set the version in `package.json` and prefix it with `v` for the tag. Update current-version references in both languages, validators, host tarball assertions, and release fixtures. Preserve historical records. If dependency metadata changes, refresh the lockfile with `pnpm install --lockfile-only`.
2. Move the entries being shipped from `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` in `CHANGELOG.md` and `CHANGELOG.en.md`. Keep the unreleased heading undated. The parser also accepts `## [X.Y.Z]`, so manually check the actual release date and content in both languages. Both files must have the same set of labels, no duplicates, and a nonempty body for every version.
3. Run both quick-start commands, then `pnpm release:preview --out-dir .tmp/release-preview`. Inspect `release-plan.json` and `release-notes.md`. The script takes only the exact version's body up to the next H2 outside a code fence or the end of the file. It strips outer blank lines and trailing reference definitions. Notes start with `## English`, followed by the Simplified Chinese section. They exclude the version heading, its date, and unreleased entries.
4. Once authorized, inspect `git status` and `git diff` and tag the verified release commit. Substitute the new tag for `<tag>`: run `git tag <tag>`, then `pnpm release:verify <tag> --require-tag`. Confirm that the local tag points at `HEAD` and the commit has reached the remote main branch through the project's normal process. Only then push that tag separately with `git push origin <tag>`.
5. Follow the Release job. After checking the tagged commit, it packs into `dist/release`, generates notes, the plan, and the SHA-256 file, then fetches and checks tags again. Only the `publish` job has `contents: write`. It uses `github.token` to invoke `gh release create` with `--verify-tag`, adding `--prerelease` automatically for prerelease versions.
6. Use `gh release view <tag>` to confirm a non-draft release, the title `DSH-FortisLoop <tag>`, the prerelease flag, bilingual notes, and two attachments. Download the `.tgz` and `.tgz.sha256` and compare the tarball's SHA-256 with the value in the checksum file.

### Release command reference

| Command | Behavior |
| --- | --- |
| `pnpm release:verify [tag]` | Check the package name, version, and both changelogs offline. The default tag is `v` plus the package version. No `dist/` required. Only `--require-tag` calls Git to check the tag against `HEAD`, including annotated tags. |
| `pnpm release:preview [tag] [--out-dir <dir>]` | Print the plan and notes offline. Write files only when a directory is provided. Never calls `gh`. |
| `pnpm pack:plugin` / `pnpm pack:check` | The first builds and packs. The second packs an existing build in an OS temp directory and checks files, exports, metadata, relative imports, and SVGs. `node scripts/verify-pack.mjs --tarball <path>` checks an existing `dsh-fortisloop-<version>.tgz`. |
| `node scripts/release.mjs checksum --tag <tag> --release-dir <dir>` | Write `.sha256` next to the tarball: 64 lowercase hex digits, two spaces, filename, and newline. |
| `pnpm release:publish --tag <tag> --notes-file <path> --release-dir <dir>` | CI only. Check the tag, notes, filenames, and checksum before calling `gh`. `--asset` and `--checksum` accept explicit paths. Do not set `CI=true` to bypass the guard locally. |

Reserve local `dist/` for `tsc` output. The package `files` list selects `dist/index.js` and `dist/core/**`, not the whole directory. After moving or removing source files, check `dist/core/` for stale modules. The pack check inspects the archive and does not clean the build directory.

### Failure recovery

- Local validation failed: correct the tag, version, changelogs, or build inputs. Regenerate the preview and checksum instead of editing generated files. If the tag does not point at `HEAD`, check the commit first. Coordinate with maintainers before correcting any unpublished tag.
- The workflow or upload stopped: inspect the remote with `gh release view <tag>` first. A rerun skips a complete release successfully only if the title, prerelease flag, notes, two assets, and downloaded checksums match.
- The existing release is a draft, incomplete, or conflicting: the script will not overwrite, edit, or delete it. Preserve the evidence and involve the maintainers. Rerun the same tag only after authorized cleanup of an incomplete release. Use a new version for corrections to a published release.
