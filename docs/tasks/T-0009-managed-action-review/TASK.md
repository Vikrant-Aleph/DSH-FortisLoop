# T-0009 · 托管主动验收：双语文档、校验与未发布记录

> 类型：文档、契约测试与未发布变更记录。只在本文与 `PROGRESS.md` 记录目标、实际修改、验证与未决事项，不新建 `IMPLEMENTATION` 文件。状态：未提交工作区；**未发布**，不是发布说明。

依据：用户本轮要求“我希望所有的验收都应该有 FortisLoop 状态行，并且行为和权限一样。”上一轮 T-0008 的文档与契约仍把主动送审写成“普通独立子 Agent、不是插件托管、无 FortisLoop 行、不计预算/不写日志”。本轮按已实现的 backend/client 与真实 Host 测试重写当前用户文档和校验，并明确区分未发布开发源码与已发布的 `v0.1.0-beta.6`。

## 目标

- 把“所有验收共享 FortisLoop 托管状态/行为/权限”写进中英 README、架构、使用指南、插件详情与贡献指南：两个入口（停止时自动验收、不可逆操作前主动验收）共用独立 verifier 子 Agent、五类 verdict、本地测试门槛、`FortisLoop` 状态行与日志/metrics、每轮 8 次验收预算与权限边界；差异只在触发方式与结果交付（自动 steer vs 工具结果）。
- 准确说明未发布开发源码的新事实：主 Agent 专用 `fortisloop_action_review`（`action`/`target`/`candidate`）、`pendingAction` 不可信待审快照、主 Agent/root 权限与普通子 Agent/侧聊/verifier 继承边界、`trigger:'action'` 与 `callId` 状态/日志、按 `callId` 的同步行、共享 `reviewCount` 且不改 `steerCount`、不自动 steer、未启动/已启动错误区分、PASS 仅批准精确候选而非任务完成、提示词软约束与非拦截。
- 在 README、架构、usage、DETAIL 与 CHANGELOG `Unreleased` 标注未发布；保留 `v0.1.0-beta.6` 已发布资产、标签与历史逐字不变，不把新工具算入 beta.6。
- 更新 `scripts/validate-docs.mjs` 与 `tests/docs/**`：替换旧反事实断言，加入新事实必需 token、图 3 新标签/结构及旧 “No FortisLoop row / active 无预算” 说法的 fail-closed 校验；保持每 README 4 张 Mermaid、双语结构、图配色与渲染检查。
- 更新 `tests/release/changelog.test.ts` 的 `Unreleased` 断言（非空、2 条/2 子标题、关键事实），保持已发布 fixture/历史断言不变。
- 记录 T-0009 并给 T-0008 加历史取代说明；不提交、不推送、不发布、不安装依赖、不改版本/发布 fixture/src/client/host/package.json。

## 事实基线（实现由其他任务完成，本任务只写文档与契约）

- `src/index.ts`：仅 `enabled` 时通过可选 `tools` 服务 scope 注册原始 `ToolDefinition` `fortisloop_action_review`，`inject = []`、不引入 `dsh-tools` 运行时；`guard`/`execute` 要求主 root Agent 的原生直接调用（拒绝 `exec.parent` 的 PTC 嵌套）；其它 Agent 经 `tools.restrict({ deny: [...] })` 只排除该控制工具；提示经可选 `systemPrompt.section` 在 `ACTION_REVIEW_SYSTEM_PROMPT` 与 `ACTION_REVIEW_UNAVAILABLE_SYSTEM_PROMPT` 间切换；`enabled:false` 无工具、无提示、无状态。
- `src/core/evidence.ts`、`prompt.ts`、`types.ts`：`buildActionReviewSnapshot` 复用被动快照、去掉 `deliverable`、附加不可信 `pendingAction`；`VERIFIER_SYSTEM_PROMPT` 增加仅含 `pendingAction` 时的授权门规则；字段顺序 requirements→priorClarifications→pendingAction→objectiveEvidence→artifacts→deliverable（仅被动回答任务）；`PublicStatus` 新增可选 `trigger`/`callId`。
- `src/core/controller.ts`、`feedback.ts`：独立 `handleActionReview` 与被动入口共享 `(sessionId, turn)` 的 `reviewCount`（每轮 8 次），主动一次耗 1、不改 `steerCount`、不自动 steer；主动 PASS/INCOMPLETE/UNVERIFIED/BLOCKED/error 不改被动等待标志；澄清复用同一 ledger；错误/取消/失效有终态且不发布 PASS，已开始尝试不退次数；未启动不发布状态、不耗预算、不写 metrics；状态日志主动附加 `trigger=action callId=...`，metrics/attempt 共享序号。
- `client/client.js`：停止时 8 个槽位、历史与 `turnTail` 只取 completion（过滤 `trigger === 'action'`）；新增 `fortisloop-action-status` Chat 节点，匹配 `tool/call` 的 `fortisloop_action_review`（`callId` 为 context id、`anchorSeq = tool/call.seq + 0.06`、始终 visible、初始 `settled: false`）并匹配 `tool/result`（`message.toolCallId` 同一 `callId` 的 update）只标记 `settled`，不移动锚点。按 `callId` 取 reviewing/终态；被覆盖或清除时视图为空。启动前首次状态路由的空 `history` 不算未启动：工具调用进行中且尚未 `settled` 时继续轮询到 reviewing/终态；`tool/result` 标记 `settled` 后仍无历史才隐藏并停止，仍在 reviewing 继续到终态，已有终态即停止。文案与展开活动复用同一组件。（后续验收发现的启动时序修复，2026-12-28 补记。）
- 真实 Host 测试：当前 3 个文件 / 20 项（原 8 + 门控 6 + 主动验收 6），任务输入记录为 20/20 通过（DSH `0.3.0-rc.5`）；主 Agent 专用工具/权限继承、reviewing→PASS→假不可逆工具仅原授权内执行→随后被动验收 PASS（共享 attempt 1→2）、INCOMPLETE 无自动 steer 仍随后被动 PASS、invalid-json 的 isError/error 状态后仍被动、enabled:false 无工具/提示、后台 child 运行中 gate defer 不耗预算，均由 `tests/host/fortisloop-action-review.test.ts` 覆盖。
- 当前已发布 `v0.1.0-beta.6` 资产不含本功能；`package.json` 版本保持 `0.1.0-beta.6`。

## 实际修改（详见 PROGRESS.md）

- `README.md`、`README.en.md`：简介/安装/发生过程/一次验收/“两种验收，共享 FortisLoop 托管”/不可逆操作与图 3/多 Agent 并行/配置关闭/费用隐私/FAQ（新增“主动送审会显示 FortisLoop 状态行吗？”）全部改为共享托管事实并标注 Unreleased；4 图/README 保留（图 3 重写）。
- `docs/architecture.md`、`docs/architecture.en.md`：新增“托管主动验收（未发布）”小节，更新快照、协议、控制器、失败、数据边界、状态路由/客户端、日志、门控与兼容性（20/20、3 文件）；保留多 Agent 门控、证据续轮与预算 invariants；列出 L4 限制（仅原生直接调用、未发布、真实 GUI 未验、仅 rc.5、API fallback、模型可绕过、共享预算影响、不聚合子 Agent 记录）。
- `docs/usage.md`、`docs/usage.en.md`：重写 `proactive-vs-passive` 章节与相关兼容/安装/排障/错误码/日志/费用隐私/限制；状态行、日志、错误码与新预算共享按源码表述。
- `docs/DETAIL.md`、`docs/DETAIL.en.md`：旧“主动送审不是托管/无行/不计预算”改为未发布托管工具、共享状态/预算/权限。
- `CONTRIBUTING.md`、`CONTRIBUTING.en.md`：README 四图说明、工具/权限/active 状态契约、测试分层与宿主计数 20/3、文档同步契约。
- `CHANGELOG.md`、`CHANGELOG.en.md`：仅替换 `## [Unreleased]` 为 Added/Changed（中英各 2 条/2 子标题），beta.6 及更早逐字不改。
- `scripts/validate-docs.mjs`：新增 `STALE_ACTION_REVIEW_PATTERNS` 与 `find/validateStaleActionReviewWording`；更新 README H2/FAQ key、图 3 labels/foreign、README/usage/architecture/CONTRIBUTING/DETAIL 必需 token 与 20/3 计数；移除旧反事实必需 token。
- `tests/docs/contract.test.ts`、`tests/docs/render-diagrams.test.ts`、`tests/release/changelog.test.ts`：重写对应契约断言与 fail-closed 用例；测试文件 release fixtures、历史断言、版本断言不改。
- `docs/tasks/INDEX.md`、`docs/tasks/T-0009-managed-action-review/**`、`docs/tasks/T-0008-active-review-readme/TASK.md`：任务记录与历史取代说明。

## 非目标与边界

- 不改 `src/**`、`client/**`、`tests/host/**`、`tests/unit/**`、`tests/release/fixtures/**`、`tests/release/helpers.ts`、`package.json`、版本号、发布脚本/工作流、`locale/**` 或安装状态；不创建 `IMPLEMENTATION`。
- 不提交、不推送、不创建/移动标签、不发布 GitHub Release/npm、不安装依赖；`v0.1.0-beta.6` 发布资产与校验值不变。
- 不声称已做尚未实际运行的全量 `verify`、`test:host`、`build`、`test:coverage` 或发布验证；本任务实际运行结果只记在 PROGRESS.md，lead 的集成验证另补。

## 验收标准

- 当前中英 README/docs/validator/契约无 T-0008 旧反事实残留；新工具、权限、状态行、共享预算、不自动 steer、PASS 范围与未发布标注在必需 token 与 fail-closed 用例中可被检出。
- `node scripts/validate-docs.mjs`、`pnpm test:docs`、`pnpm test:release`、`pnpm docs:render` 实际通过；改动的 ts/mjs 已格式化；`git diff --check` 通过；工作树仍只含本轮授权范围内的未提交修改与 T-0009 记录。
