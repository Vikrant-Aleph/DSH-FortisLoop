# Contributing to DSH-FortisLoop

English | [Chinese](CONTRIBUTING.md)

## Quick start

From the [DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop) repository root, use Node.js `24.22.3` and pnpm `11.28.5`. The full check also needs `npm`, `tar`, and Chrome or Edge.

```powershell
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` includes the build. During development, [pick tests for your change](#tests-and-checks). In your PR, describe the problem, how to reproduce it, and the expected and actual results. Include the commands you ran, the environment, results, and anything you could not verify. For a bug fix, add a regression test that reproduces the original problem. Keep secrets and private conversations out of fixtures and logs.

## Development setup

The `engines` field in `package.json` declares Node.js `^24.22.3 || >=26.13.1` and DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`. The minimum DSH version is `0.3.0-alpha.1`. `packageManager` pins pnpm for development and installation, not for the plugin runtime. DSH development dependencies use `0.3.0-rc.5`. A local build can share a version number with a published package but support different hosts. See the [release process](#release).

Keep DSH calls in the Host adapter and decision logic in `src/core/`. The plugin checks completion when an eligible main Agent turn is about to stop. Do not edit the installed DSH, add another `AgentFactory`, or change the main Agent's model routing, tool permissions, approvals, sandbox, or `/goal` behavior.

Biome uses two spaces, single quotes, semicolons as needed, and a 110-column line width. Format only files you changed, for example `pnpm exec biome format --write src/core/feedback.ts`. Biome excludes Markdown. Save it as UTF-8 with LF and no BOM.

### Repository map

| Change | Start here |
| --- | --- |
| DSH integration | `src/index.ts` declares `inject = ['llm']`, listens on `agent/turn-stopping`, reads session events, tool results and changed files in the workspace, and handles user replies, the status route, and logs. |
| Evidence and verification | `src/core/evidence.ts` identifies the task, `prompt.ts` builds the input, `review.ts` consumes the model stream, and `verdict.ts` validates the verdict and checks test evidence. |
| Rechecks and feedback | `src/core/controller.ts` handles budgets, clarification, cancellation, and status history. `feedback.ts` renders messages and public details. `metrics.ts` aggregates usage. |
| Web UI, configuration, and plugin details | `client/client.js` renders status. `cordis.patch.yml` inserts the `fortisloop` row. `src/core/config.ts` parses configuration. `meta.detail` in `locale/{zh,en}.json` points to the localized detail page. |
| Checks and releases | `tests/` holds suites and fixtures. `scripts/` handles docs, rendering, packaging, and releases. `eval/` contains the offline evaluation. `.github/workflows/` defines the automated steps. |

## <a id="tests-and-checks"></a>Tests and checks

To reproduce a missing test followed by a successful recheck, run `pnpm test:host`. The current host suite has 7 tests. The first asserts `reviewing → unverified → reviewing → passed`, two independent verification requests, and one feedback message in the same turn. A live model may run the tests on its own, so a manual prompt cannot guarantee this path.

| Change | Command and scope |
| --- | --- |
| One test file | `pnpm exec vitest run tests/unit/feedback.test.ts` runs one file. Substitute your target. Both `pnpm test` and `pnpm test:unit` run unit, integration, release, and docs tests, excluding the host suite. |
| Core logic or release library | `pnpm test:coverage` runs unit, integration, and release tests with V8 coverage checks. |
| Host or package entry | `pnpm test:host` builds first, then runs 7 tests through the real DSH Agent Loop with `vitest.host.config.ts`. |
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

`vitest.config.ts` requires 90% line and 90% branch coverage across `src/core/**/*.ts` (excluding `types.ts`) and `scripts/release-lib.mjs` together, not per file. A historical `coverage/coverage-summary.json` snapshot recorded 99.20% lines (1,629/1,642) and 93.72% branches (1,433/1,529). These figures cover neither the whole repository nor your current change. Rerun the check before reporting results and add meaningful assertions for new branches.

The [offline evaluation](eval/offline/README.en.md) compares a frozen policy fixture with the current core on 11 synthetic tasks. Check that the terminal actually shows the evaluation table. A successful exit without a report does not confirm that the probe ran. Run `pnpm eval:offline:report` only to refresh the [results](eval/offline/RESULTS.en.md). It rebuilds and overwrites `results.json`, `RESULTS.md`, and `RESULTS.en.md` in `eval/offline/`. Probe counts, matching prefixes, and local timings do not measure live model accuracy, cache hits, provider charges, or latency.

## Test layers

- `tests/unit/`: Use controlled clocks and fake streams for parsing, limits, redaction, feedback deduplication, concurrency, cancellation, disposal, status history, and client compatibility. The default is `enabled: true`. Verification ignores legacy `timeoutMs` and has no plugin-imposed timeout or deadline.
- `tests/integration/`: Exercise the controller with the real parser and test evidence rules. When tests are required, missing valid pass evidence after the latest change converts a model `PASS` to `UNVERIFIED`. An explicit failure in the latest test converts it to `INCOMPLETE`. Cover gaps after the recheck, clarification waits, answers in a new turn, and skips when the host is waiting.
- `tests/host/`: `npm pack` creates a temporary tarball. The suite unpacks it with `tar` and imports `dist/index.js`. The official `@deepseek-ai/dsh-agent-loop-testkit` mounts the production loop. A scripted fake `LlmAdapter` and local tools replace online inference. The seven host tests cover the recheck, a first-try pass, explicit disable, an explanation as the deliverable, continuation after clarification, blocking `ask_user_question` results and reply-only `user-question-reply` turns, and a new task clearing old questions. Check the per-turn status route, usage, and connection cleanup.
- `tests/release/`: Use fake `git` and `gh` runners to test tags, notes, checksums, reruns, and conflicts without touching a remote.
- `tests/docs/`: Check the documentation contract against the implementation. Structural checks cannot establish that diagrams render.

The default tests need no model credentials or online inference. Report the DSH version alongside host results. The [changelog](CHANGELOG.en.md) records 7/7 on DSH `0.3.0-rc.5`. Earlier installation or runtime checks on `0.3.0-alpha.1`, `0.3.0-rc.1`, and `0.4.0-alpha.1` do not establish that the full suite passed on each version.

When changing verification, check these boundaries against the [architecture](docs/architecture.en.md):

1. Each review calls `ctx.llm.stream` once on the session's provider and model route. Use a fixed system prompt and a separate user message. Start no subagent and send no main Agent tools, reasoning, session ID, or full history. Input order is `requirements` (optional `context`), optional `priorClarifications`, `objectiveEvidence`, optional `artifacts`, then optional `deliverable`. Test read-only access to changed files, redaction, truncation, and task isolation.
2. The five output fields are `verdict`, `summary`, `evidence`, `issues`, and `clarifications`. Each task allows at most 2 reviews and 1 feedback message for automatic repair. Only `INCOMPLETE` and `UNVERIFIED` can trigger a repair and recheck within budget. `NEEDS_CLARIFICATION` counts as a review but does not use the repair budget. Ask the main Agent to raise the questions once and wait, with no automatic recheck. A new turn after the user's answer resets the budget. `PASS`, `BLOCKED`, errors, and cancellation do not trigger repair.
3. `agent.steer()` returns a plugin-rendered message to the same main Agent with `role: user` and source `fortisloop-review`. Never count it as a user requirement. Keep `Status:`, `Attempt: n/2`, numbered items, and a hint inside `<fortisloop-verification>`. Collapse newlines and control characters in dynamic text, replace `<` and `>` with `‹` and `›`, and enforce the 12,000-character message limit.
4. `error` (Independent verification did not complete) is not a pass. Codes are `request-failed`, `truncated-output`, `invalid-json`, `invalid-verdict`, `invalid-stream`, and `steer-failed`. Status logs carry the turn, state, optional code, and session ID. Never log model text, evidence, questions, or secrets. Distinguish per-attempt `FortisLoop review metrics` from `FortisLoop review cache summary` and `FortisLoop main flow usage` at the end of turns with review attempts. Main-flow usage comes from optional `tokenUsage` deltas. Its request count, latency, and unavailable counters are `unknown`.
5. Retain at most 32 turns of status per session. `conversation.chat.node` keeps `fortisloop-status-1` through `fortisloop-status-8` (`MAX_REVIEW_SLOTS = 8`) for compatibility. Normally only the first two slots are used. Check placement against `step/end`, `boundaries`, `anchorSeq = step/end.seq + 0.06`, and `groupTree: 'turn'`. On close, the last slot gets `visibility: 'hidden'` and `conversation.chat.turnTail` uses `tailView` to show the result. Preserve `data-fortisloop-status`, `data-fortisloop-row`, `data-fortisloop-slot`, and 800 ms polling during open turns. The Host collects no verification activities. Activity rendering is for legacy data only.

## Documentation sync

Use `.md` for the Chinese default and `.en.md` for English. Update both languages together. Match heading levels and order, examples, defaults, limitations, and versions. Keep the language switch at the top, link to the same language in the body, and preserve referenced anchors. English docs must contain no Han characters (U+3400 to U+9FFF).

- [README](README.en.md): Keep the local logo, H1, tagline, language switch, and three static badges for MIT, DSH, and Node. Start with Overview, Installation, and How the loop changes. Keep exactly two localized Mermaid diagrams comparing the default and installed loops, with feedback returning to the same main Agent. See `scripts/validate-docs.mjs` and `tests/docs/contract.test.ts` for fixed wording, shapes, and colors.
- Put installation, configuration, status, and troubleshooting in [Usage](docs/usage.en.md). Keep the protocol, templates, data boundaries, and slot details in [Architecture](docs/architecture.en.md). The [plugin detail page](docs/DETAIL.en.md) is text only, 200 to 10,000 characters and at most 1 MiB. Coordinate user-visible changes with the release owner and record them in both changelogs. Skip changelog entries for editorial changes alone.
- `assets/fortisloop.svg` and `icon.svg` must be byte-identical. Keep the 560×560 canvas, `viewBox="25 31 560 560"`, and accessible title. Do not add visible text, scripts, styles, or external resources. For new packaged docs or assets, check `files` in `package.json`, `scripts/verify-pack.mjs`, and the associated tests.

Run `pnpm test:docs`, then `pnpm docs:render`. If browser detection fails, point `PUPPETEER_EXECUTABLE_PATH` at the Chrome or Edge executable. After diagram changes, use `pnpm docs:render --out-dir docs/previews` to keep four PNGs. Check readability at different sizes on light and dark backgrounds. Commit only the Mermaid source in the READMEs, not the previews.

## <a id="release"></a>Release process

Neither ordinary commits nor version bumps publish a release. `.github/workflows/ci.yml` checks PRs and pushes to `main`, excludes `v*` tags, and uploads a `release-preview` artifact for review. Only a `v*` tag push triggers `.github/workflows/release.yml`. It publishes to GitHub, not npm.

Both workflows use `ubuntu-latest`, the toolchain above, and a frozen lockfile. They run formatting, lint, type checks, build, coverage, docs tests, host tests, pack checks, and rendering in that order. They call individual scripts and omit the final `pnpm eval:offline:check` step of local `pnpm verify`.

### Release runbook (example: published v0.1.0-beta.2)

[DSH-FortisLoop v0.1.0-beta.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2) is the GitHub prerelease dated 2026-12-27. It requires DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`. Its assets are `dsh-fortisloop-0.1.0-beta.2.tgz` and `dsh-fortisloop-0.1.0-beta.2.tgz.sha256`. The earlier [v0.1.0-beta.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) (2026-12-26) still supports only DSH `0.3.0-rc.5`; its assets are `dsh-fortisloop-0.1.0-beta.1.tgz` and the matching `.sha256` file. Checksums on that page apply only to its original assets. **Never reuse or move a published tag.**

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
