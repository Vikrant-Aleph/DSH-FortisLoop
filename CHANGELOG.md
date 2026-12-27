# 更新日志

简体中文 | [English](CHANGELOG.en.md)

`Unreleased` 记录尚未发布的改动。若使用 GitHub 预发布包，请看下方带日期的版本说明，或先[核对安装来源](docs/usage.md#compatibility)。

格式参考 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本遵循[语义化版本规范](https://semver.org/lang/zh-CN/)。发布脚本从两份日志的同名版本小节提取说明。

## [Unreleased]

暂无未发布变更。

## [0.1.0-beta.6] - 2026-12-27

### 新增

- 启用 FortisLoop 时，主 Agent 的操作提示新增两条要求：执行发布版本、部署上线、对外发送等难以撤回的操作前，先将当前工作成果及证据主动提交验收，当前内容通过后才按原授权执行；会自动触发发布的版本标签须在推送前送审。操作执行后若验收发现还需修改，须先获用户明确确认才返工；再次发布须另行授权，不自动递增版本号。这些属于提示词约束，不会拦截工具调用。

### 变更

- 多 Agent 协作时，改为在根 Agent 结束当前用户任务轮次时统一整体验收：相关子 Agent 及其后代仍在工作时暂缓，不调用验收模型，也不消耗验收或反馈次数；等根 Agent 收到并处理子 Agent 的结算结果、再次准备结束时才进入验收。验收期间相关子 Agent 产生新结果、使验收依据变化时，丢弃本次过期结果。空闲驻留且只在等待后续输入的子 Agent 不算仍在工作；已完成、失败或取消的子 Agent 不阻塞验收。每轮仍最多 8 次验收、7 条自动修复反馈，配置、权限与其他策略不变；启用时的操作送审提示也不变。被动门控只使用宿主事件与可选的子 Agent 状态查询，不增加模型调用或定时轮询。结算通知只延续原用户任务，不当作新的用户需求。

## [0.1.0-beta.5] - 2026-12-27

### 修复

- 修正 `0.1.0-beta.4` 发布说明的版本归因：`v0.1.0-beta.3` 使用相同的独立子 Agent 机制，但仍有旧排障说明并包含完整 Mermaid CLI 开发依赖；排障说明修正、Mermaid CLI 按需化与 `node_modules` 优化均属于 `v0.1.0-beta.4`。同步 README、使用指南、架构与贡献指南的双语段落并增加文档契约断言。

## [0.1.0-beta.4] - 2026-12-27

### 变更

- 修正使用指南“显示已安装但不运行”的排障项：移除当前版本不存在的必需共享 `llm` 服务要求，改为检查会话模型路由、`subagents` 服务、`spawn` provider 及 `enabled`；新增中英文文档契约断言防止回归。
- Mermaid CLI 不再作为默认开发依赖：从 `devDependencies` 移除 `@mermaid-js/mermaid-cli`；`docs:render` 在本地没有 CLI 时通过 `pnpm dlx @mermaid-js/mermaid-cli@11.17.1` 按需拉取。全新 `pnpm install --frozen-lockfile` 后 `node_modules` 从约 583.7 MB / 34,219 文件降至约 197.7 MB / 4,260 文件，完整验证仍通过。

## [0.1.0-beta.3] - 2026-12-27

### 变更

- 独立验收恢复为全新的独立进程内子 Agent：通过可选的 `subagents` 服务及其 `spawn` provider 启动，拥有独立上下文并继承主 Agent 的工具与运行权限，按提示词做只读检查与运行不会修改文件的验证，不重放主 Agent 历史。每轮最多 8 次验收、自动修复反馈最多 7 条，第八次验收后不再自动继续。当前工作区宿主套件为 8/8 通过（含真实子 Agent 工具探针）。
- 同步并重构中英文 README、使用指南、架构、贡献指南和离线评测文档：补充 30 秒数据流、术语、常见改动路线、依赖体积说明、提示词缓存布局与安全边界；明确 `review.ts` 仅为旧直接流路径。离线评测把当前核心驱动到真实 8/7 终止状态并刷新结果。

### 修复

- 验收请求不再施加任何插件侧输出上限：不发送固定 `maxTokens`，也不再按 32,000 字符截断响应；改用 DSH/提供方模型的默认调用限制。提供方自身以 `max-tokens` 结束时仍以 `truncated-output` 报告，其他失败结束为 `request-failed`。验收不设置插件侧超时或截止时间。
- FortisLoop 状态行支持与 DSH 行内活动摘要一样的可展开子行：显示验收子 Agent 的真实推理（思考）和工具活动（如读取、运行命令）的脱敏、限长摘要与输入/输出，逐行展开、不写入日志；不采集主 Agent 修复步骤，它们仍留在 DSH 原生过程摘要中。
- 修复纯问题型回答任务的识别：用户提问包含“为什么”“为何”“哪里”“什么”“是否”或 `where`/`what` 等疑问表达且没有实际执行指令时，最终回答文本现在会作为 `deliverable` 传入独立验收；带实际修复/实现等执行指令的混合请求仍按执行任务处理。
- FortisLoop 状态行活动子行全部改用 DSH 原生图标组件（通过 `dsh.client.external` 加载 `@deepseek-ai/dsh-client-ui-primitives/client`）：思考使用 `IconThinkOutlineRegular`，其他活动按原生过程摘要映射，展开/收起使用原生 Chevron 组件；不再使用自定义内联 SVG 图标。

## [0.1.0-beta.2] - 2026-12-27

### 变更

- DSH 兼容范围扩大到 `^0.3.0-alpha.1 || 0.4.0-alpha.1`，Node.js 仍为 `^24.22.3 || >=26.13.1`。已发布的 `v0.1.0-beta.1` 仅支持 `0.3.0-rc.5`，不包含此次兼容范围更新。当前 7 项宿主测试在 `0.3.0-rc.5` 上通过 7/7；`0.3.0-alpha.1`、`0.3.0-rc.1`、`0.4.0-alpha.1` 的验证记录来自较早的构建。
- 每次验收改为通过 DSH 的共享 LLM 服务发起一次无工具的直接模型请求。验收使用固定系统提示词，不再启动子 Agent 或继承其预设和工具。
- 插件启用后默认 `enabled: true`。上限改为每个任务两次验收（首次和复验）、一次自动修复反馈，按轮次计数。澄清不占修复次数。验收没有插件设置的超时或截止时间，旧 `timeoutMs` 键被忽略。

### 验收与反馈

- 验收采用五字段 JSON：`verdict`、`summary`、`evidence`、`issues`、`clarifications`。结论为 `PASS`、`INCOMPLETE`、`UNVERIFIED`、`NEEDS_CLARIFICATION` 或 `BLOCKED`。受阻时显示原因和解除条件。插件侧的 `ERROR` 单独表示请求、响应校验或反馈投递失败。
- 验收可沿任务保留前轮工具记录、有效测试证据及交付正文，并只读获取修改工具指向的文件内容，脱敏、限长并标记 `truncated`。识别到测试要求时，最后一次已识别修改之前的测试不再有效。缺少可用通过记录会把 `PASS` 转为 `UNVERIFIED`，最新测试失败则把 `PASS` 转为 `INCOMPLETE`。
- 只有遗漏、缺证或需要澄清时才发送 `<fortisloop-verification>`，含 `Status` 与 `Attempt`、编号列出的缺口与建议或问题与选项。澄清只询问一次并等待用户，Host 的待处理问题信号会被尊重。插件对问题去重，跨轮保留原任务的回答和约束；识别到独立新请求时清除旧澄清状态。

### 包与文档

- 项目与插件包改用 560×560 SVG 图标和双语简介。默认文档为简体中文，英文版使用 `.en.md` 后缀；README 与指南改为按安装、使用、排障和开发任务导航。

## [0.1.0-beta.1] - 2026-12-26

### 新增

- 在正常的、由真实用户发起的主 Agent 轮次即将结束时，独立验收交由一个全新的独立进程内子 Agent 执行：它通过可选的 `subagents` 服务及其 `spawn` provider 启动，拥有独立上下文、以主 Agent 为父级、向调用方交付结果，使用只读的验收 Agent 提示词并继承工具，输入是经过长度限制、脱敏的证据快照。原先单次无工具的 LLM 请求（temperature 0、maxTokens 1024）不再是 Host 验收器。没有回退路径：缺少子 Agent 服务或 provider 时，验收会以 `unverified`（代码 `request-failed`）结束，而原始轮次继续。
- 严格校验四字段结论（`verdict`、`reason`、`evidenceIds`、`missing`），并核对引用编号确实来自本轮已有证据。
- 确定性的测试证据门槛：用户要求测试时，只有最新一次被识别为修改的操作之后通过的测试记录才能支持 `pass`；过期、失败或相互矛盾的测试证据不能作为通过依据。
- 在结论为 `revise` 时持续修复与复验：主 Agent 会收到一条带来源标记、仅含经校验缺口的引导消息，随后再次接受验收。每个任务最多进行八次验收（首次验收计入其中），最多七次缺口引导；第八次验收仍为 `revise` 时以未通过结束，`blocked` 与 `unverified` 仍是终止结果。
- 区分通过、修复中、未通过、受阻与未验证等结果。超时、无效响应和请求失败会放行原始流程，不会标记为通过。
- 接入停止前事件，跳过子 Agent、被截断的轮次、取消以及重复的停止事件；出现新用户输入、轮次结束、会话销毁或插件卸载后丢弃过期结果。
- Web 客户端为 `conversation.chat.node` 注册八个内联节点类型——`fortisloop-status-1` 至 `fortisloop-status-8`（`MAX_REVIEW_SLOTS=8`）——并注册 `conversation.chat.turnTail`（id `fortisloop-status`，order 90）；`FortisLoop` 前不显示品牌图标。槽位 N 在第 N 个主 Agent 停止边界生成：一条不含工具调用块（仅文本/推理）的 `assistant/message` 后接 `step/end`，设定 `anchorSeq = step/end.seq + 0.06`；配合 `groupTree: 'turn'`，每个槽位都是 Turn 层级的独立行，因此槽位 1 锚点之后的主 Agent 原生修复行仍位于相邻验收行之间。每个槽位选择第 N 个 `reviewing` 历史条目，并从紧随其后、直到下一个 `reviewing` 条目之前的状态就地推导结果：最终状态显示 passed/not-passed/blocked/unverified 标签（含测试变体或 detail）；`remediating` 状态显示客户端专有的 `revised` 显示状态，其标签为 `验收未通过 · 已请求修复`（英文：`Check failed · repair requested`），并附带修复阶段的 detail；否则该行显示 `正在验收…`（英文：`Reviewing evidence…`）。其活动仍是所选 `reviewing` 条目的可展开验收子 Agent 行。FortisLoop 只渲染这些验收行及其结果：不显示 `remediating` 行或标签，也不收集修复活动；主 Agent 的修复步骤仍只出现在原生 DSH 过程摘要中。不存在单独的最终终止行，也没有单个节点累积所有 reviewing 行：轮次关闭后较早的失败行仍保持可见（例如 `验收未通过 · 已请求修复`），只有关闭时最后一个尝试槽位（`closed && boundaries === slot`）会隐藏，并交由 `conversation.chat.turnTail` 条目渲染该最后尝试更新后的结果与活动，而不是额外一行或完整历史。一个已关闭且只有未完成 reviewing 尝试的轮次不渲染任何内容；仅有终止状态的旧历史回退到最后一个有效状态。客户端根节点带有 `data-fortisloop-status`/`data-fortisloop-row`，槽位节点带有 `data-fortisloop-slot`；每个组件恰好渲染一行。仅隐藏关闭时的最后一个槽位并交由 `turnTail` 渲染它，从而保留原生 `lastContent` 处理、回复分支、fork 与操作栏；较早关闭的槽位锚定在最终助手回复之前。客户端在轮次打开期间每 800 毫秒轮询一次状态，不附加 live-region 语义；默认可见的无头日志行仍报告简洁的验收结果。
- 在验收子 Agent 的 `reviewing` 分组内，FortisLoop 的逐条活动子行与原生 DSH 披露项一样可单独展开：每条默认折叠、独立开合，并可通过键盘操作按钮与 `aria-expanded` 使用。思考子行展开后显示经过限制与脱敏的推理正文（最多 8,000 个字符），折叠时首行预览最多 240 个字符；工具子行展开后显示输入/输出卡片，其中包含 `输入`（Input）与 `输出`（Output）区段，各自脱敏、最多 4,000 个字符并支持滚动；错误状态以颜色标记。没有可展示的详情、输入或输出时，不渲染子行披露项。即使槽位推导出的结果变为 `revised` 或最终状态，这些可展开的验收活动仍随该槽位保留。
- Host 在内存中保存状态历史，每个会话最多保留最近 32 个轮次；会话销毁或插件卸载时清除，重启后丢失。需要认证的 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` 路由返回该轮的 `{status, history}`（省略 `turn` 时选择最高轮次），并携带上述受限的活动详情；日志从不携带活动详情。每次发布的 `reviewing`、`remediating` 与最终状态转换都保留在历史中。只有 `reviewing` 条目携带可选的 `activities`（全新验收子 Agent 的真实动作），每组最多 64 行；`remediating` 仍是内部状态、日志/状态值与路由历史条目，只带 `detail`，不带 `activities`。活动条目带有稳定的 `id`，以及可选的 `detail`、`input`、`output` 与 `state` 字段。Host 采集器按调用 id 将 `tool/call` 与 `tool/result` 关联，并把输出与结算状态更新到同一 id 的活动上；控制器就地合并相同 id 的更新。
- 配置项 `enabled`（默认 `true`）与 `timeoutMs`（默认 `120000`，范围 `1`–`600000`）；`timeoutMs` 限定一次验收子 Agent 运行的时长。
- 发现元数据、包图标与原创双语 Logo。
- 英文与简体中文的 README、使用、架构和贡献文档，包含两张流程图。
- CI 校验与由标签触发的 GitHub Release 自动化：严格的 SemVer 标签校验、从本更新日志提取的双语同步发布说明、带 SHA-256 校验的发行资产，以及可安全重跑的发布流程。
