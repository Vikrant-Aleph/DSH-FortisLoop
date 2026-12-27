# T-0007 · 发布准备 0.1.0-beta.6

依据：`v0.1.0-beta.5` 之后工作树累积了两批用户可见功能，需要在 `0.1.0-beta.6` 中一并交付：T-0006 的主 Agent 操作送审提示（`fortisloop-action-review`，含既有 8 项宿主测试）与本轮的 T-0007 多 Agent 协作被动验收触发门控（`src/index.ts`、`src/core/controller.ts`、`src/core/evidence.ts` 已实现，单元测试与 6 项新宿主测试；现有加新宿主测试共 14 项、2 个文件）。T-0006 任务目录保持原样，本任务只引用说明它随 beta.6 发布。

## 目标

把项目版本、双语发布说明、必要用户与贡献者文档、文档校验器与发布契约同步到 `0.1.0-beta.6`，并保留 `v0.1.0-beta.1` 至 `v0.1.0-beta.5` 的已发布历史、发布说明 fixture 与版本归因不变。本任务只做发布准备，不是发布本身。

## 范围

- 只修改版本、文档、校验器、发布测试与任务记录；不改 `src/**` 或任何测试逻辑（仅将 `tests/host/fortisloop-host.test.ts` 的打包 tarball 名称断言从 `beta.5` 更新为 `beta.6`，不改变断言强度）。
- 同步范围：`package.json`、`CHANGELOG.md` 与 `CHANGELOG.en.md`、`README.md` 与 `README.en.md`、`CONTRIBUTING.md` 与 `CONTRIBUTING.en.md`、`docs/{usage,architecture,DETAIL}*.md`、`scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/release/helpers.ts`、`tests/release/changelog.test.ts`、新增 `tests/release/fixtures/v0.1.0-beta.6-release-notes.md`、`tests/host/fortisloop-host.test.ts` 版本断言、`docs/tasks/INDEX.md` 与本目录的 `TASK.md`、`PROGRESS.md`。
- 不修改 `docs/tasks/T-0006-action-review/`、`docs/tasks/T-0001` 至 `T-0005` 等历史任务记录，不修改 `tests/release/fixtures/` 中 beta.1 至 beta.5 的已发布快照，不改 beta.5 及更早的 CHANGELOG 历史小节。
- 不提交、不推送、不打标签、不发布、不安装依赖，不运行全量 `pnpm verify`、`pnpm test:host` 或 `pnpm build`；完整验证与发布由负责人及 integration-verify 后续执行。

## 验收标准

- `package.json` 版本为 `0.1.0-beta.6`；发布脚本以 `v0.1.0-beta.6` 离线生成双语说明，`tests/release/fixtures/v0.1.0-beta.6-release-notes.md` 与提取结果逐字节一致。
- 中英 `CHANGELOG` 保留空的 `## [Unreleased]` 占位；新的 `## [0.1.0-beta.6] - 2026-12-27` 含 `### 新增` / `### Added` 的操作送审提示条目，以及 `### 变更` / `### Changed` 的多 Agent 被动验收说明（2 条目、2 子标题）。说明必须涵盖 8/7 预算、配置和其他策略不变，不夸大平台或真实模型验证；结算通知不当作新的用户需求。beta.5、beta.4、beta.3、beta.2、beta.1 历史小节逐字不变。
- README、usage、architecture、DETAIL、CONTRIBUTING 的双语版本引用与历史归因准确：beta.6 当前；beta.5 是修正 beta.4 版本归因的上一版；beta.4 含排障修正、按需 Mermaid CLI 与 `node_modules` 优化；beta.3、beta.2、beta.1 保持原有历史描述。
- `docs/usage` 与 `docs/architecture` 双语说明何时暂缓与恢复验收、验收期间依据变化如何使结果过期/作废，以及新门控的限制；仅根 `agent/turn-stopping` 触发，不额外调用模型或定时轮询，8/7 预算、`enabled` 配置与操作送审提示不变，不聚合子 Agent 自己的工具与测试证据。
- 文档契约与发布测试覆盖 beta.6 版本、两批功能的发布说明事实、全部历史 fixture 与历史小节、beta.5 归因不误写；`node scripts/validate-docs.mjs`、`pnpm test:docs`、`pnpm test:release` 通过。
- 任务记录如实标明候选状态与未完成的全量验证和发布事项，不伪造发布证据。

## 当前状态

**候选准备中；已同步版本、双语说明、文档与发布契约，并完成文档/发布套件自检；待 integration-verify 完成完整验证，待负责人按流程提交、打标签并发布。** 本任务未执行发布，也未回填发布报告；后续发布报告由负责人补充。
