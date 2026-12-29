# T-0023 · 实施报告 001 · DSH-FortisLoop 0.1.4 发布候选

状态：候选实施与本地完整验证完成，等待独立审查与负责人的发布把关。本报告记录的工作树变更均未 commit、未 tag、未 push、未创建 GitHub Release、未发布 npm；未改变活动 profile，未改写已发布历史版本。独立审查由其他 reviewer 执行，本报告不冒充审查或发布记录。

## 范围、基线与授权

- 基线：`main` 分支 HEAD `9b7a9b92418531206cdbccb7e7dfedfe56214298`（`docs: render current versions from unified templates`）；任务开始时 `package.json.version` 为 `0.1.3`，`v0.1.3` 是最近已发布版本。
- 负责人转达用户已授权“确认无误后发布新版 0.1.4”；本次委派范围仅限把候选准备到可验证可发布状态，明确不执行 commit、tag、push、`gh release`、npm publish 或 profile 变更。
- 工作树原有 T-0022 的大量未提交实现、测试、双语文档与任务记录（含 `CHECKPOINT-001.md` 等）全部保留，并由本任务承接为 `0.1.4` 候选；本任务未改 T-0022 的源代码逻辑、既有实施报告或复核报告正文。

## 实际完成

### 1. 版本来源、更新日志与发布说明夹具

- `package.json` 的 `version` 由 `0.1.3` 升为 `0.1.4`；仍为唯一版本来源，没有新增当前版本常量。
- `CHANGELOG.md` 与 `CHANGELOG.en.md` 的 `## [Unreleased]` 实际交付条目（各 4 条：2 条变更、2 条修复）整体迁入 `## [0.1.4] - 2026-12-30`；`## [Unreleased]` 保留为空占位。`0.1.3` 及更早已发布条目正文未改写。
- 新增 `tests/release/fixtures/v0.1.4-release-notes.md`，由中英 `0.1.4` 小节组成，SHA-256 为 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`；`tests/release/fixtures/v0.1.3-release-notes.md` 原文未改，SHA-256 保持 `65e56eb0d757cfced00ace736fa2b00a71cf95ebc15925d60a195c22d9d988ed`。
- `tests/release/changelog.test.ts` 同步：历史标签加入 `0.1.3`，发布版本列表与 fixture 哈希加入 `0.1.3`，日期表为 `0.1.4 → 2026-12-30`、`0.1.3 → 2026-12-29`，`Unreleased` 断言恢复为空，当前 `0.1.4` 说明断言覆盖 `pending_action`、Chat 模式与操作历史修复，加入 `0.1.3` 历史正文保留断言，当前条目/子标题计数更新为 4/2。

### 2. 双语文档、模板与文档契约

- `docs/templates/README.md.tmpl`、`README.en.md.tmpl`：保持当前版本 `{{VERSION}}` 占位；历史摘要新增上一正式版 `v0.1.3`（2026-12-29）及其开关/会话设置说明，并保留 `v0.1.2`、`v0.1.1`、`v0.1.0` 与更早预发布版的逐版历史说明。
- `docs/templates/usage.md.tmpl`、`usage.en.md.tmpl`：当前稳定行改为 `v{{VERSION}}`（2026-12-30）并描述 `0.1.4` 的 `pending_action`、Chat 模式与历史操作修复；新增 `v0.1.3`（2026-12-29）历史行；历史正式版简介补列 `v0.1.3`、`v0.1.2`、`v0.1.1`、`v0.1.0`。安装文件名、下载与校验命令继续通过 `{{VERSION}}` 生成。
- `docs/templates/CONTRIBUTING.md.tmpl`、`CONTRIBUTING.en.md.tmpl`：发布运行手册的最近参考改为 `v{{VERSION}}`（2026-12-30），补充 `0.1.4` 交付摘要与 `v0.1.3` 历史行；更新兼容性文字为当前正式版 `v{{VERSION}}` 及 `v0.1.0` 至 `v0.1.3`；修正此前遗留的 `v0.1.1` 当前文档/迁移示例表述为当前版本占位与 `v0.1.3` 上一正式版；运行手册示例日期改为 `2026-12-30`。
- `docs/templates/DETAIL.md.tmpl`、`DETAIL.en.md.tmpl`：当前版本行通过 `{{VERSION}}` 占位更新；插件能力描述沿用 T-0022 已同步的双语内容。
- `scripts/validate-docs.mjs`：当前版本与标签/资产名仍由 `package.json` 派生；文档 claim 日期常量补入 `2026-12-30`（当前）与 `2026-12-29`（上一正式版），既有 `2026-12-28`、`2026-12-27`、`2026-12-26` 历史日期保留。
- 运行 `node scripts/doc-version.mjs`，由模板重新生成 `README.md`、`README.en.md`、`docs/usage.md`、`docs/usage.en.md`、`docs/DETAIL.md`、`docs/DETAIL.en.md`、`CONTRIBUTING.md`、`CONTRIBUTING.en.md`；`--check` 输出 `docs: current version references match package.json (0.1.4)`。
- 双语 `docs/architecture.md`、`docs/architecture.en.md` 由 T-0022 更新的架构与运行手册/兼容性内容已核对，无当前版本字面量需要改写；其余包内/历史文档未发生与本任务无关的改动。

### 3. 任务记录

- `docs/tasks/INDEX.md` 保留 T-0022 并登记 T-0023。
- 新建 [TASK.md](TASK.md)、[SPEC-001.md](SPEC-001.md)、[PLAN-001.md](PLAN-001.md)、本报告与更新后的 [PROGRESS.md](PROGRESS.md)。
- T-0022 的 TASK/PROGRESS 各追加一条承接记录，说明其未提交代码、测试、文档与 `CHECKPOINT-001.md` 由 T-0023/0.1.4 候选整体承接，既有实施与复核结论保持原样。

## 验证证据

环境：Windows x64；项目 bundled Node.js `v24.22.3` 与 bundled pnpm `11.28.5`（运行时目录），通过系统临时目录的 `pnpm.cmd` shim 调用 bundled pnpm；宿主测试开发依赖 DSH `0.3.0-rc.5`。以下为本报告作者实际执行的命令与结果，时间为 2026-12-30。

### 完整命令

```powershell
# PATH 前置：临时 pnpm shim + bundled node/bin
pnpm verify
# 实际退出码 0；日志 .tmp/t0023-verify.log（末尾标记 [t0023 verify exit code: 0]）
```

| 阶段 | 实际结果 |
| --- | --- |
| `pnpm format:check` | `Checked 98 files ... No fixes applied.`，退出 0。 |
| `pnpm lint` | 退出 0；输出 208 条 warnings（已有诊断，非本次放宽或跳过；修改的 `tests/release/changelog.test.ts`、`scripts/validate-docs.mjs` 定向 Biome format 检查通过）。 |
| `pnpm typecheck`、`pnpm build` | 退出 0（完整链继续执行到后续阶段）。 |
| `pnpm test:coverage` | 37 个文件、1164 项通过；语句 96.17%、分支 91.55%、函数 97.45%、行 98.06%（门槛：行/分支各 90%）。 |
| `pnpm test:docs` | 2 个文件、33 项通过。 |
| `pnpm test:host` | 4 个文件、50 项通过（DSH `0.3.0-rc.5`）。 |
| `pnpm docs:render` | 8 张 PNG 实际渲染并验证通过（中英文 README 各 4 张），输出 `docs:render: OK — 8 diagrams rendered and validated`；未跳过 Mermaid 实际渲染。 |
| `pnpm pack:check` | `verify-pack: OK — dsh-fortisloop-0.1.4.tgz (44 files)`。 |
| `pnpm release:verify` | `verify: OK`；`tag: v0.1.4`、`package version: 0.1.4`、`prerelease: false`、`title: DSH-FortisLoop v0.1.4`、资产名 `dsh-fortisloop-0.1.4.tgz` 与 `dsh-fortisloop-0.1.4.tgz.sha256`、中英说明一致。 |
| `pnpm eval:offline:check` | 退出 0，实际打印 11 个合成任务的离线评测表；只说明脚本化离线探针，不是真实模型准确率、费用或延迟。 |

### 定向与辅助验证

- 完整验证前曾运行 `pnpm exec vitest run tests/release tests/docs --reporter=dot`：8 个文件、219 项通过（日志 `.tmp/t0023-targeted-release-docs.log`）。
- `node scripts/doc-version.mjs --check`：`docs: current version references match package.json (0.1.4)`，退出 0（之后完整 `test:docs` 也再次通过）。
- `git diff --check`：退出 0（最终检查未输出空白错误）。

### 离线发布 preview

```powershell
pnpm release:preview --out-dir .tmp/release-preview
```

- 退出码 0，输出位于 `.tmp/release-preview/release-plan.json` 与 `.tmp/release-preview/release-notes.md`；日志 `.tmp/t0023-release-preview.log`。
- `release-plan.json` 内容：`package: dsh-fortisloop`、`version: 0.1.4`、`tag: v0.1.4`、`prerelease: false`、`title: DSH-FortisLoop v0.1.4`、`notesFile: release-notes.md`、`assets: ["dsh-fortisloop-0.1.4.tgz", "dsh-fortisloop-0.1.4.tgz.sha256"]`。
- `release-notes.md` 与 `tests/release/fixtures/v0.1.4-release-notes.md` 逐字节一致（二者 SHA-256 均为 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`）；`release-plan.json` SHA-256 为 `d6ebf4a3246c6d0f14792a138b0b01db3eca7dc2704e4e3860d2d51065030a6a`。

## 候选可冻结证据

- `git rev-parse HEAD`：`9b7a9b92418531206cdbccb7e7dfedfe56214298`；`git log -1` 仍为 `docs: render current versions from unified templates`（2026-12-29 17:58:37 +0800）。本任务未创建提交或标签；`git tag --list v0.1.4` 为空。
- 最终 `git status --porcelain=v1 --untracked-files=all`：69 个条目，其中 43 个已跟踪文件修改、26 个未跟踪条目（含 T-0022/T-0023 任务目录、本报告与新增 fixture）；`git diff --stat` 为 43 个已跟踪文件、1910 行新增、433 行删除（包含 T-0022 与本次对已跟踪文件的改动，不包含未跟踪文件）。全部仍是本地未提交变更。
- 候选实施文件清单指纹：对 `git status` 中除 `docs/tasks/` 外的 52 个修改/未跟踪文件按路径排序后，对“路径 + NUL + 文件字节”计算 SHA-256，结果为 `2e53e84e309b3b45fb747a94a7669adf75429d39c76ec6c6cc54b3c211fee038`，存于 `.tmp/t0023-candidate-files.sha256`。这是本次候选冻结的辅助证据，不是 Git 对象、签名或审查结论。
- 关键文件哈希：`package.json` `bf888ece896f48b6404c1ece76cbf0762f284fa562c524ccba90d3b4a2870f91`；`tests/release/fixtures/v0.1.3-release-notes.md` `65e56eb0d757cfced00ace736fa2b00a71cf95ebc15925d60a195c22d9d988ed`；`tests/release/fixtures/v0.1.4-release-notes.md` 与 preview `release-notes.md` `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`；preview `release-plan.json` `d6ebf4a3246c6d0f14792a138b0b01db3eca7dc2704e4e3860d2d51065030a6a`。
- 证据文件：`.tmp/t0023-verify.log`、`.tmp/t0023-targeted-release-docs.log`、`.tmp/t0023-release-preview.log`、`.tmp/release-preview/release-plan.json`、`.tmp/release-preview/release-notes.md`、`.tmp/t0023-candidate-files.sha256`（均在本机工作树，`.tmp` 被 Git 忽略）。

## 设计选择与与计划的差异

- 沿用项目的 `{{VERSION}}` 单一来源渲染机制：只改 `package.json.version` 与含版本语义的模板，再由 `docs:version` 生成 Markdown；当前日期 `2026-12-30` 为候选记录日期，若实际发布日期跨日，发布负责人须在发布前核对两份 CHANGELOG、`v0.1.4` fixture 和发布测试日期。
- `v0.1.3` 从“当前版本”转为历史版本时保留其 fixture 原文与哈希，并在 README/使用指南/贡献指南中补充历史摘要；这是文档历史可追溯性的必要调整，不是改写已发布说明。
- 顺带修正了 T-0021 阶段遗留的贡献指南中两处 `v0.1.1` 当前文档/迁移日期描述；属于当前版本文档一致性修复，不改变历史发布记录。
- 没有新增功能或修改 T-0022 实现逻辑；完整验证未发现需要修改代码或测试契约的问题，因此未做失败修复轮次。
- 预期与实际一致：完整 `pnpm verify` 一次通过（退出 0），未出现需要跳过或削弱检查的情况。

## 限制、未执行事项与剩余风险

- **未执行**：commit、tag、push、`gh release`、`release:publish`、npm publish 或任何远端/联网发布；未在真实 Git 远端核对；未创建/移动标签或改写已发布历史。发布 workflow 未触发。
- **未执行独立审查或最终验收**：本报告只是实施与自检证据；候选仍需独立 reviewer 评审，并由获授权负责人在最终内容上按项目流程决定发布。
- 活动 profile、已安装插件副本和用户配置未改动；工作树候选不会自动共享到其他 worktree。
- `docs:render` 已实际渲染 8 张 Mermaid PNG，但未做人工深浅背景/可读性目视检查；T-0022 已有真实宿主/Desktop 探针证据，其边界仍适用，本任务未重新执行已安装宿主探针或真实模型请求。
- `eval:offline:check` 只使用 11 个合成任务和脚本化判断，不能代表真实模型判断质量、提供方费用或延迟。
- 未生成正式的 `dist/release` 发布压缩包与 `.sha256` 文件；`pack:check` 仅用临时打包验证 44 个文件和元数据，发布 preview 是离线计划/说明生成。正式资产由获授权发布流程产生。
- 候选可冻结哈希是本地辅助清单指纹，依赖最终工作树内容；后续任何已列出文件的变化都会使其失效，需重新验证和重新记录。
