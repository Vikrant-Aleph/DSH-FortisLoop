# T-0023 · DSH-FortisLoop 0.1.4 发布候选与正式发布

状态：**0.1.4 已实际发布为正式 GitHub Release**。发布提交 `a3195be666edc22b2cd12ec3ae2872e15473e42e`，附注标签 `v0.1.4`（标签对象 `0e3db806a11fd4a9a910861de7c5c4da1767d560`），Release id `502964307`，Release 工作流 run `52603980717`（run #11）completed/success；两个官方资产已下载并复核。动态状态以 [PROGRESS.md](PROGRESS.md) 为准；发布前候选证据见 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md) 与 [REVIEW-001.md](REVIEW-001.md)（发布后保留原文，不改写），实际发布结果与可验证证据见 [REPORT-001.md](REPORT-001.md)。npm 未发布；活动 profile 与已发布旧标签、旧资产、历史说明未改。发布后记录提交只更新任务记录并推进 `main`，不移动 `v0.1.4` 标签。

## 依据与范围

- 基线（候选阶段）：`main` 分支 HEAD `9b7a9b9`（`docs: render current versions from unified templates`）；开始时 `package.json` 版本为 `0.1.3`，`v0.1.3` 为最近已发布版本。工作树带有大量已验证但未提交的 T-0022 实现、测试、双语文档与任务记录，以及 `CHECKPOINT-001.md` 等，全部保留并属于本 `0.1.4` 候选。
- 承接关系：T-0022 的未提交交付（验收阶段识别、可选 `pending_action`、Chat 模式隔离、相关回归与文档）由本任务整体承接；[T-0022 TASK](../T-0022-fortisloop-verification-stages/TASK.md) 与 [PROGRESS](../T-0022-fortisloop-verification-stages/PROGRESS.md) 已有承接记录，历史实施与复核结论不改写。
- 目标版本：`0.1.4`，发布日期 `2026-12-30`。`package.json.version` 是唯一版本来源；正式标签为 `v0.1.4`。
- 实际发布：用户已明确授权发布 0.1.4；旧验收插件门槛已解除，且用户说明不再处理它。发布由 `release-execute` 子代理按授权提交、推送 `main`、推送标签并触发既有 Release 工作流；本任务随后基于其真实工具输出与只读核验补记发布结果，不重发、不创建新标签、不改动 Release 正文/资产。
- 详见 [SPEC-001.md](SPEC-001.md)、[PLAN-001.md](PLAN-001.md)、[REPORT-001.md](REPORT-001.md)。

## 正式发布结果

| 项目 | 已核实结果 |
| --- | --- |
| 发布提交 | `a3195be666edc22b2cd12ec3ae2872e15473e42e`，主题 `Release DSH-FortisLoop 0.1.4`，70 files changed（+5188/−433） |
| 附注标签 | `v0.1.4`，标签对象 `0e3db806a11fd4a9a910861de7c5c4da1767d560`，解引用指向发布提交；本地与远端一致 |
| 远端分支/标签 | 发布后、记录提交前 `origin/main` 指向发布提交，`origin` 的 `refs/tags/v0.1.4` 与 peeled 分别指向上述标签对象与发布提交；`v0.1.3` 标签对象 `463fe42ed918eb23de6e2b2a3ccf6fdd9833a85e` / peeled `fe9f9c3163021d5a67f95b62c6727fc60fe530f1` 未变 |
| Release 工作流 | [run 52603980717](https://github.com/Vikrant-Aleph/DSH-FortisLoop/actions/runs/52603980717)，run #11，`release.yml`，event push，head_branch `v0.1.4`，head_sha `a3195be…`，completed/success；唯一 job `Publish GitHub Release` success，steps 1–20 全部 success |
| GitHub Release | [v0.1.4](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4)，id `502964307`，标题 `DSH-FortisLoop v0.1.4`，`draft=false`、`prerelease=false`，published `2026-12-29T20:11:35Z`（UTC+8 为 `2026-12-30 04:11:35`） |
| 资产 | 恰好 2 个：`dsh-fortisloop-0.1.4.tgz`（633,089 bytes，SHA-256 `ba2fb623…85f5b`）与 `dsh-fortisloop-0.1.4.tgz.sha256`（91 bytes，SHA-256 `fe5a8fd1…e51c6f5`）；校验文件内容与 tarball 实算哈希一致 |
| 发布正文 | 与 `tests/release/fixtures/v0.1.4-release-notes.md` 逐字节一致，UTF-8 SHA-256 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`（1479 字符） |
| npm | 未发布；只读 registry 核对 `dist-tags.latest` 仍为 `0.1.3`、`versions` 中无 `0.1.4` |

## 非目标与约束

以下为候选阶段约束（历史；实际发布随后由用户明确授权，按“正式发布结果”执行）：

- 不执行 commit、tag、push、`gh release`、npm publish 或任何远端发布；不改动活动 profile、用户配置、已发布标签/资产或已发布历史说明。
- 不创建独立审查报告；独立审查由其他 reviewer 负责。
- 不削弱测试断言、不跳过检查；完整验证必须使用项目现有 bundled Node/pnpm 环境实际执行。
- 文档与任务记录均为当前工作树的未提交变更，不会自动共享到其他 worktree。

发布后记录阶段的约束：

- 只新增/修改发布后任务记录，不改 `package.json` 版本、已发布文档版本字面量、`CHANGELOG`、发布夹具、源码、测试、release tag、GitHub Release 正文或资产。
- 不改活动 profile；不发布 npm；不调用 release 流程重发；不移动或复用 `v0.1.4` 标签；发布后记录提交只推进 `main`。
- 不重写 `IMPLEMENTATION-001.md`、`REVIEW-001.md` 或 T-0022 历史报告正文。

## 候选阶段验收门槛（已完成，历史）

1. `package.json` 版本为 `0.1.4`，双语文档模板与生成结果一致，`pnpm docs:version --check`（或等价脚本）通过；当前版本引用、安装示例、徽章、使用指南、发布运行手册、兼容性文字、模板与测试契约同步为 `0.1.4`，历史版本说明可追溯。
2. 两份 `CHANGELOG` 的 Unreleased 实际交付条目迁入 `## [0.1.4] - 2026-12-30`，保留空 Unreleased 占位；`tests/release/fixtures/v0.1.3-release-notes.md` 保持原文，新增 `v0.1.4-release-notes.md` 与中英说明精确一致，发布测试适配。
3. 在项目 bundled Node/pnpm 环境运行完整 `pnpm verify`，所有检查真实通过；Mermaid 实际渲染按脚本执行；如失败则最小修复并重新完整运行。
4. 生成发布 preview，核对 `v0.1.4`、非 prerelease、`dsh-fortisloop-0.1.4.tgz` 与 `.sha256` 资产名，并保留输出证据。
5. 生成 `IMPLEMENTATION-001.md`，记录实际变更、命令、关键数字、测试结果、限制及“尚未 commit/tag/push/发布”；向负责人报告改动文件、验证证据、剩余风险与可冻结证据。

## 发布后记录验收

1. 新建 [REPORT-001.md](REPORT-001.md)，记录实际发布提交、标签、Release、工作流、资产摘要与可验证证据；保留候选阶段 `IMPLEMENTATION-001.md`/`REVIEW-001.md` 原文。
2. 更新本 `TASK.md` 与 `PROGRESS.md`，使当前状态为“0.1.4 已实际发布”；按项目惯例在 T-0022 `PROGRESS.md` 追加一行最终发布交接，不改历史报告。
3. 运行文档校验（`doc-version --check`、`validate-docs`）、定向 `tests/docs` 与 `tests/release` 测试、`git diff --check`，记录真实结果。
4. 仅提交发布后任务记录并推送 `origin/main`；核对远端 `main` 推进且 `v0.1.4` 标签仍指向 `a3195be666edc22b2cd12ec3ae2872e15473e42e`，并观察该文档提交触发的 `ci.yml` 运行结果后回报负责人。
