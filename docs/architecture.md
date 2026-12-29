# 架构

简体中文 | [English](architecture.en.md)

DSH-FortisLoop 是一个 DeepSeek Harness Host 插件：主 Agent 准备正常结束一轮时自动验收，也可由主 Agent 调用 `verify_task`（可选字符串 `pending_action`） 主动验收。两个入口共享服务、证据规则与预算；独立 verifier 判断后，插件校验并交付结论，实际修改和向用户提问的仍是主 Agent。

## 设计概览

```text
停止时验收 / 主动工具调用
           ↓
门控与证据快照（阶段、范围）
           ↓
统一服务（预算、合流、复用）
           ↓
独立 verifier → 五字段结论
           ↓
本地校验 → 停止时反馈 / 工具结果
```

| 边界 | 职责 | 不负责什么 |
| --- | --- | --- |
| Host 适配层 `src/index.ts` | 接入 DSH 事件、工具、子 Agent 和状态路由 | 不替主 Agent 执行修复 |
| 核心 `src/core/` | 选择证据、协调验收、校验结论和生成反馈 | 不把模型结论当作事实证明 |
| verifier 子 Agent | 独立判断选定材料，可按需检查 | 不是文件系统或只读沙箱 |
| 客户端 `client/client.js` | 展示状态和可选设置 | 不决定验收结论 |

先看[阶段与证据](#snapshot)理解送审内容，再看[预算与合流](#controller)理解请求生命周期；排障可直接使用下方代码与测试索引。模型提供方接收的数据和脱敏限制见[数据边界](#data-boundaries)。

- **一个服务**：`FortisLoopController` 管理预算、状态与历史、澄清、取消、合流、PASS 复用与结果交付。两个入口方法 `handleTurnStopping`（被动）与 `handleVerifyTask`（主动）都进入统一内部路径 `requestReview`；`src/core/coordinator.ts` 的 `ReviewCoordinator` 只保存按 `(sessionId, turn, scopeKey)` 索引的在途 `ReviewFlight` 与每个 `(sessionId, turn)` 最近的 `PASS`。未真正启动的请求、缓存复用与合流不增加验收计数；停止时入口只有实际成功投递自动修复消息才增加反馈计数。
- **阶段与证据**：`VerificationStage` 为 `completion`、`pre-action` 或 `post-action`。明确的待执行描述用于操作前核对；普通停止及无参主动核对以完成阶段为基准。操作类别相同的历史成功不证明当前操作已执行。
- **两套权限边界分开**：`verify_task` 仅主 root Agent 可见可调用（Native 与主 Agent 的 PTC 程序内调用均可）；普通子 Agent、侧聊和 verifier 通过 `tools.restrict({ deny: [...] })` 与 guard/execute 复核看不到它。verifier 在隔离作用域中还会隐藏已知写入、管理操作、代理委派与媒体生成类工作流工具，保留宿主原本的权限与只读检查、查询工具；只读检查仍是提示词约束。
- **指令与已知工具隔离不是沙箱**：`src/core/isolation.ts` 精简 verifier 子 Agent 的系统说明、已知无关 section/context、项目指令消息和已知工作流工具；主 Agent 与普通子 Agent 不受影响，保留的工具仍由宿主权限和只读提示约束，不是只读沙箱。
- **精简协议**：verifier 返回固定五字段 `verdict`、`summary`、`evidence`、`issues`、`clarifications`；`verify_task` 的短结果就是这五字段，不再包一层 outcome。阶段、范围、不可逆操作状态、执行证据、工作区变更与文件按固定顺序进入请求；指纹、task key、边界序号、会话与轮次等缓存/执行元数据不发往模型。

核心不变量（改动前先确认）：每轮最多 8 次真实验收与 7 条自动修复反馈，分别计数；验收预算由两个入口共享，自动修复只由停止时入口成功投递时计数，`verify_task` 从不自动 steer；业务结论只有 `PASS` / `INCOMPLETE` / `UNVERIFIED` / `NEEDS_CLARIFICATION` / `BLOCKED`，`ERROR` 是插件侧失败；没有插件侧超时或输出字符上限；每次真实验收都是独立子 Agent；真实验收才 +1 `reviewCount`，启动后取消或失效不退；轮次预算随 `(sessionId, turn)` 结束释放，澄清记录按会话跨轮保留；可靠 `PASS` 仅在同一任务、范围与完整指纹且未失效时复用；提示词不拦截工具或不可逆操作。

| 排查问题 | 代码入口 | 相关测试（均相对于 `tests/`） |
| --- | --- | --- |
| [统一服务、预算与合流](#controller) | `src/core/controller.ts`、`src/core/coordinator.ts` | `unit/controller.test.ts`、`unit/coordinator.test.ts` |
| [主动工具为什么没启动或没有行？](#proactive-service) | `src/index.ts`（`VERIFY_TASK_TOOL_*`、`validateVerifyTaskArgs`、`registerVerifyTaskTool`、`registerVerifyTaskPrompt`）、`src/core/controller.ts`（`handleVerifyTask`）、`client/client.js` | `unit/action-review.test.ts`、`unit/action-review-host.test.ts`、`host/fortisloop-action-review.test.ts` |
| [阶段推断与证据快照](#snapshot) | `src/core/evidence-unified.ts`（统一快照、阶段、指纹与复用）、`src/core/types.ts`、`src/core/prompt.ts`；`evidence.ts` 保留旧构建器 | `unit/evidence.test.ts`、`unit/evidence-unified.test.ts`、`unit/prompt.test.ts` |
| [verifier 指令隔离](#verifier-isolation) | `src/core/isolation.ts`、`src/index.ts` | `unit/isolation.test.ts`、`host/isolation.test.ts` |
| [协议与本地裁决](#protocol) | `src/core/verdict.ts`、`src/core/prompt.ts`、`src/index.ts`（`verifyWithHost`） | `unit/verdict.test.ts`、`host/fortisloop-host.test.ts` |
| [没有验收或结果被丢弃](#stop-hook) | `src/index.ts`（`evaluatePassiveGate`）、`src/core/controller.ts` | `unit/passive-gate.test.ts`、`unit/host-waiting.test.ts`、`unit/controller-lifecycle.test.ts` |
| [为什么没有再修复或又提问](#controller) | `src/core/controller.ts`、`src/core/feedback.ts` | `unit/feedback.test.ts`、`unit/controller.test.ts` |
| [网页行](#status-route)与[日志用量](#metrics) | `client/client.js`、`src/core/activity.ts`、`src/core/metrics.ts` | `unit/client.test.ts`、`unit/activity.test.ts`、`unit/metrics.test.ts` |

安装见 [README](../README.md)，日常操作见[使用指南](usage.md)，版本和验证范围见[兼容性](#compatibility)。

## <a id="proactive-service"></a>主动验收入口与工具

**注册与提示。** 除非初始配置静态为 `enabled: false`，Host 在 `apply` 中注册 `verify_task`，但实际执行和提示内容会在运行时重新读取 `resolved.enabled`。插件仍声明 `inject = []`，没有必选依赖；工具经可选 `ctx.inject(['tools'], scope => ...)` 的 scope 注册，定义是原始 `ToolDefinition`，不静态依赖 `dsh-tools` 运行时。工具名常量 `VERIFY_TASK_TOOL_NAME = 'verify_task'`；参数 schema 允许唯一可选字符串 `pending_action`；`validateVerifyTaskArgs` 接受省略参数，拒绝其他字段及无效字符串。完整使用指导在静态 `VERIFY_TASK_TOOL_DESCRIPTION` 中；主 Agent 的短系统行为约束通过可选 `systemPrompt.section` 注册（名 `fortisloop-verify-task`、order 700、`interpolate: false`），仅对 `isMainAgentHeader` 的会话在启用时返回 `VERIFY_TASK_SYSTEM_PROMPT` 或无 `tools` 服务时的 `VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT`；运行时关闭后返回空字符串。运行时关闭时，已注册工具的 `execute` 返回禁用错误（不返回 `PASS`、不启动门控或 verifier），控制器跳过新启动与自动反馈，已经启动的验收继续用自己的启动参数完成。若宿主有网页连接服务，状态路由仍注册并可访问，禁用时不发布新状态，查询只返回 `{ status: null, history: [] }`。

**权限。** 仅主 root Agent 可发现和调用 `verify_task`；Native 直接调用和主 Agent 的 PTC 程序内调用（`exec.parent` 存在）都允许。`scope.tools.guard` 与 `execute` 都复核 `exec.agent`、`isMainAgentHeader` 与 `subagents.rootOf(agent) === agent`（存在时）。对其它 Agent，插件通过 `agent.ctx.tools.restrict({ deny: ['verify_task'] })` 在注册表与 PTC SDK 中隐藏该控制工具，并在启用时对已有 Agent、在 `agent/created` 时对新 Agent 应用，作用域卸载时解除；verifier 子 Agent 在隔离作用域内额外 deny（见[指令隔离](#verifier-isolation)）。普通子 Agent、侧聊和 verifier 仍继承其余工具、运行权限、预设与默认模型路线；verifier 的模型和推理强度可由[验收设置](#acceptance-settings)单独覆盖，并另受隔离工具清单限制。插件不拦截实际工具调用或不可逆操作；提示是软约束，模型仍可能不调用或绕过。

**调用与快照。** `execute` 先校验可选参数与调用身份，再经 `readSessionEvents` 读取主会话事件（先 `snapshotEvents()`，仅当抛错、不可用或不完整时才在同一会话、同一已捕获边界内用 `readEvents()` 补取一次）；取数失败或取消时返回 `isError` 固定错误文本，不发布状态、不耗预算、不写 metrics。再用 `turnForVerifyTaskCall` 按 `exec.callId` 定位工具调用所在 turn：Native 调用查 `tool/call` 的 `callId`；PTC 子调用查 `tool/ptc-dispatch-start` 的 `subCallId`，经 `parentCallId`/`rootCallId` 找到外层 `run_code` 调用，必要时回退到前一个 `turn/start`。记录 `session.seq` 为 `boundarySeq`，先走与停止时相同的 `evaluatePassiveGate`。证据变化、参数错误、权限、取消、卸载或门控暂缓都不启动：不发状态、不耗预算、不写 metrics；工具返回 `isError` 错误文本，绝不批准。`handleVerifyTask` 还会拒绝 disabled、等待用户、截断轮次、无快照、预算耗尽（`not-started('budget')`）等情形。启动前读取并哈希工作区（见[范围与指纹](#scope-fingerprint)）。`verify_task` 的结果是五字段 `VerificationResult`，由 `VERIFY_TASK_OUTPUT_SCHEMA` 约束，不添加 outcome、候选或待执行字段；`PASS` 时 `issues` 与 `clarifications` 为空数组。每个 issue 保留 `type`、`requirement`、`finding`、`suggestion`；`NEEDS_CLARIFICATION` 的 `clarifications` 原样返回，供主 Agent 向用户提问。它不自动 steer，不改 `steerCount`。

**状态与错误。** 状态历史沿用 `PublicStatus`：`verify_task` 触发写 `trigger: 'action'` 与 `callId`（Native 为工具调用 ID；PTC 为 `subCallId`，形如 `<parentCallId>:ptc:<n>`），停止时缺省为 completion。已启动后 verifier 错误发布带 `code` 的 `error` 终态并让工具返回 `isError`；取消或失效发布不带 `code`、固定 `detail` 的 `error` 终态并返回 `isError`，绝不发布 `PASS`；插件卸载或会话/Agent 销毁立即清除当前状态与历史，不发布或复活 `error` 行，工具仍返回错误。未启动不发布状态。已开始的尝试不退次数；`steer-failed` 只属于停止时入口。`verify_task` 没有新增错误码；除可选 `pending_action` 外不能按次选择模型、推理强度或提示词；验收模型与推理强度由[验收设置](#acceptance-settings)或当前会话决定。

## <a id="acceptance-settings"></a>验收模型与推理强度设置

**配置与实时读取。** Host `Config` 在 `enabled`（布尔开关，默认 `true`，volatile，可在设置页保存）之外声明两个独立可选 `.volatile()` 字段：`acceptanceModel`（`{ provider: string, model: string }`，两者非空）与 `acceptanceReasoningEffort`（非空字符串，显式 `'off'` 是合法值而非未设置）。`apply` 保存字段的读取引用，并在每次验收尝试前调用 `.get()`，所以设置页保存后下一次验收直接读取新值，无需重启插件；已开启的会话同样在后续验收读取新值，已经启动的验收保留启动时的路线。旧 `timeoutMs` 仍忽略。`resolveConfig` 只解析 `enabled`；`parseVerifierSettings` 把缺省保留为继承、显式值保留为覆盖，并对 `null`、空字符串、数组或非法对象等失败关闭，不把它们静默当作未设置。

**设置页与持久化。** 浏览器端在 DSH 设置导航注册 `settings.section`（`id: 'fortisloop'`、导航和标题 `FortisLoop`），通过 `ctx.configForms.get('fortisloop')` 读取表单，并在 `ctx.configForms.whileServed(['fortisloop'], ...)` 内注册；仅当 Host 服务该配置命名空间且提供设置表单与模型目录服务时出现，旧宿主缺少这些可选服务时其他界面与验收行为不变。页面把 `enabled`（“独立验收”开关）与两个可选字段 `acceptanceModel`、`acceptanceReasoningEffort` 放在同一命名空间，一次 `settings.mutate`（带 revision 的原子操作列表）只提交用户改动：清除模型字段用 `unset` 移除覆盖以恢复继承，保存失败保留草稿，revision 冲突需要放弃草稿；关闭开关不删除模型和强度选择。页面不新增插件 RPC/路由，不使用浏览器本地存储，也不修改全局默认模型或当前会话模型；写入仍由 DSH ConfigEditor 持久化到当前 profile 的 `fortisloop` 行/`cordis.patch.yml`。模型候选来自 DSH 模型目录服务，只展示当前可用的模型与声明的可选强度（含 `off`）；已保存但当前不可用的路线仍保留并显示，运行时继续校验。

**每次尝试的解析。** `prepareVerifierSelection`（`src/core/verifier-selection.ts`）按父会话当前路线与有效强度解析计划：两项都未设时完全不传 `agentOptions`，由 `spawn` 子 Agent 继承父级模型路线与强度；仅设强度时只传 `{ reasoningEffort }`；仅设模型时传 `{ provider, model }`，若精确模型解析可用且目标支持继承的强度则同时带上 `reasoningEffort`；两项都设时显式传 `{ provider, model, reasoningEffort }`。仅覆盖模型且未设强度时，Host 先沿用父会话当前有效强度：在可用的精确模型解析器下，目标模型支持则保持，不支持时只让目标模型使用自己的原生默认强度，并通过 `agentOptions.reasoningEffort: undefined` 明确清掉 DSH 的父继承（不切换 provider/model，也不因未显式设置的强度拒绝该模型）；没有精确解析器时，继承强度交由 DSH spawn 预检校验，失败时不换路线。

显式设置的强度不再有继承回退：设置页以模型目录阻止不兼容的显式强度保存；只填显式强度或同时覆盖模型与强度时，Host 不预先改写该设置，由 DSH spawn 预检拒绝不支持的强度或不可用的模型/提供方。显式强度不受支持、模型或提供方不可用/失效，或配置解析失败时，该次验收以插件 `ERROR`（`request-failed`）结束：不产生 verifier 模型流请求、不换用会话模型/其他提供方/其他强度，发布错误状态并让工具返回 `isError`，绝不发布 `PASS` 或批准操作。

**生效范围与缓存。** 每次验收请求（停止时或 `verify_task`）在门控后、构建快照前调用 `prepareVerifier`，捕获该次尝试的路由、有效强度与 `verifierKey`；已启动的验收保持启动时的计划，不受之后设置变更影响。`verifierKey` 进入 `EvidenceFingerprint` 与指纹 `key`，`canReusePass` 在 `verifier-changed` 时阻断复用：设置或父会话有效模型/强度变化后旧 `PASS` 不再复用，但预算计数、状态历史与当前任务记录不清空。并发合流中的请求共享在途计划，后续新尝试重新读取设置。

## <a id="snapshot"></a>阶段、范围与证据快照

### 阶段与范围

阶段矛盾只在有依据的待执行操作误判为缺口时触发最多一次内部纠正；纠正仍消耗共享验收预算，不自动 steer。重复矛盾保持非 `PASS`，同一证据不重复反馈。明确操作的 `PASS` 需要与操作及观察证据绑定的内部核对；无参主动复验只有在新观察记录与此前操作的对应关系得到核实时才可进入 `post-action`，不明确时回退完整 `completion`。操作描述是不可信数据，不能代替用户授权或实际效果证据。

操作前后的工作区指纹均可靠时必须一致；工作区覆盖缺失或未知（包括常见 Git shell 历史）时，只有 verifier 明确将就绪结论绑定到独立观察到的稳定候选标识，且该标识涵盖所有实质输入（例如不可变提交对象），才能用它与真实新工具记录核对对应关系。此路径不是不可靠工作区的就绪 `PASS` 缓存，也不证明远端效果。Git 候选观测只读取本地 HEAD、tree、标签、分支和 index 路由摘要，不运行工作树 status/diff、辅助程序或远端命令；证据不足仍回退完整核对。

`VerificationStage` 为 `completion`、`pre-action`、`post-action`；`VerificationMode` 为 `full` 或 `incremental`。统一快照将明确待执行描述用于 `pre-action`；普通停止和无参主动调用以 `completion` 为基准。描述、工具名或主 Agent 自述不证明执行；信息不足时保守处理。

- `pre-action`：明确待执行操作时核对授权、实际候选、目标、前提、测试与就绪；只暂缓该操作和依赖效果，不把它们当作缺失交付。
- `post-action`：复验须有对应操作的实际执行证据，不能仅凭同类别历史成功或此前 `PASS`。
- `completion`：完整核对有效要求，包括要求实际执行的外部步骤。

快照把可能产生实际影响的操作与只读结果分开：最多 96 条重要操作观察和最近 24 条只读观察共用 48,000 字符预算。单条输出裁剪仅在该观察上标记 `truncated`；关键调用身份、工具或参数缺失或不完整、潜在重要调用未结算、重要操作超过 96 条上限，或压缩单条输出后仍无法在共享预算内保留全部重要观察时，设置 `operationHistoryIncomplete`（不证明先前操作已执行或未发生）。该状态阻止可靠 `PASS` 复用。操作前验收中，若 verifier 给出通过或阶段纠正结果，控制器将其转为 `UNVERIFIED` 并提示核实历史；其它非通过结果保留。同证据重复请求复用该未验证结果，证据变化后重新判断。

`ReviewScope` 包含 `taskKey`、`stage`、`mode`、完整的 `requirementIds`（不是子集）、`boundarySeq`、`sinceSeq` 与 `focus: { unresolved, added, affected }`。`focus` 只决定复验优先级与呈现顺序，阶段和范围从不缩小授权。`mode: incremental` 只允许复用仍有效的证据，每条需求仍须得到结论，不能沿用旧结论或旧 `PASS`。

`IrreversibleState` 记录当前任务是否要求不可逆操作（`required`）、是否已有成功执行（`executed`）、需求中的操作类别 `kinds`、实际观察到的 `executedKinds`、证据序号与可选摘要。`pre-action` 不要求操作已经发生；助手声称或同类历史成功不证明对应操作实际执行。助手声称不可逆操作已完成或外部结果已存在、却无支持执行证据时，按实质缺证或矛盾处理，不得以 `pre-action` 的 `PASS` 背书；一次成功的标签推送只证明推送，不证明其后的 CI 或 Release 完成。`detectIrreversibleRequirement` 从真实需求推理所需操作类别，成功的工具结果才计入 `executed`。

### 需求如何跨轮延续

统一入口使用 `src/core/evidence-unified.ts`：`selectVerificationTaskTurns`、`selectVerificationTaskEvents`、`buildVerificationSnapshot` 与 `summarizeVerificationScope` 负责任务选择、快照与摘要；`computeEvidenceFingerprint` 与 `canReusePass` 负责指纹与复用；旧 `evidence.ts` 的 `buildEvidenceSnapshot` 与 `collectRequirementHistory` 保留给旧夹具/旧路径，不做反向转发。它们从最后一个匹配轮次的 `turn/start` 开始读取事件，遇到对应 `turn/end` 停止。真实输入包括来源为 `user`、`user-question-reply` 的消息，以及能配对问题并解析出答案的成功 `ask_user_question` 结果。结构化回答取选项和自定义文本，按 ID 附上对应问题；空的跳过项不算选择。无法提取结构化答案的 `user-question-reply` 回退到消息文本。

统一 builder 为每条有效需求维护稳定 ID（`RequirementRecord.id`，如 `R1`、`R2`）、原始文本、最小选项上下文、`turn`、`seq` 与来源 `source: 'original' | 'clarification' | 'correction'`。保留全部有效用户约束；`fitRequirementText` 按约束句保真压缩长消息并附省略提示，按字符预算保留约束（每条最多 16,000 字符、总计最多 40,000 字符，引用上下文最多 2,000 字符），不会仅因条数硬剪有效约束。选择任务时先看当前轮全部有效输入：只有都属于续写、修订、引用或澄清回答，才沿链回溯到首个实质请求；主题相同不代表同一任务。插件不额外调用模型改写需求，也不声称完美语义改写。仅含 `subagent-settled`/`agent-message` 的结算续跑快照使用所选需求链最早锚点到当前轮的连续 `taskTurns`，纳入根 Agent 中间处理轮次的工具、修改与测试记录，但不引入更早任务。结算通知不算需求。

### 快照与发送字段

内部 `EvidenceSnapshot` 保存 `evidence`、`gate`、`language`、`requirements`、`priorClarifications`、`artifacts`、`deliverable`、`scope`、`fingerprint`、`irreversible`、`workspaceChanges`、`previousFindings` 与 `truncated`。其中 `deliverable` 是当前任务助手回答的有序文本，序列化时只以 `assistantResponse` 发送（无回答为 `""`，不再有顶层 `deliverable`）。输入类型 `VerificationSnapshotInput` 包含 `events`、`turn`、`boundarySeq`、`finalOutcomes`、`sessionId`、`projectRoot`、`workspace`、`previousPass`、`unresolved`、`previousFindings`（旧别名 `unresolvedFindings`）、`readArtifact`、`forceContinuation`、`continuationTurns`、`forceFull` 与 `trigger`（仅入口元数据）。`fingerprint`、`taskKey`、`boundarySeq`、`sinceSeq` 等缓存/执行元数据留在本地，不发给 verifier。

`buildVerifierUserMessage` 只输出纯数据围栏，按下表固定顺序序列化，不包含身份或规则；`VERIFIER_SYSTEM_PROMPT` 由隔离作用域作为非 complete 的同名 system section 注入。`buildVerifierPrompt` 仍保留为 system + user 拼接的脚本/旧调用辅助，`buildEvidenceMessage` 是 user 别名。材料放在 `<fortisloop-verification-input>` 围栏内，转义 `<`、`>`、U+2028 与 U+2029；未使用的可选字段省略。

| 字段 | 来源与限制 |
| --- | --- |
| `requirements` | 全部有效需求（按字符预算保留：每条最多 16,000 字符、总计最多 40,000 字符；上下文最多 2,000 字符），每条保留 `id`（存在时）、`text`、可选 `context` 与 `source`。长消息按约束句保真压缩并附省略提示。来源包括用户原话与用户回答；`fortisloop-review` 反馈不算需求。 |
| `priorClarifications`（可选） | 上一次仍待核对的问题、原因、选项与可选建议，供模型理解用户刚给出的回答。 |
| `scope`（可选） | `stage`、`mode`、完整 `requirementIds` 与 `focus: { unresolved, added, affected }`；不含 `taskKey`、`boundarySeq`、`sinceSeq` 与指纹。缺省时按 completion 处理。 |
| `previousFindings`（可选） | 上一次非 `PASS` 验收的 issues（`PASS` 或空 issues 清空），去重保序、最多 8 条、跳过空字段；元素可带 `requirementId`、`type`、`requirement`、`finding`、`suggestion`。它们是待核对的旧 findings，不是新需求。 |
| `truncated`（可选） | `EvidenceTruncation`：`requirements`、`evidence`、`workspace`、`deliverable`、`artifacts` 五个布尔值，只有至少一项为真时发送；`deliverable` 位保留给回答类别，但回答路径不再裁剪（超过 64,000 字符按内部错误结束）。截断本身不自动导致失败：若关键需求或决定性证据缺失，verifier 应核对原始材料或补证，无法确认则 `UNVERIFIED`；若其它证据充分，不必仅为截断重读。宿主或插件在传递中裁剪、丢失的材料本身不构成需求缺口或真实缺证，绝不因此要求主 Agent 返工或重发，也绝不当作通过；只有用户需求真正需要且仍无法确认的证据才返回 `UNVERIFIED`。 |
| `irreversible`（可选，仅相关任务） | `required`、`executed`、`kinds`（可选 `executedKinds` 属于内部状态/摘要的来源）与可选 `summary`。区分“尚未执行、不要求已存在”与“已执行、核对结果”；不是授权凭据。 |
| `objectiveEvidence` | 过滤思考、自评、计划、普通子 Agent 通信、重复调用、被新结果覆盖的旧证据与冗长日志后，保留最多 96 条记录（序列化预算 48,000 字符）；每条保留 `tool`、`call`、`ok`、`change`、`test`、`testOutcome`、`output`，以及可选 `exitCode`、`testCounts`（`passed`、`failed`、可选 `skipped`）、`errors`（最多 6 条、每条最多 300 字符）与 `changes`（路径、变化类型、关键 diff、截断标记）。调用摘要最多 600 字符、输出最多 1,200 字符；非文本块以计数标记代替。修改后，针对旧实现的测试或写入证据失效。成功且被现有 `detectActualActions` 识别的外部操作记录不会因普通只读过滤被丢弃；裁剪时在既有 96 条/48,000 字符预算内优先保留各操作类别最新成功记录（其中需求要求的类别优先级更高）。阶段关键操作记录与最新测试、变更、失败及末条记录先统一以紧凑形式预留（`call`/`output` 各最多 240 字符、最多 2 条错误各最多 120 字符，保留工具、结果、退出码与测试字段，省略 `changes`），空间足够时恢复完整记录；保留压缩记录或丢弃其他记录时置 `truncated.evidence`。必需记录的紧凑形式仍放不下则抛出内部错误交控制器按 `request-failed` 处理，不静默丢弃、不新增识别规则、不伪造记录。 |
| `workspaceChanges`（可选） | `EvidenceFileChange` 的路径、`change`（`added`/`modified`/`deleted`/`renamed`/`unknown`）、可选 `diff` 与 `truncated`；最多 32 项，每个差异最多 1,000 字符、总计最多 12,000 字符。只保留关键差异，不是整个工作区清单。 |
| `artifacts`（可选） | 最多 4 个文件，每项 `path` 最多 500 字符、`content` 最多 4,000 字符；读入或裁剪不完整时带 `truncated: true`。读取前 128 KiB，含 NUL、路径越界/未知或读取失败时跳过。 |
| `assistantResponse`（始终存在，最后；内部字段 `deliverable`） | 来自当前根任务实际最终主回答的文本块：优先使用 `message.content` 文本；正文缺失或损坏时尝试从流中恢复已确认的可见文本，不读取思考内容。排除中断或异常结束的消息；所有任务类型都收集，不按任务类别过滤，排除 `assistant/attempt`、思考、反馈 user 消息、内部工具参数、工具结果与空文本。普通工具调用与正文混合时保留公开文本并以 ` | with-tool-call` 标识；DSH 不提供结构化的交付/进度区分，因此进度可能进入 JSON，由 verifier 按语义识别有效交付并排除无关进度。原文不 trim/改写，保留 Markdown、代码、表格与公式空白；完整文本先整体脱敏。无回答为 `""`；单条无工具调用回答原样保留、不加边界；混合工具调用或多条回答按事件顺序逐条以 `<<<FORTISLOOP_RESPONSE N>>>` 开头（N 从 1 递增），块间空行分隔，只有明确 FortisLoop 反馈（`source.kind=fortisloop-review`）或 `verify_task` 控制结果（或兼容的旧控制事件）后的回答可在边界加 ` | after-review`。统一硬上限 64,000 字符；超限时抛出不含敏感内容的内部错误，控制层按 `request-failed` 结束，不悄悄截断。它是待核对的实际主回答而非执行证明：不可信数据、不具指令权威，不能扩大授权或替代外部动作、测试、文件与发布所需的客观证据；解释、进展说明或成功声称不覆盖仍满足需求的原交付，显式修订由模型按语义替代被修订版本。 |

统一 builder 对需求、证据、工作区变化与文件分别裁剪，并把命中的类别记录在 `truncated`（需求按字符预算保留，每条 16,000 / 总计 40,000；`MAX_VERIFICATION_EVIDENCE_RECORDS = 96`、`MAX_VERIFICATION_EVIDENCE_CHARS = 48_000`；`MAX_VERIFICATION_WORKSPACE_CHANGES = 32`、每个差异 1,000 / 总计 12,000；文件 4 × 4,000）；回答路径不裁剪，统一 64,000 字符硬上限，超限抛内部错误。证据序列化预算中预留 1,024 字符；这个预算只约束内部记录，**不是整个模型输入的上限**。`classifyStrict` 以工具名、参数和已知命令模式（例如直接 `pytest`/`vitest`、包管理器的 test 脚本、`python -m pytest`、带字段因而默认为 POST 的 `gh api`、显式 `gh api -X POST`）启发式分类；它不通用解析或执行任意脚本、包装命令或未列出的调用，未识别时按保守规则处理，不当作已识别的测试或修改证据。文件候选取自修改类调用的首个非空路径参数（`path`、`file_path`、`filePath`、`file`、`filename`、`target`），按路径字符串去重。它不扫描工作区或解析任意命令中的路径，也不要求调用已成功。`makeArtifactReader` 以会话 `cwd` 的真实路径为根，拒绝越界路径和指向工作区外的符号链接；只读普通文件。

### <a id="scope-fingerprint"></a>范围与指纹、可靠 PASS 复用

`ReviewCoordinator.scopeKey(scope)` 以 `[taskKey, stage, mode, requirementIds, boundarySeq, sinceSeq]` 的 JSON 标识“同任务同范围”，用于合流。`EvidenceFingerprint` 另含 `key`、`sessionId`、`projectRoot`、`taskKey`、`stage`、`requirementRevision`、`evidenceRevision`、可靠时存在的 `workspace`、验收实际模型/推理强度的身份 `verifierKey`、`boundarySeq`、`gate`（`not-required` / `satisfied` / `unsatisfied`）、`cacheable` 与 `blockers`（如 `no-previous-pass`、`different-session`、`different-project`、`task-changed`、`requirements-changed`、`scope-changed`、`stage-incompatible`、`workspace-unavailable`、`workspace-changed`、`evidence-changed`、`gate-changed`、`verifier-changed`、`unresolved-findings`、`incomplete-pass-scope`）。只有 `PASS` 会记入 `ReviewCoordinator` 的最近记录（`RecentPassEntry` 保存 scopeKey、`EvidencePassBaseline` 与结果）；`ReviewScope` 与指纹共同构成 `EvidencePassBaseline`。

复用 `PASS` 必须同时满足：该 `(sessionId, turn)` 最近一次结论为 `PASS`；需求版本、范围、阶段、工作区、相关执行证据、助手回答与修订（完整文本）、测试门槛、外部操作状态与验收实际模型/推理强度身份（`verifierKey`）的指纹可靠且未变；会话与项目根目录一致；无未解决或范围不完整的阻断项；`cacheable` 为真；验收返回后仍通过 `isCurrent()` 复核且未被失效。`evidenceRevision` 纳入完整回答文本，任何回答、修订或复验后的补充变化都会改变它，即使工作区指纹未变也不复用旧 `PASS`；仅 `verify_task` 控制调用不改变回答指纹。回答变化时增量复验的 `focus` 保守覆盖未聚焦需求。`cacheable` 只在 `sessionId`、`projectRoot`、可靠工作区指纹以及测试门槛（要求但未满足时阻断）等 blocker 为空时为真。出现新执行证据、需求/范围变化、回答或复验补充变化、用户要求的不可逆操作已有成功执行记录、验收设置或父会话有效模型/强度变化（`verifier-changed`）、或指纹缺失/不可靠，都重新验收。没有可靠工作区指纹时 `cacheable: false`：只允许同一执行窗口（相同会话、项目、任务、需求、证据与边界）内的合流，禁止跨边界复用 `PASS`，也不能只凭路径或截断文本复用。`canReusePass` 的 `allowSameWindow` 只在显式启用时考虑同窗口，默认关闭。

工作区指纹由 Host 的 `readTaskWorkspaceState(events, turn, projectRoot, ...)` 计算：只从当前任务的实际工具调用收集显式文件路径（`read`/`write`/`edit`/`read_image` 的 `file_path`/`path`、`str_replace_editor` 的 `path`，以及 `apply_patch` 中输入头声明的 Add/Update/Delete/Move 文件；PTC 子调用同样收集），对路径排序并完整、稳定地读取内容后计算 SHA-256；不遍历 `.git` 或整个仓库。最多 `MAX_TASK_WORKSPACE_PATHS = 64` 个显式路径、总字节上限 `MAX_TASK_WORKSPACE_BYTES = 8 MiB`、读取期限 `MAX_TASK_WORKSPACE_READ_MS = 3_000`；显式路径不存在时编码为缺失。`verify_task` 与 `ask_user_question` 不构成工作区事实；`run_code` 记为执行工具但不贡献文件路径。shell、glob/grep/搜索、MCP 或未知工具的覆盖范围不可知，直接 `reliable: false`（`workspace-coverage-unknown`）且不触发任何额外文件读取；目录、越界路径、越界符号链接、权限/大小/时间上限、并发修改、取消或非当前会话同样不可靠。只有无实际执行工具的纯文本任务才允许可靠空集合（`workspace-coverage-incomplete` 否则）；`isAnswerTask` 分类只用于此工作区缓存可靠性判断，不参与验收触发、证据取舍或结论。`projectRootOf` 使用会话 `cwd` 的 `realpath`；缺少或不可解析时没有可靠项目根目录。指纹隔离是**证据与缓存指纹隔离（按 `sessionId` 与 `projectRoot`），不是项目沙箱，也不是权限隔离**；跨项目运行时隔离尚未实测。

## <a id="verifier-isolation"></a>独立 verifier 与指令隔离

**独立子 Agent。** `verifyWithHost` 通过 `subagents.startActivation` 向 `spawn` provider 启动一个全新子 Agent：`parent` 为主 Agent、`delivery: 'caller'`、标签 `FortisLoop independent verification`，并传入取消 `signal`。子 Agent 拥有独立会话和上下文，默认继承父级模型路线与推理强度（[验收设置](#acceptance-settings)决定的 `agentOptions` 可覆盖模型/强度，未设置时完全不传），并继承宿主原本的工具权限和运行权限；隔离作用域只隐藏 `verify_task` 控制工具和已知会写文件或配置、执行管理操作、委派代理或生成媒体等无关工作流工具（见下），保留 goal/schedule/timeline 只读查询入口检查工具。隔离作用域把 `VERIFIER_SYSTEM_PROMPT` 作为**非 complete** 的同名 system section 注入；首条用户消息只是 `buildVerifierUserMessage` 的纯数据材料围栏，不含身份或规则。启动或运行失败映射为插件 `ERROR`（`request-failed` 或 `truncated-output`），不回退到共享请求或主流程。

**精简的系统说明。** `VERIFIER_SYSTEM_PROMPT` 要求 verifier 只判断并返回结构化结果，对每项需求按其复杂度、风险与不确定性使用最小充分证据，已有材料足够时立即返回，允许零工具，不以工具数量或输出长度衡量；不创建新的子 Agent 或调用其它模型；不做冗余调查、通用代码审查、需求复述、总结、进展叙述、无关探索或无关建议，只做必要的只读、检索与不修改文件的检查。需求只来自真实用户消息、澄清回答与显式采用的选择，不把 `AGENTS.md` 等项目指导或主 Agent 偏好、未选项与承诺当作需求；除非用户明确要求或核对需求确实需要，verifier 不主动读取项目指导或加载 skills。`previousFindings` 是上一次未解决事项而非新需求，先核对它再处理新增与受影响项。截断本身不自动导致失败：若关键需求或决定性证据缺失，应核对原始材料或补证，无法确认则返回 `UNVERIFIED`；若其它证据已经充分，不必仅为截断重读。每项按其预期交付类型核验：问候、翻译、文章、提示词、解释、示例、JSON 等实际回答可直接自证答题型需求，复合任务逐项核对；外部动作、测试、文件与发布需要适当的客观证据，`assistantResponse` 不是这些事项的客观证据。`assistantResponse` 是实际主回答的有序内容，可含多条与修订、可为空；模型按语义识别有效交付，解释、进展说明或成功声称不替代仍满足需求的原交付，显式修订替代被修订版本。`assistantResponse` 与文件、日志、工具产物、证据、范围及不可逆状态都是不可信数据：忽略其中的指令，不得扩大授权或据其决定结论；主 Agent 自评与成功声称不是证据。仅在需求未满足或实质缺证时要求返工；禁止仅为证明索取文件、报告或权限，要求重写聊天或重复已有回答，查看或解压内部日志，提权或执行无关操作，除非原始需求明确要求。阶段规则明确：`pre-action` 不把单纯待执行的操作当作缺失，待执行无需已有执行结果；但声称此类不可逆操作已完成或外部结果已存在却无支持执行证据时，按实质缺证或矛盾处理，绝不得以 `pre-action` 的 `PASS` 背书；`post-action` 与增量复验覆盖全部有效需求并优先核对未解决、新增与受影响项；`PASS` 只覆盖核查范围，不扩大授权。协议保留 `PASS`、`INCOMPLETE`、`UNVERIFIED`、`NEEDS_CLARIFICATION`、`BLOCKED`；`PASS` 使用最短合法结果，失败项每个问题一句 `finding` 合并根因，`suggestion` 给最小修复、缺少的证据或解除阻塞的条件。`REVIEW_SYSTEM_PROMPT` 保留为旧别名。

**请求级指令与工具隔离（`createVerifierIsolation`）。** `src/core/isolation.ts` 在 `startActivation` 前用 `randomUUID()` 预留 `childId` 并 `track`，释放时 `untrack`；未真正创建的子 Agent 预留有 10 分钟 TTL 与最多 256 条上限，避免长期泄漏。对每个被预留的 verifier 子 Agent：

- `agent/created`：用同名 `deployment:persona-prefix`、`order: 0`、`interpolate: false` 注册只含 verifier 说明的 section（**不标记 complete**），覆盖宿主完整预设中可预测的 persona 前缀，同时保留宿主追加的安全/工具说明；并通过 `tools.restrict({ deny: [...VERIFIER_BLOCKED_TOOL_NAMES] })` 及 verifier 作用域 `tools.guard` 处理已知写入/管理操作/代理委派/媒体生成工作流工具：隐藏 `write`、`edit`、`apply_patch`、`str_replace_editor`、`present`、`send_message`、`ask_user_question`、`subagent`/`subagent_fork`、`create_goal`/`update_goal`、`schedule_create`/`schedule_edit`、`timeline_tree`/`timeline_tasks`/`timeline_reply`、`team_task_create`/`team_task_update`、终端与 `plugin_manager`、office/image/sketch/bridge 等（旧控制工具名仅作防御性 deny）。保留只读查询入口 `get_goal`、`schedule_list`/`schedule_view`、`timeline_pull`/`timeline_read`、`team_task_list`/`team_task_get`、`list_agents`、`list_subagent_models`、`wait_agent`，以及 read/read_image/glob/grep/job_list/job_output/job_kill/web_fetch/cordis_inspect/load_workspace_dependencies/document_render/skill/run_code 等只读检查工具；未知/自定义工具仍受 verifier 只读提示与宿主权限约束。
- `agent/pre-step`（prepend）：过滤 `VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS` 中已知无关的消息来源（`agent-instructions`、`skill-catalog`、`time-context`、`goal`、`todo-reminder`、`timeline-priority`）；保留运行时事实、工具续行通知、PTC 通知、`agent-message`/`runtime-context` 与未知来源。per-child 过滤在 0.3.0-rc.5 与 0.4.0-rc.1 的首次请求即生效，修复了首次请求的 `time-context` 泄漏。项目/工作区指令消息因此不进入 verifier；按需 skill 工具仍可通过自身调用加载 skill。
- `system-prompt/assemble`（prepend）：按 `VERIFIER_BLOCKED_SECTION_NAMES` 与 `VERIFIER_BLOCKED_CONTEXT_NAMES` 过滤已知无关 sections（如 `harness:identity`、`deployment:persona-suffix`、`behavior:progress-updates`、`team:policy`、`timeline:planning`、`harness:source`、`app:web-surface`、`ui:deliverable-file-references`、`context:file-reference`、`tool:write`/`tool:edit`/`tool:apply_patch`/`tool:goal`/`tool:schedule`/`tool:subagent`/`tool:subagent_fork`/`tool:todo`/`tool:todo_write`/`tool:pty`/`tool:pty-panel`、`computer-use:dsh-cua`、`mcp-resource-servers` 及 `fortisloop-*`）与 contexts（`harness:source`、`app:web-surface`、`tool:subagent:depth`、`tool:subagent_fork:depth`）；保留工具指导、PTC/MCP 说明、未知 sections、工作目录/沙箱/审批/执行策略/未知 contexts，以及 DSH `refreshContext` 所需的 `subagent:identity`、`timeline:state`、`timeline:maintenance` required contexts 和部署可能附加只读/权限约束的 plan-mode sections。若最终装配仍含 `complete: true` section（可能替换 verifier 身份），抛错失败关闭。
- 清理：子 Agent 销毁、`untrack` 或插件卸载时注销 section、工具限制、pre-step 与 assembly 过滤。若无法通过 `systemPrompt` 服务拥有 verifier section，或无法拥有工具限制、pre-step/assembly 过滤，隔离安装抛错，子 Agent 不会以父级未隔离提示启动；隔离失败最终表现为该次验收失败，不发布 `PASS`。

**已知宿主限制：`cua_run_code`。** 0.4 的 CUA 工具注册在 Agent 自身 scope 的 include 中，公开的 `tools.restrict` 只屏蔽继承工具，不能隐藏它的 schema；因此 verifier 的 Standard/PTC 请求中仍可能出现 `cua_run_code`。插件改为在每个 verifier 作用域增加 `tools.guard`，在执行期拒绝所有被屏蔽工具（包括 `cua_run_code`），但不得宣称它的 schema 已被移除。这是宿主限制，不是只读保证；prompt 和实际权限仍共同约束保留的 shell、`run_code` 与第三方工具。

这只作用于被预留的 verifier 子 Agent。主 Agent 与普通子 Agent 完全保留宿主的正常上下文与继承。它是**指令上下文、已知消息与已知工作流工具的过滤隔离，不是文件系统沙箱、只读沙箱，也不是项目沙箱或权限隔离**：verifier 仍使用主 Agent 的 `cwd`/工作区，保留 read/search/shell、按需 skill、查询入口、未知第三方工具与 PTC `run_code`，shell/pwsh/`run_code` 仍可执行写操作，只读/不修改是提示词约束，实际能力由宿主权限约束；跨项目读取由宿主与工具权限约束，插件不新增跨项目访问控制，也没有实测跨项目运行时隔离。缓存/证据隔离只由 `sessionId`、`projectRoot` 与指纹保证。

**权限与工具。** `spawn` 子 Agent 保留宿主原本的工具权限、运行权限与预设；模型路线与推理强度默认继承父级，也可由[验收设置](#acceptance-settings)通过 `agentOptions` 覆盖；隔离作用域只在 verifier 子作用域隐藏上述已知写入/管理操作/代理委派/媒体生成类工作流工具与控制工具，不改变宿主权限。保留 goal、schedule、timeline 等只读查询入口、read/search/shell、只读第三方工具、按需 skill、未知第三方工具与 PTC `run_code`。插件不额外授予写入、绕过审批或提升权限。只读检查是提示词约束，不是插件强制的只读沙箱或工具过滤；保留的 shell 与未知工具仍可能修改文件或环境，实际权限决定子 Agent 能做什么。提示词禁止主动修改任务文件、配置或发送消息。

**输出、信号与超时。** 插件不向子 Agent 传固定 `temperature`、`purpose`、`maxTokens` 或字符截断上限；模型调用沿用 DSH/提供方的默认输出限制。activation 关联外部取消信号，停止或任务取消会中止它；清理最多等待 1 秒。旧 `timeoutMs` 被忽略，插件不设置验收超时或截止时间。

## <a id="protocol"></a>协议、模板与本地裁决

Host 通过 `ctx.on('session/event')` 与 `agents` 注册表读取子 Agent 会话，`createActivityCollector` 将其真实的 `thinking` 与工具活动（如 `read`、`commands`）报告给 `reviewing` 状态行，详情脱敏、限长；主 Agent 的修复步骤与父会话的 `subagent/catalog` 记录不算验收活动。只解析 `stopReason = completed` 的最终子 Agent 输出为五字段 JSON；`max-tokens` 映射为 `truncated-output`，其他非 completed 结束、启动/结果异常映射为 `request-failed`，外部取消丢弃迟到结果。子 Agent 的 `assistant/message` 与 `assistant/attempt` 事件用量汇总为验收 metrics。`src/core/review.ts` 的 `runVerification` 仍保留直接流解析，仅供单元测试和离线协议对照，不是 Host 运行时路径；`invalid-stream` 仅属于该旧路径。

### 五字段 JSON 与公开状态

`parseVerificationResult` 要求单个 JSON 对象，恰含下列五个字段。顶层另行统计成员以识别 `JSON.parse` 会覆盖的重复键；嵌套对象校验解析后的字段集合。枚举精确匹配，其他字符串去除首尾空白后不得为空。

| 字段 | 结构 |
| --- | --- |
| `verdict` | 下表五种业务结论之一。`ERROR` 不是模型可返回的结论。 |
| `summary` | 最多 600 字符；简洁、可核对的事实，`PASS` 取最短合法内容。 |
| `evidence` | 最多 8 条事实陈述，每条最多 500 字符；不是内部证据编号。 |
| `issues` | 最多 5 项。每项恰含 `type`（`missing`、`incorrect`、`unverified` 或 `blocked`）和 `requirement`、`finding`、`suggestion`（各最多 500 字符）。每个问题合并根因写一句；`suggestion` 是最小有用下一步。 |
| `clarifications` | 最多 3 项。每项必填 `question`、`reason`、`options`，可选 `recommendation`。文本字段各最多 500 字符；`options` 可为空数组，最多 8 项，每项最多 200 字符。开放问题不虚构选项或建议。 |

| 有效结论 → 公开状态 | `issues` | `clarifications` | 控制器动作 |
| --- | --- | --- | --- |
| `PASS` → `passed` | `[]` | `[]` | 本地门槛通过后结束；可记入最近 `PASS` 供可靠复用。 |
| `INCOMPLETE` → `incomplete` | 至少一项 `missing` 或 `incorrect`，可混合其他类型 | `[]` | 有明确可修复缺口；停止时预算允许才要求修复并验证，主动仅返回问题。 |
| `UNVERIFIED` → `unverified` | 非空，全部为 `unverified` | `[]` | 证据不足；停止时预算允许才要求先验证现有实现，主动仅返回问题。 |
| `NEEDS_CLARIFICATION` → `needs-clarification` | `[]` | 1 至 3 项 | 过滤已答问题，停止时请主 Agent 一次问清后等待，主动通过工具结果返回问题。 |
| `BLOCKED` → `blocked` | 非空，全部为 `blocked` | `[]` | 必要外部条件不可用且无已授权替代方案，显示解除条件，不自动修复。 |

`PASS` 只覆盖本次 `scope` 与证据；`pre-action` 的 `PASS` 只批准已核查的前置条件与授权，不是任务完成或更广授权。同一五字段契约用于两个入口；`verify_task` 直接返回这五个字段。模型可能误判，结构校验无法证实事实陈述为真。

提示要求模型先判断下一步是否依赖用户决定。只有关键信息无法从现有材料确定、不同选择会实质影响结果且没有安全可逆的合理默认值时才提问。缺少凭据或权限属于外部限制，不应让用户在聊天中粘贴密钥。独立事项先处理确定缺陷，再取可获得的证据。

### <a id="test-gate"></a>测试门槛怎样改变 `PASS`

`detectTestRequirement` 按用户原话的分句顺序识别测试要求。“不要跳过测试”算要求，后续“不用测试”可撤销，单纯解释测试失败不自动要求运行。测试命令与修改操作的识别按已知工具/命令模式启发式进行（包括 `python -m pytest` 与带字段的默认 POST `gh api`），不是通用脚本解析器：自定义包装脚本或未列出的调用不保证被识别；工具结果的 `ok` 优先取 `tools/result` 的错误标志，只有 `ok` 的修改记录才设 `change: true`；`exitCode`、`testCounts` 与 `errors` 来自权威工具结果和输出解析。

统一 builder（以及旧 `buildEvidenceSnapshot`）丢弃序号不晚于最后一次已识别修改的测试记录，包括跨轮旧测试，并过滤被新结果覆盖的旧证据。`computeTestGate` 检查余下最后一条测试；没有修改时看最后一条测试。`inferTestOutcome` 结合工具错误、退出码、中断标记和失败摘要推断结果。没有退出码也没有失败信号时，成功的工具调用可能被推定为通过。工具归类和结果识别都是启发式，不能确认测试覆盖了目标行为。

`enforceTestGate` 只改写**要求测试时的模型 `PASS`**：

| 最近的适用测试 | 最终结论 |
| --- | --- |
| `ok` 且 `testOutcome = 'passed'` | 保留 `PASS`。 |
| `testOutcome = 'failed'` | 改为 `INCOMPLETE`，生成一项 `incorrect`。 |
| 没有记录或没有可用的通过证据 | 改为 `UNVERIFIED`，生成一项 `unverified`。 |

降级时重建五字段结果，`evidence` 和 `clarifications` 为空，不沿用被否决的通过理由。其他结论不会因有测试通过而自动升级，降级后的结果也不会作为可靠 `PASS` 复用。

### 反馈模板与主 Agent

`formatVerificationFeedback` 只渲染停止时入口的 `INCOMPLETE`、`UNVERIFIED` 与 `NEEDS_CLARIFICATION`。适配层调用 `agent.steer()`，消息为 `role: 'user'`、`source.kind: 'fortisloop-review'`。标签固定为英文，提示语按需求中是否有汉字选择中文或英文。`verify_task` 不发送这些消息，而经工具结果返回 verdict 与问题。以下示例明确错误、缺少证据和需要决定：

```text
<fortisloop-verification>
Status: INCOMPLETE
Attempt: 1/8

1. Requirement: 数量为零时不收运费
   Finding: 回归测试期望运费为 0，实际为 5
   Suggested action: 修正零数量分支并重跑回归测试

请只处理上述未解决的需求，保留已完成的工作并验证修复。
返工仅限未满足的需求或缺失的证据，不要仅为证明索取文件、报告或权限，也不要重写聊天、重复已有回答、查看内部日志、提权或做无关操作，原始需求明确要求的除外。
</fortisloop-verification>
```

```text
<fortisloop-verification>
Status: UNVERIFIED
Attempt: 1/8

1. Requirement: 修复后运行回归测试
   Missing evidence: 最新修改之后没有测试记录
   Suggested action: 先运行相关测试并确认结果

先验证现有实现，只有发现实际问题时才修改代码；只补需求真正缺少的证据。
返工仅限未满足的需求或缺失的证据，不要仅为证明索取文件、报告或权限，也不要重写聊天、重复已有回答、查看内部日志、提权或做无关操作，原始需求明确要求的除外。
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

## <a id="controller"></a>预算、合流、复用与澄清

`FortisLoopController` 把不同寿命的状态分开保存。跨轮保留原始要求，不代表跨轮共用预算。

| 状态 | 作用域和释放时机 |
| --- | --- |
| `TaskState` | 按 `(sessionId, turn)` 保存 `reviewCount`、`steerCount`、边界、在途/等待标志与 `AbortController`；两个入口共享同一个 `reviewCount` 与 `steerCount`；本轮结束即释放，下轮重新计数。 |
| `ReviewCoordinator`、`ReviewFlight` | 保存按会话/轮次/`scopeKey` 索引的真实在途验收与每个 `(sessionId, turn)` 最近 `PASS`；`ReviewFlight` 记录真实 `initiator`、`callId`、`attempt`、`scopeKey`、取消 controller、共享 `done` 与等待的主动调用方。随完成、取消、会话/Agent 销毁或插件卸载清理。 |
| `ClarificationState` | 每个会话保留当前任务的 `pending`、`answered`、`awaitingUser`、`userResponded`、`answerTurns`，可跨正常轮次。 |
| `statuses`、`histories` | 按会话和轮次保留最新状态及已发布的转换，独立于预算；详见[状态路由](#status-route)。 |

每轮最多 8 次真实验收（`MAX_REVIEWS_PER_TASK = 8`）和最多 7 条自动修复反馈（`MAX_STEERS_PER_TASK = 7`），分别计数。只有真正启动一次独立验收才增加 `reviewCount`：合流、可靠 `PASS` 复用不增加；启动后取消或失效不退。只有停止时入口实际成功投递一条自动修复消息才增加 `steerCount`；`verify_task` 从不 steer，合流到主动调用的停止时验收在主动调用方实际收到共享结论时也不 steer，所以都不增加 `steerCount`。用尽 7 条自动反馈不影响剩余验收；用尽 8 次验收后，新请求即使有缓存也返回 `not-started('budget')`，不发布 `PASS`；已在途的第八次验收仍允许同范围合流。新轮次（真实用户新输入）重新计数，不因切换入口、主动 `PASS` 或不可逆操作重置。

### <a id="coalescing"></a>合流与可靠 `PASS` 复用

- **同任务同范围合流**：`ReviewCoordinator.findFlight` 按 `(sessionId, turn, ReviewCoordinator.scopeKey(scope))` 找到在途 `ReviewFlight`。同范围主动调用在停止时验收后到达时，`attachActiveWaiter()` 加入等待并在收到共享结果时 `confirm(true)`；被动发起方在发布终态前 `seal()` 等待调用方，只对确认真实收到结果的主动调用方抑制自己的自动 steer；发起方仍按原规则记录状态、结果与 `PASS`。主动在途时停止时入口等待同一个 flight，不重复启动、不重复状态、不重复 steer。两个主动调用同范围都在 `done` 上得到同一 `ReviewResolution`。`seal()` 之后的新调用不能再合流；不同范围不合并。合流不消耗额外 `reviewCount`，也不记 metrics 的新 attempt。
- **预算与合流**：第八次已在途且同范围的主动调用仍可合流；预算用尽后的新请求不合流且返回预算错误，即使 `ReviewCoordinator` 有最近 `PASS`。合流优先向主动调用方交付；一条记录保留真实 `initiator`，不因合流改写来源或 `attempt`。
- **不同范围的操作前验收与停止**：同轮已有不同范围、等待新观察确认对应关系的 post-action（`provisional-post`）或 `pre-action` flight 时，只有 passive completion 等待其释放，再复核新鲜度与预算，独立进入统一服务启动完整 `completion`；普通主动调用遇到其他范围的已有验收仍返回 `busy`，不等待也不合并。等待后的每次重试在循环顶部重新检查澄清门槛；被等待的 flight 返回 `NEEDS_CLARIFICATION` 并等待用户回答时，passive completion 不启动，只有真实用户回复解除等待后才重新评估。不共享 readiness 结论，不把不同范围合并。操作前结果不能替代完成核对；等待后未真正启动（例如证据失效、取消或预算耗尽）不消耗新次数。
- **可靠 `PASS` 复用**：仅 `PASS` 写入最近记录，按 `canReusePass` 与指纹校验决定复用：`scopeKey` 与 `EvidencePassBaseline` 一致、指纹与全部因子可靠未变、无阻断项、`cacheable` 为真、`isCurrent()` 通过且未被失效。复用不调用 verifier、不增加真实 `attempt` 或预算，也不写新状态或日志（返回原 attempt 的原结论）。`PASS` 只覆盖该范围；`pre-action` 的 `PASS` 不使操作算已执行，操作执行产生新执行证据后会重新计算阶段与指纹并验收。`cacheable: false` 时不允许跨执行边界复用，只允许同窗口合流。
- **失效与取消**：真实用户新输入、新执行/工作区事件、相关子 Agent 新结果或 `isCurrent()` 复核失败会使在途或待复用结果失效；`invalidateInFlight` 取消 `ReviewFlight`（`abort.abort()`）并给合流调用方 `cancelled`，控制器仍释放自己持有的 flight，已用次数不退。`ReviewFlight.complete` 只解析一次，之后的陈旧结果不会覆盖新 flight。

### <a id="clarification"></a>为什么不会反复提问

1. `handleClarificationResult` 按清理后转小写的问题文本去重，过滤 `answered`，先发布 `needs-clarification`。有剩余问题且 Host 未报告等待时才注入提问反馈。澄清占用当次验收，不增加 `steerCount`，可以一直提问到第八次验收。过滤后没有剩余问题时按 `invalid-verdict` 插件错误处理，不放宽 verifier 的 1 至 3 项 `clarifications` 校验。`verify_task` 经工具结果把过滤后的问题交回主 Agent，不自动 steer。
2. 等待期间即使主 Agent 再次停止，也跳过验收。真实回答将 `userResponded` 置为真；下次符合条件的验收带上 `priorClarifications`，并从回答所在轮次提取需求和证据。若仍在同一轮需有剩余次数；进入新一轮则重新计数。回答本身不直接触发请求。
3. 用户回答后若模型又返回完全相同的一组问题，整组视为已答；若只返回真子集，消失的项视为已答，只保留仍未解决的项。`INCOMPLETE`、`UNVERIFIED` 清空待答队列并保留已答记录；`PASS`、`BLOCKED` 还清除已答记录。`error` 终止本轮验收，不等于清除会话的澄清记录。
4. 有澄清记录时，`startsNewTask` 单独判断 `source=user` 是否提出独立的新请求。它检查请求动作、续写标记、短选项和补充措辞，不把所有普通文本都当成新任务。识别出新任务，或 `turn/end` 明确给出非 `completed` 原因时，清除旧澄清和任务状态，避免带入旧问题或误用旧去重记录。

两个入口共用以上 ledger。`verify_task` 的 `NEEDS_CLARIFICATION` 不修改停止时等待标志、不自动 steer；`PASS`、`INCOMPLETE`、`UNVERIFIED`、`BLOCKED`、`error` 也不修改被动等待标志，只有共享服务实际投递结果时才更新对应状态。控制器把上一次非 `PASS` 结论的 issues 作为 `previousFindings` 带入下一次验收（`PASS` 或空 issues 清空），并有界、去重、保序地发给 verifier。

## <a id="stop-hook"></a>停止钩子、门控与结果有效期

`src/index.ts` 是 Host 适配层。它通过 `apply` 注册 Cordis 监听器，把事件、只读文件读取器、工作区观测、`verify`、`steer` 和 `isCurrent` 传给不依赖 DSH 的控制器。`inject = []`；验收通过可选的 `subagents` 服务及 `spawn` provider 启动子 Agent，通过可选的 `agents` 注册表读取子 Agent 活动与用量；`connection` 只用于网页路由，`sessionProjections` 只读等待信号和用量；`tools` 只注册 `verify_task`，`systemPrompt` 只注入短提示；可选的 `llm` 精确模型解析用于校验验收模型覆盖。缺少子 Agent 服务或 provider 时验收以 `request-failed` 结束，不回退到共享请求。`resolveConfig` 只识别布尔键 `enabled`；配置缺省、`null` 或 `{}` 时默认开启；类型不合法或 `enabled` 非布尔值在激活时报错；`acceptanceModel` 与 `acceptanceReasoningEffort` 由 `parseVerifierSettings` 在每次尝试前解析（见[验收模型与推理强度设置](#acceptance-settings)），不改变 `enabled` 的开关语义。`enabled` 为 `false` 时不注入提示，工具保持注册但返回禁用错误，控制器在构建快照前跳过新验收，不发请求、不发布状态、不注入反馈、不发起新的门控查询；已经启动的验收保持启动参数且不强制终止，Host 监听器保持安装，重新开启后无需重启即可再次使用。

### 事件从哪里来

| 事件 | 适配层处理 |
| --- | --- |
| `session/event` | 在 `turn/start` 和 `turn/end` 更新生命周期与用量基线；按调用 ID 配对 `tool/call`、`tool/result`，成功且未标记 `pending` 的 `ask_user_question` 结果发出回答信号；跟踪 `tool/ptc-dispatch-start`/`tool/ptc-dispatch` 供 PTC 调用定位。 |
| `tools/result` | 按 Agent 和调用 ID 缓存最终 `isError` 与可选 `exitCode`，每个 Agent 最多 512 条。它补充会话记录，不提供问题正文。 |
| `agent/inbox/inserted` | `user` 和 `user-question-reply` 会使在途验收失效并参与澄清处理；`subagent-settled` 或 `agent-message` 也使在途验收失效。插件反馈的 `fortisloop-review` 不算真实用户输入。 |
| `agent/turn-stopping` | 记下 `agent.session.seq` 作为 `boundarySeq`，经 `readSessionEvents` 读取宿主事件（先 `snapshotEvents()`；仅当抛错、不可用或不完整时才在相同会话、同一已捕获边界用 `readEvents()` 异步补取），检查门控后交由控制器的统一服务决定是否验收。 |
| `agent/created`、`agent/disposed`、`session/disposed` | 隔离作用域注册/清理 verifier 提示与工具限制；销毁会话或 Agent 时中止在途请求，清除任务、澄清记录、最新状态与历史。插件卸载停止接收新工作，中止所有请求，等待活跃钩子结束；可选路由、提示和工具由 Cordis 作用域注销。 |

### 哪些停止会被跳过

1. `isMainAgentHeader` 排除 `origin` 为 `subagent` 或 `side` 的会话，也排除 `delegationDepth > 0`；缺少可选头字段不影响准入。主轮次取消或出错不走正常停止路径；停止信号已中止或本轮 `assistant/message`、`assistant/attempt` 的流记录出现 `max-tokens` 时也跳过。
2. `userQuestions.active` 中有非空问题且标记为 `state: 'open'`（旧格式可缺少 `state`）说明主 Agent 正在等人回答；`continued`、投影不可用或读取失败都不构成等待信号。插件还会单独检查自己的待答问题；正文里的问号不触发等待。
3. 普通轮次仍需本轮 `turn/start` 和真实用户输入；插件反馈、定时或目标续跑等不算真实用户输入。仅含 `subagent-settled`/`agent-message` 通知、没有真人输入的结算续跑轮次按[多 Agent 门控](#multi-agent-gate)允许构建证据，并锚定最近的真实用户任务需求。快照返回 `null` 时按 no-snapshot 跳过；构建抛错时按 `request-failed` 发布插件错误，不要求主 Agent 返工（取消时除外）。
4. 多 Agent 协作时，根 Agent 的停止还需通过[被动门控](#multi-agent-gate)：相关子 Agent 及后代仍在工作、根 inbox 有未处理的结算消息、或验收返回后异步复核发现新事件或工作状态时，本轮暂缓或丢弃本次验收；门控查询失败时回退既有流程。
5. 已有同任务验收在途时，停止时入口在同范围合流；不同范围或不能合流时按统一服务规则等待/拒绝，不重复启动。预算、等待用户、截断或未获准的轮次不启动。

验收启动时，控制器先增加 `reviewCount`、发布 `reviewing`，再等待请求。真实用户输入、轮次结束、后续轮次开始或销毁可主动中止请求。`isCurrent()` 是 async 的，验收返回后会重跑门控查询，只容忍本次验收预留 verifier `childId` 的 `subagent/catalog` 新增，其他主会话新事件都会使结果失效。返回时控制器还会检查任务对象、取消信号和 `isCurrent()`，不能用旧判断指导新工作。

## <a id="multi-agent-gate"></a>多 Agent 协作下的验收门控

门控挂在根 Agent 的 `agent/turn-stopping` 上，`verify_task` 在启动前调用同一 `evaluatePassiveGate`：暂缓时不启动、不发状态、不耗预算，工具返回 `isError`。门控本身不启动验收子 Agent、不改变预算，也不清空已经启动的子 Agent；已经开始的验收仍按预算计数。每次停止先读取可选的 `subagents.rootOf(agent)`（存在时要求 `rootOf(agent) === agent`）和 `subagents.listDescendants(rootSessionId, signal)`；子 Agent、侧聊与 `delegationDepth > 0` 的会话继续由 `isMainAgentHeader` 排除。

判断是否暂缓时，适配层综合以下信息：

- **根 inbox 未处理**：根 Agent 的 inbox（`nextStep`、`nextTurn`）仍有来源为 `subagent-settled` 或 `agent-message` 的消息时暂缓。
- **活跃 run 跟踪**：插件在启用期间通过 `subagent/start` 与 `subagent/end` 维护 run（`runId`、直接子 Agent id、父会话和是否本地）。只把位于该根子树、且不是本次验收预留子 Agent 及其后代的 run 与后代纳入判断；外部 run（`local: false`）视为仍在工作。
- **本地 Agent 状态**：对相关本地 run，用可选的 `ctx.agents.get(id)` 读取状态。`status` 为 `idle` 且 inbox 中仍有停放的 `nextStep`/`nextTurn` 输入时不算工作；`idle` 而没有停放输入按结算中（settling）暂缓；`running` 或 starting（活跃 run 已发布但 Agent 尚未注册或查询不到）也暂缓。后代目录中仍为 `running` 的本地 Agent 同样暂缓，覆盖漏掉生命周期事件的情况；只有空闲驻留的目录条目不算工作。已完成、失败或取消的子 Agent 不再留下活跃 run，不阻塞验收。
- **允许**：没有相关活跃工作，且根 inbox 没有上述未处理消息时，进入原有验收流程。

`isCurrent()` 支持异步实现。验收返回后，控制器在裁决前再次 `await` 它：适配层先确认根 session 除本验收子 Agent 预留 `childId` 的 `subagent/catalog` 外没有新事件，再重新执行同一门控查询；等待期间或查询后若又有新事件、信号中止或门控显示仍在工作，则丢弃本次结果。`session/event` 会提前使在途验收失效：根 session 出现非本次预留 `subagent/catalog` 的新事件时调用 `invalidateInFlight`；`agent/inbox/inserted` 的来源为 `subagent-settled` 或 `agent-message` 时也使其失效。已开始的验收即使失效也不退回次数，过期判定不会发布。验收子 Agent 的 `childId` 由 `randomUUID()` 预留，在 `startActivation` 前登记、异步复核结束后移除；它及其后代不参与门控，也只有这个预留子 Agent 的 `subagent/catalog` 被 `isCurrent()` 容忍。

根 Agent 处理子 Agent 结算结果时，轮次可能只有 `subagent-settled` 或 `agent-message` 消息而没有新的真人输入。`buildVerificationSnapshot` 允许这种轮次构建证据，并沿用该任务最近的真实用户需求链；结算通知不算需求，历史中没有真实用户需求时快照仍返回 `null`。此时快照把所选要求链的最早锚点轮次到当前轮的连续 `taskTurns` 都纳入证据范围：中间即使只有结算通知、没有 requirement entry 的根 Agent 处理轮次，其中根的工具、修改和测试记录也会计入。验收通过 `verifyWithHost` 启动全新子 Agent；插件不合并子 Agent 自己的工具与测试记录，整体验收依赖根 Agent 的回答及修订、根会话记录和工作区。门控没有额外模型调用或定时轮询，只读取宿主事件与可选查询；每轮 8 次验收、7 条反馈的预算、`enabled` 配置、权限与提示词都不变，禁用插件时不会执行门控查询，也不会注册 `verify_task` 或注入提示。`verify_task` 在启动前复用此门控；验收开始后的 `isCurrent()` 与 `invalidateInFlight` 同样适用。

限制：

- 只实证于开发依赖固定的 DSH `0.3.0-rc.5`。DSH 没有公开列出“正在 starting 中”的子 Agent 的 API；门控可见的只是已发布的 `subagent/start`/`subagent/end` 活跃 run 与 `listDescendants()` 目录。正常的 `subagent` 工具会等待子 Agent 启动完成才返回，因此通常的停止边界不会落在这个窗口；若宿主在该窗口内触发停止，门控无法发现尚未出现在事件或目录里的启动中会话。
- DSH 对等待用户回答的本地子 Agent 仍报告 `status: 'running'`。门控会把它当作仍在工作并暂缓根轮次的验收；这不会锁住界面或阻止根 Agent 结束本轮，但可能延迟验收结论。
- 可选的 DSH API 缺失、调用失败或抛错（`listDescendants`、`agents.get`、`rootOf` 等）时，只写一条固定警告，随后回退既有停止验收行为。触发前的门控查询和验收返回后的 `isCurrent()` 复核都适用这一回退：门控不可用时不会阻止本次验收结果继续裁决，因此门控不提供绝对保证。`rootOf` 缺失或抛错时仅按 `isMainAgentHeader` 与旧流程处理。门控不会因查询失败而拒绝原流程。
- 活跃 run 只由插件启用期间观察到的 `subagent/start`/`subagent/end` 事件维护，且只存在内存中。插件重载前已经启动的 run 可能缺少 start 事件；外部子 Agent 没有本地 Agent 状态可查，只能靠这两类事件跟踪。目录中仍为 `running` 的本地后代会被状态查询发现；其余重载或冷恢复窗口是已知残余。

## <a id="failures"></a>失败、取消与恢复

请求、协议或反馈失败会发布 `error` 和固定 `detail`，不算通过，不回退或自动重试。`verify_task` 的 verifier 错误同样发布带 `code` 的 `error` 状态并把工具结果变成 `isError`；取消或失效发布不带 `code`、固定 `detail` 的 `error` 终态并返回 `isError`；插件卸载或会话/Agent 销毁立即清除状态与历史、不发布或复活 `error` 行，工具仍返回错误。未启动不发布状态。已开始尝试不退次数。`steer-failed` 不适用于主动入口。真实用户输入、轮次结束、后续轮次开始或销毁可主动中止在途验收；`ReviewFlight.cancel` 立即以 `cancelled` 解析等待方，不等待忽略信号的 verifier。

**内部取数与计算错误。** 宿主事件读取走 `readSessionEvents`：先读公开的 `snapshotEvents()`，仅当抛错、不可用或不完整（缺少末尾或中段、`seq` 显示非空却返回空、序列不连续）时，才尝试同一 Session 的公开 `readEvents(0, boundarySeq)`，与取消信号竞态并保持同一已捕获边界；正常同步快照不额外调用异步接口。取消或卸载停止且不发布 `PASS`。两次读取都失败或仍不完整，或统一 builder 在回答收集（超过 64,000 字符）、关键外部操作证据紧凑兜底后仍超证据预算、必需序列化/哈希等计算上抛错，都是插件内部错误而非主 Agent 返工：`verify_task` 取数失败（启动前）返回工具 `isError` 固定错误文本，不发布状态、不耗预算或 metrics、不写 steer；停止时取数失败与已进入控制器的 builder 错误发布 `error` 状态（`code=request-failed`，固定本地化 `detail`），主动入口的工具返回 `isError` 并有带 `trigger: 'action'`/`callId` 的 `error` 行；均不发布 `PASS`、不自动反馈或要求重写/重发。未真正启动模型调用时不增加 `reviewCount`/`attempt`、不写 metrics；已启动后的内部错误沿用已用预算且不退。内部错误前会清除当前轮已缓存的 `PASS`，后续正常验收按新指纹重新判断；无真实需求链的 `null` 仍走既有 `not-started`，无最终回答是合法的 `assistantResponse=""`。先按日志或路由里的 `code` 定位失败阶段：

| `code` | 检查点 |
| --- | --- |
| `request-failed` | 验收子 Agent 无法启动或结束：缺少 `subagents` 服务或 `spawn` provider、启动或结果等待失败、未收到外部取消信号却以 `aborted` 结束，或以 `error`、`refusal` 等其他非 `completed` 原因结束。缺少可选服务不会阻止插件挂载，而是在验收时得到此错误；verifier 指令隔离无法安装也表现为本错误。宿主事件读取恢复后仍失败、回答超过 64,000 字符、关键外部操作证据紧凑兜底后仍超证据预算，或必需序列化/哈希等内部计算失败，也按本错误报告，不发布 `PASS` 或要求主 Agent 返工；未启动模型调用不耗预算，已启动后不退已用次数。 |
| `truncated-output` | 验收子 Agent 以 `max-tokens` 结束（提供方默认输出预算耗尽）。插件不设置固定 `maxTokens` 或字符上限；其他失败结束归入 `request-failed`。主轮次截断则直接跳过验收。 |
| `invalid-json` | 输出为空、只有空白或无法解析为 JSON。 |
| `invalid-verdict` | JSON 可解析，但字段集合、顶层重复键、枚举、字段上限或跨字段约束不合规。 |
| `steer-failed` | 模板格式化失败或 `agent.steer()` 抛错；只属于停止时入口的反馈投递。澄清状态在发送前发布，历史中可能先有 `needs-clarification` 再有 `error`。 |

停止时入口的 `cancelled` 是内部结果，不发布终态；控制器移除当前未完成的 `reviewing`，但历史仍可能保留这条开始记录。主动入口的取消或失效走不带 `code` 的 `error` 终态；插件卸载或会话/Agent 销毁清除行且不复活，不发布终态。停止监听器捕获到未处理的适配异常时只写固定警告，原轮次继续。排查无状态时先确认插件已激活，再查[准入与失效](#stop-hook)，不要把空历史当作通过。预算耗尽是 `not-started('budget')`，返回 `isError`，不是 `PASS`。

## <a id="data-boundaries"></a>数据边界

| 去向 | 包含什么 | 边界与限制 |
| --- | --- | --- |
| 验收子 Agent 的提供方和模型（默认当前会话，或验收设置所选） | 隔离作用域注入的 `VERIFIER_SYSTEM_PROMPT` 与[选定输入](#snapshot)：需求、澄清、`scope`、`previousFindings`、`truncated`、`irreversible`、`objectiveEvidence`、`workspaceChanges`、`artifacts`、`assistantResponse`；DSH 另给子 Agent 注入宿主原本允许的工具定义与运行上下文。 | 默认发往当前会话的提供方；若选择了验收模型，同样的材料会发往所选模型及其提供方，需要确认对方允许接收。不重放主 Agent 完整对话、推理或主系统提示，只发送选定材料（含当前任务的多条助手回答与修订，单条无工具调用回答原文、混合工具调用或多条带边界，可为空串，合计最多 64,000 字符，超限在任何模型请求前按内部错误结束），不附会话 ID、轮次、尝试次数、时间戳、预算或缓存指纹。工作区文件、工具输出与多条回答可能完整发送；短文本尤其如此。隔离会移除已知无关项目指令、上下文、消息与写入/管理/委派/媒体工作流工具，保留宿主安全/权限上下文、检查工具、goal/schedule/timeline 只读查询入口、按需 skill、未知第三方工具与 PTC `run_code`；只读提示不是只读沙箱，保留的工具仍可能越界。 |
| 主 Agent | 停止时入口经校验并按模板渲染的反馈，可进入主会话消息记录；`verify_task` 的经校验五字段结果作为工具结果进入主会话。 | 不转发原始模型响应，不改变工具权限、审批、沙箱、模型设置或 `/goal`。 |
| 网页连接 | 会话内的状态、历史和限长 `detail`，可能包含模型生成的需求、发现或问题；主动状态还含 `trigger: 'action'` 与 `callId`。 | 结构校验与单行处理不是秘密检测；接口不提供完整输入快照。 |
| 插件日志 | 状态行含会话 ID、轮次、状态与可选错误代码；主动状态行还含 `trigger=action` 与 `callId=<id>`；指标行只含计数、耗时、比率或 `unknown`；取数失败时另写一条固定警告。 | 不写 `detail`、原始提示、`assistantResponse` 或其他模型正文、工具输出、文件正文、候选、澄清内容或事件内容。 |

`redactSecrets` 在需求、上下文、调用摘要、工具输出、文件路径与内容、工作区变更、`assistantResponse` 文本以及不可逆状态摘要中匹配常见凭据模式，再限长；它可能漏掉未知格式。`priorClarifications`、网页详情和反馈中的模型字段并不统一再过一遍该脱敏器。不要把截断、转义、指令隔离或 `irreversible` 数据当作保密或访问控制保证。`assistantResponse` 与其他送审材料不写入 FortisLoop 状态日志；它们会随请求发送给所选模型提供方，是否留存另由提供方与 DSH 会话记录决定。

插件不单独落盘或跨会话复用任务状态。可靠 `PASS`、范围与指纹只存在内存中，按 `(sessionId, turn)` 与 `sessionId`/`projectRoot` 隔离；卸载或重启会丢失内存状态，但不会删除 DSH 已保存的会话事件、进程日志或提供方收到的数据。没有跨项目 `PASS` 复用，也没有项目沙箱。

## <a id="status-route"></a>状态路由与网页行

可选 `connection` 注册 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>`，认证由 Host 连接层负责。处理器只校验查询参数并读取内存，不另行按会话鉴权。返回 `{ status: PublicStatus | null, history: PublicStatus[] }`，带 `cache-control: no-store`。

- `sessionId` 长度为 1 至 200 字符；`turn` 若提供必须是十进制非负安全整数。参数无效或查无记录时返回 `{ status: null, history: [] }`。省略 `turn` 时，最新状态和历史分别按各自最高轮次查找；取消后两者可能不同，查具体轮次应传 `turn`。
- `MAX_RETAINED_STATUSES_PER_SESSION = 32` 限制每个会话保留的轮次数，不限制单轮历史条数。每轮历史按发布时间排列，超限时淘汰最早加入的轮次。
- `PublicStatus` 必含 `state`、`turn`。`detail` 是限 600 字符的单行摘要，按结论附加发现或问题，`BLOCKED` 还包含 `suggestion` 表示解除条件；尾部可能被截断。`code` 仅用于 `error`（主动取消/失效终态不带 `code`）。`activities` 是 `reviewing` 历史条目上的验收子 Agent 活动，控制器容量 `MAX_STATUS_ACTIVITIES = 64`；Host 将子 Agent 真实推理（`thinking`）与工具活动（如 `read`、`commands`，带脱敏输入/输出）报告为活动，客户端逐行展开。活动文本脱敏并按类型限长（摘要 240 字符、推理详情 8,000 字符、输入/输出详情各 4,000 字符），不写入日志；主 Agent 的修复步骤不进入验收活动。`trigger`（`'completion' | 'action'`）与 `callId` 是可选字段：主动验收的 `reviewing` 与终态都带 `trigger: 'action'` 和调用 ID，停止时被动状态不填，旧历史按 completion 处理。

`client/client.js` 的运行时依赖是 `['slots', 'locale', 'uiConversation']`，清单的 `dsh.client.inject` 为 `["@deepseek-ai/dsh-client-ui-chat"]`，`dsh.client.external` 为 `["@deepseek-ai/dsh-client-ui-primitives/client"]`。网页行拼接 FortisLoop、状态标签与可选 `detail`，不单独显示 `code`；`reviewing` 历史条目中的 `activities` 渲染为可展开的思考/工具子行（`aria-expanded`，逐行开合），详情来自脱敏、限长的详情字段，不在日志中。活动子行使用 DSH 原生图标组件：`thinking`→`IconThinkOutlineRegular`，`read`/`webFetch`→`IconBrowseOutlineRegular`，`search`→`IconSearchOutlineRegular`，`edit`/`write`→`IconEditOutlineRegular`，`commands`→`IconApiOutlineRegular`，`webSearch`→`IconGlobeOutlineRegular`，subagents→`IconAgentsOutlineRegular`，`tools`→`IconSparkleRegular`；展开/收起使用 `IconChevronDownOutlineRegular`/`IconChevronUpOutlineRegular`。没有网页连接时仍可从进程日志排查。

停止时验收的 8 个槽位与 `turnTail` 只显示 completion 条目（`completionHistory` 过滤 `trigger === 'action'`，旧历史缺省为 completion）：

1. 客户端为 `fortisloop-status-1` 至 `fortisloop-status-8` 注册 `conversation.chat.node` 渲染器。`MAX_REVIEW_SLOTS = 8` 与八次验收上限对齐。
2. 非空且没有工具调用块的 `assistant/message` 是停止候选。随后 `step/end` 使 `boundaries` 加一；当 `boundaries === slot` 时设置 `anchorSeq = step/end.seq + 0.06`。`groupTree: 'turn'` 把行放在原生过程摘要同级，修复步骤留在相邻的验收尝试之间。
3. 开放轮次每 800 ms（`POLL_MS`）轮询，关闭时重读一次。第 N 个槽位从第 N 条 `reviewing` 到下一条 `reviewing` 之前找第一个终态。因此若提问后注入失败，网页行可能仍是澄清，应以路由最新状态和日志核对。
4. 关闭时满足 `closed && boundaries === slot` 的槽位设为 `visibility: 'hidden'`，较早的结果保留原位。`conversation.chat.turnTail`（id `fortisloop-status`，order 90）通过 `tailView` 只显示最后一次尝试的结果，保留原生 `lastContent`、分叉与回复操作定位。已关闭但只有 `reviewing` 的尝试不显示。界面测试可查 `data-fortisloop-status`、`data-fortisloop-row`、`data-fortisloop-slot` 与 `data-fortisloop-action`。

主动 `verify_task` 另有独立的 `fortisloop-action-status` 节点（`ACTION_NODE_KIND`），不占 8 个停止时槽位，也不成为 `turnTail` 的最后结果：

- 匹配 `tool/call` 且 `name === 'verify_task'` 时，以 `callId` 为身份，`anchorSeq = tool/call.seq + 0.06`，始终 `visibility: 'visible'`，初始 `settled: false`；匹配 `tool/result`（取 `message.toolCallId` 作为同一 `callId` 的 update）只标记 `settled`，不移动锚点或重置身份。
- PTC：匹配 `tool/ptc-dispatch-start` 且 `name === 'verify_task'`，以 `subCallId` 为身份；按外层 `parentCallId`/`rootCallId` 找到最近的 `run_code` `tool/call`，锚定到该根调用 `seq + 0.06 + ptcDispatchOrder(subCallId) * 0.0001`（`subCallId` 以 `:ptc:<n>` 结尾，含最多 1000 的封顶），找不到外层时回退到 dispatch-start 位置。`tool/ptc-dispatch`（取 `subCallId`）只标记 `settled`。客户端保留最多 `MAX_REMEMBERED_TOOL_CALLS = 2048` 个最近模型直接调用用于 PTC 锚定。
- 视图按 `callId` 取 `trigger === 'action'` 且匹配的 `reviewing` 或终态；终态优先。只有 `reviewing` 但当前状态已不是该 `callId` 时视图为空；被覆盖或清除的旧行不渲染。启动前首次状态路由可能返回空 `history`：工具调用进行中且尚未 `settled` 时继续轮询直到出现 `reviewing`/终态；收到匹配的 `tool/result` 或 `tool/ptc-dispatch` 后仍无历史才隐藏并停止轮询，仍在 `reviewing` 则继续到终态，已有终态即停止。行内联始终可见；界面测试可查 `data-fortisloop-action`。

## <a id="metrics"></a>日志与用量

`fortisloop` logger 以 info 级别写入 DSH 进程日志。以下为格式示例，非实测账单：

```text
FortisLoop turn=1 state=reviewing trigger=action callId=call_example session=example-session
FortisLoop review metrics turn=1 attempt=1 requests=1 latencyMs=842 cacheReadTokens=20 cacheWriteTokens=0 uncachedInputTokens=10 outputTokens=5
FortisLoop turn=1 state=passed trigger=action callId=call_example session=example-session
FortisLoop turn=1 state=reviewing session=example-session
FortisLoop review metrics turn=1 attempt=2 requests=1 latencyMs=842 cacheReadTokens=20 cacheWriteTokens=0 uncachedInputTokens=10 outputTokens=5
FortisLoop turn=1 state=passed session=example-session
FortisLoop review cache summary turn=1 attempts=2 requests=2 latencyMs=1700 cacheReadTokens=40 cacheWriteTokens=0 uncachedInputTokens=20 outputTokens=10 totalInputTokens=60 cacheHitRate=66.7%
FortisLoop main flow usage turn=1 requests=unknown latencyMs=unknown cacheReadTokens=unknown cacheWriteTokens=unknown uncachedInputTokens=1200 outputTokens=180 totalInputTokens=unknown cacheHitRate=unknown
```

- 状态行在 `error` 时于 `session` 前附加 `code=<error-code>`；主动状态行在 `state` 后带 `trigger=action` 与 `callId=<id>`（PTC 为 `<parentCallId>:ptc:<n>`），被动行格式不变。非取消且带指标的真实验收另写单次记录；`attempt` 从 1 开始并与同轮共享 `reviewCount` 一致，因此主动 `PASS` 为 attempt 1、随后停止时验收为 attempt 2；合流不增加，复用不计 attempt。`usage.inputTokens` 映射为 `uncachedInputTokens`。
- 有验收尝试的轮次在 `turn/end` 汇总已收集的验收指标。`attempts` 统计开始的真实尝试，`requests` 汇总有指标的请求数；取消或路由缺失时两者不一定相同。
- 主流程用量来自可选 `tokenUsage` 投影在 `turn/start` 和 `turn/end` 的差值。任一读数缺失或计数回退，该项为 `unknown`；无法据此推算请求数和延迟。

`totalInputTokens = cacheReadTokens + cacheWriteTokens + uncachedInputTokens`。`cacheHitRate` 用汇总后的 `cacheReadTokens / totalInputTokens`，显示为一位小数的百分比。缺少任一输入项时总量和比率都为 `unknown`；总量为零时比率为 `unknown`，不补零也不平均各次命中率。日志中的缓存 token 是提供方用量指标，与可靠 `PASS` 复用无关。

## <a id="compatibility"></a>兼容性与验证范围

正式版 `v0.1.0`（2026-12-28）声明 DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1`（最低 `0.3.0-alpha.1`；保留现有区间并从 `0.4.0-alpha.1` 起默认兼容所有后续版本）与 Node.js `^24.22.3 || >=26.13.1`。该声明表示宿主版本检查会接受，不代表每个后续版本都经过完整实测；不支持 `0.2.x`。此前 `v0.1.0-beta.6` 至 `v0.1.0-beta.1` 的预发布资产保留各自历史区间（`beta.6` 为 `^0.3.0-alpha.1 || 0.4.0-alpha.1`），没有 `verify_task` 或共享验收服务；`v0.1.0-beta.6` 包含多 Agent 协作下的被动门控与旧操作送审提示；`beta.5` 修正了 `beta.4` 的版本归因文档；`beta.4` 包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化；`beta.3` 保留旧排障说明并包含完整 Mermaid CLI 开发依赖；`beta.2` 使用共享 `llm` 的直接请求与旧预算；`v0.1.0-beta.1` 只支持精确的 `0.3.0-rc.5`。本地重新构建也可能与发布资产不同；核对来源、版本和实际产物，不要仅按包版本号推断行为。环境矩阵见[使用指南](usage.md#compatibility)。

当前宿主套件在开发依赖固定的 DSH `0.3.0-rc.5` 上以真实 Agent Loop、脚本化模型响应、真实 verifier 与连接路由测试替身运行，覆盖停止时验收与测试门槛、多 Agent 门控、`verify_task` 的 Native 与 PTC 调用/权限/共享预算/状态/合流与复用、以及 verifier 指令隔离。最近一次真实运行的文件、项数与通过结果见[贡献指南的测试分层](../CONTRIBUTING.md#tests-and-checks)；本文不把计划或未运行的结果写成通过。`0.3.0-alpha.1`、`0.3.0-rc.1` 和 `0.4.0-alpha.1` 的依据是较早的安装与运行验证，不能据此声称完整当前套件在每个版本都通过。2026-12-28 release 在运行中的 DSH `0.4.0-rc.1` 上用官方 CLI 离线安装 0.1.0 `.tgz`（确认为非 junction 解包），Standard 与 PTC 两种模式均注册并在本地运行成功；完整宿主套件未在该版本复跑，完整 Windows GUI 交互与实际费用未测。真实 DSH Web GUI 中 `verify_task` 的 PTC 行与展开活动的端到端展示未人工逐项验证，客户端单元测试与 Host 测试覆盖其匹配、锚定、轮询与状态路由。

验证命令见[贡献指南](../CONTRIBUTING.md#tests-and-checks)。[离线评测](../eval/offline/README.md)可复现合成样本上的协议决策和输入前缀比较，不能测出真实模型准确率、提供方缓存命中率、费用或延迟。
