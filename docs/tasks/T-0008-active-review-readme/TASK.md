# T-0008 · 主动送审说明与 README 四图对齐

> 后续状态说明：[T-0009 · 托管主动验收：双语文档、校验与未发布记录](../T-0009-managed-action-review/TASK.md) 已取代本记录对当前工作区文档与契约的描述。T-0008 描述的是当时 beta.6 提示词方式的主动送审及“不是插件托管/无行/不计预算”等旧说法；自 T-0009 起，当前源码与用户文档改为 FortisLoop 托管工具、共享状态/预算/权限并标注未发布。本文件以下内容仅保留历史，不再代表当前实现或当前文档。
>
> 脱敏说明：本记录中的本机仓库根绝对路径已替换为可读占位符 `<repo-root>`；仅脱敏本机路径，未改变技术事实、时间或验证结果。

依据：用户要求说明“主 Agent 主动提交的独立验收为何不像会话最后行内摘要那样显示 `FortisLoop` 行”，并让当前文档对齐代码；lead 在 task-10 后追加了轻量记录与 renderer 帮助文案的收尾要求。本任务为轻量文档与契约任务，只在本文记录目标、实际修改、验证与未决事项，不新建 `IMPLEMENTATION` 文件。

## 目标

- 明确区分两条验收路径：停止时由插件托管的被动验收会发布状态并显示 `FortisLoop` 行；操作前由提示词引导、主 Agent 调用普通独立子 Agent 完成的主动送审不经过 FortisLoop 的验证器入口、控制器或状态路由，不显示 `FortisLoop` 行、不计入每轮 8/7 预算、不写 FortisLoop 状态日志或 metrics，也没有自动 steer、结论发布或手动复验 API/工具。
- README 中英同步写明“遇到不可逆操作怎么验收？”与“多个 Agent 并行怎么验收？”，包含等待当前候选明确 PASS 与原授权、操作后先暂停并取得明确同意、再次操作另行授权，以及根 Agent 停止边界、暂缓不耗次数、结算后根处理再验收、依据变化丢弃过期结果、不聚合子 Agent 自身工具/测试证据等规则。
- 每份 README 的 Mermaid 图从 2 张扩为 4 张 `flowchart TD`（中英共 8 张），并同步架构、使用指南、详情、贡献指南、renderer、validator 与文档契约测试。
- 不修改运行时源码、客户端或宿主/发布测试；不新增运行时功能；不改版本号、`CHANGELOG` 或已发布内容。

## 实际修改

- `README.md`、`README.en.md`：新增“两种验收，两种显示 / Two kinds of review, two displays”章节与对比表、不可逆操作和并行 Agent 两个 H3、两张新 Mermaid 图（与原有两张合计每份 4 张，共 8 张）、新增 FAQ“为什么主动送审没有 FortisLoop 状态行？”，并补强简介、限制与交叉链接。原两张图保留。
- `docs/architecture.md`、`docs/architecture.en.md`：扩写操作送审提示段落，新增“主动送审不是插件托管验收 / Proactive review is not plugin-hosted verification”小节，说明 `ACTION_REVIEW_SYSTEM_PROMPT`、`registerActionReviewPrompt`、`fortisloop-action-review`、不经过 `verifyWithHost` / `FortisLoopController` / 状态路由、无预算/日志/metrics/自动 steer 或手动 API，以及不可逆操作规则；原有多 Agent 门控章节保持。
- `docs/usage.md`、`docs/usage.en.md`：在“你会看到什么”下新增 `#proactive-vs-passive` H3 说明；把结果展示措辞限定为停止时验收；补充多 Agent 门控与主动送审是不同路径；更新“验收限制”条目说明主动送审不由插件托管或记录、无 `FortisLoop` 行、无手动送审或手动复验 API/工具。
- `docs/DETAIL.md`、`docs/DETAIL.en.md`：在操作送审条目补充简洁区别：主动送审是普通独立子 Agent，不是插件托管验收，不显示行、不计预算、不写日志或指标，只有停止时托管验收显示 `FortisLoop` 行。
- `CONTRIBUTING.md`、`CONTRIBUTING.en.md`：README 的图数说明由“两张 / two”改为“四张本地化 Mermaid 图 / exactly four localized Mermaid diagrams”，预览数量由“四张 PNG / four PNGs”改为“八张 PNG / eight PNGs”，并说明新增两图主题。
- `scripts/render-diagrams.mjs`：`DIAGRAMS_PER_README = 4`，注释与 `--help` 更新为每份 README 四图、两份 README 共八图；`--help` 文案明确写出 `README.md` 四图、`README.en.md` 四图、`eight diagrams in total`。
- `scripts/validate-docs.mjs`：README 契约加入新章节与 FAQ 问题；`FIGURE_LABELS` 扩展为四图中英标签，校验每图 `flowchart TD`、标签、页面语言、`classDef` 配色及图 3/4 连接结构与 amber 单次定义；引用 `DIAGRAMS_PER_README` 并要求正好 4 个 Mermaid 块（消息 `exactly 4 mermaid blocks`）；增加 README 主动/被动显示区别、不可逆与多 Agent 事实 token 及 usage / architecture / DETAIL / CONTRIBUTING 的对应校验。
- `tests/docs/contract.test.ts`：断言每 README 正好 4 图、新图标签/结构/配色与语言隔离；断言新 H2/H3 与 FAQ、主动送审及多 Agent 关键文案；fail-closed 消息改为 `exactly 4 mermaid blocks`，并新增移除新图标签或主动/被动事实时校验失败的用例。
- `tests/docs/render-diagrams.test.ts`：预期 8 个 job、8 个预览、8 次 fake spawn、8 条日志与 8 张输出，检查新增图 3/4 内容。
- `docs/tasks/INDEX.md`：新增 T-0008 索引行。`docs/tasks/T-0008-active-review-readme/TASK.md`：本记录（未追踪新文件，不新建 `IMPLEMENTATION`）。
- 未修改：`src/`、`client/`、`tests/host/`、`tests/release/changelog.test.ts`、release fixtures、`CHANGELOG*`、`package.json` 或版本号。未提交、推送、打标签、发布或安装依赖；`docs/previews/` 为本次生成的 8 张 git-ignored 预览，不进入提交。

## 已运行验证

环境：2026-12-27，Node.js `v24.22.3`、pnpm `11.28.5`，按 lead 提供的 PATH 前置。

- `node scripts/validate-docs.mjs`：通过，输出 `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`。
- `pnpm test:docs`：通过，2 个文件 / 24 项；其中 `tests/docs/contract.test.ts` 17 项、`tests/docs/render-diagrams.test.ts` 7 项。
- `pnpm test:release`：通过，6 个文件 / 184 项。
- `pnpm docs:render`：通过，输出 `docs:render: OK — 8 diagrams rendered and validated`（README.md 4 图、README.en.md 4 图）；另运行 `pnpm docs:render --out-dir docs/previews` 保留 8 张预览并查看新增图 3/4。
- `pnpm exec biome format --write scripts/validate-docs.mjs scripts/render-diagrams.mjs tests/docs/contract.test.ts tests/docs/render-diagrams.test.ts`：4 个文件格式化完成（fixed 2）；随后 `biome format` 与 `biome lint` 检查同 4 个文件均 No fixes applied；`pnpm typecheck` 退出码 0；`git diff --check` 退出码 0。
- 收尾帮助文案后定向验证：`pnpm exec vitest run tests/docs/render-diagrams.test.ts` 通过（1 个文件 / 7 项）；`pnpm exec biome format --write scripts/render-diagrams.mjs` 通过（No fixes applied）；`node scripts/render-diagrams.mjs --help` 显示每份 README 四图、共八图。
- 初稿时未运行完整 `pnpm verify`、`pnpm build` 或 `pnpm test:host`；由 lead 另行执行。集成验证完成后已补记实际结果，见下方“最终集成验证（2026-12-27）”。

## 未决与工作区状态

- 变更仍在未提交工作区（task-10 与本次 T-0008 收尾均未 commit/push/tag/release），等待 lead 集成复核与提交安排。
- 本任务不改变运行时行为；“主动送审”的提示词软约束、插件不拦截工具调用、无手动送审/复验 API 等均为对当前已存在代码事实的文档说明，不引入新功能。
- T-0008 是未发布的工作记录，不是发布说明，也不表示 `v0.1.0-beta.6` 或任何版本已重新发布。

## 最终集成验证（2026-12-27）

环境与范围：按 lead 提供的 PATH 前置，Node.js `v24.22.3`、pnpm `11.28.5`，在 Windows 仓库根 `<repo-root>` 执行。只读审阅源码与文档，运行验证后仅修改本记录；未安装依赖，未修改 `src/`、`client/`、`tests/host/`、`tests/release/`、release fixtures、`CHANGELOG*`、`package.json` 或版本号；未 commit/push/tag/release。

### 完整 `pnpm verify`（退出码 0）

- `format:check`：`Checked 65 files ... No fixes applied.`。
- `lint`：退出 0；`Checked 67 files ... No fixes applied. Found 62 warnings.`（另有 1 info）。警告均在未触及的既有文件（如 `tests/release/cli.test.ts`、`eval/offline-evaluate.mjs`、`tests/unit/*`）；本次修改的 docs、scripts 与 tests/docs 文件无 lint 警告，未为消除既有警告改动无关文件。
- `typecheck`（`tsc -p tsconfig.json --noEmit`）与 `build`（`tsc -p tsconfig.build.json`）：均退出 0。
- `test:coverage`：21 个测试文件 / 486 项通过；v8 覆盖率 statements 97.52%、branches 93.59%、functions 98.45%、lines 99.25%；`coverage/coverage-summary.json` 已保留。
- `test:docs`：2 个文件 / 24 项通过（`tests/docs/contract.test.ts` 17 项、`tests/docs/render-diagrams.test.ts` 7 项）。
- `test:host`：2 个文件 / 14 项通过（`tests/host/fortisloop-host.test.ts` 8 项、`tests/host/fortisloop-subagent-gate.test.ts` 6 项）。
- `docs:render`：`docs:render: OK — 8 diagrams rendered and validated`（`README.md` 4 张、`README.en.md` 4 张；其中 zh 图 3 为 1568×3684、zh 图 4 为 1568×2550、en 图 3 为 1568×4186、en 图 4 为 1568×2806）。
- `pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.0-beta.6.tgz (39 files)`。
- `release:verify`：`verify: OK`；tag `v0.1.0-beta.6`、package version `0.1.0-beta.6`、prerelease `true`，中英 release notes 存在且一致。
- `eval:offline:check`：退出 0；11 个合成任务的离线评测通过，输出与快照一致。
- `git diff --check`：退出 0，无输出。

### 文档与代码对齐复核结论

- 主动送审的源码事实与新增说明一致：`ACTION_REVIEW_SYSTEM_PROMPT` 仅在 `resolved.enabled` 为真时由 `registerActionReviewPrompt` 注册为可选 `systemPrompt.section`（名 `fortisloop-action-review`、order 700、`interpolate: false`），且只对满足 `isMainAgentHeader` 的主 Agent 会话返回（`src/index.ts:953-965`、`src/index.ts:1316-1317`、`src/core/prompt.ts:140-145`）。它只是提示词软约束：不拦截工具调用或其他操作，不拦截普通独立子 Agent 调用，没有手动送审或手动复验 API/工具。
- 主动送审由主 Agent 调用普通独立子 Agent，不经过 `verifyWithHost`、`FortisLoopController` 或 `/api/fortisloop.status` 状态路由，不发布 `reviewing`/`passed` 等状态、不显示 `FortisLoop` 行，不消耗每轮 8 次验收 / 7 条自动修复反馈预算，不写 FortisLoop 状态日志或 `FortisLoop review metrics`，也不自动 `agent.steer()`。对应源码：`verifyWithHost` 只在 `agent/turn-stopping` 的 `controller.handleTurnStopping` 路径内被调用（`src/index.ts:726-900,1022-1095`）；预算与 steer 在 `src/core/controller.ts:38-41,224-337`；状态日志/metrics 在 `src/index.ts:974-977,1082-1085`。只有 `agent/turn-stopping` 触发、过滤为主/根 Agent 且未被根门控 defer 的插件托管验收才发布 controller 状态并产生 `FortisLoop` 行（门控 unavailable 按既有回退继续，不阻止验收）；子 Agent 与 side 会话不获得 action-review 提示（`src/index.ts:1030-1048,1068-1095`；host 测试已覆盖主 Agent、验收子 Agent 与侧聊的差异：`tests/host/fortisloop-host.test.ts:709-714`）。
- 不可逆操作规则与 `ACTION_REVIEW_SYSTEM_PROMPT` 一致：执行前把当前候选、证据、用户原请求与后续修订交给普通独立验收子 Agent，等待对当前候选的明确 PASS 且不超出原授权；验收不可用、结论不明或无授权时暂停，沉默不是同意；已执行操作被后续复查要求修改时先暂停返工，说明并取得明确同意，同意只覆盖已说明的修复；再次发布、部署或发送须另行明确授权，不得自行升版重发（`src/core/prompt.ts:141-145`）。README、使用指南、架构与详情中的表述未发现夸张或过期事实。
- 多 Agent 门控与 `src/index.ts` 一致：只有根 Agent 准备结束当前用户任务轮次才可能触发整体验收，子 Agent / 嵌套子 Agent 自己结束不触发（`isMainAgentHeader` 加 `subagents.rootOf(agent) === agent`，`src/index.ts:1028,1030-1041`）；根 inbox 仍有未处理的 `subagent-settled` 或 `agent-message`、相关本地子 Agent 仍在 running/starting/settling 或存在外部运行时暂缓；空闲驻留且有 parked input 不视为工作，已完成、失败、已取消不阻塞（`src/index.ts:496-566,681-716`；`src/core/evidence.ts:126-137`）。验收期间相关新结果使 `isCurrent` 失败时丢弃过期结果、已用次数不退，待根 Agent 处理新结果后重新验收（`src/index.ts:1102-1144`；`src/core/controller.ts:255-275,687-690` 附近）。整体验收依据根 Agent 最终答复、根会话与工作区，不聚合子 Agent 自己的工具或测试记录；每轮 8/7 预算、`enabled`、权限及其他策略不变。
- 图与计数：中英两份 README 各有 4 张 `flowchart TD`（共 8 张），图 1/2 为默认与安装后循环，图 3 为不可逆操作前主动送审，图 4 为多 Agent 并行时的根停止门控。图 3/图 4 的标签、连线、虚线说明与配色符合上述源码事实，页面语言一致（英文无汉字、中文无英文图标签）；查看了 `docs/previews/` 的 8 张预览，标签完整可读。`scripts/render-diagrams.mjs` 的 `DIAGRAMS_PER_README = 4`、`scripts/validate-docs.mjs` 的 `FIGURE_LABELS`/`DIAGRAMS_PER_README` 契约、`tests/docs` 的 4 图断言（`contract.test.ts` 与 `render-diagrams.test.ts`）、`docs:render` 的 8 张输出和渲染测试的 8 个 job/预览/fake spawn/日志/输出记录一致；`tests/release` 与 `release:verify` 通过。检索当前 docs/scripts/tests（不含 `docs/tasks` 历史记录与 `tests/release/fixtures` 历史发布说明）未发现残留“两图”“四张 PNG”“exactly 2 mermaid blocks”等旧当前说明。

### 清理、结论与剩余限制

- 验证后仅清理本次 `coverage/` 中除 `coverage-summary.json` 外的产物和 `tests/.tmp`；保留 `docs/previews/`（8 张）与 `.tmp/` 既有文件。工作区仍只含本次待提交的文档/脚本/契约测试改动与未追踪的 T-0008 记录；未提交、推送、打标签、发布或安装依赖。
- 对齐复核结论：**文档与当前源码事实对齐，未发现需要修改 README、architecture、usage、DETAIL 或 CONTRIBUTING 的不准确之处**。完整 `pnpm verify` 退出 0；追加本记录后的收尾复验结果见下。
- 剩余限制不变：主动送审是提示词软约束，插件不拦截工具调用，不能保证主 Agent 照做或普通验收子 Agent 称职；多 Agent 门控只在 DSH `0.3.0-rc.5` 上实证，DSH API 不可用时按既有回退处理；回复内 `FortisLoop` 行依赖 DSH Web Connection 服务；`lint` 仍有 62 条既有警告（非本次文件，未处理）。

### 收尾复验（追加记录后）

- `node scripts/validate-docs.mjs`：退出 0，输出 `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`；`docs/tasks` 不在校验的 16 份文档集合内，追加记录不影响校验。
- `pnpm test:docs`：退出 0，2 个文件 / 24 项通过（`tests/docs/render-diagrams.test.ts` 7 项、`tests/docs/contract.test.ts` 17 项）；未发现 `tests/docs` 读取 `TASK.md`。
- `git diff --check`：退出 0，无输出。

## 复核修订：待执行操作前提与多 Agent 细则（追加，2026-12-27）

- 复核发现：`ACTION_REVIEW_SYSTEM_PROMPT` 除“操作前送审、当前候选 PASS、操作后先确认”外，还要求主 Agent 明确说明哪项操作**尚未执行**，请独立验收检查前置条件是否满足，并且不得把待执行操作本身算作当前遗漏或缺失交付；原说明漏写了这一前提。多 Agent 说明也漏写了“多个子 Agent 同时或先后结束时只在稳定结束边界触发一次整体验收、不各自触发或重复验收”以及“等待用户回答的本地子 Agent 仍可能报 `running`，会延迟验收但不锁界面/不构成死锁”。本轮按既有源码规则补文，不改运行时。
- 修改（仍在未提交工作区）：
  - `README.md`、`README.en.md`：不可逆操作 H3 正文补上尚未执行的操作、检查前置条件、待执行操作不算遗漏的规则；图 3 的节点 B 同步体现该前提（图 4 不改）；多 Agent 并行 H3 新增同时/先后结算只触发一次整体验收、等待用户回答的子 Agent 可能延迟验收但不锁界面/不构成死锁两条说明，并链接架构。
  - `docs/architecture.md`、`docs/architecture.en.md`：在“主动送审不是插件托管验收 / Proactive review is not plugin-hosted verification”小节的操作送审句补一句尚未执行操作、前置条件与不算漏项。
  - `docs/usage.md`、`docs/usage.en.md`：`#proactive-vs-passive` 段补同主题一句；多 Agent 协作列表补“同时或先后结束 → 根处理结算 → 稳定结束边界只触发一次整体验收”句；门控限制句补“不构成死锁”，中英同步。
  - `scripts/validate-docs.mjs`：图 3 的 `FIGURE_LABELS` 增加待执行操作前提标签；README、usage、architecture 的必选 token 增加“尚未执行 / 前置条件 / 不算当前遗漏或缺失交付 / 不得当作漏项”“一次整体验收 / 不各自触发或重复验收”“`running` 延迟验收 / 不锁界面、不死锁”等中英事实校验。
  - `tests/docs/contract.test.ts`：同步图 3 标签与上述 README 文案断言；不新增运行时测试。
  - 未修改 `src/`、`client/`、`tests/host/`、`tests/release/changelog.test.ts`、release fixtures、`CHANGELOG*`、`package.json`、版本号；未提交、推送、打标签、发布或安装依赖。
- 本轮复跑验证（2026-12-27，Node.js `v24.22.3` / pnpm `11.28.5`，PATH 前置同前）：
  - `node scripts/validate-docs.mjs` → `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`。
  - `pnpm test:docs` → 2 个文件 / 24 项通过（`contract.test.ts` 17、`render-diagrams.test.ts` 7）。
  - `pnpm test:release` → 6 个文件 / 184 项通过。
  - `pnpm docs:render --out-dir docs/previews` → `docs:render: OK — 8 diagrams rendered and validated`；图 3 修改后重渲（zh figure 3 1568×3858、en figure 3 1568×4428），并查看 zh/en 图 3 预览，未见文本截断。
  - `pnpm exec biome format --write scripts/validate-docs.mjs tests/docs/contract.test.ts` → 2 个文件 No fixes applied；随后 `biome format` 检查同 2 个文件 No fixes applied；`git diff --check` → 退出 0。
  - 上方“最终集成验证”的完整 `pnpm verify`（退出 0）是本次复核修订**之前**的结果；本轮按 lead 指示只重跑 docs / release / render 等定向验证，未再跑完整 `pnpm verify`、`build`、`test:host`。
- 工作区状态不变：改动仍未提交、未发布；T-0008 仍是未发布的任务记录。

## 修订后完整验证（2026-12-27，lead 指定重跑，最终）

本节是 docs 代理完成上述复核修订后的再次完整验证，作为当前树的最新验证结果；上一节所述“未再跑完整 `pnpm verify`”只描述 docs 代理当轮定向验证的状态。

### 工作树稳定确认

- 运行前后用 `git diff --binary | git hash-object --stdin` 与 TASK 文件 SHA-256 核对：差异树哈希均为 `391bc4468931f57858db2547bdf5c4960937f3e1`，`TASK.md` 哈希均为 `AD6384A8437FC3508EF23CFEE0C2FB633EC8231E21BE581342B4FD0EA6C69242`；工作区状态一致，验证期间无其它编辑。
- 进入本节的编辑只追加在本记录末尾；未改源码、README、architecture、usage、DETAIL、CONTRIBUTING、validator 或 contract 测试。

### 新增条款的源码对照

- “说明尚未执行的操作、检查前置条件、不算当前遗漏或缺失交付、不得当作漏项”与 `src/core/prompt.ts:143` 的 `ACTION_REVIEW_SYSTEM_PROMPT` 一致（`Identify the pending action and ask it to check the prerequisites, not count the unexecuted action as a gap`）；README/usage/architecture 的新增句子及图 3 节点 B 与该事实一致。
- 并发子 Agent 只触发一次：`agent/turn-stopping` 只对主/根 Agent 生效，`classifyPassiveGate` 在相关子 Agent 活动期间暂缓；`tests/host/fortisloop-subagent-gate.test.ts` 的用例 B/F 已验证多个子 Agent 同时或先后结算后只在稳定结束边界触发一次整体验收，用例 E 验证子 Agent 自身停止不触发；README/usage 新增的一次触发、不各自触发、不重复验收表述与代码及测试一致。
- 等待用户回答的本地子 Agent 在 DSH 仍可能报 `running`：`classifyPassiveGate` 将其归为 `subagent-running` 并 `defer`，`agent/turn-stopping` 直接返回、不循环等待，因此会延迟验收结论但不锁界面、不阻止根 Agent 结束该轮、不构成死锁；与 architecture/usage/README 的已知限制表述一致。
- 图 3 仍为 `flowchart TD`，新增节点文字通过 validator/contract 的图标签与结构校验；完整 `docs:render` 重渲并校验 8 张 PNG 成功（新图 3 渲染尺寸 zh 1568×3858、en 1568×4428）。

### 完整 `pnpm verify`（退出码 0）

环境：2026-12-27，PATH 前置同前，Node.js `v24.22.3`、pnpm `11.28.5`，Windows 仓库根。

- `format:check`：`Checked 65 files in 14ms. No fixes applied.`。
- `lint`：退出 0；`Checked 67 files in 24ms. No fixes applied. Found 62 warnings.`（另有 1 info；均在未修改的既有文件，未发现本次修改的 docs/scripts/tests/docs 文件警告）。
- `typecheck`、`build`：退出 0。
- `test:coverage`：**21 个测试文件 / 486 项通过**；v8 覆盖率 statements **97.52%**、branches **93.59%**、functions **98.45%**、lines **99.25%**。
- `test:docs`：**2 个文件 / 24 项通过**（`contract.test.ts` 17 项、`render-diagrams.test.ts` 7 项）。
- `test:host`：**2 个文件 / 14 项通过**（`fortisloop-host.test.ts` 8 项、`fortisloop-subagent-gate.test.ts` 6 项）。
- `docs:render`：`docs:render: OK — 8 diagrams rendered and validated`（README.md 4 张、README.en.md 4 张）。
- `pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.0-beta.6.tgz (39 files)`。
- `release:verify`：`verify: OK`；tag `v0.1.0-beta.6`、package version `0.1.0-beta.6`、prerelease `true`，中英 release notes 存在且一致。
- `eval:offline:check`：退出 0；11 个合成任务的离线评测通过。
- `git diff --check`：退出 0，无输出。

### 清理与最终结论

- 验证后清理本次生成的 `coverage/` 中除 `coverage-summary.json` 外的产物和 `tests/.tmp`；保留 `docs/previews/`（8 张）与 `.tmp/` 既有文件。
- 未修改 `src/`、`client/`、`tests/host/`、`tests/release/`、release fixtures、`CHANGELOG*` 或 `package.json`/版本号；未安装依赖，未 commit/push/tag/release。
- **最终结论：修订后的文档（包括待执行操作前提、并发只触发一次、等待回答可能延迟但不死锁）与当前源码及 host 测试一致；八张图渲染校验通过，完整 `pnpm verify` 退出 0，未发现新的不准确或过期表述。** 剩余限制同前：主动送审是提示词软约束；多 Agent 门控只在 DSH `0.3.0-rc.5` 上实证；行内 `FortisLoop` 行依赖 DSH Web Connection；lint 仍有 62 条既有警告（未处理）。

### 追加本节后的收尾复验

- `node scripts/validate-docs.mjs`：退出 0，`docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`。
- `pnpm test:docs`：退出 0，2 个文件 / 24 项通过（`tests/docs/contract.test.ts` 17 项、`tests/docs/render-diagrams.test.ts` 7 项）。
- `git diff --check`：退出 0，无输出。
- 复验后 `coverage/` 仍只有 `coverage-summary.json`，`tests/.tmp` 不存在，`docs/previews/` 仍有 8 张预览，`.tmp/` 既有文件保留。
