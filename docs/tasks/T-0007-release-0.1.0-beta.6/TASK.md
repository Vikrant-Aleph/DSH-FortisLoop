# T-0007 · 多 Agent 被动验收门控与发布 0.1.0-beta.6

依据：`v0.1.0-beta.5` 之后需要交付两批用户可见能力：T-0006 的主 Agent 操作送审提示（`fortisloop-action-review`），以及多 Agent 协作下的被动验收触发门控。工作从发布准备进一步扩展为包含门控实现、测试、文档、发布验证、提交发布与发布后记录；最终范围以本文件与 [IMPLEMENTATION-007.md](IMPLEMENTATION-007.md) 为准。

## 目标与最终范围

1. **T-0006 操作送审提示**：主 Agent 在难以撤回的操作前先送审、操作后验收要求修改时先获用户确认；`ACTION_REVIEW_SYSTEM_PROMPT` 通过可选的 `systemPrompt.section` 仅在启用时为普通主 Agent 注入，不改工具拦截或验收子 Agent，不新增手动送审 API。T-0006 的 task-8/task-9 验证与记录随本版本交付。
2. **T-0007 多 Agent 被动验收门控**：在 `src/index.ts`、`src/core/controller.ts`、`src/core/evidence.ts` 实现仅根 `agent/turn-stopping` 的被动触发门控；相关子 Agent 及后代仍在工作时暂缓（不调用验收模型、不消耗 8/7 预算），结算结果由根 Agent 处理并再次准备结束时才整体验收；验收返回后 async `isCurrent()` 复核并在期间依据变化时丢弃过期结果；结算/消息续跑轮次可构建证据快照并锚定最近真实用户任务需求，连续 `taskTurns` 纳入中间处理轮次的根证据；不聚合子 Agent 自己的工具/测试/产物。新增单元测试与 6 项新宿主测试（A–F），保留既有 8 项宿主测试，共 14 项、2 个文件。
3. **0.1.0-beta.6 发布交付**：将 `package.json`、双语 `CHANGELOG`、发布说明 fixture、README、usage、architecture、DETAIL、CONTRIBUTING、文档校验器与文档/发布契约更新到 beta.6；保留 beta.1–beta.5 历史小节、fixture 与版本归因。候选完成 integration-verify 全量验证与独立预发布审查 PASS 后，由负责人提交、推送、打标签并发布 GitHub prerelease（非 npm）。

## 验收结果

- T-0006 提示词与 T-0007 被动门控实现、单元测试、14 项真实 DSH 宿主测试及候选 `pnpm verify` 均已完成并通过（证据见 `PROGRESS.md` 与 `IMPLEMENTATION-007.md`）。
- 候选经独立预发布复核 `pre-release-review` 返回 **PASS**（reviewed exact commit；独立重跑相关单元/发布/文档 11 个文件 / 357 项、真实 Host 2 个文件 / 14 项与离线 `release:verify` OK）；先送审 PASS，之后才 push/tag，符合 T-0006 操作规则。
- `v0.1.0-beta.6` 已发布：发布提交 `b47d577801718f2dfe7598e792d89da5814a5741`，附注标签对象 `7e90007fcb94f72b48231b2eda7e07c91d458b36`（解引用同一提交）；GitHub Release id `499481017`、URL <https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6>；预发布、非草稿，2 个资产与 SHA-256 已核对一致。CI `52102155738` 与 Release `52102164087` 均 completed/success。未发布 npm，已发布标签与资产未移动。
- 已发布说明与实现一致：仅根 Agent 停止边界触发，不额外调用模型或定时轮询；8 次验收 / 7 条自动修复反馈预算、`enabled` 配置、权限与操作送审提示不变；已知限制与残余见实施报告。

## 当前状态（发布后更新）

**已发布 `v0.1.0-beta.6`。** 发布后只更新 T-0007/T-0006 记录与本索引，不修改代码、测试、版本、CHANGELOG 或远端状态。本目录 `IMPLEMENTATION-007.md` 为发布后记录提交内容，不改变发布标签或资产；后续文档提交由 lead 推送。

详见 [执行记录](PROGRESS.md) 与 [实施报告 IMPLEMENTATION-007](IMPLEMENTATION-007.md)。
