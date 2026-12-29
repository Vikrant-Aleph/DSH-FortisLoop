# REVIEW-001 · DSH-FortisLoop 0.1.4 发布候选独立复核

## 结论

**未发现阻断发布的问题。** 当前工作树中的 T-0022 未提交交付与 T-0023 发布候选，可安全交给 FortisLoop pre-action 验收。建议的验收范围是：把复核前 `git status` 列出的 69 个条目（含本复核文件后为 70 个，其中 52 个非 `docs/tasks/` 候选文件的哈希不变）提交为候选提交，在该提交上创建新标签 `v0.1.4`，然后推送该标签以触发 `.github/workflows/release.yml` 创建正式 GitHub Release。该范围只涉及 GitHub Release；发布工作流不执行 npm publish，npm 渠道不在本次候选发布范围内。

本复核只新增本文件；未修改源码、测试、profile、配置或其他文档，未 commit、tag、push、`gh release`、`npm publish` 或创建任何远端对象。截至本复核结束，`v0.1.4` 标签与对应 GitHub Release 在本地和远端均不存在。本复核不是最终验收或发布授权，最终发布前仍需 FortisLoop pre-action 验收与负责人把关。

## 复核范围、基线与候选指纹

- 基线：`main` 分支 HEAD `9b7a9b92418531206cdbccb7e7dfedfe56214298`，跟踪 `origin/main`，工作树变更均未提交；`package.json` 版本为 `0.1.4`，`git tag --list v0.1.4` 为空，当前系统日期为 `2026-12-30`（Asia/Singapore）。
- 复核对象：T-0022 的未提交实现、测试、双语文档、任务记录与 `CHECKPOINT-001.md`，以及 T-0023 的版本、更新日志、模板/生成文档、发布夹具、测试契约和任务记录；读取了 `AGENTS.md`、T-0023 的 TASK/SPEC/PLAN/PROGRESS/IMPLEMENTATION-001、T-0022 的 TASK/PROGRESS/IMPLEMENTATION-002/REVIEW-002/REVIEW-003/CHECKPOINT-001、`package.json`、双语 `CHANGELOG`、两份发布夹具、模板/生成文档、`scripts/release.mjs`、`scripts/release-lib.mjs`、`scripts/doc-version.mjs`、`scripts/validate-docs.mjs`、`tests/release`、`tests/docs`、`.github/workflows/ci.yml` 与 `release.yml`、实际 `git status`/`git diff`。
- 复核前 `git status --porcelain=v1 --untracked-files=all` 为 69 条：43 个已跟踪修改文件、26 个未跟踪条目；`git diff --stat` 为 43 个已跟踪文件、1910 行新增、433 行删除。这些数字与 `IMPLEMENTATION-001.md` 一致。
- 独立重算“除 `docs/tasks/` 外的修改/未跟踪候选文件按路径排序，哈希 `路径 + NUL + 文件字节`”得到：`files=52`、`candidate-sha256=2e53e84e309b3b45fb747a94a7669adf75429d39c76ec6c6cc54b3c211fee038`，与实施报告及 `.tmp/t0023-candidate-files.sha256` 完全相同。复核期间未触碰任何候选实施文件。

## 版本、更新日志与发布说明夹具

- `package.json.version = 0.1.4`，文档与发布脚本从该字段派生当前版本；`scripts/release-lib.mjs` 的离线 `verify` 结果显示 `tag: v0.1.4`、`package version: 0.1.4`、`prerelease: false`、`title: DSH-FortisLoop v0.1.4`，资产为 `dsh-fortisloop-0.1.4.tgz` 与 `dsh-fortisloop-0.1.4.tgz.sha256`。
- 双语 `CHANGELOG` 的差异只在 `## [Unreleased]` 后新增 `## [0.1.4] - 2026-12-30` 小节（各 4 条：2 条变更、2 条修复）；`Unreleased` 保持空占位；`0.1.3` 及更早已发布小节正文未改写。两文件标签集合、日期和条目结构一致。
- `tests/release/fixtures/v0.1.3-release-notes.md` 未修改，SHA-256 为 `65e56eb0d757cfced00ace736fa2b00a71cf95ebc15925d60a195c22d9d988ed`；`tests/release/changelog.test.ts` 已把它作为历史快照校验并加入 `0.1.3` 日期/哈希断言。
- 从当前双语 `CHANGELOG` 实际提取 `0.1.4` 发布说明，逐字节等于 `tests/release/fixtures/v0.1.4-release-notes.md`，SHA-256 为 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`；`.tmp/release-preview/release-notes.md` 与之相同，`.tmp/release-preview/release-plan.json` 的字段与上述版本、标签、非 prerelease、资产名一致。提取结果 `prerelease=false`。
- 所有既有发布夹具哈希与测试中的记录一致（包括 `v0.1.4` 之外的 10 份历史夹具）；`v0.1.4` 夹具本身是当前快照，独立测试通过其逐字节断言。

## 双语文档、模板与历史版本

- `node scripts/doc-version.mjs --check` 输出 `docs: current version references match package.json (0.1.4)`，退出码 0；`docs:version` 的生成源仍是 `docs/templates/*.tmpl`，当前版本使用 `{{VERSION}}` 占位，未发现模板中当前版本被硬编码为旧版。
- 生成后的双语 README、`docs/usage`、`docs/DETAIL`、`docs/architecture`、`CONTRIBUTING` 均核对：当前版本和下载资产名为 `0.1.4` / `dsh-fortisloop-0.1.4.tgz`；`v0.1.3` 及其日期 `2026-12-29`、`v0.1.2`、`v0.1.1`、`v0.1.0` 和更早预发布版作为历史版本保留；`0.1.4` 当前小节日期为 `2026-12-30`。README、使用指南、详情和贡献指南的中英文对应内容一致；架构文档没有需要改写的当前版本字面量，且已包含 T-0022 的阶段/操作历史边界说明。
- `scripts/validate-docs.mjs` 的当前版本、标签、tarball 名继续从 `package.json` 派生，新增日期 claim 为当前 `2026-12-30` 与上一正式版 `2026-12-29`；文档契约测试同步了可选 `pending_action`、Chat 模式、操作历史与阶段语义。
- 生成文档中当前版本使用“已发布/当前正式版”的完成时态措辞，这在候选提交与标签提交中是发布前状态；只有 `v0.1.4` Release 工作流成功后才是既成事实。该点属于发布时序提示，不是当前候选的版本/日期/标签不一致，也不构成阻断；若工作流失败，应按 CONTRIBUTING 的失败恢复流程处理，不应宣称已发布。

## 独立实跑结果

运行环境：项目 bundled Node.js `v24.22.3`、bundled pnpm `11.28.5`（`PATH` 中全局 Node 为 `v24.18.0`，未用于本次验证）；测试与类型检查通过 bundled Node 直接调用 `node_modules` 中已安装的 vitest/TypeScript 等价入口，未联网。以下均在当前工作树上实际执行：

| 检查 | 独立结果 |
| --- | --- |
| `vitest run tests/release tests/docs --reporter=dot` | **8 个文件、219 项全部通过，退出码 0**（约 03:53，本机时区）。 |
| `tsc -p tsconfig.json --noEmit` | **退出码 0**。 |
| `node scripts/release.mjs verify` | `verify: OK`；`v0.1.4`、包版本一致、`prerelease: false`、双语说明一致、两个资产名正确，退出码 0。 |
| `node scripts/doc-version.mjs --check` | `docs: current version references match package.json (0.1.4)`，退出码 0。 |
| `git diff --check` | 退出码 0，无空白错误输出。 |
| 候选 52 文件指纹重算 | `2e53e84e309b3b45fb747a94a7669adf75429d39c76ec6c6cc54b3c211fee038`，与实施报告/冻结文件一致。 |
| 从 CHANGELOG 独立提取发布说明 | 与 `v0.1.4` 夹具逐字节相同，SHA-256 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`。 |

## 完整验证报告与证据核对

只读读取 `.tmp/t0023-verify.log`（作者保存的完整 `pnpm verify` 日志，末尾明确标记 `[t0023 verify exit code: 0]`）并核对 `IMPLEMENTATION-001.md`：

- `format:check`：`Checked 98 files ... No fixes applied`；`lint`：`Found 208 warnings`，完整链继续并在退出 0 结束。
- `test:coverage`：37 个文件、1164 项通过；All files 覆盖率语句 96.17%、分支 91.55%、函数 97.45%、行 98.06%。
- `test:docs`：2 个文件、33 项通过；`test:host`：4 个文件、50 项通过。
- `docs:render`：`OK — 8 diagrams rendered and validated`；`pack:check`：`OK — dsh-fortisloop-0.1.4.tgz (44 files)`；`release:verify`：`verify: OK`；`eval:offline:check`：退出 0 并输出 11 个合成任务表；完整链退出码 0。

这些统计与 `IMPLEMENTATION-001.md` 的表格一致。由于本轮授权明确禁止运行会联网拉取 Mermaid CLI 的 `docs:render`，我**没有**重跑完整 `pnpm verify`；上述完整链结果来自对作者日志的只读核对，不冒充我的独立重跑。我的独立 release/docs 测试、类型检查、只读发布校验、文档版本检查及候选指纹重算均支持当前候选与作者验证对象一致。

## T-0022 源码与 CHECKPOINT 证据完整性

- T-0022 关键源码/测试文件 SHA-256 前缀仍在复核时匹配 `REVIEW-002.md`/`REVIEW-003.md` 记录：`src/core/controller.ts` `F583E0A1A14F2567`、`src/core/evidence-unified.ts` `EAEA9EF8D447B98D`、`src/core/prompt.ts` `8FDB207BCF85C11B`、`src/core/post-action.ts` `B13697500243C631`、`tests/integration/phase-regressions.test.ts` `3832581961C5BF4B`、`tests/unit/phase-evidence.test.ts` `E7AA93355E86501D`。
- `REVIEW-002.md` 当前 SHA-256 前缀为 `67BF3BC94FE4EF08`，与 `REVIEW-003.md` 记录一致；T-0022 的 `TASK.md`/`PROGRESS.md` 中已有由 T-0023 整体承接的追加记录，既有实施/复核结论正文未被 T-0023 改写。
- `CHECKPOINT-001.md` 完整存在（242 行，大小 31937 字节，最后修改时间 2026-12-30 03:33:56，早于 T-0023 的发布候选验证）；T-0022 引用的六个持久化会话文件均仍存在。root 会话和 `ds-host-evidence` 文件因后续追加而增大，`ds-verify`、`ds-docs`、`ds-review`、`ds-evidence` 大小与 CHECKPOINT 记录一致，这与 CHECKPOINT 自身“日志追加导致大小/哈希可能变化、事件 `seq` 稳定”的限制一致。未读取这些会话内容，只核对存在性与大小。
- T-0022 的未提交源码、测试与证据文件均包含在当前工作树中；复核期间未删除、回退或改写它们。

## 发布脚本、工作流依赖与发布条件

- `.github/workflows/release.yml` 只在推送 `v*` 标签时触发；`ci.yml` 对 `main`/PR 运行并 `tags-ignore: v*`，不会因标签推送执行 CI 发布。`release.yml` 的 `publish` job 才拥有 `contents: write`，其他步骤为只读；并发组不取消进行中的同一标签发布。
- 发布 job 使用 `ubuntu-latest`、`actions/checkout@v4`、`pnpm/action-setup@v4`（pnpm `11.28.5`）、`actions/setup-node@v4`（Node `24.22.3`、缓存 pnpm 锁文件），执行 `pnpm install --frozen-lockfile`，然后 format、lint、typecheck、build、coverage、docs、host、pack、Mermaid 实际渲染、打包到 `dist/release`、离线生成 preview、写入 SHA-256、重新拉取标签、最后用内置 `github.token` 与 runner 预装的 `gh` 调用 `pnpm release:publish --tag "$TAG" ...`。脚本要求 `CI=true`（Actions 自动设置）、标签在 `HEAD`、说明文件与从 CHANGELOG 生成的说明逐字节一致、tarball/校验文件存在且哈希自洽；`gh release create` 使用 `--verify-tag`，正式版不传 `--prerelease`。已有相同完整发布跳过，草稿/残缺/冲突发布报错且不覆盖或编辑。
- 该工作流不包含 `npm publish`；npm 渠道需要独立流程与授权，不在本次 GitHub Release 候选范围。
- 远端占用核对：`git ls-remote --tags origin refs/tags/v0.1.4` 无输出、退出 0；未认证 GitHub API 对 `releases/tags/v0.1.4` 与 `git/ref/tags/v0.1.4` 的只读查询均返回 HTTP 404。`git remote` 指向 `https://github.com/Vikrant-Aleph/DSH-FortisLoop.git`，本地无 `v0.1.4` 标签，当前 HEAD 仍为 `9b7a9b9`，`main` 跟踪 `origin/main`。
- 本机 PATH 与常见安装位置未找到 `gh` CLI，因此**未能执行 `gh auth status`**；这不阻断本次候选：发布由 GitHub Actions runner 的预装 `gh` 与 `github.token` 完成，不依赖本机 gh 登录。未输出或检查任何 token/凭据；未调用 `gh release`，未执行任何远端创建动作。
- 交给 pre-action 验收前所需的本地动作（本次未做）：将 69 个原有条目连同本复核文件（共 70 条）完整提交，创建 `v0.1.4` 标签指向该提交，先执行 `pnpm release:verify v0.1.4 --require-tag` 核对，再经授权推送该标签触发发布。不得移动或复用已发布标签，不得在未完成提交时直接标签/推送。

## 剩余风险、边界与说明

- **完整验证未由本复核重跑**：受“不得联网运行 docs:render”约束，我只重跑了 release/docs 定向测试、类型检查、只读 release:verify、doc-version 检查和 diff 检查；完整日志与报告一致，完整链其余结果属于作者日志证据，不作为我的独立实跑声明。
- **跨日发布**：候选日期为 `2026-12-30`，与系统日期、双语 CHANGELOG、文档 claim、fixture/测试一致；若实际创建标签或发布跨到 `2026-12-31` 或其他日期，发布负责人必须先按 SPEC 更新 CHANGELOG 日期、fixture、测试日期与文档 claim 并重新验证，不能直接沿用本候选。
- **发布前时态**：文档/运行手册以“当前正式版/已发布”描述 0.1.4；该描述在 Release 工作流成功后成立。这是发布候选的预期表达，不阻断 pre-action 验收，但应先通过 pre-action 验收再推送触发标签，避免工作流失败时长期保留“已发布”措辞；失败恢复不改变标签历史，按 runbook 处理。
- **T-0022 验证边界延续**：T-0022 的复核/探针以脚本 verifier、伪宿主、隔离本机 loopback 和本地夹具为主，真实宿主并发调度交错、真实模型判断质量、提供方费用/延迟与 GUI 视觉不是本次 0.1.4 复核重新证明的事实；相关边界已在 `IMPLEMENTATION-002.md`/`REVIEW-002.md` 明示。
- **本机无 `gh`**：本地无法用 `gh release view` 做交互核对，已用 `git ls-remote` 与 GitHub API 只读查询完成占用核对；发布后的附件/草稿状态仍需发布负责人用 `gh release view`/下载校验完成运行手册的最终核对。

## 复核记录边界

本文件是独立只读复核产物，仅新增 `docs/tasks/T-0023-release-0.1.4/REVIEW-001.md`；未修改 T-0022/T-0023 既有任务记录、实施报告、源码、测试、模板、生成文档或 profile；未 commit、tag、push、创建 GitHub Release 或发布 npm，也未指示他人代为执行这些动作。结论仅针对上述候选范围，最终发布授权与执行由负责人按项目流程完成。
