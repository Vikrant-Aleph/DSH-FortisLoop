# T-0007 实施报告 · v0.1.0-beta.6

> 发布后记录：本报告在 `v0.1.0-beta.6` 已成功发布后生成，由 lead 作为后续 `main` 文档提交推送；不修改代码、测试、版本、CHANGELOG、标签或 Release 资产。

## 交付结果

- `v0.1.0-beta.6` 已发布，同时交付 T-0006 的**主 Agent 操作送审提示**与 T-0007 的**多 Agent 协作被动验收触发门控**。发布提交为 `b47d577801718f2dfe7598e792d89da5814a5741`（`chore(release): v0.1.0-beta.6`；33 files，+3666/−208，包含新增 `tests/host` 3 个文件、新增 `tests/unit/passive-gate.test.ts`、beta.6 fixture 与 T-0006/T-0007 记录），`main` 已与 `origin/main` 一致。
- 附注标签 `v0.1.0-beta.6` 的标签对象为 `7e90007fcb94f72b48231b2eda7e07c91d458b36`，解引用为 `b47d577801718f2dfe7598e792d89da5814a5741`；标签与 `main` 已推送。已发布标签、Release 与资产未移动；未发布 npm。
- GitHub Release：id `499481017`，title `DSH-FortisLoop v0.1.0-beta.6`，`draft: false`、`prerelease: true`，tag `v0.1.0-beta.6`，published `2026-12-27T11:33:49Z`（新加坡时间 `2026-12-27 19:33:49`），URL <https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6>。
- 资产恰好 2 个：`dsh-fortisloop-0.1.0-beta.6.tgz` 为 183,447 bytes，下载实算 SHA-256 `a71045c53daf442d17d3e4556428858f1e4a08d4f19b346dcc1c8146f07139db`，与随附 `dsh-fortisloop-0.1.0-beta.6.tgz.sha256`（98 bytes，内容为同一 hash、两个空格和文件名）及 GitHub API digest `sha256:a71045...` 一致。Release body 规范化后与本地 `.tmp/release-0.1.0-beta.6/release-notes.md` 逐字节一致（2359 chars）。
- GitHub Actions：CI（Verify）run `52102155738` completed/success（21 steps）；Release（Publish GitHub Release）run `52102164087` completed/success（24 steps）。
- 独立预发布复核子代理 `pre-release-review` 对候选返回 **PASS**（reviewed exact commit；独立重跑相关单元/发布/文档 11 个文件 / 357 项测试、真实 Host 2 个文件 / 14 项测试、离线 `release:verify` OK）。本轮先送审 PASS 后才 push/tag，符合 T-0006 的不可逆操作前送审规则。

## 实际完成内容

### T-0006 操作送审提示

- `src/core/prompt.ts` 新增 `ACTION_REVIEW_SYSTEM_PROMPT`；`src/index.ts` 新增 `registerActionReviewPrompt`，启用时通过可选 `systemPrompt.section` 注册 `fortisloop-action-review`（order 700，`interpolate: false`），仅在 `isMainAgentHeader` 为真时返回文本。验收子 Agent 与侧聊不获得该提示；不拦截工具调用、不新增手动送审 API，不改变停止时验收、预算、权限或发布流程。提示词为软约束。
- 真实 DSH Agent Loop 宿主测试断言：启用场景中主 Agent 初始与后续（含反馈后）请求的系统文本含提示标记与关键规则短语；验收子 Agent、侧聊、`enabled: false` 请求不含该标记。既有停止时验收、预算与状态断言保留。

### T-0007 多 Agent 被动验收门控

- 仅挂在根 Agent 的 `agent/turn-stopping`：`isMainAgentHeader` 排除子 Agent/侧聊/`delegationDepth > 0`，存在可选 `subagents.rootOf` 时要求 `rootOf(agent) === agent`。
- 暂缓判断综合：可选 `subagents.listDescendants()` 目录；`subagent/start`/`subagent/end` 维护的活跃 run（含 `local: false` 外部 run、starting、settling）；`ctx.agents.get(id).status`；根 inbox 中未处理的 `subagent-settled`/`agent-message`。`idle` 且 inbox 有停放输入（parked）不算工作；`idle` 无停放输入按 settling 暂缓；仅空闲驻留的目录条目不阻塞；已完成、失败或取消的子 Agent 不阻塞。门控不清空已经启动的子 Agent，已开始的验收按预算计数、失效不退次数。
- 验收返回后 `isCurrent()` 为 async：先确认根 session 只新增了本次验收预留 verifier `childId` 的 `subagent/catalog`，再重新执行门控查询，查询后再次确认新鲜度；仅该预留 `childId` 及其后代自排除。`session/event` 出现其他主会话新事件、`agent/inbox/inserted` 收到 `subagent-settled`/`agent-message` 时调用 `invalidateInFlight` 提前作废在途验收，过期结果不发布。
- 结算/消息续跑快照：当前轮只有 `subagent-settled`/`agent-message` 而无真人输入时，`buildEvidenceSnapshot` 允许构建，前提是历史存在真实用户需求；选中最近真实用户 requirement chain，通知不算需求。快照把所选链最早锚点轮次到当前轮的连续 `taskTurns` 都纳入证据范围，中间仅有结算通知、没有 requirement entry 的根处理轮次中的根工具、修改与测试证据也计入，但不引入更早任务。插件仍不聚合子 Agent 自己的工具、测试或产物；整体验收依赖根 Agent 最终答复、根会话证据和工作区。
- 仅使用宿主事件与可选查询，不额外调用模型或定时轮询；每轮 8 次验收 / 7 条自动修复反馈预算、`enabled` 配置、权限与操作送审提示不变。`enabled: false` 时既不查询门控也不写警告。
- 单元测试覆盖 `evidence`（结算续跑、连续 taskTurns 与任务边界）、`controller`（异步新鲜度、失效与预算）、`passive-gate`（inbox/run/状态分类、自排除、缺失 API）；新增真实 Host 套件 `tests/host/fortisloop-subagent-gate.test.ts` 6 项（A 后台子 Agent 运行暂缓、结算后才验收；B 多子任务只验收一次；C 验收中依据变化作废并重验；D 空闲驻留不算工作；E 子 Agent 自身停止不触发；F 先后结算的稳定停止），配套 `memory-session-persistence.ts`、`session-query-fixture.ts`；旧 `tests/host/fortisloop-host.test.ts` 8 项保留。

### 版本、文档与发布准备

- `package.json` 升至 `0.1.0-beta.6`；双语 `CHANGELOG` 的 `Unreleased` 恢复空占位，新增 `## [0.1.0-beta.6] - 2026-12-27`：`### 新增`/`### Added` 为 T-0006 操作送审提示，`### 变更`/`### Changed` 为 T-0007 被动验收行为；beta.5 及更早历史小节逐字未改。`tests/release/fixtures/v0.1.0-beta.6-release-notes.md` 由离线 `release:preview` 生成，与提取结果逐字节一致；beta.1–beta.5 fixture 保留并以 SHA-256 锁定。
- README、`docs/usage`、`docs/architecture`、`docs/DETAIL`、CONTRIBUTING 双语同步 beta.6 与历史归因：beta.5 是修正 beta.4 版本归因的上一版；beta.4 包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化；beta.3/2/1 保持原历史。architecture 新增 `<a id="multi-agent-gate"></a>` 小节，并修正停止跳过条件、`isCurrent` 仅容忍预留 verifier catalog、连续 `taskTurns` 限定的旧描述；usage 同步触发/暂缓/恢复/失效/限制与中间处理轮次证据说明。
- `scripts/validate-docs.mjs` 更新当前版本/previous URL 与 beta.6 门控事实、14 项宿主测试 token；`tests/docs/contract.test.ts` 增加 beta.6 事实、限制、历史归因防回归断言；`tests/release/helpers.ts` 更新 `CURRENT_VERSION`/`PREVIOUS_VERSION`，`tests/release/changelog.test.ts` 覆盖 7 个标签、beta.6 2 条/2 子标题、两批功能事实、全部已发布 fixture 与历史归因。版本相关文档、validator、fixture 与发布测试同步完成，未改 beta.1–beta.5 历史。
- 发布前 final stable tree 的完整验证与覆盖面见下节；候选通过独立预发布审查 PASS 后提交、打标签并发布。

## 与原计划的差异及设计选择

- 最初 T-0007 仅拟做 beta.6 文档/版本准备，不改 `src`；实际工作按用户后续明确授权扩展为：实现多 Agent 协作下的被动验收门控、补充单元与真实 Host 测试、更新设计与使用文档，并将 T-0006 操作送审提示一起纳入 `v0.1.0-beta.6` 发布。本报告记录实际最终范围，不再保留“仅发布准备、不包含实现”的旧结论。
- 设计上由 Host 适配层读取可选 DSH 服务/注册表并以事件驱动维护活跃 run；门控只延迟触发，不取消或改写子 Agent 工作，不改变验收协议、预算与权限。未新增工具拦截、模型调用或定时轮询；新增模型可见行为仅来自已交付的操作送审提示与原有验收请求。
- 失败/查询不可用时选择回退既有停止验收行为而非拒绝原流程，以保持兼容；由此带来的保证边界作为已知残余明确记录，不写成发布阻塞。

## 验证证据

- **独立预发布复核**：`pre-release-review` 对候选返回 PASS（reviewed exact commit）；独立重跑相关单元、发布与文档测试 11 个文件 / 357 项，真实 Host 2 个文件 / 14 项，离线 `release:verify` OK。
- **入审前最终稳定树 `pnpm verify`：退出码 0**（2026-12-27；Windows，Node.js `v24.22.3`，pnpm `11.28.5`，DSH 开发依赖 `0.3.0-rc.5`）：
  - `format:check` 检查 65 files 无修复；`lint` 0 error（62 warnings + 1 info）；`typecheck`、`build` 通过。
  - `test:coverage`：21 files / 486 tests 全部通过；覆盖率 statements **97.52%**、branches **93.59%**、functions **98.45%**、lines **99.25%**（证书详见 `PROGRESS.md` 的 integration-verify 记录；覆盖率只衡量测试执行，不证明行为或模型质量）。
  - `test:docs`：2 files / 22 tests；`test:host`：2 files / 14 tests（旧 8 + 新 6）；`docs:render` 4/4；`pack:check` 39 files（`dsh-fortisloop-0.1.0-beta.6.tgz`）；`release:verify`、`eval:offline:check`、`git diff --check` 通过。
- **发布后核对**：发布提交、标签对象/解引用、`origin/main` 状态、两条 Actions run、GitHub Release id/字段/发布时间、2 个资产下载与 SHA-256、随附校验文件与 Release body 均已核对（证据见“交付结果”及 `PROGRESS.md` 最终发布记录）。发布后记录更新后复跑的文档测试结果见 `PROGRESS.md`。

## 残余风险与限制

- 仅在 Windows、Node.js `v24.22.3`、pnpm `11.28.5`、DSH `0.3.0-rc.5`、脚本化模型与工具替身上实证；未验证真实模型行为/准确性、其他平台、其他 DSH 版本或真实 GUI 端到端会话。`v0.1.0-beta.6` 的声明兼容范围不因本次验证扩大。
- DSH 对仍在本地的、等待用户回答的子 Agent 仍报告 `status: 'running'`，门控会视其为仍在工作并暂缓根轮次的验收：可能延迟结论，但不会锁死界面或阻止根 Agent 结束该轮。
- 可选 DSH API（`listDescendants`、`agents.get`、`rootOf` 等）缺失、查询失败或抛错时会回退旧停止验收行为（包括验收返回后的 `isCurrent()` 复核）；门控不可用时不阻止裁决，因此不构成“绝不会在相关工作未结束时验收”的绝对保证，需后续视宿主服务健康度监控。
- 活跃 run 仅由插件启用期间观察到的 `subagent/start`/`subagent/end` 事件在内存中维护：插件重载前已启动的 run（或冷恢复会话）可能缺少事件；外部子 Agent 没有本地 Agent 状态可查，只能依赖这两类事件跟踪。DSH 没有公开的 starting materialization 列表；正常 `subagent` 工具 await start 使通常停止边界无此窗口，但极窄启动窗口内的停止无法由门控发现。
- 子 Agent 自己的工具、测试或产物不会聚合进 verifier/gate；整体验收依赖根 Agent 最终答复、根会话记录与工作区。验收期间已存在的 caller-delivery 子任务、极窄 gate→verify 竞态或 API 不可用时，可能先调用一次验收，再由 `isCurrent()` 或下一稳定停止丢弃并复验；已开始的验收次数照常消耗、失效不退。
- 预留 `childId` 与 `subagent/end.runId` 的生命周期假设基于当前 DSH `0.3.0-rc.5` 的行为；DSH 变更相关事件/注册表语义时需复核。
- T-0006 操作送审提示是 prompt 软约束，不拦截工具调用、没有独立手动送审 API，模型是否遵守无法由自动测试保证；可选 `systemPrompt` 服务缺失时不注入。
- 未执行真实模型准确率、缓存命中、费用、延迟或跨平台验证；未发布 npm；beta.5 及更早标签、Release 与资产保持不变。

## 后续与记录边界

- 本报告、T-0007 `TASK.md`/`PROGRESS.md` 的发布后更新以及 T-0006 `TASK.md` 末尾的交付说明，由 lead 作为发布后 `main` 文档提交推送；不修改发布提交、标签、Release、资产或远端状态。
- 后续如修补门控残余（API 不可用时的保证、重载恢复、极窄竞态、其他 DSH 版本支持等）需新任务/新实施报告，不在此报告中预称已完成。
