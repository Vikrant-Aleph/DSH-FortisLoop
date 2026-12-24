# Contributing to DSH-FortisLoop

English | [简体中文](CONTRIBUTING.zh-CN.md)

DSH-FortisLoop adds one independent completion check to the DeepSeek Harness Agent Loop. Contributions should keep that scope: the default loop, model settings, tool permissions, approvals, sandbox, and `/goal` stay untouched, and the plugin does not add another main Agent or `AgentFactory`, planning, memory, model routing, general subagent orchestration, a dashboard, or an extra service. Instead, each verification round starts one fresh verifier subagent through the profile's optional `subagents` service with the `spawn` provider; the child inherits the parent's preset, model route, and tools, and its prompt restricts it to read-only inspection and non-mutating checks. The checked Host version is DSH `0.3.0-rc.5` only.

Every user-facing and contributor-facing document in this repository is maintained in English and Simplified Chinese. When code and documentation disagree, fix the disagreement in the same change rather than leaving the docs behind.

## Development setup

The repository was verified with Node.js `24.22.3` and pnpm `11.28.5` on Windows. The declared ranges are Node.js `^24.22.3 || >=26.13.1`, pnpm `11.28.5`, and DSH `0.3.0-rc.5` in `engines` and `packageManager`. The CI workflow targets `ubuntu-latest` with Node.js 24.22.3 and pnpm 11.28.5, but no remote Actions run is claimed by the local documentation work.

```powershell
pnpm install --frozen-lockfile
pnpm build
```

Useful entry points from the repository root:

| Command | Purpose |
| --- | --- |
| `pnpm format:check` / `pnpm lint` / `pnpm typecheck` | Biome formatting and lint, then `tsc --noEmit` under strict settings. |
| `pnpm build` | Emit the Host build into `dist/` (`tsc -p tsconfig.build.json`). Keep `dist/` for tsc output only. |
| `pnpm test:unit` | `tests/unit`, `tests/integration`, `tests/release`, and `tests/docs` through Vitest. |
| `pnpm test:coverage` | Unit, integration, and release tests with V8 coverage thresholds. |
| `pnpm test:host` | Builds, then runs the real-DSH host suite under `vitest.host.config.ts`. |
| `pnpm test:docs` | Documentation structure, bilingual, link, asset and validation-helper tests. |
| `pnpm docs:render` | Actually renders every README Mermaid diagram through mermaid-cli and validates the PNG output. |
| `pnpm test:release` | Release extraction, tag validation, publishing, and workflow tests. |
| `pnpm pack:check` | Packs the package into an OS temp directory and verifies the packed file list and metadata. |
| `pnpm verify` | The one-command local gate: see below. |
| `pnpm release:verify [tag]`, `pnpm release:preview [tag]`, `pnpm release:publish …` | Offline release checks and preview; CI-only publishing. See [Release process](#release). |

`pnpm verify` currently runs, in order:

```text
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build
  && pnpm test:coverage && pnpm test:docs && pnpm test:host
  && pnpm docs:render && pnpm pack:check && pnpm release:verify
```

It is the documented one-command gate. It needs a working Chrome or Edge executable for `docs:render` (auto-detected; override with `PUPPETEER_EXECUTABLE_PATH`); on `ubuntu-latest` CI uses the system Chrome. `pack:check` and `release:verify` need the built `dist/`, `docs/DETAIL.md`, `docs/DETAIL.zh-CN.md`, `assets/fortisloop.svg`, `icon.svg`, and both changelogs. Keep `dist/` to tsc output only. `files` ships only `dist/index.js` and `dist/core/**`, not the whole directory, and `verify-pack.mjs` rejects unexpected packaged files. Do not place scratch files, previews, or `dist/release*` output in `dist/`: the Release workflow packs before writing preview output there, and local previews belong in `.tmp/`.

Formatting is Biome with two spaces, single quotes, no semicolons in TypeScript/JavaScript, and 110-column lines. Format only the files you touched, for example `pnpm exec biome format --write tests/docs scripts/render-diagrams.mjs`. Do not run a global formatter that rewrites unrelated work. `.editorconfig` and `.gitattributes` keep LF line endings and UTF-8; Markdown files must not have a BOM.

### Repository map

| Path | Contents |
| --- | --- |
| `src/index.ts` | Thin Host adapter: listeners, `startActivation` of the fresh verifier subagent through optional `subagents` (`spawn` provider), child and repair activity capture, `agent.steer()`, optional status-history Fetch route, status log formatting. |
| `src/core/` | Host-independent config, controller, evidence snapshot, verifier prompt, strict verdict parsing, test gate, steering renderer, activity extraction, redaction, and text helpers. |
| `client/client.js` | Web live custom Chat node (kind `fortisloop-status`) with keyed `conversation.chat.node` renderer; polls `{status, history}` every 800 ms while open. At `turn/end` `buildViewNode` keeps the node registered with `visibility: 'hidden'`, and a `conversation.chat.turnTail` entry (id `fortisloop-status`, order 90) reads the retained history once for the completed reply. Both use the same expandable component. Runtime injects `slots`, `locale`, `uiConversation`; `dsh.client.inject` stays `["@deepseek-ai/dsh-client-ui-chat"]`. |
| `cordis.patch.yml` | Inserts the `fortisloop` row with `name: dsh-fortisloop` and `config: {}`. |
| `locale/en.json`, `locale/zh.json` | Plugin Manager display metadata: title, fixed description, localized `meta.detail`. |
| `assets/fortisloop.svg`, `icon.svg` | Original bilingual logo and package icon. Both are hand-written SVGs with no text, fonts, scripts, or remote references. |
| `docs/` | Architecture, usage, plugin detail pages, and git-ignored previews. |
| `scripts/` | Mermaid renderer, docs validator, pack verifier, release CLI and library. |
| `tests/` | Unit, integration, host, release, docs, and shared helpers. |
| `.github/workflows/` | CI on pull requests and pushes to `main`; tag-driven Release workflow. |

Keep Host-specific calls in the adapter and decisions in `src/core/`. Do not modify installed DSH sources or add a second AgentFactory.

## <a id="tests-and-checks"></a>Tests and checks

The default test suites require no real model, API key, or online inference. Host tests use the official DSH Agent Loop testkit with a scripted fake `LlmAdapter` and local test tools; they import the production plugin from the packed tarball. The six host tests exercise both a real in-process `spawn` activation through the installed `@deepseek-ai/dsh-subagent` and `@deepseek-ai/dsh-subagent-spawn-in-process` devDependencies (with a scripted child LLM/tool path) and deterministic fake `subagents` service scenarios for verdict scripting. Release tests use an injected fake `gh` runner. Keep model providers, GitHub, and npm out of the default path.

| Layer | Where | What it establishes |
| --- | --- | --- |
| Unit | `tests/unit/` | Config defaults (including `timeoutMs: 120000`) and validation, evidence classification and the test gate, strict verdict parsing and the gate override, subagent-result handling, controller budgets, cancellation and dedup, per-turn status history, activity extraction and bounds, redaction, text bounds, steering text. |
| Integration | `tests/integration/` | Decision flows across the Host-independent core (first pass, missing-evidence remediation, recheck pass/fail, blocked, analysis-only, stale/contradictory evidence, forged ids, timeouts, cancellation and disposal) with controlled clocks and request counts. |
| Host | `tests/host/` | Six tests through the real DSH runtime (`@deepseek-ai/dsh-agent-loop-testkit`, built tarball imported). One runs a real in-process `spawn` activation via the installed `@deepseek-ai/dsh-subagent` and `@deepseek-ai/dsh-subagent-spawn-in-process` devDependencies with a scripted child LLM/tool path, verifying the child's captured `pwsh` activity under the reviewing group and the main Agent's `pnpm test` under the remediating group. Other scenarios use a deterministic fake `spawn`-subagent service for verdict scripting, including `withoutSubagents` proving `unverified`/`request-failed`. They cover the budgeted loop (up to eight verifier runs and seven steers), same-turn continuation, per-turn status history with captured activities and the exact-turn route, no recursion, first-pass single review, explicit disable, the freshness predicate, and dispose cleanup. |
| Release | `tests/release/` | Changelog extraction (exact versions, CRLF, code fences, Chinese, missing/duplicate sections), notes composition, tag and package validation, idempotent/conflict publishing with a fake `gh`, workflow structure, pack checks. |
| Docs | `tests/docs/` | Bilingual pairing and content sync, README opening order, exactly two Mermaid blocks with language-appropriate labels, logo references and SVG validity, relative links, brand/version/badge rules, verifier-subagent and status-history facts, stale verifier/UI wording scans, and the renderer's extraction/validation helpers. |
| Release notes coverage | `pnpm test:coverage` | V8 line and branch thresholds of at least 90% for `src/core/**/*.ts` (except `src/core/types.ts`) and `scripts/release-lib.mjs`. Docs and host tests are run separately, not inside the coverage target set. |

`pnpm test:docs` is structural and fast. `pnpm docs:render` is the actual render gate and is part of `pnpm verify` and both workflows. It extracts the two `mermaid` fenced blocks from each README, renders each with `@mermaid-js/mermaid-cli` through headless Chrome/Edge, asserts a non-empty PNG with a valid signature and dimensions, and cleans temporary files. The browser is resolved from `PUPPETEER_EXECUTABLE_PATH` first, then common Windows Edge/Chrome, macOS, and Linux paths such as `/usr/bin/google-chrome`. On a machine without one of those, `pnpm docs:render` fails with a clear message; `pnpm test:docs` still runs. Optional previews go to git-ignored `docs/previews/` (or any directory via the CLI argument); never commit generated PNGs.

`pnpm test:host` builds first. `pnpm pack:check` packs after your `pnpm build`; it rejects an unexpected file under `dist/` such as a preview or release directory. `pnpm release:verify` needs both changelogs to contain the requested version section. If you are only editing documentation, `pnpm test:docs && pnpm docs:render` is the fast loop, followed by `pnpm verify` before you hand off.

## Test layers

- **Unit** tests hold the core contracts: strict four-field verdicts, valid evidence ids, max 8 verifier runs (verification rounds) and 7 steers per turn, repeated gap feedback while budget remains, an eighth `revise` ending `not-passed`, terminal pass/blocked/unverified, per-turn latest status plus ordered history bounded to 32 turns, activity extraction and its 64-row/180-character limits, the `timeoutMs: 120000` default, stale test rejection after the latest recognised change, and bounded/redacted evidence. Use controlled clocks and fake streams/subagent results; do not sleep for real timeout tests.
- **Integration** tests exercise decision and lifecycle flows through the controller with fakes: concurrent sessions, duplicate stop events, user interruption and new messages, turn end, session disposal, uninstall cleanup, budget exhaustion, pure analysis, blocked, and unverified codes. Keep them distinct from the real-Host layer in reports.
- **Host** tests are the real DeepSeek Harness integration: the official testkit mounts the production Agent Loop and services; the plugin is loaded from the packed tarball; scripted fake models/tools and a scripted child LLM/tool path replace online inference. The six-test suite exercises both a real in-process `spawn` activation via the installed `@deepseek-ai/dsh-subagent` and `@deepseek-ai/dsh-subagent-spawn-in-process` devDependencies and deterministic fake `subagents` service scenarios for verdict scripting. The real-activation test verifies the child's captured `pwsh` tool activity under the reviewing group and the main Agent's `pnpm test` under the remediating group. Scenarios cover repeated gap feedback and the budget boundary (including `not-passed` at the cap), same-turn continuation, per-turn status history and the exact-turn status route, no recursion, the disabled original behaviour, and `withoutSubagents` returning `unverified`/`request-failed` with no fallback. They also enforce the freshness predicate (only newly appended `subagent/catalog` facts from starting the verifier are tolerated) and await `dispose()` for at most one second after timeout/cancel. Do not call these "live provider" or "remote" runs.
- **Release** tests keep publishing fail-closed: a validation failure never invokes `gh`; existing identical complete releases are skipped; drafts, partial releases, extra assets, wrong notes/title/prerelease flags or checksum mismatch are conflicts and are never overwritten; release notes are extracted verbatim only from the matching version sections. All GitHub behaviour is faked locally.
- **Docs** tests protect the contract as encoded in [README](README.md) and this guide: bilingual pairing, the fixed intro/taglines, logo, exactly two language-appropriate Mermaid flowcharts per README, parameters and commands, the eight-round/seven-steer budget and absence of stale one-round wording, the verifier-subagent and status-history facts (including the `timeoutMs: 120000` default and `{status, history}` route), absence of stale previous-UI or verifier wording, asset naming, version claims, and no invented remote URLs or CI badges. `pnpm docs:render` supplies the render proof; a passing structural test alone is not treated as rendered success.

Coverage thresholds apply to the core decision and release-extraction modules, not to docs or all scripts. Do not lower thresholds or satisfy them with padding; add real assertions for new branches. `tests/.tmp` and `coverage/` are generated and ignored.

## Documentation sync

The bilingual pairs are:

- [README.md](README.md) ↔ [README.zh-CN.md](README.zh-CN.md)
- [docs/architecture.md](docs/architecture.md) ↔ [docs/architecture.zh-CN.md](docs/architecture.zh-CN.md)
- [docs/usage.md](docs/usage.md) ↔ [docs/usage.zh-CN.md](docs/usage.zh-CN.md)
- [CONTRIBUTING.md](CONTRIBUTING.md) ↔ [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)
- [docs/DETAIL.md](docs/DETAIL.md) ↔ [docs/DETAIL.zh-CN.md](docs/DETAIL.zh-CN.md)
- [CHANGELOG.md](CHANGELOG.md) ↔ [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md) (release teammate owns these; coordinate before editing)

Each pair starts with a language switch linking the other file and defaults to English as the first page. Keep the same heading counts and order, commands, config defaults (`enabled: true`, `timeoutMs: 120000`, integer 1..600000), version pins (Node `^24.22.3 || >=26.13.1`, pnpm `11.28.5`, DSH `0.3.0-rc.5`), examples, and limitations in both languages. Do not translate product identifiers: `DSH-FortisLoop` is the full name and H1; `FortisLoop` is the short brand; `dsh-fortisloop` is the lowercase package/install/lockfile/workflow name; the release title is `DSH-FortisLoop vX.Y.Z`; assets are `dsh-fortisloop-X.Y.Z.tgz` and `dsh-fortisloop-X.Y.Z.tgz.sha256`. The English tagline is "A stronger, more dependable Agent Loop." and the Chinese tagline is "为 DeepSeek Harness 打造更强健、更可靠的 Agent Loop。". Keep the opening overview paragraph and the locale metadata description synchronized in both languages; they now describe the budget of up to eight verification rounds and seven gap steers, replacing the original task-book one-round wording.

README rules that tests enforce:

1. The first three parts are Overview, Installation, and How the loop changes, in that order. No table of contents or banner precedes the overview.
2. The overview opens with the small `assets/fortisloop.svg` logo (localized alt text), the H1, the language's main tagline, the language switch, and only truthful badges. A few static shields.io badges for the MIT license, the DSH version, and the Node range are the only remote images; there are no CI badges or invented GitHub/npm URLs.
3. Installation gives the verified environment, the reproducible local build and install path, restart guidance, how to confirm the plugin is active, a cost note, and an in-page link to the disable section. The plugin is not on npm and v0.1.0 is unreleased; do not write a registry install source.
4. How the loop changes is one sentence followed by exactly two independent `mermaid` blocks: the default DSH loop and the loaded loop. There are no other Mermaid blocks in the README. Keep the nodes, shapes, direction, labels and captions translated, and the fills: `#EFF6FF` base, `#E2F9F1` review, amber `#FFF5E3` only for the remediation node, `#F5F8FB` terminal nodes. Both figures use the same layout, typography, and line treatment; gap feedback always returns to the same main Agent. Keep captions truthful about the budgeted loop (one initial review plus up to seven rechecks, eight reviews total) and unverified pass-through. Do not imply that gap feedback happens only in a single round.
5. After the diagrams come the labelled illustrative cart before/after, the compact config table, disable, cost/privacy, FAQ, and bilingual documentation navigation. The example must say it is illustrative and must not claim default DSH always omits tests.
6. Keep commands and paths copy-pasteable on the verified PowerShell setup and give the POSIX tarball spelling; do not invent a GitHub repository URL or a published package claim. Headless log examples and UI labels must match `src/index.ts` and `client/client.js`: states `reviewing`, `remediating`, `passed`, `not-passed`, `blocked`, `unverified`; `tests=verified|not-required` on pass; `code=…` on unverified; a JSON-quoted, 200-character-bounded redacted `detail` on remediating, not-passed, and blocked. The Chinese UI label is `正在修复 · 已请求补充证据` (use 修复 in Chinese user documentation; English may keep remediation vocabulary as the `remediating` state code). `timeoutMs` defaults to `120000` and bounds one complete verification subagent run.
7. Describe the hybrid Web surface. While a turn is open, a custom Conversation node of kind `fortisloop-status` (`target: 'chat'`) with a keyed `conversation.chat.node` renderer shows the status history inside the reply and polls `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` immediately and every 800 ms. At `turn/end` its `buildViewNode` keeps the same key, id, location, and anchor but sets `visibility: 'hidden'`; the Chat node stays registered, and DSH excludes hidden nodes from visible Chat order and snapshot locations, leaving lastContent and the reply action icons untouched. A second registration in the built-in `conversation.chat.turnTail` slot (id `fortisloop-status`, order 90) then fetches once for that closed turn and renders the same retained history with the same component. `turnTail` is excluded from DSH's last-content calculation, so the reply's copy/branch/action icons stay anchored on the closing assistant step. Runtime inject is `['slots', 'locale', 'uiConversation']`, and `dsh.client.inject` is exactly `["@deepseek-ai/dsh-client-ui-chat"]`. Rows run oldest to newest and include the live `reviewing` and `remediating` rows; plain rows are muted text with no logo or icon; rows with non-empty valid `activities` are collapsed buttons with a chevron and `aria-expanded` that reveal indented localized activity children such as Thinking or Run command; there is no live-region role or `aria-live`. The route returns `{status, history}` (latest plus every published transition for the turn, oldest to newest); `turn` is optional for the highest-turn fallback and invalid queries yield `{status: null, history: []}`; the response is owner-authenticated with `cache-control: no-store`. History entries may carry `activities` with the ten kinds (`thinking`, `read`, `search`, `edit`, `write`, `commands`, `webSearch`, `webFetch`, `subagents`, `tools`): redacted one-line text of at most 180 characters, no full tool output, at most 64 rows per group. The Host follows the verifier child's real session events through a filtered `session/event` subscription seeded by one initial `snapshotEvents()` read when `agents.get(childId)` is available; there is no polling for child activities. Reviewing children are the fresh verifier child's actions, not the main Agent's; repair children are the main Agent's real post-steer actions, and native DSH process summaries may duplicate them if both are expanded. Histories are in memory, bounded to the latest 32 turns per session; an in-progress latest status clears at turn end while its history remains, later turn starts keep earlier histories, session disposal or plugin unload clears them, and restart loses them. Do not describe the previous UI design or old fetch behaviour.

Docs changes also require checking that every relative Markdown link resolves, anchors that are referenced exist, the logo and icon still parse as SVG, and no remote image crept into the SVG assets. `pnpm test:docs` checks these; add a focused test for any new invariant instead of listing paths ad hoc. `docs/DETAIL*.md` are the plugin-page detail documents named by `meta.detail`; keep them concise, text-only, and within 1 MiB (they are tiny). The package `files` list already includes both detail files, both READMEs, both changelogs, the locale files, the icon, the logo, and the license. If a new packaged document or asset is added, coordinate a `package.json` `files` update with the maintainer and extend `scripts/verify-pack.mjs` tests.

After editing docs, run `pnpm test:docs`, then `pnpm docs:render`. If you change a diagram, inspect the rendered PNGs at full size and small sizes in light and dark contexts; preview files belong in `docs/previews/` (git-ignored) or `.tmp/`. Do not commit them. Keep the Mermaid source in the README as the single source of truth. Do not add fonts, embedded text, scripts, stylesheets, filters depending on external resources, or remote images to the brand SVGs.

## <a id="release"></a>Release process

Releases are driven only by tags. Pushing an ordinary commit or changing version files does not publish. The `Release` workflow (`.github/workflows/release.yml`) triggers only on `push.tags: ['v*']`; `CI` runs on pull requests and pushes to `main` and ignores tags.

A tag is accepted only when it is `v` plus a full SemVer version `X.Y.Z`, optionally with a prerelease, for example `v0.1.0` or `v0.2.0-rc.1`. Build metadata is rejected. `package.json` `version` must equal the tag without its `v`; the release title is `DSH-FortisLoop vX.Y.Z`, and `.prerelease` follows `semver.prerelease()` automatically.

Both `CHANGELOG.md` and `CHANGELOG.zh-CN.md` use the same machine-readable level-two headings: `## [Unreleased]` and `## [X.Y.Z]`, optionally `## [X.Y.Z] - YYYY-MM-DD`. Version matching is exact (`0.1.0` is not `0.1.0-rc.1` and `0.1.00` is invalid). Each requested section must be non-empty, present once in both files, and code-fence aware; the next same-level heading or end of file ends it. Footer reference-link definitions are stripped. `[Unreleased]` never enters release notes. Notes are assembled exactly as `## English`, then the English body, then `## 简体中文`, then the Chinese body. A missing or empty side, duplicate section, or version mismatch fails closed — the script never produces half a release. The current `## [0.1.0]` heading is intentionally undated because v0.1.0 is unreleased. If maintainers add a date at release time, it must be the real date and the same in both files before committing the tagged commit.

### First-release steps (v0.1.0)

The repository is prepared for v0.1.0, but no Git remote, tag, GitHub Release, npm publication, or remote Actions run has been made from this checkout. Run the remote steps only when the maintainer has decided to release.

1. **Prepare the version and both changelogs.** Confirm `package.json` `version` is `0.1.0` for this first release (change it for another version). Move the real entries for the release under the matching version heading in both `CHANGELOG.md` and `CHANGELOG.zh-CN.md`; keep `[Unreleased]` for changes that are not part of this release and out of the extracted notes. Update any documentation that states the release status or version, in both languages. If dependency metadata changes, refresh the lockfile with `pnpm install --lockfile-only` (ordinary version bumps normally leave it unchanged). Do not invent a release date; leave the heading undated until a real date exists.
2. **Install and check locally.** From the repository root with Node 24.22.3 and pnpm 11.28.5:
   `pnpm install --frozen-lockfile`, then `pnpm verify`. This covers format, lint, typecheck, build, coverage, docs tests, host tests, actual Mermaid rendering, pack verification, and release metadata validation. A Chrome/Edge executable is required for the render step; set `PUPPETEER_EXECUTABLE_PATH` if detection fails.
3. **Preview offline and inspect.** Run `pnpm release:verify v0.1.0` and `pnpm release:preview v0.1.0 --out-dir .tmp/release-preview`. Inspect the printed/`release-notes.md` output: tag, package version, prerelease flag, title, both asset names, and the complete English and Chinese notes. `.tmp/release-preview` is git-ignored. Never point a local preview or release output into `dist/`: `files` ships only `dist/index.js` and `dist/core/**`, but the checkout keeps `dist/` for tsc output alone. The Release workflow uses a clean runner and packs before writing its preview into `dist/release`, so the tarball is not polluted by that later step.
4. **Commit and tag the checked tree.** Review `git status` and `git diff`, commit the release changes, and create a local tag on that commit: `git tag v0.1.0`. `pnpm release:verify v0.1.0 --require-tag` must report OK and prove the local tag points at `HEAD`. Push the commit to the main branch and push only the tag: `git push origin v0.1.0` (if the commit is not already on the remote). These remote commands are intentionally not run by the docs or local checks. An annotated tag is dereferenced to its commit and works too.
5. **Follow the Release workflow.** The tag push starts `.github/workflows/release.yml` for that tag. It checks out the tagged commit (`fetch-depth: 0`), sets up Node 24.22.3 and pnpm 11.28.5, installs with a frozen lockfile, and re-runs format, lint, typecheck, build, coverage, docs tests, host tests, pack check, and Mermaid rendering on the tagged commit. It then packs into `dist/release`, runs `pnpm release:preview "$TAG" --out-dir dist/release`, writes the SHA-256 file with `node scripts/release.mjs checksum --tag "$TAG" --release-dir dist/release`, and calls `pnpm release:publish --tag "$TAG" --notes-file dist/release/release-notes.md --release-dir dist/release`. Only the publish job has `contents: write`, and it uses the built-in `github.token`; no other job can write. `gh release create <tag> --verify-tag --title "DSH-FortisLoop <tag>" --notes-file <path> [--prerelease] <tgz> <sha256>` receives argument arrays, never changelog text interpolated into a shell.
6. **Verify the result.** In the Actions run, the Release job should be green. On the GitHub Release page confirm: not a draft; title `DSH-FortisLoop v0.1.0`; prerelease flag off for a stable version (on for `vX.Y.Z-rc.N`); the bilingual notes match the preview; exactly `dsh-fortisloop-0.1.0.tgz` and `dsh-fortisloop-0.1.0.tgz.sha256` are attached. `gh release view v0.1.0` shows the same; download the tarball and checksum if you want an independent hash check. No npm publish workflow exists; the release assets are the GitHub Release tarball and checksum.

For a later release, repeat the same sequence with `X.Y.Z` replaced everywhere by the new version (and `vX.Y.Z` for the tag). A prerelease such as `0.2.0-rc.1` uses tag `v0.2.0-rc.1`, requires the same `package.json` version, and is marked `--prerelease` automatically. Do not reuse a tag or version that already has a release.

### Release command reference

| Command | Behaviour |
| --- | --- |
| `pnpm release:verify [vX.Y.Z]` | Strict offline check of tag syntax against the package version and both changelogs. Defaults the tag to `v<package.json version>`. It does not call git or gh unless `--require-tag` is passed; `pnpm release:verify v0.1.0 --require-tag` additionally requires the local tag to point at HEAD. |
| `pnpm release:preview [vX.Y.Z] [--out-dir <dir>]` | Offline preview: prints tag, version, prerelease flag, title, asset list, and the complete bilingual notes. `--out-dir` writes `release-notes.md` and `release-plan.json`. Never publishes and never calls `gh`. |
| `pnpm test:release` | Release library and workflow tests with fake `gh`/git runners. |
| `pnpm pack:check` | After `pnpm build`, packs into an OS temp directory and verifies files, exports, engines, icon size, and absence of source/test/scratch files. It leaves no repository tarball. `node scripts/verify-pack.mjs --tarball <path>` checks an existing tarball; its filename must be `dsh-fortisloop-<version>.tgz`. |
| `node scripts/release.mjs checksum [tarball] --tag <tag> --release-dir <dir>` | Writes `<64 lowercase hex>  <filename>\n` as `<tarball>.sha256`; used by the Release workflow. |
| `pnpm release:publish --tag <tag> --notes-file <path> --release-dir <dir>` | **CI only.** Refuses outside `CI=true`. Re-validates the tag at HEAD, notes, tarball name, and checksum before any `gh` call, then creates the release or safely skips an identical complete one. |

`release:publish` also accepts `--asset` and `--checksum` paths. The workflow passes `--release-dir` and `--notes-file`. Do not run publishing from a workstation, even by setting `CI=true`.

### Failure recovery

- **A local or pre-publish check fails.** Nothing was sent to GitHub. Fix the reported validation (bad tag, package/tag mismatch, missing or empty changelog section, mismatched bilingual notes, wrong asset name, checksum mismatch, tag not at HEAD), re-run the offline verify/preview, and only then continue. A failure before publishing never calls `gh`.
- **Checks fail in the Release workflow before publishing.** No release was created. Fix the problem in a new commit; if the pushed tag points at the wrong commit and no release exists for that tag, delete that tag deliberately, move it to the corrected commit, and push it again. Coordinate with other maintainers; do not rewrite a tag that already has a release. Pushing a corrected new version is the safe path once a release exists.
- **An identical complete release already exists.** Re-running the workflow skips publishing and exits successfully. Title, draft state, prerelease flag, notes, exactly the two assets, and the downloaded tarball hash must all match. This is the only automatic rerun outcome.
- **A draft, partial, conflicting, or damaged release exists.** The script exits with an explicit conflict and changes nothing — no overwrite, edit, or delete. Inspect it with `gh release view <tag>` (and download assets if needed), then choose recovery: delete that broken release deliberately in the GitHub UI or with `gh release delete <tag> --yes` (only the release, not the tag unless you also intend to move it), or publish a new version. After deleting the broken release, re-run the failed Release workflow for the tag. Never hand-edit the generated `.sha256` or notes to force a match.
- **`gh release create` fails partway.** A partial release can remain. Re-running detects it and reports a conflict instead of overwriting. Use the manual inspection and deliberate deletion path above, then re-run the workflow. The script never tries to repair or overwrite a release.
- **A publish command was attempted locally.** It refuses unless `CI=true`; keep it that way. Do not set `CI=true` to bypass the guard.
- **Tag exists but is not at HEAD.** `--require-tag` and publish both fail. Check out the tagged commit, or fix/recreate the tag only while no release exists and with maintainer coordination. `release:publish` never publishes from a different commit.

The offline release commands and tests are safe to run locally. Remote commands, tags, GitHub Releases, npm publication, and network calls to GitHub are deliberately left to maintainers; the release tooling's tests inject fake runners and do not touch a real remote.
