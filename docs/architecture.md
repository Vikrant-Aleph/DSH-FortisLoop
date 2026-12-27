# 架构

简体中文 | [English](architecture.en.md)

DSH-FortisLoop 是一个 DeepSeek Harness Host 插件，在主 Agent 准备正常结束一轮任务时介入。插件从会话事件和工作区选取证据，通过 DSH 的 `subagents` 服务及 `spawn` provider 启动独立验收子 Agent。该子 Agent 继承主 Agent 的工具与运行权限，但不重放主 Agent 历史，也不执行任务修改；它给出判断，插件校验结果、决定是否反馈，执行修改和向用户提问的仍是同一个主 Agent。

**自 v0.1.0-beta.6 起**：插件启用时，通过 DSH 原生的 `systemPrompt.section` 为主 Agent 增加操作送审提示（`fortisloop-action-review`）：在执行发布版本、部署上线、对外发送等难以撤回的操作前先送审，当前内容通过后才按原授权执行，会自动触发发布的版本标签也须在推送前送审；操作执行后如需修改，须先获用户确认，再次发布须另行授权，且不自动递增版本号。验收子 Agent 不获得该提示。它是 prompt 软约束，不拦截工具调用，不新增手动送审 API，也不替代既有的停止时验收流程；原有预算与权限不变。

以“修复购物车运费并运行回归测试”为例，`tests/host/fortisloop-host.test.ts` 中的脚本化场景只经历一次 `turn/start` 和一次 `turn/end`：

| 同一轮内的事件 | 插件的决定 | 状态历史新增项 |
| --- | --- | --- |
| 主 Agent 写入后准备停止，声称已修复 | 没有修改后的测试记录。验收返回 `UNVERIFIED`，控制器注入一条“先验证”反馈 | `reviewing` → `unverified` |
| 主 Agent 运行测试，再次准备停止 | 用新快照重新核对全部有效要求。模型返回 `PASS` 且测试证据符合要求，不再注入消息 | `reviewing` → `passed` |

这里的复验由**下一次正常停止**触发。若模型第一次就返回 `PASS`，本地[测试门槛](#test-gate)也会拦下缺证的通过结论。验收通过只说明所选证据支持要求，不能证明实现正确。

### 30 秒数据流

1. **停止入口**：`agent/turn-stopping` 触发 Host 适配层；适配层先按可选的 `subagents.rootOf`、`listDescendants`、`agents.get` 与活跃 run 判断[多 Agent 被动门控](#multi-agent-gate)，仍在工作时直接暂缓且不消耗次数；随后 `FortisLoopController` 校验主 Agent 身份、轮次、真实用户输入、预算与等待状态。
2. **证据快照**：`src/core/evidence.ts` 选取当前任务的需求、工具记录、答案正文，并按需只读获取变更文件；`src/core/prompt.ts` 按固定顺序序列化，不插入会话/轮次/尝试等易变元数据。
3. **独立验收**：`verifyWithHost` 通过 `subagents.startActivation` 在 `spawn` 下创建全新子 Agent；它继承父级的工具、运行权限、预设与模型路由，收到一条以固定 `VERIFIER_SYSTEM_PROMPT` 开头、后跟 `<fortisloop-verification-input>` 材料围栏的初始任务消息，不重放主 Agent 历史。
4. **活动与结论**：子 Agent 的真实推理与工具动作通过 `session/event` 流入 `reviewing` 活动；完成后 `src/core/verdict.ts` 校验五字段 JSON 并应用测试门槛。控制器发布状态，并在预算内用 `agent.steer()` 让同一个主 Agent 继续修复或补证；下一次正常停止才复验。
5. **展示与观测**：`GET /api/fortisloop.status` 为网页状态行提供状态与历史；`FortisLoop review metrics` / `review cache summary` 只记录计数、耗时和缓存指标，不记录正文。

**核心不变量（改动前先确认）**：每轮最多 8 次验收、7 条自动修复反馈；业务结论只有 `PASS` / `INCOMPLETE` / `UNVERIFIED` / `NEEDS_CLARIFICATION` / `BLOCKED`；没有插件侧超时或输出字符上限；每次验收都是独立子 Agent；工具/权限继承与只读检查是提示词约束，并非插件强制的只读沙箱；轮次预算随 `(sessionId, turn)` 结束释放，澄清记录按会话跨轮保留。多 Agent 协作下的被动门控只决定何时触发整体验收，不改变这些预算、`enabled` 配置或操作送审提示。

| 排查问题 | 代码入口 | 相关测试（`tests/unit/` 下） |
| --- | --- | --- |
| [为什么没有验收，或结果被丢弃？](#stop-hook) | `src/index.ts`、`src/core/config.ts`、`FortisLoopController.handleTurnStopping` | `host-waiting.test.ts`、`controller-lifecycle.test.ts` |
| [多 Agent 协作时为什么暂缓或丢弃验收？](#multi-agent-gate) | `src/index.ts`（`classifyPassiveGate`、`selectRelevantSubagentRuns`、`evaluatePassiveGate`）、`src/core/evidence.ts`、`src/core/controller.ts`（`invalidateInFlight`） | `passive-gate.test.ts`、`evidence.test.ts`、`controller.test.ts` |
| [哪些要求和文件进了请求？](#snapshot) | `src/core/evidence.ts`、`src/core/prompt.ts` | `evidence.test.ts`、`prompt.test.ts` |
| [模型结论怎样变成公开状态？](#protocol) | `src/index.ts`（`verifyWithHost`）、`src/core/prompt.ts`、`src/core/verdict.ts`、`src/core/types.ts`；`src/core/review.ts` 仅为离线/单元测试使用的旧直接流协议路径 | `verdict.test.ts`、`review.test.ts`（旧直接流解析）、`host/fortisloop-host.test.ts` |
| [为什么没有再修复或又问了问题？](#controller) | `src/core/controller.ts`、`src/core/feedback.ts` | `controller.test.ts`、`feedback.test.ts` |
| [如何定位运行时错误？](#failures) [哪些文本会离开工作区？](#data-boundaries) | `src/index.ts`、`src/core/redact.ts`、`src/core/text.ts` | `review.test.ts`、`text.test.ts` |
| [如何核对网页行](#status-route)与[日志用量](#metrics)？ | `client/client.js`、`src/core/metrics.ts` | `client.test.ts`、`metrics.test.ts` |

安装见 [README](../README.md)，日常操作见[使用指南](usage.md)，版本和验证范围见[兼容性](#compatibility)。

## <a id="stop-hook"></a>停止钩子与结果有效期

`src/index.ts` 是 Host 适配层。它通过 `apply` 注册 Cordis 监听器，把事件、只读文件读取器、`verify`、`steer` 和 `isCurrent` 传给不依赖 DSH 的核心控制器。插件没有声明必选依赖（`inject = []`）；验收时通过可选的 `subagents` 服务及其 `spawn` provider 启动子 Agent，并通过可选的 `agents` 注册表读取子 Agent 的活动与用量。`connection` 只用于网页路由，`sessionProjections` 只读等待信号和用量；两者均可缺省。缺少子 Agent 服务或 provider 时，验收以 `request-failed` 错误结束，不回退到共享请求。

`resolveConfig` 只识别布尔键 `enabled`。配置缺省、`null` 或 `{}` 时默认开启；配置类型不合法或 `enabled` 不是布尔值会在激活时报错。`enabled: false` 让控制器在构建验收证据快照前返回，不发请求、不发布验收状态、不注入反馈。它不会卸载 Host 监听器；适配层仍能观察事件、缓存工具结果元数据。

### 事件从哪里来

| 事件 | 适配层处理 |
| --- | --- |
| `session/event` | 在 `turn/start` 和 `turn/end` 更新生命周期与用量基线；按调用 ID 配对 `tool/call`、`tool/result`，成功且未标记 `pending` 的 `ask_user_question` 结果发出回答信号。 |
| `tools/result` | 按 Agent 和调用 ID 缓存最终 `isError` 与可选 `exitCode`，每个 Agent 最多 512 条。它补充会话记录，不提供问题正文。 |
| `agent/inbox/inserted` | `user` 和 `user-question-reply` 会使在途验收失效，并参与[澄清处理](#clarification)。插件反馈的来源 `fortisloop-review` 不算真实用户输入。 |
| `agent/turn-stopping` | 在 `turn/end` 之前等待处理完成。记下 `agent.session.seq` 作为 `boundarySeq`，读取 `snapshotEvents()`，交由控制器决定是否验收。 |
| `agent/disposed`、`session/disposed` | 中止该会话的在途请求，清除任务、澄清记录、最新状态与历史。插件卸载时停止接收新工作，中止所有请求，等待活跃钩子结束；可选路由由其 Cordis 作用域注销。 |

### 哪些停止会被跳过

1. `isMainAgentHeader` 排除 `origin` 为 `subagent` 或 `side` 的会话，也排除 `delegationDepth > 0` 的会话。缺少可选头字段不影响准入。主轮次取消或出错不走正常停止路径；停止信号已中止或本轮 `assistant/message`、`assistant/attempt` 的流记录出现 `max-tokens` 时也跳过。
2. `userQuestions.active` 中有非空问题且条目标记为 `state: 'open'`（旧格式可缺少 `state`），说明主 Agent 正在等人回答。`continued`、投影不可用或读取失败都不构成等待信号。插件还会单独检查自己的待答问题；正文里的问号不触发等待。
3. 普通轮次仍需本轮 `turn/start` 和真实用户输入；插件反馈、定时或目标续跑等不算真实用户输入。仅含 `subagent-settled`/`agent-message` 通知、没有真人输入的结算续跑轮次按[多 Agent 门控](#multi-agent-gate)允许构建证据，并锚定最近的真实用户任务需求。快照构建抛错或返回 `null` 时跳过。已有任务还需通过[预算和重复停止检查](#controller)。
4. 多 Agent 协作时，根 Agent 的停止还需通过[被动门控](#multi-agent-gate)：相关子 Agent 及后代仍在工作、根 inbox 有未处理的结算消息、或验收返回后异步复核发现新事件或工作状态时，本轮暂缓或丢弃本次验收；门控查询失败时回退既有流程。

开始验收时，控制器先增加 `reviewCount`、发布 `reviewing`，再等待请求。真实用户输入、轮次结束、后续轮次开始或销毁可主动中止请求。启动子 Agent 会向父会话追加 `subagent/catalog` 书签事件；`isCurrent()` 是 async 的，验收返回后会重跑门控查询，并只容忍本次验收预留 verifier `childId` 的 `subagent/catalog` 新增，其他任何主会话新事件都会使结果失效。返回时控制器还会检查任务对象、取消信号和 `isCurrent()`，不能用旧判断指导新工作。

## <a id="multi-agent-gate"></a>多 Agent 协作下的被动验收触发（v0.1.0-beta.6）

被动门控只挂在根 Agent 的 `agent/turn-stopping` 上。它不启动验收子 Agent、不改变预算，也不清空已经启动的子 Agent；已经开始的验收仍按预算计数。每次停止先读取可选的 `subagents.rootOf(agent)`（存在时要求 `rootOf(agent) === agent`）和 `subagents.listDescendants(rootSessionId, signal)`；子 Agent、侧聊与 `delegationDepth > 0` 的会话继续由 `isMainAgentHeader` 排除。

判断是否暂缓时，适配层综合以下信息：

- **根 inbox 未处理**：根 Agent 的 inbox（`nextStep`、`nextTurn`）仍有来源为 `subagent-settled` 或 `agent-message` 的消息时暂缓。
- **活跃 run 跟踪**：插件在启用期间通过 `subagent/start` 与 `subagent/end` 维护 run（`runId`、直接子 Agent id、父会话和是否本地）。只把位于该根子树、且不是本次验收预留子 Agent 及其后代的 run 与后代纳入判断；外部 run（`local: false`）视为仍在工作。
- **本地 Agent 状态**：对相关本地 run，用可选的 `ctx.agents.get(id)` 读取状态。`status` 为 `idle` 且 inbox 中仍有停放的 `nextStep`/`nextTurn` 输入时不算工作；`idle` 而没有停放输入按结算中（settling）暂缓；`running` 或 starting（活跃 run 已发布但 Agent 尚未注册或查询不到）也暂缓。后代目录中仍为 `running` 的本地 Agent 同样暂缓，覆盖漏掉生命周期事件的情况；只有空闲驻留的目录条目不算工作。已完成、失败或取消的子 Agent 不再留下活跃 run，不阻塞验收。
- **允许**：没有相关活跃工作，且根 inbox 没有上述未处理消息时，进入原有验收流程。

`isCurrent()` 支持异步实现。验收返回后，控制器在裁决前再次 `await` 它：适配层先确认根 session 除本验收子 Agent 预留 `childId` 的 `subagent/catalog` 外没有新事件，再重新执行同一门控查询；等待期间或查询后若又有新事件、信号中止或门控显示仍在工作，则丢弃本次结果。`session/event` 会提前使在途验收失效：根 session 出现非本次预留 `subagent/catalog` 的新事件时调用 `invalidateInFlight`；`agent/inbox/inserted` 的来源为 `subagent-settled` 或 `agent-message` 时也使其失效。已开始的验收即使失效也不退回次数，过期判定不会发布。验收子 Agent 的 `childId` 由 `randomUUID()` 预留，在 `startActivation` 前登记、异步复核结束后移除；它及其后代不参与门控，也只有这个预留子 Agent 的 `subagent/catalog` 被 `isCurrent()` 容忍。

根 Agent 处理子 Agent 结算结果时，轮次可能只有 `subagent-settled` 或 `agent-message` 消息而没有新的真人输入。`buildEvidenceSnapshot` 允许这种轮次构建证据，并沿用该任务最近的真实用户需求链；结算通知不算需求，历史中没有真实用户需求时快照仍返回 `null`。此时快照把所选要求链的最早锚点轮次到当前轮的连续 `taskTurns` 都纳入证据范围：中间即使只有结算通知、没有 requirement entry 的根 Agent 处理轮次，其中根的工具、修改和测试记录也会计入。验收通过 `verifyWithHost` 启动全新子 Agent；插件不合并子 Agent 自己的工具与测试记录，整体验收依赖根 Agent 的最终答复、根会话记录和工作区。门控没有额外模型调用或定时轮询，只读取宿主事件与可选查询；每轮 8 次验收、7 条反馈的预算、`enabled` 配置、权限与操作送审提示都不变，禁用插件时不会执行门控查询。

限制：

- 只实证于开发依赖固定的 DSH `0.3.0-rc.5`。DSH 没有公开列出“正在 starting 中”的子 Agent 的 API；门控可见的只是已发布的 `subagent/start`/`subagent/end` 活跃 run 与 `listDescendants()` 目录。正常的 `subagent` 工具会等待子 Agent 启动完成才返回，因此通常的停止边界不会落在这个窗口；若宿主在该窗口内触发停止，门控无法发现尚未出现在事件或目录里的启动中会话。
- DSH 对等待用户回答的本地子 Agent 仍报告 `status: 'running'`。门控会把它当作仍在工作并暂缓根轮次的验收；这不会锁住界面或阻止根 Agent 结束本轮，但可能延迟验收结论。
- 可选的 DSH API 缺失、调用失败或抛错（`listDescendants`、`agents.get`、`rootOf` 等）时，只写一条固定警告，随后回退既有停止验收行为。触发前的门控查询和验收返回后的 `isCurrent()` 复核都适用这一回退：门控不可用时不会阻止本次验收结果继续裁决，因此门控不提供绝对保证。`rootOf` 缺失或抛错时仅按 `isMainAgentHeader` 与旧流程处理。门控不会因查询失败而拒绝原流程。
- 活跃 run 只由插件启用期间观察到的 `subagent/start`/`subagent/end` 事件维护，且只存在内存中。插件重载前已经启动的 run 可能缺少 start 事件；外部子 Agent 没有本地 Agent 状态可查，只能靠这两类事件跟踪。目录中仍为 `running` 的本地后代会被状态查询发现；其余重载或冷恢复窗口是已知残余。

## <a id="snapshot"></a>从会话事件到验收输入

### 需求如何跨轮延续

`buildEvidenceSnapshot` 从最后一个匹配本轮的 `turn/start` 开始读取事件，遇到对应的 `turn/end` 就停止。真实输入包括来源为 `user`、`user-question-reply` 的消息，以及能配对问题并解析出答案的成功 `ask_user_question` 结果。结构化回答取选项和自定义文本，按 ID 附上对应问题；空的跳过项不算选择。无法提取结构化答案的 `user-question-reply` 回退到消息文本。

`selectCurrentTaskEntries` 先选本轮所有需求。只有本轮每一项都是续写、修订、引用或回答，才沿先前条目倒查到第一条实质请求，再按事件序号排序。控制器可用 `answerTurns` 把普通文本的澄清回答纳入这条链。其他情况下，即使主题词相同，也不引入前轮需求。普通路径下，选中条目涉及的轮次加上当前轮构成工具证据和交付文本的查找范围；仅含子 Agent 结算/消息（`subagent-settled`/`agent-message`）的续跑快照则取所选 requirement chain 最早锚点轮次到当前轮的连续区间（`taskTurns`），以纳入中间结算处理轮次的根工具、修改与测试证据，但不引入更早任务。

例如，用户先说“导出报表、中文表头、不要上传”，主 Agent 列出“1. CSV，2. JSON”，用户回答“第二个”，随后要求“只导出本月”，最后又说“把格式改回 CSV”。插件保留用户原话的顺序，给“第二个”附上 `Selected from the preceding main-Agent options: option 2 = JSON`。系统提示要求模型只替换有冲突的格式要求，仍检查本月范围、中文表头和禁止上传。

`context` 只解释指代，不单独构成需求。能识别序号时只取所选项；“就按你说的”这类引用只能从紧邻的问题或选项消息中提取明确建议句，无法定位则省略。任务切分依赖措辞：写成独立请求的补充可能丢失旧约束，可用“只”“再”“保留”等续写标记或重述约束。插件不声称做到了完美的语义需求改写，也不会另发模型请求来合并历史。

### 快照与发送字段

`buildVerifierUserMessage` 按下表顺序序列化所选字段。内部 `EvidenceSnapshot` 的事件序号、证据 ID、语言和测试门槛留在本地。

| 字段 | 来源与限制 |
| --- | --- |
| `requirements` | 最近 24 条选中需求，每条 `text` 最多 4,000 字符，可选 `context` 最多 1,600 字符。快照缺少该字段时回退到内部用户记录。 |
| `priorClarifications`（可选） | 上一次仍待核对的问题、原因、选项与可选建议，供模型理解用户刚给出的回答。 |
| `objectiveEvidence` | 只取工具记录的 `tool`、`call`、`ok`、`change`、`test`、`testOutcome`、`output`。调用摘要最多 400 字符，输出最多 1,200 字符；非文本块用计数标记代替。 |
| `artifacts`（可选） | 最多 6 个文件，每项 `path` 最多 500 字符，`content` 最多 4,000 字符；读入或内容裁剪不完整时带 `truncated: true`。 |
| `deliverable`（可选，最后） | 写作、翻译、解释、问答等任务取范围内最后一条非空助手正文，最多 12,000 字符。`isAnswerTask` 优先识别实际执行指令，执行任务不把助手自评当成交付证据。 |

内部证据列表还包含当前轮用户和助手的摘录（分别限 3,000 和 2,000 字符）。裁剪目标是最多 80 条、序列化预算 32,000 字符中预留 512 字符。这个预算仅约束内部记录，**不是整个模型输入的上限**。需求、文件和交付文本另有各自的限制。

`classifyToolCall` 按工具名和参数识别修改。文件候选取自修改类调用的首个非空路径参数（`path`、`file_path`、`filePath`、`file`、`filename`、`target`），按路径字符串去重。它不扫描工作区或解析任意命令中的路径，也不要求调用已成功。因此文件快照能说明读取时的内容，不能证明是哪次调用写入的。

`makeArtifactReader` 以会话 `cwd` 的真实路径为根，检查解析后的目标，拒绝越界路径和指向工作区外的符号链接。只读普通文件的前 128 KiB，按 UTF-8 解码；含 NUL、路径未知或读取失败时跳过该文件。含 NUL 检查不能识别所有二进制格式。复验重新读取，不能从截断片段推断未读内容。

## <a id="protocol"></a>验收子 Agent、协议与本地裁决

`verifyWithHost` 通过 `subagents.startActivation` 向 `spawn` provider 启动一个全新子 Agent：`parent` 为主 Agent、`delivery: 'caller'`、标签 `FortisLoop independent verification`，并传入取消 `signal`。子 Agent 拥有独立会话和上下文，继承父级模型路由、工具与运行权限；它的首条用户消息由固定的 `VERIFIER_SYSTEM_PROMPT` 与 `buildVerifierUserMessage` 的材料围栏组成。子 Agent 的启动或运行失败映射为插件 `ERROR`（`request-failed` 或 `truncated-output`），不回退到共享请求或主流程。

| 请求字段 | 值 |
| --- | --- |
| 提示词 | Host 通过 `startActivation.prompt` 传入**一条初始任务消息** `buildVerifierPrompt(snapshot)`：开头是固定的 `VERIFIER_SYSTEM_PROMPT`，随后是 `buildVerifierUserMessage` 的围栏材料。DSH 的子 Agent 系统提示、工具定义与运行上下文另由宿主提供。提示词不插入会话数据；它要求子 Agent 只做判断，工具仅用于只读、检索和运行不会修改文件的检查，不得修改文件或配置、发送消息或询问用户。 |
| 输入材料 | JSON 放在 `<fortisloop-verification-input>` 围栏内的单条用户消息中，转义 `<`、`>`、U+2028 和 U+2029；文件、工具输出、交付物按待检查数据处理。 |
| 工具与运行权限 | `spawn` 子 Agent 继承主 Agent 的工具与运行权限（包括运行测试命令），并使用其模型路由。提示词要求只做不修改文件的检查；插件不额外授予写入、绕过审批或提升权限。 |
| 输出预算、信号与超时 | 插件不向子 Agent 传固定 `temperature`、`purpose`、`maxTokens` 或字符截断上限，模型调用沿用 DSH/提供方的默认输出限制。子 Agent activation 关联外部取消信号，停止或任务取消会中止它；清理最多等待 1 秒。旧 `timeoutMs` 被忽略，插件不设置验收超时或截止时间。 |

只读检查是提示词层面的约束，**不是插件强制的沙箱或工具过滤**；父级工具与运行权限决定子 Agent 实际能做什么，插件不会自动降低权限。提示词禁止主动修改任务文件、配置或发送消息，但仍应在具备写权限的宿主中按这一边界审查其行为。

Host 通过 `ctx.on('session/event')` 与 `agents` 注册表读取子 Agent 会话，`createActivityCollector` 将其真实的 `thinking` 与工具活动（如 `read`、`commands`）报告给 `reviewing` 状态行，详情脱敏、限长；主 Agent 的修复步骤与父会话的 `subagent/catalog` 记录不算验收活动。只解析 `stopReason = completed` 的最终子 Agent 输出为五字段 JSON；`max-tokens` 映射为 `truncated-output`，其他非 completed 结束、启动/结果异常映射为 `request-failed`，外部取消丢弃迟到结果。子 Agent 的 `assistant/message` 与 `assistant/attempt` 事件用量汇总为验收 metrics。`src/core/review.ts` 的 `runVerification` 仍保留直接流解析，用于单元测试和离线协议对照，不是 Host 运行时路径；`invalid-stream` 仅属于该旧路径。

### 五字段 JSON 与公开状态

`parseVerificationResult` 要求单个 JSON 对象，恰含下列五个字段。顶层另行统计成员以识别 `JSON.parse` 会覆盖的重复键；嵌套对象校验解析后的字段集合。枚举精确匹配，其他字符串去除首尾空白后不得为空。

| 字段 | 结构 |
| --- | --- |
| `verdict` | 下表五种业务结论之一。`ERROR` 不是模型可返回的结论。 |
| `summary` | 最多 600 字符。 |
| `evidence` | 最多 8 条事实陈述，每条最多 500 字符；不是内部证据编号。 |
| `issues` | 最多 5 项。每项恰含 `type`（`missing`、`incorrect`、`unverified` 或 `blocked`）和 `requirement`、`finding`、`suggestion`（各最多 500 字符）。 |
| `clarifications` | 最多 3 项。每项必填 `question`、`reason`、`options`，可选 `recommendation`。文本字段各最多 500 字符；`options` 可为空数组，最多 8 项，每项最多 200 字符。 |

| 有效结论 → 公开状态 | `issues` | `clarifications` | 控制器动作 |
| --- | --- | --- | --- |
| `PASS` → `passed` | `[]` | `[]` | 本地门槛通过后结束，不反馈。 |
| `INCOMPLETE` → `incomplete` | 至少一项 `missing` 或 `incorrect`，可混合其他类型 | `[]` | 有明确可修复缺口，预算允许时要求修复并验证。 |
| `UNVERIFIED` → `unverified` | 非空，全部为 `unverified` | `[]` | 证据不足，预算允许时要求先验证现有实现。 |
| `NEEDS_CLARIFICATION` → `needs-clarification` | `[]` | 1 至 3 项 | 过滤已答问题，请主 Agent 一次问清剩余项，然后等待回答。 |
| `BLOCKED` → `blocked` | 非空，全部为 `blocked` | `[]` | 必要外部条件不可用且无已授权替代方案，显示解除条件，不反馈。 |

提示要求模型先判断下一步是否依赖用户决定。只有关键信息无法从现有材料确定、不同选择会实质影响结果且没有安全可逆的合理默认值时才提问。独立事项先处理确定缺陷，再取可获得的证据。缺少凭据或权限属于外部限制，不应让用户在聊天中粘贴密钥。这些取舍靠模型判断；结构校验无法证实陈述为真。

### <a id="test-gate"></a>测试门槛怎样改变 `PASS`

`detectTestRequirement` 按用户原话的分句顺序识别测试要求。“不要跳过测试”算要求，后续“不用测试”可撤销，单纯解释测试失败不自动要求运行。`classifyToolCall` 识别测试命令和修改操作；工具结果的 `ok` 优先取 `tools/result` 的错误标志，只有 `ok` 的修改记录才设 `change: true`。

`buildEvidenceSnapshot` 丢弃序号不晚于最后一次已识别修改的测试记录，包括跨轮旧测试。`computeTestGate` 检查余下最后一条测试；没有修改时看最后一条测试。`inferTestOutcome` 结合工具错误、退出码、中断标记和失败摘要推断结果。没有退出码也没有失败信号时，成功的工具调用可能被推定为通过。工具归类和结果识别都是启发式，不能确认测试覆盖了目标行为。

`enforceTestGate` 只改写**要求测试时的模型 `PASS`**：

| 最近的适用测试 | 最终结论 |
| --- | --- |
| `ok` 且 `testOutcome = 'passed'` | 保留 `PASS`。 |
| `testOutcome = 'failed'` | 改为 `INCOMPLETE`，生成一项 `incorrect`。 |
| 没有记录或没有可用的通过证据 | 改为 `UNVERIFIED`，生成一项 `unverified`。 |

降级时重建五字段结果，`evidence` 和 `clarifications` 为空，不沿用被否决的通过理由。其他结论不会因有测试通过而自动升级。

## <a id="controller"></a>预算、澄清与反馈

`FortisLoopController` 把不同寿命的状态分开保存。跨轮保留原始要求，不代表跨轮共用预算。

| 状态 | 作用域和释放时机 |
| --- | --- |
| `TaskState` | 按会话和轮次保存计数、边界、在途标志、等待标志与 `AbortController`。本轮结束即释放，下轮重新计数。 |
| `ClarificationState` | 每个会话保留当前任务的 `pending`、`answered`、`awaitingUser`、`userResponded`、`answerTurns`，可跨正常轮次。 |
| `statuses`、`histories` | 按会话和轮次保留最新状态及已发布的转换，独立于预算；详见[状态路由](#status-route)。 |

每个轮次的任务状态最多 8 次验收（`MAX_REVIEWS_PER_TASK = 8`）和最多 7 条自动修复反馈（`MAX_STEERS_PER_TASK = 7`）。已有在途请求、处于失效中、`boundarySeq` 没有增加、仍在等回答、无需再验收或预算用尽，都不会发起新请求。已开始的验收即使失效也不退回次数；同一状态在较新的停止边界只能使用剩余预算。

`INCOMPLETE` 和 `UNVERIFIED` 仅在 `reviewCount < 8` 且 `steerCount < 7` 时发送反馈。发送成功才增加 `steerCount`、设置 `awaitingNextReview`，再发布结果。否则只发布结果。`PASS`、`BLOCKED` 和 `error` 都不触发自动重试。

### <a id="clarification"></a>为什么不会反复提问

1. `handleClarificationResult` 按清理后转小写的问题文本去重，过滤 `answered`，先发布 `needs-clarification`。有剩余问题且 Host 未报告等待时才注入提问反馈。澄清占用当次验收，不增加 `steerCount`，可以一直提问到第八次验收。没有剩余问题时保留该状态，不再提问，也不改判通过。
2. 等待期间即使主 Agent 再次停止，也跳过验收。真实回答将 `userResponded` 置为真；下次符合条件的验收带上 `priorClarifications`，并从回答所在轮次提取需求和证据。若仍在同一轮需有剩余次数；进入新一轮则重新计数。回答本身不直接触发请求。
3. 用户回答后若模型又返回完全相同的一组问题，整组视为已答；若只返回真子集，消失的项视为已答，只保留仍未解决的项。`INCOMPLETE`、`UNVERIFIED` 清空待答队列并保留已答记录；`PASS`、`BLOCKED` 还清除已答记录。`error` 终止本轮验收，不等于清除会话的澄清记录。
4. 有澄清记录时，`startsNewTask` 单独判断 `source=user` 是否提出独立的新请求。它检查请求动作、续写标记、短选项和补充措辞，不把所有普通文本都当成新任务。识别出新任务，或 `turn/end` 明确给出非 `completed` 原因时，清除旧澄清和任务状态，避免带入旧问题或误用旧去重记录。

### 主 Agent 收到的消息

`formatVerificationFeedback` 只渲染三种可操作结论。适配层调用 `agent.steer()`，消息为 `role: 'user'`、`source.kind: 'fortisloop-review'`。标签固定为英文，提示语按需求中是否有汉字选择中文或英文。以下分别示例明确错误、缺少证据和需要决定：

```text
<fortisloop-verification>
Status: INCOMPLETE
Attempt: 1/8

1. Requirement: 数量为零时不收运费
   Finding: 回归测试期望运费为 0，实际为 5
   Suggested action: 修正零数量分支并重跑回归测试

请只处理上述未解决的需求，保留已完成的工作，并验证修复结果。
</fortisloop-verification>
```

```text
<fortisloop-verification>
Status: UNVERIFIED
Attempt: 1/8

1. Requirement: 修复后运行回归测试
   Missing evidence: 最新修改之后没有测试记录
   Suggested action: 先运行相关测试并确认结果

先验证现有实现。只有验证发现实际问题时才修改代码。
</fortisloop-verification>
```

```text
<fortisloop-verification>
Status: NEEDS_CLARIFICATION
Attempt: 1/8

1. Question: 报表应采用哪种格式？
   Reason: 下游导入程序只接受一种格式，现有材料没有注明
   Options:
   - CSV
   - JSON
   Recommendation: 按下游导入程序要求选择

请用用户的语言一次问清尚未回答的关键问题，然后等待回答。不要代替用户选择，也不要继续依赖该决定的操作。
</fortisloop-verification>
```

问题项按 `type + requirement + finding` 去重，保留首项。即使结论是 `INCOMPLETE`，其中的 `unverified` 项仍用 `Missing evidence:`。没有选项或建议时省略对应行。动态值中的控制字符、换行和连续空白折叠为空格，`<`、`>` 替换为 `‹`、`›`，防止伪造新行或闭合标签。整条消息上限为 12,000 字符。

## <a id="failures"></a>失败、取消与恢复

请求、协议或反馈失败会发布 `error` 和固定 `detail`，不算通过，不回退或自动重试。先按日志或路由里的 `code` 定位失败阶段：

| `code` | 检查点 |
| --- | --- |
| `request-failed` | 验收子 Agent 无法启动或结束：缺少 `subagents` 服务或 `spawn` provider，启动或结果等待失败，未收到外部取消信号却以 `aborted` 结束，或以 `error`、`refusal` 等其他非 `completed` 原因结束。缺少可选服务不会阻止插件挂载，而是在验收时得到此错误。 |
| `truncated-output` | 验收子 Agent 以 `max-tokens` 结束（提供方默认输出预算耗尽）。插件不设置固定 `maxTokens` 或字符上限；其他失败结束归入 `request-failed`。主轮次截断则直接跳过验收。 |
| `invalid-json` | 输出为空、只有空白或无法解析为 JSON。 |
| `invalid-verdict` | JSON 可解析，但字段集合、顶层重复键、枚举、字段上限或跨字段约束不合规。 |
| `steer-failed` | 模板格式化失败或 `agent.steer()` 抛错。澄清状态在发送前发布，历史中可能先有 `needs-clarification` 再有 `error`。 |

`cancelled` 是内部结果，不发布终态。控制器移除当前未完成的 `reviewing`，但历史仍可能保留这条开始记录。停止监听器捕获到未处理的适配异常时只写固定警告，原轮次继续。排查无状态时先确认插件已激活，再查[准入与失效](#stop-hook)，不要把空历史当作通过。

## <a id="data-boundaries"></a>数据边界

| 去向 | 包含什么 | 边界与限制 |
| --- | --- | --- |
| 验收子 Agent 的提供方和模型 | 插件选择的固定验收指令前缀与[选定输入](#snapshot)，可能含用户原话、先前澄清、命令、工具输出、文件路径与正文、最终回答；DSH 还给子 Agent 注入其继承的工具定义与运行上下文。短文本可能完整发送。 | 不重放主 Agent 的完整对话、推理或主系统提示，不额外附加会话 ID、轮次、尝试次数、时间戳或用量。自由文本本身仍可能含标识符；子 Agent 可使用继承工具读取工作区并运行非修改性检查。 |
| 主 Agent | 经校验并按模板渲染的反馈，可进入主会话消息记录。 | 不转发原始模型响应，不改变工具权限、审批、沙箱、模型设置或 `/goal`。 |
| 网页连接 | 会话内的状态、历史和限长 `detail`，可能包含模型生成的需求、发现或问题。 | 结构校验与单行处理不是秘密检测；接口不提供完整输入快照。 |
| 插件日志 | 状态行含会话 ID、轮次、状态与可选错误代码；指标行只含计数、耗时、比率或 `unknown`。 | 不写 `detail`、原始提示、模型正文、工具输出、文件正文或澄清内容。 |

`redactSecrets` 在需求、上下文、调用摘要、工具输出、文件路径与内容、交付文本中匹配常见凭据模式，再限长。它可能漏掉未知格式；`priorClarifications`、网页详情和反馈中的模型字段并不统一再过一遍该脱敏器。不要把截断、转义或模型指令当作保密保证。

插件不单独落盘或跨会话复用任务状态。卸载或重启会丢失内存状态，但不会删除 DSH 已保存的会话事件、进程日志或提供方收到的数据。

## <a id="status-route"></a>状态路由与网页行

可选 `connection` 注册 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>`，认证由 Host 连接层负责。处理器只校验查询参数并读取内存，不另行按会话鉴权。返回 `{ status: PublicStatus | null, history: PublicStatus[] }`，带 `cache-control: no-store`。

- `sessionId` 长度为 1 至 200 字符；`turn` 若提供必须是十进制非负安全整数。参数无效或查无记录时返回 `{ status: null, history: [] }`。省略 `turn` 时，最新状态和历史分别按各自最高轮次查找；取消后两者可能不同，查具体轮次应传 `turn`。
- `MAX_RETAINED_STATUSES_PER_SESSION = 32` 限制每个会话保留的轮次数，不限制单轮历史的条数。每轮历史按发布时间排列，超限时淘汰最早加入的轮次。
- `PublicStatus` 必含 `state`、`turn`。`detail` 是限 600 字符的单行摘要，按结论附加发现或问题，`BLOCKED` 还包含 `suggestion` 表示解除条件；尾部可能被截断。`code` 仅用于 `error`。`activities` 是 `reviewing` 历史条目上的验收子 Agent 活动，控制器容量 `MAX_STATUS_ACTIVITIES = 64`；Host 将子 Agent 的真实推理（`thinking`）与工具活动（如 `read`、`commands`，带脱敏输入/输出）报告为活动，客户端可像 DSH 行内活动摘要一样逐行展开。活动文本脱敏并按类型限长（摘要 240 字符、推理详情 8,000 字符、输入/输出详情各 4,000 字符），不写入日志；主 Agent 的修复步骤不进入验收活动，留在 DSH 原生过程摘要中。

`client/client.js` 的运行时依赖是 `['slots', 'locale', 'uiConversation']`，清单的 `dsh.client.inject` 为 `["@deepseek-ai/dsh-client-ui-chat"]`，`dsh.client.external` 为 `["@deepseek-ai/dsh-client-ui-primitives/client"]`（通过 DSH 模块表加载原生 UI 组件）。网页行拼接 FortisLoop、状态标签与可选 `detail`，不单独显示 `code`；`reviewing` 历史条目中的 `activities` 渲染为可展开的思考/工具子行（`aria-expanded`，逐行开合），活动详情来自脱敏、限长的详情字段，不在日志中。活动子行全部使用 DSH 原生图标组件，映射与原生过程摘要一致：`thinking`→`IconThinkOutlineRegular`，`read`/`webFetch`→`IconBrowseOutlineRegular`，`search`→`IconSearchOutlineRegular`，`edit`/`write`→`IconEditOutlineRegular`，`commands`→`IconApiOutlineRegular`，`webSearch`→`IconGlobeOutlineRegular`，subagents→`IconAgentsOutlineRegular`，`tools`→`IconSparkleRegular`；展开/收起使用 `IconChevronDownOutlineRegular`/`IconChevronUpOutlineRegular`，不再使用自定义内联 SVG 图标。没有网页连接时仍可从进程日志排查。

1. 客户端为 `fortisloop-status-1` 至 `fortisloop-status-8` 注册 `conversation.chat.node` 渲染器。`MAX_REVIEW_SLOTS = 8` 与八次验收上限对齐。正常任务最多使用前 8 个槽位。
2. 非空且没有工具调用块的 `assistant/message` 是停止候选。随后 `step/end` 使 `boundaries` 加一；当 `boundaries === slot` 时设置 `anchorSeq = step/end.seq + 0.06`。`groupTree: 'turn'` 把行放在原生过程摘要同级，修复步骤留在相邻的验收尝试之间。
3. 开放轮次每 800 ms 轮询，关闭时重读一次。第 N 个槽位从第 N 条 `reviewing` 到下一条 `reviewing` 之前找第一个终态。因此若提问后注入失败，网页行可能仍是澄清，应以路由最新状态和日志核对。
4. 关闭时满足 `closed && boundaries === slot` 的槽位设为 `visibility: 'hidden'`，较早的结果保留原位。`conversation.chat.turnTail`（id `fortisloop-status`，order 90）通过 `tailView` 只显示最后一次尝试的结果，保留原生 `lastContent`、分叉与回复操作定位。已关闭但只有 `reviewing` 的尝试不显示。界面测试可查 `data-fortisloop-status`、`data-fortisloop-row` 和 `data-fortisloop-slot`。

## <a id="metrics"></a>日志与用量

`fortisloop` logger 以 info 级别写入 DSH 进程日志。以下为格式示例，非实测账单：

```text
FortisLoop turn=1 state=unverified session=example-session
FortisLoop review metrics turn=1 attempt=1 requests=1 latencyMs=842 cacheReadTokens=20 cacheWriteTokens=0 uncachedInputTokens=10 outputTokens=5
FortisLoop review cache summary turn=1 attempts=2 requests=2 latencyMs=1700 cacheReadTokens=40 cacheWriteTokens=0 uncachedInputTokens=20 outputTokens=10 totalInputTokens=60 cacheHitRate=66.7%
FortisLoop main flow usage turn=1 requests=unknown latencyMs=unknown cacheReadTokens=unknown cacheWriteTokens=unknown uncachedInputTokens=1200 outputTokens=180 totalInputTokens=unknown cacheHitRate=unknown
```

- 状态行在 `error` 时于 `session` 前附加 `code=<error-code>`。非取消且带指标的验收结果另写单次记录；`attempt` 从 1 开始，`usage.inputTokens` 映射为 `uncachedInputTokens`。
- 有验收尝试的轮次在 `turn/end` 汇总已收集的验收指标。`attempts` 统计开始的尝试，`requests` 汇总有指标的请求数；取消或路由缺失时两者不一定相同。
- 主流程用量来自可选 `tokenUsage` 投影在 `turn/start` 和 `turn/end` 的差值。任一读数缺失或计数回退，该项为 `unknown`；无法据此推算请求数和延迟。

`totalInputTokens = cacheReadTokens + cacheWriteTokens + uncachedInputTokens`。`cacheHitRate` 用汇总后的 `cacheReadTokens / totalInputTokens`，显示为一位小数的百分比。缺少任一输入项时总量和比率都为 `unknown`；总量为零时比率为 `unknown`，不补零也不平均各次命中率。

## <a id="compatibility"></a>兼容性与验证范围

`v0.1.0-beta.6`（2026-12-27）声明 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`，最低 `0.3.0-alpha.1`，不包括 0.2.x 或其他 0.4 alpha。上一版 `v0.1.0-beta.5` 使用相同的独立子 Agent 机制，修正了 `0.1.0-beta.4` 的版本归因文档；更早的 `v0.1.0-beta.4` 包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化；`v0.1.0-beta.3` 使用相同的独立子 Agent 机制，但仍有旧排障说明并包含完整 Mermaid CLI 开发依赖；`v0.1.0-beta.2` 使用共享 `llm` 的直接请求与旧预算；`v0.1.0-beta.1` 旧资产只支持精确的 `0.3.0-rc.5`。本地重新构建也可能与发布资产不同；核对来源、版本和实际产物，不要仅按包版本号推断行为。环境矩阵见[使用指南](usage.md#compatibility)。

当前工作区宿主套件共 14 项测试、2 个文件（`tests/host/fortisloop-host.test.ts` 8 项、`tests/host/fortisloop-subagent-gate.test.ts` 6 项），最近一次在开发依赖固定的 DSH `0.3.0-rc.5` 上的记录为 14/14 通过；[更新日志](../CHANGELOG.md)中 beta.3 的 8/8 是历史记录。两个宿主文件都在真实 Agent Loop 中加载打包入口，使用脚本化模型和工具，连接路由也用测试替身。`0.3.0-alpha.1`、`0.3.0-rc.1` 和 `0.4.0-alpha.1` 的依据是较早的安装与运行验证，不能据此声称完整 14 项套件在每个版本都通过。

验证命令见[贡献指南](../CONTRIBUTING.md#tests-and-checks)。[离线评测](../eval/offline/README.md)可复现合成样本上的协议决策和输入前缀比较，不能测出真实模型准确率、提供方缓存命中率、费用或延迟。
