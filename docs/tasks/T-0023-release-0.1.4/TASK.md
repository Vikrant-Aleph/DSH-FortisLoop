# T-0023 · 准备 DSH-FortisLoop 0.1.4 发布候选

状态：发布候选实施与本地完整验证完成，等待独立审查与负责人的发布把关；动态状态以 [PROGRESS.md](PROGRESS.md)、实际证据以 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md) 为准。候选尚未 commit、tag、push、创建 GitHub Release 或发布 npm；未改变活动 profile，未联网发布，未改写任何已发布历史版本。负责人转达用户已授权“确认无误后发布新版 0.1.4”；本次委派范围明确限定为把候选准备到可验证可发布状态，实际发布与独立审查由负责人另行把关，本记录不代表发布已完成。

## 依据与范围

- 基线：`main` 分支 HEAD `9b7a9b9`（`docs: render current versions from unified templates`）；开始时 `package.json` 版本为 `0.1.3`，`v0.1.3` 为最近已发布版本。工作树带有大量已验证但未提交的 T-0022 实现、测试、双语文档与任务记录，以及 `CHECKPOINT-001.md` 等，全部保留并属于本 `0.1.4` 候选。
- 承接关系：T-0022 的未提交交付（验收阶段识别、可选 `pending_action`、Chat 模式隔离、相关回归与文档）由本任务整体承接；[T-0022 TASK](../T-0022-fortisloop-verification-stages/TASK.md) 与 [PROGRESS](../T-0022-fortisloop-verification-stages/PROGRESS.md) 新增承接记录，历史实施与复核结论不改写。
- 目标版本：`0.1.4`，发布日期候选 `2026-12-30`。`package.json.version` 是唯一版本来源；标签为 `v0.1.4`（本任务不创建）。
- 详见 [SPEC-001.md](SPEC-001.md)、[PLAN-001.md](PLAN-001.md)。

## 非目标与约束

- 不执行 commit、tag、push、`gh release`、npm publish 或任何远端发布；不改动活动 profile、用户配置、已发布标签/资产或已发布历史说明。
- 不创建独立审查报告；独立审查由其他 reviewer 负责。
- 不削弱测试断言、不跳过检查；完整验证必须使用项目现有 bundled Node/pnpm 环境实际执行。
- 文档与任务记录均为当前工作树的未提交变更，不会自动共享到其他 worktree。

## 验收门槛

1. `package.json` 版本为 `0.1.4`，双语文档模板与生成结果一致，`pnpm docs:version --check`（或等价脚本）通过；当前版本引用、安装示例、徽章、使用指南、发布运行手册、兼容性文字、模板与测试契约同步为 `0.1.4`，历史版本说明可追溯。
2. 两份 `CHANGELOG` 的 Unreleased 实际交付条目迁入 `## [0.1.4] - 2026-12-30`，保留空 Unreleased 占位；`tests/release/fixtures/v0.1.3-release-notes.md` 保持原文，新增 `v0.1.4-release-notes.md` 与中英说明精确一致，发布测试适配。
3. 在项目 bundled Node/pnpm 环境运行完整 `pnpm verify`，所有检查真实通过；Mermaid 实际渲染按脚本执行；如失败则最小修复并重新完整运行。
4. 生成发布 preview，核对 `v0.1.4`、非 prerelease、`dsh-fortisloop-0.1.4.tgz` 与 `.sha256` 资产名，并保留输出证据。
5. 生成 `IMPLEMENTATION-001.md`，记录实际变更、命令、关键数字、测试结果、限制及“尚未 commit/tag/push/发布”；向负责人报告改动文件、验证证据、剩余风险与可冻结证据。
