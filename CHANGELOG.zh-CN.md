# 更新日志

本文件记录 DSH-FortisLoop 的所有重要变更。格式参考
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，发布版本遵循
[语义化版本规范](https://semver.org/lang/zh-CN/)。每个版本的发布说明都从本文件与
`CHANGELOG.zh-CN.md` 中相同的 `## [<版本>]` 小节提取。

## [Unreleased]

暂无未发布变更。

## [0.1.0]

### 新增

- 在正常的、由真实用户发起的主 Agent 轮次即将结束时，独立验收交由一个全新的独立进程内子 Agent 执行：它通过可选的 `subagents` 服务及其 `spawn` provider 启动，拥有独立上下文、以主 Agent 为父级、向调用方交付结果，使用只读的验收 Agent 提示词并继承工具，输入是经过长度限制、脱敏的证据快照。原先单次无工具的 LLM 请求（temperature 0、maxTokens 1024）不再是 Host 验收器。没有回退路径：缺少子 Agent 服务或 provider 时，验收会以 `unverified`（代码 `request-failed`）结束，而原始轮次继续。
- 严格校验四字段结论（`verdict`、`reason`、`evidenceIds`、`missing`），并核对引用编号确实来自本轮已有证据。
- 确定性的测试证据门槛：用户要求测试时，只有最新一次被识别为修改的操作之后通过的测试记录才能支持 `pass`；过期、失败或相互矛盾的测试证据不能作为通过依据。
- 在结论为 `revise` 时持续修复与复验：主 Agent 会收到一条带来源标记、仅含经校验缺口的引导消息，随后再次接受验收。每个任务最多进行八次验收（首次验收计入其中），最多七次缺口引导；第八次验收仍为 `revise` 时以未通过结束，`blocked` 与 `unverified` 仍是终止结果。
- 区分通过、修复中、未通过、受阻与未验证等结果。超时、无效响应和请求失败会放行原始流程，不会标记为通过。
- 接入停止前事件，跳过子 Agent、被截断的轮次、取消以及重复的停止事件；出现新用户输入、轮次结束、会话销毁或插件卸载后丢弃过期结果。
- Web 客户端同时注册 `conversation.chat.node`（key `fortisloop-status`）与 `conversation.chat.turnTail`（id `fortisloop-status`，order 90），并在 `FortisLoop` 前不显示品牌图标。轮次打开期间，自定义 Chat 节点渲染实时状态历史，并设置 `groupTree: 'turn'`，因此从一开始就显示在原生 TurnProcess 披露项（`正在分析请求`）之外的 Turn 层级，与原生过程摘要同级而非其子项；它每 800 毫秒轮询一次状态，不附加 live-region 语义。轮次结束时该节点隐藏，内置的 `conversation.chat.turnTail` 列表条目在顶层行渲染相同的可见行类型，只读取一次，并使用相同的可折叠分组。FortisLoop 只显示验收子 Agent 的 `reviewing` 分组与最终验收结果（passed、not-passed、blocked、unverified）：`remediating` 行及其主 Agent 修复活动不再显示，也不再收集，客户端不再包含修复标签；主 Agent 的修复步骤仅保留在原生 DSH 过程摘要中。带活动记录的 `reviewing` 行是可折叠按钮，含 chevron、`aria-expanded`，默认折叠，交互方式与 DSH 过程摘要一致；嵌套子行展示验收子 Agent 的这些真实动作，例如思考、读取、运行命令等。`data-fortisloop-status` 标记最后一个可见的验收状态。由于 `turnTail` 条目不计入 `lastContent`，原生的回复分支、fork 与操作栏保持可用。默认可见的无头日志行仍会报告简洁的验收结果。
- 在验收子 Agent 的 `reviewing` 分组内，FortisLoop 的逐条活动子行与原生 DSH 披露项一样可单独展开：每条默认折叠、独立开合，并可通过键盘操作按钮与 `aria-expanded` 使用。思考子行展开后显示经过限制与脱敏的推理正文（最多 8,000 个字符），折叠时首行预览最多 240 个字符；工具子行展开后显示输入/输出卡片，其中包含 `输入`（Input）与 `输出`（Output）区段，各自脱敏、最多 4,000 个字符并支持滚动；错误状态以颜色标记。没有可展示的详情、输入或输出时，不渲染子行披露项。
- Host 在内存中保存状态历史，每个会话最多保留最近 32 个轮次；会话销毁或插件卸载时清除，重启后丢失。需要认证的 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` 路由返回该轮的 `{status, history}`（省略 `turn` 时选择最高轮次），并携带上述受限的活动详情；日志从不携带活动详情。每次发布的 `reviewing`、`remediating` 与最终状态转换都保留在历史中。只有 `reviewing` 条目携带可选的 `activities`（全新验收子 Agent 的真实动作），每组最多 64 行；`remediating` 仍是内部状态、日志/状态值与路由历史条目，只带 `detail`，不带 `activities`。活动条目带有稳定的 `id`，以及可选的 `detail`、`input`、`output` 与 `state` 字段。Host 采集器按调用 id 将 `tool/call` 与 `tool/result` 关联，并把输出与结算状态更新到同一 id 的活动上；控制器就地合并相同 id 的更新。
- 配置项 `enabled`（默认 `true`）与 `timeoutMs`（默认 `120000`，范围 `1`–`600000`）；`timeoutMs` 限定一次验收子 Agent 运行的时长。
- 发现元数据、包图标与原创双语 Logo。
- 英文与简体中文的 README、使用、架构和贡献文档，包含两张流程图。
- CI 校验与由标签触发的 GitHub Release 自动化：严格的 SemVer 标签校验、从本更新日志提取的双语同步发布说明、带 SHA-256 校验的发行资产，以及可安全重跑的发布流程。
