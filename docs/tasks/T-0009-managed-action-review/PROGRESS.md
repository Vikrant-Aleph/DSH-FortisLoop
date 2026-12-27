# T-0009 · 执行状态

> 脱敏说明：本记录中的本机仓库根、用户目录与临时目录绝对路径已替换为可读占位符 `<repo-root>`、`%TEMP%`、`%USERPROFILE%` 等；仅脱敏本机路径，未改变技术事实、时间或验证结果。

## 当前状态（action-review-docs，2026-12-28）

- **进行中，待 lead 集成/独立复核；未提交、未发布。** 本轮已完成授权范围内的文档、CHANGELOG `Unreleased`、validator/契约/发布测试与任务记录修改；`package.json` 仍是 `0.1.0-beta.6`，beta.6 发布资产与历史未改。
- 后端/客户端实现与真实 Host 测试来自已完成的 `task-11`/`task-12`/`task-13`；本行动只做文档与校验，不重复实现、不跑全量 `verify`/`test:host`/`build`/`test:coverage`。
- T-0008 记录保留为历史并在顶部标注已被 [T-0009](TASK.md) 取代；旧“不是插件托管/无行/不计预算/不写日志”等只留在 docs/tasks 历史与已发布历史说明中，不进入当前用户文档/校验必需事实。

## 实际验证（本行动）

环境：Windows 仓库 `<repo-root>`，Node.js `v24.22.3`、pnpm `11.28.5`；按 lead 指定把 `%TEMP%\fl-tools` 与 Node 目录前置到 `PATH`，未安装或升级任何依赖。

- `node scripts/validate-docs.mjs` → `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`（退出码 0）。
- `pnpm test:docs` → 2 个文件 / 24 项通过（`tests/docs/contract.test.ts` 17 项，`tests/docs/render-diagrams.test.ts` 7 项）。
- `pnpm test:release` → 6 个文件 / 184 项通过；`Unreleased` 新断言（非空、2 条/2 子标题、关键事实）与历史 fixture/历史断言均通过。
- `pnpm docs:render` → `docs:render: OK — 8 diagrams rendered and validated`。README.md 4 图（zh figure 3 `1568x3928`），README.en.md 4 图（en figure 3 `1568x4350`）；新图 3 实际渲染通过。
- 格式化与 `git diff --check` 均通过，见文末“收尾验证”。

## 待 lead 集成

- 审阅最终 `git diff`/工作树范围，运行完整 `pnpm verify`（含 `test:host` 20/3、`test:coverage`、`build`、`pack:check`、`release:verify`、`eval:offline:check`）并按项目惯例记录 integration 结果；本记录不代为声称这些未运行的检查通过。
- 独立审查与提交/发布决定由 lead 负责；本轮不提交/推送/发布/改版本。
- 本任务未做真实 DSH Web GUI 人工验证（文档已列为限制）；客户端状态行由 client 单测与 Host 状态路由/真实 Agent Loop 探针覆盖接口层。

## 收尾验证（action-review-docs，2026-12-28，落盘后追加）

- `pnpm exec biome format --write scripts/validate-docs.mjs tests/docs/contract.test.ts tests/docs/render-diagrams.test.ts tests/release/changelog.test.ts`：完成（Formatted 4 files，Fixed 2 files）；随后 `pnpm exec biome format <同 4 文件>`：`Checked 4 files ... No fixes applied`；`pnpm exec biome lint <同 4 文件>`：`Checked 4 files ... No fixes applied`（退出 0，无新增告警）。
- 最终重跑 `node scripts/validate-docs.mjs` → `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`。
- 最终重跑 `pnpm test:docs` → 2 个文件 / 24 项通过（`contract.test.ts` 17、`render-diagrams.test.ts` 7）。
- 最终重跑 `pnpm test:release` → 6 个文件 / 184 项通过。
- 最终重跑 `pnpm docs:render` → 通过，8 图：README.md 4 张（fig1 788×1120、fig2 1568×2218、fig3 1568×3928、fig4 1568×2550）；README.en.md 4 张（fig1 986×1182、fig2 1568×2200、fig3 1568×4350、fig4 1568×2806）。
- 另用 `pnpm docs:render --out-dir %TEMP%\fl-action-review-previews`（仓库外临时目录）渲染并人工查看了 `zh-figure-3.png` 与 `en-figure-3.png` 预览：新图 3 的节点文字、`fortisloop_action_review`、`verdict:PASS`、共享预算/不自动 steer/未发布等标注完整可读，未见截断或连线错误；预览未写入仓库。
- `pnpm release:verify`（离线）→ `verify: OK`，tag `v0.1.0-beta.6`、package version `0.1.0-beta.6`、prerelease `true`，中英 release notes 存在且一致；`Unreleased` 未混入已发布说明。
- `git diff --check` → 退出 0，无输出。
- 工作树状态：除本任务授权的 docs/CHANGELOG/validator/tests/docs/tests/release/tasks 改动外，仍只有前序任务已存在的 `src/**`、`client/client.js`、`tests/unit/**`、`docs/tasks/T-0008/**`、`scripts/render-diagrams.mjs`、`tests/host/fortisloop-action-review.test.ts` 等未提交改动；本任务未改版本、release fixtures、`package.json` 或安装/发布状态。`docs/previews/` 保持 git-ignored（既有目录），未作为交付提交。

## 最终集成验证（action-review-final-verify，2026-12-28）

环境：Windows 仓库 `<repo-root>`；按 lead 指定把 `%TEMP%\fl-tools` 与 `%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin` 前置到 `PATH`，Node.js `v24.22.3`、pnpm `11.28.5`。未安装或升级依赖，未改版本/发布 fixture，未 commit、push、打标签或发布。

### 首次运行与仅声明补全

- 首次完整 `pnpm verify`（2026-12-28T00:42:46+08:00 → 00:42:52，退出码 2）在 `pnpm typecheck` 失败；此前 `format:check` 通过 68 文件、`lint` 通过 70 文件（98 warnings / 1 info，退出 0）。`tsc -p tsconfig.json --noEmit` 仅报 2 个 TS2724：`tests/docs/contract.test.ts(23,3)` 与 `(38,3)` 找不到 `findStaleActionReviewPhrases` / `validateStaleActionReviewWording` 导出。
- 根因：环境声明 `tests/docs/docs-modules.d.ts` 的 `declare module '*/validate-docs.mjs'` 未同步本次新增导出（运行期 `node` 导入两函数均为 `function`；`scripts/validate-docs.mjs:195,701,709` 已有导出），不是 contract 断言或校验脚本错误。经 lead 明确授权，仅在该 d.ts 补 3 行声明（`STALE_ACTION_REVIEW_PATTERNS`、`findStaleActionReviewPhrases`、`validateStaleActionReviewWording`），未改断言/逻辑；改前用 TS compiler API 在内存中模拟这三行时诊断从 2 降为 0。
- 补声明后重跑完整 `pnpm verify`：2026-12-28T00:46:59+08:00 → 00:47:56，**退出码 0**。

### 完整 verify 实测（退出码 0）

- `format:check`：Checked 68 files，No fixes applied。
- `lint`：Checked 70 files，Found 98 warnings、1 info，退出 0（未新增处理既有告警）。
- `typecheck`：`tsc -p tsconfig.json --noEmit` 通过；`build`：`tsc -p tsconfig.build.json` 通过。
- `test:coverage`（`vitest run --coverage tests/unit tests/integration tests/release`）：**23 个文件 / 530 项全部通过**；v8：Statements **96.95%**（2165/2233）、Branches **92.86%**（1678/1807）、Functions **98.51%**（265/269）、Lines **99.15%**（1879/1895）；lines/branches 90% 阈值通过。
- `test:docs`：**2 个文件 / 24 项通过**（`contract.test.ts` 17、`render-diagrams.test.ts` 7）。
- `test:host`（`pnpm build && vitest run --config vitest.host.config.ts`）：**3 个文件 / 20 项通过**（`fortisloop-host.test.ts` 8、`fortisloop-subagent-gate.test.ts` 6、`fortisloop-action-review.test.ts` 6）。
- `docs:render`：**8 图**渲染并校验通过。zh fig1 788×1120、fig2 1568×2218、fig3 1568×3928（283598 字节）、fig4 1568×2550；en fig1 986×1182、fig2 1568×2200、fig3 1568×4350（279368 字节）、fig4 1568×2806。
- `pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.0-beta.6.tgz (39 files)`。
- `release:verify`：`verify: OK`；tag `v0.1.0-beta.6`、package version `0.1.0-beta.6`、prerelease `true`、title `DSH-FortisLoop v0.1.0-beta.6`；2 个资产；中英 release notes 存在且一致。
- `eval:offline:check`：退出 0，提示词与现有快照一致，**未出现 eval 期望失败，不需要 `pnpm eval:offline:report` 重生成**。
- `git diff --check`：退出 0，无输出（追加本文前、后各一次）。

### 产物与清理

- 本次 coverage 产物清理后仅保留 `coverage/coverage-summary.json`；`tests.tmp` 不存在。`docs/previews/`（git-ignored 既有预览）未动；另用 `pnpm docs:render --out-dir %TEMP%\fl-final-verify-previews` 渲染当前 8 图，并人工查看 `zh-figure-3.png`、`en-figure-3.png`、`zh-figure-4.png`、`en-figure-4.png`：文字、标签与连线完整可读，无截断。
- 除本记录与下述获授权的文档/声明/契约修订外，无新增源码修改；`package.json` 仍为 `0.1.0-beta.6`，未提交/推送/打标签/发布。

### 文档措辞修订（经 lead 授权的最小修订）

1. **卸载/销毁与 error 终态区分。** 将“卸载或会话/Agent 销毁也发布 error 终态”的过强句子改为：取消或失效（以及 verifier 错误）才发布 `error` 状态（verifier 错误带 `code`，取消/失效不带 `code`、固定 `detail`）；插件卸载或会话/Agent 销毁立即清除当前状态与历史，不发布或复活 `error` 行，工具仍返回 `isError` 且不批准。修改 `README.md`、`README.en.md`（“一次验收”段、对比表未启动/错误行、FAQ）、`docs/usage.md`、`docs/usage.en.md`（主动验收段、排障行及“标题=error 或消失”、错误代码说明）、`docs/architecture.md`、`docs/architecture.en.md`（控制器结果、失败说明及取消外 `error` 继句）、`docs/DETAIL.md`、`docs/DETAIL.en.md`、`CONTRIBUTING.md`、`CONTRIBUTING.en.md`；中英文同步。`docs/usage*.md` 排障行标题改为“变成 `error` 或消失”/“or the row disappears”。
2. **`enabled: false` 的查询描述。** 将“没有主动状态或查询”改为准确说法：不注册工具/不注入提示，不启动 verifier、不发起门控查询，没有主动验收状态；若宿主有网页连接服务，状态路由仍注册并可访问，但查无记录，只返回 `{ status: null, history: [] }`。同步 `README.md`/`README.en.md`、`docs/usage.md`/`docs/usage.en.md`、`docs/architecture.md`/`docs/architecture.en.md` 共 12 处，保留旧页面路由行为。
3. **校验与契约。** `scripts/validate-docs.mjs` 的 `STALE_ACTION_REVIEW_PATTERNS` 追加 9 条精确 fail-closed 规则，覆盖旧“卸载/销毁也发布 error”说法与“没有主动状态或查询”说法（含对应英文）；`tests/docs/contract.test.ts` 在同一契约测试中追加 5 个断言（3 个旧反事实样本须命中，2 个修订后的正确样本须不命中），测试项数不变（24）。未改源码、断言强度或语义。

修订后复核：

- `node scripts/validate-docs.mjs` → `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`，退出 0。
- `pnpm test:docs` → 2 个文件 / 24 项通过，退出 0；`pnpm test:release` → 6 个文件 / 184 项通过，退出 0。
- `pnpm exec biome format scripts/validate-docs.mjs tests/docs/contract.test.ts` → Checked 2 files，No fixes applied；`pnpm typecheck` → 退出 0。
- 检索当前 10 个用户文档（README/usage/architecture/DETAIL/CONTRIBUTING 中英）已无旧的“卸载/销毁也发布 error 终态”或“没有主动状态或查询”措辞。
- 因只改了文档、validator 与 `tests/docs`（均不在 coverage 的 include/运行集合内），未重跑 `test:coverage`/`test:host`；完整 verify 的 530/20 与覆盖率结果仍对应同一份源码与其余测试状态。

### 核对结论与残余风险

- 已据源码与测试核对：主动与被动共享 `(sessionId, turn)` 的 `reviewCount` 8；主动不增 `steerCount`、不自动 steer；`PASS` 不改被动 `awaitingNextReview` 且随后被动停止仍验收；`INCOMPLETE` 作为工具结果返回 issues、不 steer；`NEEDS_CLARIFICATION` 复用 ledger；verifier 错误发布带 `code` 的 `error`、取消/失效发布不带 `code` 的 `error`、卸载/销毁清除行，均不批准；未启动不发状态、不耗预算、不写 metrics；`PublicStatus.trigger/callId` 只用于主动，被动缺省；客户端被动槽位与 `turnTail` 过滤 action，主动 `fortisloop-action-status` 按 `callId`、`tool/call.seq + 0.06`、无历史/未匹配隐藏、终态内联可见；`pendingAction` 快照无 `deliverable`、不是要求/证据/测试门槛；新图 3/4 与中英文版本边界（未发布 vs 已发布 `v0.1.0-beta.6`）核对通过。
- 残余风险：真实 DSH Web GUI 的主动行展示仍未人工验证（只有客户端单测、状态路由与真实 Host 接口层、静态图预览）；仅 DSH `0.3.0-rc.5` 实证；提示是软约束、不拦截工具；verifier 继承其余工具，只读是提示词约束而非沙箱；主动验收消耗共享预算；DSH API 缺失/变化时按告警回退，不提供绝对保证；模型可能不听从或绕过提示。
- 当前状态：实现、测试、文档与校验自检通过；`package.json` 仍 `0.1.0-beta.6`，未发布、未提交。可由 lead 决定是否进入交付/提交；正式发布与版本升级仍须用户另行授权。

## 后续文档同步：主动状态行启动时序（action-review-docs，2026-12-28）

- 触发：FortisLoop 后续验收发现并已由 client 代理修复主动状态行启动时序——`tool/call` 后、服务端异步门控完成并发布 `reviewing` 前，首次状态路由可能返回空 `history`；客户端现在在工具调用中且尚未 `tool/result` 结算时继续轮询，匹配的 `tool/result` 将节点标记 `settled`；有终态即停，无历史且 `settled` 才隐藏并停，工具进行中无历史继续轮询。本轮只做小段文档与校验同步，未改源码或单元/宿主测试。
- 修改：`README.md`/`README.en.md`（主动状态行说明段与 FAQ）、`docs/architecture.md`/`docs/architecture.en.md`（客户端节点段）、`docs/usage.md`/`docs/usage.en.md`（主动状态行说明）、`CONTRIBUTING.md`/`CONTRIBUTING.en.md`（客户端契约第 5 条）明确上述首次空 `history` 不算未启动、持续轮询与 `settled` 后的隐藏/停止条件；`scripts/validate-docs.mjs` 增加 `tool/result`、`settled`、`toolCallId` 与中英启动时序事实 token；`tests/docs/contract.test.ts` 增加对应断言，并在既有 fail-closed 测试中移除 `does not stop polling`、`not a not-started review`、`tool/result` 断言报错。图未改，CHANGELOG 未改，其他源码/测试/版本未改。
- 验证（按 lead 指定环境与 PATH）：`node scripts/validate-docs.mjs` → `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`；`pnpm test:docs` → 2 个文件 / 24 项通过；`pnpm test:release` → 6 个文件 / 184 项通过；`pnpm exec biome format scripts/validate-docs.mjs tests/docs/contract.test.ts` → No fixes applied；`git diff --check` → 退出 0、无输出。本轮未重跑 `docs:render`（图未改）、未跑 `pnpm verify`/`build`/`test:host`/`test:coverage`。
- 工作树仍未提交、未发布，版本仍 `0.1.0-beta.6`。

## 启动时序修复后的完整验证（action-review-final-verify，2026-12-28）

- 背景：client 代理修复主动状态行启动时序（`tool/call` 后、服务端发布 `reviewing` 前首次状态路由可能为空）；文档代理同步了中英 README/usage/architecture/CONTRIBUTING 与 validator/contract 说明（见上一节）。验证开始前工作树 4 秒内无文件变化，其余子 Agent 均为 inactive；仅追加本节，未改源码/docs/版本，未提交/推送/打标签/发布。
- 时序修复核对（只读）：`client/client.js` 的 `fortisloop-action-status` 节点新增 `tool/result` 匹配，取 `message.toolCallId` 作为同一 `callId` 的 update，仅把节点从 `settled: false` 置为 `settled: true`，不移动 `anchorSeq`、不重置 identity；`actionSettled` 进入轮询 effect 依赖。`actionOutcomeFor` 未变；停止轮询条件为：有终态即停；无视图且节点已 `settled` 才停；仍 `reviewing` 继续轮询到终态；工具进行中空 `history` 继续轮询。`tests/unit/client.test.ts` 现 23 项（原 20，新增 3 项边界），文档新说明与源码/测试一致。
- 重新运行完整 `pnpm verify`：START `2026-12-28T01:34:31+08:00` → END `2026-12-28T01:35:26+08:00`（约 55.5 s），**退出码 0**；PATH 同前（`fl-tools` 与 node bin 前置）。
- `format:check`：Checked 68 files，No fixes applied。`lint`：Checked 70 files，Found 98 warnings、1 info，退出 0。`typecheck` / `build`：通过。
- `test:coverage`（`vitest run --coverage tests/unit tests/integration tests/release`）：**23 个文件 / 533 项全部通过**（其中 `tests/unit/client.test.ts` 23 项，较上次 530 多 3 项）；v8：Statements **96.95%**（2165/2233）、Branches **92.86%**（1678/1807）、Functions **98.51%**（265/269）、Lines **99.15%**（1879/1895）；90% 阈值通过。覆盖率数值与上次相同，因新增测试位于 client 单测，coverage include 仍为 `src/core/**/*.ts` 与 `scripts/release-lib.mjs`。
- `test:docs`：**2 个文件 / 24 项通过**（contract 17、render-diagrams 7；含启动时序 token/断言）。
- `test:host`：**3 个文件 / 20 项通过**（`fortisloop-host.test.ts` 8、`fortisloop-subagent-gate.test.ts` 6、`fortisloop-action-review.test.ts` 6）。
- `docs:render`：**8 图**渲染并校验通过。zh fig1 788×1120、fig2 1568×2218、fig3 1568×3928（283568 字节）、fig4 1568×2550（184943 字节）；en fig1 986×1182、fig2 1568×2200、fig3 1568×4350（279383 字节）、fig4 1568×2806（179889 字节）。
- `pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.0-beta.6.tgz (39 files)`；`release:verify`：`verify: OK`（tag/package `v0.1.0-beta.6`，prerelease `true`，中英 notes 一致）；`eval:offline:check`：退出 0，提示词与现有快照一致，不需要 `pnpm eval:offline:report` 重生成。
- 清理：本次 coverage 产物清理后仅留 `coverage/coverage-summary.json`；`tests.tmp` 不存在；`docs/previews/` 未动。
- 追加本节后仅再运行 `node scripts/validate-docs.mjs`、`pnpm test:docs`、`git diff --check` 确认记录追加不影响；完整验证的最新技术数据以本节为准（533 项 / 20 host / 24 docs / 8 图）。
