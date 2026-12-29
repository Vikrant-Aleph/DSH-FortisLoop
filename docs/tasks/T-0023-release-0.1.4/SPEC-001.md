# SPEC-001 · DSH-FortisLoop 0.1.4 发布候选规格

## 目标

1. 以 `package.json.version = 0.1.4` 为唯一版本来源，把当前版本双语文档、安装示例、徽章文字、使用指南、发布运行手册、兼容性文字、模板、测试契约与文档 claim 常量从 `0.1.3` 更新到 `0.1.4`，并运行 `docs:version` 生成 Markdown。
2. 将 `CHANGELOG.md` 与 `CHANGELOG.en.md` 中 `## [Unreleased]` 的实际交付内容迁入 `## [0.1.4] - 2026-12-30`，保留空 `## [Unreleased]` 占位；同步发布测试与 `tests/release/fixtures/v0.1.4-release-notes.md`。`v0.1.3` 及更早 fixture 只作为历史，原文不改。
3. 核对双语 README、使用指南、插件详情、架构说明与模板一致，无旧“当前版本”误留，历史版本说明保持可追溯；仅将旧当前版本在兼容性表和运行手册中转成历史行。
4. 在 bundled Node/pnpm 环境真实运行完整 `pnpm verify`，包含 Mermaid 实际渲染、覆盖、宿主、打包、发布校验与离线评测；不削弱断言或跳过测试。
5. 运行离线发布 preview，确认 `v0.1.4`、非 prerelease、资产 `dsh-fortisloop-0.1.4.tgz` 与 `dsh-fortisloop-0.1.4.tgz.sha256`；把候选证据持久化到本任务实施报告。

## 非目标

- 不 commit、tag、push，不调用 `gh release` 或 `release:publish`，不发布 npm，不联网发布。
- 不修改活动 profile、用户配置、已安装插件副本或已发布历史版本；不创建独立审查报告。
- 不改变 T-0022 已交付功能的行为范围；本轮只做版本、文档、夹具、测试契约与候选验证所需的最小同步。若完整验证发现失败，只做最小根因修复并重新验证。

## 验收标准

- `package.json` 的 `version` 为 `0.1.4`；`node scripts/doc-version.mjs --check` 报告当前版本引用与 `package.json` 一致。
- 两份 CHANGELOG 的标签集合一致，包含 `Unreleased`、`0.1.4`、`0.1.3`、`0.1.2`、`0.1.1` 及全部历史版本；`Unreleased` 为空；`0.1.4` 正文非空且中英文条目一一对应。
- `v0.1.3-release-notes.md` 字节不变（SHA-256 `65e56eb0d757cfced00ace736fa2b00a71cf95ebc15925d60a195c22d9d988ed`）；`v0.1.4-release-notes.md` 与从 CHANGELOG 提取的双语说明逐字节一致。
- 发布与文档测试通过；当前版本文档中的版本、下载文件名、兼容性声明与历史区分准确。
- 完整 `pnpm verify` 退出码 0，输出真实证据（测试文件/用例数、覆盖率、渲染图数、打包文件数与发布校验）；`pnpm release:preview --out-dir .tmp/release-preview` 生成并核对 `release-plan.json`、`release-notes.md`。
- `IMPLEMENTATION-001.md` 记录实际修改、实际命令结果、限制与未执行事项；`git status` 显示候选变更仍在未提交工作树中，未出现任何标签/提交/发布动作。

## 关键边界

- 保留 T-0022 及其 `CHECKPOINT-001.md` 等所有未提交交付，不丢弃、不覆盖。
- 版本日期 `2026-12-30` 为本次候选记录日期；实际发布若跨日，发布负责人须在最终发布前核对 CHANGELOG、fixture 与测试日期。
- 本任务交付的是可验证可发布的本地候选，不等于独立审查通过、最终验收、代码集成或正式发布。
