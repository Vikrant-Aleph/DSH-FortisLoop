# T-0006 · 不可逆操作前送审与操作后修改先确认

依据：用户附件 `DSH-FortisLoop-action-review.md`。只在插件启用时为运行时主 Agent 补充两条提示，其他行为以仓库当前实现为准。task-3 实现提示词，task-4 做宿主验证，task-5 同步说明与记录，task-6 集成复核并回填最终结果。

## 需求

1. 执行发布版本、部署上线、对外发送等难以撤回的操作前，主动将当前工作成果及相关证据提交验收并等待结果，并告知尚未执行的操作（待执行本身不算遗漏）；当前内容通过验收后，才按用户原授权执行。会自动触发发布的版本标签须在推送前送审。
2. 操作执行后，若后续验收发现还需修改，立即暂停自动返工，向用户说明已执行的操作、发现的问题和建议的修改并等待明确答复；答复前不修改也不重复执行。同意继续修改只涵盖已说明的问题；再次发布、重新部署或再次发送须另行明确同意，不自行递增版本号。

## 范围与验收

- 仅改运行时主 Agent 的提示词接入与必要说明；不新增工具、路由或手动送审 API，不拦截工具调用，不改变原有停止时验收、预算、权限、版本与发布流程，不修改已发布内容。
- 验收：启用时主 Agent 的初始与后续请求包含该提示，关闭时不包含；验收子 Agent 不获得该提示；原有停止时验收、预算与权限行为及既有断言不倒退；相关测试和完整验证有实证。
- 中英文 `CHANGELOG` 的 `Unreleased` 各一条用户可见说明；发布测试与 `docs/tasks/INDEX.md` 同步。

## 最终状态（task-6 集成复核已完成）

- task-5 已同步 `CHANGELOG.md`、`CHANGELOG.en.md`、`tests/release/changelog.test.ts`、`docs/architecture.md`、`docs/architecture.en.md`、`docs/tasks/INDEX.md` 与本文件；自检 `pnpm exec vitest run tests/release/changelog.test.ts tests/docs` 通过 3 个文件 / 57 项，`pnpm exec biome format tests/release/changelog.test.ts` 通过。
- **结论**：task-6 集成复核与自检通过，`pnpm verify` 退出码 0，未发现阻塞问题。本记录只回填复核结果，不代表独立审查、正式发布或真实发布/部署/发送演练。

### 改动摘要

- `src/core/prompt.ts`：新增 `ACTION_REVIEW_SYSTEM_PROMPT`，含“不可逆操作前主动送审”与“操作后如需修改先询问用户”两条规则；既有 `VERIFIER_SYSTEM_PROMPT` 与验收输入构建未改。
- `src/index.ts`：新增 `registerActionReviewPrompt`；仅当 `resolved.enabled` 为真时，通过 Cordis 可选 `ctx.inject(['systemPrompt'])` 注册 `fortisloop-action-review` 提示段（order 700，`interpolate: false`），且仅当 `isMainAgentHeader(session.header)` 为真时返回规则文本。未新增工具拦截、手动送审路由或 API；未改 `agent/turn-stopping` 控制器、预算、权限、版本与发布流程。
- `tests/host/fortisloop-host.test.ts`：真实 DSH Agent Loop 启用场景中，4 次主 Agent 请求（初始与后续，含 FortisLoop 反馈后的请求）的系统角色文本均断言含提示标记与关键规则短语；2 次验收子 Agent 请求、1 次侧聊请求、`enabled: false` 的 2 次主 Agent 请求均断言不含该标记；既有停止时验收、预算与状态断言保留并通过。
- `tests/release/changelog.test.ts`：更新中英文 `Unreleased` 的标题、条目计数与要点断言。另 5 个追踪文件为 `CHANGELOG.md`、`CHANGELOG.en.md`、`docs/architecture.md`、`docs/architecture.en.md`、`docs/tasks/INDEX.md`。追踪文件 diff 共 9 个文件（+143/-7）；本 `TASK.md` 为未追踪新文件，未新建 `IMPLEMENTATION` 文件。

### 实际验证（2026-12-27 16:42:27–16:43:06 +08:00；Node v24.22.3 / pnpm 11.28.5）

按领导给定 PATH 前置（`fl-tools` 与 Node 24.22.3）运行完整 `pnpm verify`，退出码 0：

- `format:check` 通过（61 个文件，无修复）；`lint` 通过（0 error，40 warning + 1 info；4 个改动的源码/测试文件中仅 host 测试有 7 个既有 `noNonNullAssertion` 警告、均不在新增行，其余诊断位于未改文件；定向复查 4 个改动文件退出码 0、7 warnings）；`typecheck`、`build` 通过。
- `test:coverage`（unit/integration/release）：20 个文件 / 449 项通过；总覆盖率 statements 97.66%、branches 93.61%、functions 98.43%、lines 99.29%；其中 `prompt.test.ts` 34 项、`changelog.test.ts` 36 项通过。
- `test:docs`：2 个文件 / 21 项通过；`test:host`：1 个文件 / 8 项通过（加载 npm 打包产物的真实 DSH Agent Loop）。
- `docs:render`：4 张图渲染并校验通过；`pack:check`：`dsh-fortisloop-0.1.0-beta.5.tgz`，39 个文件；`release:verify`：tag 与版本 v0.1.0-beta.5、双语发布说明一致；`eval:offline:check` 通过；`git diff --check` 无输出。

行为复核对照 diff 与宿主测试：主 Agent 初始/后续请求均含新提示段，验收子 Agent、侧聊、`enabled: false` 均无；提示段仅启用时通过可选 `systemPrompt.section` 注册。既有停止时验收、预算、权限相关实现未改，既有测试断言全部保持通过。中英文变更日志只描述 `Unreleased` 提示词软约束，并明确不拦截工具调用；架构说明明确无手动送审 API、不替代停止时验收、预算与权限不变，与 diff 和测试一致。

### 限制与未决事项

- 两条规则是主 Agent 系统提示的软约束：插件不拦截工具调用，也没有独立手动送审 API；模型是否遵守无法由自动测试保证，本次未测量模型遵守率，也未执行真实发布、部署或对外发送演练。
- 提示段依赖 Host 可选的 `systemPrompt` 服务；缺少该服务时插件仍可运行，但不会注入此段。本次只在仓库依赖与宿主测试环境（`@deepseek-ai/dsh-*` 0.3.0-rc.5）实证，未在声明支持范围内的其他 DSH 版本或真实 GUI 中实机验证。
- 宿主测试以提示标记与关键短语断言规则文本，未做整段逐字快照；提示词中“验收不可用或未定论时暂停、沉默不视为通过”是规则 1 等待验收结果的保守补充，不引入系统级行为。既有 lint 尚有 40 个非阻塞 warning + 1 info（含 host 测试 7 个不在新增行的既有非空断言警告），本次未处理。
- 验证后只清理本次生成的 `coverage/` 内除 `coverage-summary.json` 外全部内容与 `tests/.tmp`；`.tmp/` 内 15 个既有 `IMPLEMENTATION-*.md` 保留。未安装依赖、未访问网络、未执行 Git 写操作、未 push/tag/release、未改版本；`git status` 仍只为上述 9 个已修改追踪文件与未追踪的任务目录。提示词为软约束，不保证模型执行。

## 交付去向（发布后追加）

- T-0006 的操作送审提示已随 `v0.1.0-beta.6` 交付并发布（发布提交 `b47d577801718f2dfe7598e792d89da5814a5741`，附注标签 `v0.1.0-beta.6`，GitHub Release [v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)）。该版本同时包含多 Agent 协作被动验收门控；最终验证、独立预发布审查 PASS、发布证据与残余限制见 [T-0007 实施报告](../T-0007-release-0.1.0-beta.6/IMPLEMENTATION-007.md)。本段仅追加交付去向，不改写上方 2026-12-27 的当时核验事实。
