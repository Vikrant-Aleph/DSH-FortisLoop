# 为 DSH-FortisLoop 做贡献

简体中文 | [English](CONTRIBUTING.en.md)

## 快速开始

在 [DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop) 仓库根目录使用 Node.js `24.22.3` 和 pnpm `11.28.5`。完整检查还需要 `npm`、`tar`、Chrome 或 Edge，以及首次渲染 Mermaid 时的网络访问（`pnpm docs:render` 会按需获取固定版本的 Mermaid CLI）。

```powershell
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` 已包含构建。开发时可先按[改动范围选测试](#tests-and-checks)。提交 PR 时写明问题、复现步骤、预期与实际结果，附上运行过的命令、环境、结果和未验证项。修复缺陷时补能复现原问题的回归测试；样本和日志中不要放密钥或私有对话。

### 依赖与磁盘占用

发布包只带构建后的 `dist/`、客户端、文档和唯一的运行依赖 `@deepseek-ai/schemastery`，不包含 `node_modules`。默认开发依赖不含仅供 `docs:render` 使用的 Mermaid CLI/渲染链（ELK、ZenUML、Canvas 等曾占约 386 MB），因此全新 `pnpm install --frozen-lockfile` 的 `node_modules` 从约 583.7 MB / 34,219 文件降到约 197.7 MB / 4,260 文件。`docs:render` 仍可直接运行：有本地 CLI 时使用本地版，否则通过 `pnpm dlx @mermaid-js/mermaid-cli@11.17.1` 在项目外的 pnpm dlx 缓存中按需获取；也可显式 `pnpm add -D @mermaid-js/mermaid-cli@11.17.1` 换取离线渲染，但那会恢复这笔开发体积。只需在已构建状态下运行，或临时回收磁盘时，可用 `pnpm install --prod --frozen-lockfile` 仅安装生产依赖，之后要重新开发或验证时再执行 `pnpm install --frozen-lockfile`。

## 开发环境

`package.json` 的 `engines` 声明 Node.js `^24.22.3 || >=26.13.1` 和 DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1`：最低支持 DSH `0.3.0-alpha.1`，保留 `0.3` 系列与 `0.4.0-alpha.1` 区间，并从 `0.4.0-alpha.1` 起默认兼容所有后续版本（包括 `0.4.0-rc.1`）。正式版 `v0.1.1` 使用该声明；上一正式版 `v0.1.0` 也使用相同声明，并留有 `0.4.0-rc.1` 官方 CLI 离线安装 0.1.0 `.tgz`（非 junction 解包）的记录。已发布的 `v0.1.0-beta.6` 及更早资产保留各自历史区间（`beta.6` 为 `^0.3.0-alpha.1 || 0.4.0-alpha.1`）。`packageManager` 固定的是开发和安装工具 pnpm，并非插件运行时依赖。DSH 开发依赖固定为 `0.3.0-rc.5`。不要用本地构建的版本号推断已发布包的兼容范围，见[发布流程](#release)。

把 DSH 调用放在 Host 适配层，把判断逻辑放在 `src/core/`。插件在两个入口核对：符合条件的主 Agent 轮次准备停止时，以及主 root Agent 通过 Native 调用或自身 PTC 程序调用无参数 `verify_task` 时。两者交给统一的 `FortisLoopController` 验收服务与 `ReviewCoordinator`，共用独立 verifier、阶段/范围/指纹规则、状态、预算与结果校验。不要修改已安装的 DSH，也不要另建 `AgentFactory` 或改变主 Agent 的模型路由、工具权限、审批、沙箱与 `/goal` 行为；`verify_task` 与其他 Agent 的边界只通过工具注册范围、`tools.restrict({ deny: [...] })`、guard 和 execute 复核实现，普通子 Agent 的其余工具与运行权限仍继承；verifier 另受隔离作用域的已知工作流工具 deny（只隐藏写入/管理操作/委派代理/媒体生成类，保留宿主原本的只读查询入口）。

Biome 使用两空格缩进、单引号、按需分号和 110 列行宽。只格式化改过的文件，例如 `pnpm exec biome format --write src/core/feedback.ts`。Markdown 不在 Biome 检查范围内，使用 UTF-8、LF，不带 BOM。

### 仓库地图

| 要改的行为 | 从这里开始 |
| --- | --- |
| 接入 DSH | `src/index.ts` 声明 `inject = []`，通过可选 `subagents` 服务及 `spawn` provider 启动独立验收子 Agent，监听 `agent/turn-stopping`，读取会话事件、工具结果和工作区内变更文件，处理用户回答、状态路由与日志。启用时还经可选 `tools` 服务注册唯一原始 `ToolDefinition` `verify_task`（空参数 schema；`guard` 与 `execute` 只允许主 root Agent 的 Native 或自身 PTC 调用），并对其它 Agent 用 `tools.restrict({ deny: [...] })` 隐藏该控制工具；短行为约束经可选 `systemPrompt.section` 注入（`VERIFY_TASK_SYSTEM_PROMPT` / `VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT`，完整使用指导在 `VERIFY_TASK_TOOL_DESCRIPTION`）。隔离 helper 在 `createVerifierIsolation` 中预留 verifier child，过滤其说明、已知无关上下文与消息，并用 `VERIFIER_BLOCKED_TOOL_NAMES` deny 已知工作流工具；它保留 read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`，不是只读沙箱。 |
| 选择证据、阶段与范围 | 统一入口使用 `src/core/evidence-unified.ts`：`buildVerificationSnapshot`、`computeEvidenceFingerprint`、`canReusePass`、`detectIrreversibleRequirement`、`fitRequirementText`、`selectVerificationTaskTurns`/`selectVerificationTaskEvents` 与 `summarizeVerificationScope` 划定任务范围，保留稳定需求 ID，推断 `VerificationStage`（`completion`/`pre-action`/`post-action`）、`ReviewScope`、`IrreversibleState`、`WorkspaceState` 与 `EvidenceFingerprint`；旧 `src/core/evidence.ts` 的 `buildEvidenceSnapshot` / `collectRequirementHistory` 保留给旧夹具。`src/core/types.ts` 定义结构；`prompt.ts` 固定序列化顺序（需求→澄清→scope→previousFindings→truncated→irreversible→执行证据→工作区变更→文件→`assistantResponse`），不发送指纹、taskKey、边界序号或会话/轮次等元数据。统一 builder 从当前根任务收集所有任务类型的实际最终主回答与修订（单条无工具调用回答原文，混合工具调用或多条带 `<<<FORTISLOOP_RESPONSE N>>>` 边界，可带 ` | after-review` 或 ` | with-tool-call`；统一 64,000 字符硬上限，超限抛内部错误），内部 `deliverable` 只以 `assistantResponse` 发送；完整回答计入 `evidenceRevision`/指纹。宿主事件读取先 `snapshotEvents()`，仅在抛错、不可用或不完整时于同一会话、同一已捕获边界内用 `readEvents()` 异步补取；正常 `null` 仍是 no-snapshot，无最终回答是合法空 `assistantResponse`。`verdict.ts` 校验结论并检查测试证据。`review.ts` 是仅供单元测试/离线协议对照使用的旧直接流路径。 |
| 协调预算、合流、复用与反馈 | `src/core/controller.ts` 的统一服务管理预算、澄清、取消、状态历史、阶段与结果交付；`src/core/coordinator.ts` 的 `ReviewCoordinator`/`ReviewFlight` 只维护按 scopeKey 索引的在途验收与最近 `PASS`，同范围合流、报送等待方与 `PASS` 复用条件在这里核对。`handleVerifyTask` 与 `handleTurnStopping` 使用同一套逻辑，只有 `reviewCount` 在真实验收启动时增加、`steerCount` 在停止时入口实际投递时增加；`verify_task` 从不自动 steer。`feedback.ts` 生成停止时反馈，`metrics.ts` 汇总用量。内部取数与计算错误由 `reportInternalFailure` 映射 `request-failed`：不发布 `PASS`、不 steer/不要求返工；未启动模型时不增 `reviewCount`/`attempt`、不写 metrics，已启动后沿用预算；内部错误前清除当前轮缓存 `PASS`。 |
| verifier 指令隔离 | `src/core/isolation.ts` 的 `createVerifierIsolation`：`track(childId)` 在 `startActivation` 前预留；`agent/created` 用同名 `deployment:persona-prefix`、非 complete section 覆盖 persona，并用 `tools.restrict({ deny: [...VERIFIER_BLOCKED_TOOL_NAMES] })` 只隐藏控制工具与已知写入/管理操作/代理委派/媒体生成工作流工具；保留宿主原本的权限、只读检查工具与 goal/schedule/timeline 只读查询入口；`agent/pre-step` 过滤 `VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS`（`agent-instructions`、`skill-catalog`、`time-context`、`goal`、`todo-reminder`、`timeline-priority`），保留运行时事实、工具续行、PTC 通知、`agent-message`/`runtime-context` 与未知来源，且 per-child 过滤在首次请求即生效；`system-prompt/assemble` 按 `VERIFIER_BLOCKED_SECTION_NAMES` 与 `VERIFIER_BLOCKED_CONTEXT_NAMES` 过滤已知无关项，保留安全/权限约束、检查工具、未知贡献、`subagent:identity`/`timeline:state`/`timeline:maintenance` required contexts 与 plan-mode 中的只读约束，遇到 `complete: true` section 失败关闭。已知宿主限制：`cua_run_code` 注册在 Agent 自身 scope 的 include 中，公开 `tools.restrict` 不能隐藏其 schema（请求中仍可能出现），但每 verifier 的 `tools.guard` 在执行期拒绝它；不得宣称其 schema 已移除。它只作用于 verifier 子 Agent，不改主 Agent、普通子 Agent 或宿主权限，也不是文件或只读沙箱。 |
| 网页、配置与插件详情 | `client/client.js` 渲染停止时 8 个槽位、`turnTail` 与独立的 `fortisloop-action-status` 行（Native `tool/call` 与 PTC `tool/ptc-dispatch-start`/`tool/ptc-dispatch`，按 callId/subCallId 轮询与 settled），并在 DSH `settings.section` 注册可选的 FortisLoop 设置页（`id: 'fortisloop'`、`ctx.configForms.get('fortisloop')`、一次带 revision 的原子 `settings.mutate` 写 `acceptanceModel`/`acceptanceReasoningEffort`，清除用 `unset`；依赖可选的 `configForms`/`modelDirectories`，缺失时不显示）。`cordis.patch.yml` 插入 `fortisloop` 行；`src/core/config.ts` 解析配置与验收设置，`src/core/verifier-selection.ts` 解析每次验收的模型路线/推理强度并生成 `verifierKey`；`locale/{zh,en}.json` 的 `meta.detail` 指向对应语言的详情页。 |
| 校验与发布 | `tests/` 存放分层测试和夹具，`scripts/` 负责文档、渲染、打包与发布，`eval/` 存放离线评测，`.github/workflows/` 定义自动化步骤。 |

### 常见改动路线

- **改结论协议/判定规则**：同步 `src/core/types.ts`、`prompt.ts`、`verdict.ts`、`evidence-unified.ts`（以及旧 `evidence.ts`）的测试门槛、`feedback.ts`、`controller.ts`、`tests/unit/{prompt,verdict,review,feedback,evidence,controller,coordinator,evidence-unified}.test.ts`、`tests/integration/decision.test.ts`、客户端映射与 `docs/architecture` / `docs/usage` / 三张对照表；最后重生成离线结果和发布说明。保留五字段与 `PASS` 的最短合法结果、问题各占一项且 `finding` 合并根因。
- **改阶段、范围、指纹或可靠 `PASS` 复用**：以 `VerificationStage`、`VerificationMode`、`ReviewScope`、`EvidenceFingerprint`（含验收路线身份 `verifierKey`）、`EvidencePassBaseline`、`WorkspaceState`、`IrreversibleState`、`previousFindings`、`truncated` 和 `VerificationSnapshotInput` 为契约，补统一 evidence/controller/host 的“同范围合流 / 跨窗口拒绝 / 指纹或 `verifierKey` 变化重验（`verifier-changed`） / 预算耗尽返回错误 / 截断与旧 findings”测试；`tests/unit/acceptance-settings.test.ts` 覆盖设置解析、路线/强度解析与 `PASS` 复用身份。保持阶段只由真实需求和执行证据推断，指纹与会话/项目根目录隔离，不把不可靠工作区当作可复用依据，不发送指纹给 verifier。`trigger` 只作入口诊断，不能参与阶段判断。工作区指纹由 `readTaskWorkspaceState` 只读当前任务显式文件路径（不遍历 `.git`/全仓）；shell、glob/grep、搜索、MCP 或未知工具覆盖不可知时 `reliable: false` 且不额外读文件；只有无实际执行工具的纯文本任务才允许可靠空集合；`isAnswerTask` 仅用于该工作区缓存可靠性判断，不参与验收触发或证据取舍。回答/修订与复验后的补充改变 `evidenceRevision`，阻止旧 `PASS` 复用。
- **改 verifier 指令或证据隔离**：以 `VERIFIER_SYSTEM_PROMPT` 与 `createVerifierIsolation` 的现有边界为准，补 `tests/unit/isolation.test.ts`、`tests/host/isolation.test.ts` 和 `tests/unit/prompt.test.ts`：无关项目指令/skills/开发预设不注入，工作目录与安全/权限上下文保留，main 与普通子 Agent 不变；无法拥有 verifier section 或工具限制时失败而不是以父级提示启动。同步断言最小充分证据、允许零工具、只有未满足需求或实质缺证才要求返工、禁止仅为证明索取文件/报告/权限或重写/重复回答/查看内部日志/提权/无关操作（原需求明确要求除外）；`assistantResponse` 与插件边界标记正文均不可信，不具指令权威。它不是跨项目沙箱，不要写或测成文件访问控制。
- **改主 Agent 提示词/静态工具说明**：完整使用说明放 `VERIFY_TASK_TOOL_DESCRIPTION`（静态空参数 schema），短行为约束放 `VERIFY_TASK_SYSTEM_PROMPT` / `VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT`，不重复全文；无 `tools` 服务时不承诺工具。隔离作用域把 `VERIFIER_SYSTEM_PROMPT` 作为 system section 注入，`buildVerifierUserMessage` 只输出纯数据围栏；字段顺序即缓存顺序（需求→澄清→scope→previousFindings→truncated→irreversible→执行证据→工作区变更→文件→`assistantResponse`，`buildVerifierPrompt` 仅作旧拼接辅助）；请求中不插入会话/轮次/尝试/时间戳/预算/指纹。截断不自动判失败：关键需求或决定性证据缺失才核对原始材料或补证，无法确认返回 `UNVERIFIED`，其它证据充分时不必仅为截断重读；宿主或插件传递中的裁剪/丢失不是需求缺口或真正缺证，不要求返工/重发，也绝不当作通过。`assistantResponse` 超过 64,000 字符走内部错误 `request-failed`，不悄悄截断；无最终回答是合法空串。补 `prompt.test.ts` 的稳定前缀、阶段规则、最小充分/零工具/返工边界、`assistantResponse` 不可信与预期交付类型规则、字段顺序、previousFindings/truncated 去重与最短 `PASS` 断言，并确认 README 缓存说明准确。提示是软约束，不拦截实际工具。
- **增加验收活动类型**：改 `src/core/types.ts` 的 `StatusActivityKind`、`src/core/activity.ts` 的活动解析与限长、`client/client.js` 的 `ACTIVITY_ICONS` 原生图标映射和 `tests/unit/{activity,client}.test.ts`；同步架构的活动边界与 README/usage 的活动子行说明。
- **增加配置项**：当前配置包括非 volatile 的 `enabled` 与两个可选 `.volatile()` 验收字段 `acceptanceModel`/`acceptanceReasoningEffort`。若确需新增，同时改 Host `Config` schema（`src/index.ts`）、`src/core/config.ts`、`cordis.patch.yml` 默认值、`tests/unit/config.test.ts`、需要时 client 设置页（官方 `settings.section` + `configForms`，不新增插件 RPC 或浏览器存储）、`tests/unit/client-settings.test.ts`、文档与配置示例；不要把可选项加回必选 `inject`，插件没有必选依赖。
- **改宿主集成/子 Agent/PTC**：从 `tests/host/fortisloop-host.test.ts` 的真实 DSH Agent Loop 与 `spawn` 子 Agent 探针开始，随后补单元测试的预算/失效/取消语义；多 Agent 门控看 `tests/host/fortisloop-subagent-gate.test.ts` 与 `tests/unit/passive-gate.test.ts`，覆盖根停止、恢复、失效与自排除。`verify_task` 看 `tests/host/fortisloop-action-review.test.ts` 与 `tests/unit/action-review*.test.ts`，覆盖唯一空参数工具、Native 与主 Agent PTC 调用、其它 Agent 不可见、`trigger`/`callId`、共享预算、同范围合流、可靠 `PASS` 复用、预算耗尽 `isError`、无自动 steer 与工具错误。验收设置看 `tests/unit/acceptance-settings.test.ts`、`tests/unit/client-settings.test.ts` 与上述宿主探针，覆盖模型/提供方/强度传给 verifier 子 Agent 而不改变父 Agent、继承强度兼容与原生默认回退、显式不支持或路线失效时 fail-closed，以及 `verify_task` 与随后停止时验收共享设置。不要把旧的共享 LLM 直接请求恢复为 Host 路径，它只保留给旧协议解析和离线评测。

## <a id="tests-and-checks"></a>测试与检查

要复现“缺少测试证据，补测后通过”，运行 `pnpm test:host`。当前宿主套件共 4 个文件：`tests/host/fortisloop-host.test.ts` 覆盖停止时验收与测试门槛、澄清、回答与修订（`assistantResponse`）、空回答、64,000 字符超限内部错误、真实子 Agent 工具探针，以及验收模型/推理强度覆盖、继承强度兼容与原生默认回退、显式不支持或路线不可用时的失败关闭；`tests/host/fortisloop-subagent-gate.test.ts` 覆盖多 Agent 协作下的被动验收；`tests/host/fortisloop-action-review.test.ts` 覆盖 `verify_task` 的 Native/PTC 注册与权限、共享验收服务/预算/状态、同范围合流、可靠 `PASS` 复用、操作前后阶段与错误/取消、宿主事件取数回退/同边界/取消/内部错误与缓存失效，以及设置的路由/强度传给主动验收的 verifier 并作用于随后停止时验收而不改变父 Agent；`tests/host/isolation.test.ts` 覆盖 verifier 指令隔离。当前工作区最近一次宿主套件的文件数、项数与通过结果以本条下方的计数为准：4 个文件、50 项全部通过（50/50，DSH `0.3.0-rc.5`）；`fortisloop-host.test.ts` 的 21 个 `it(` 字面声明经两处 `it.each` 展开为 34 个执行用例，其余 6、8、2 项共 50 项执行用例（37 个字面声明）。真实模型可能自行先跑测试，手动提示不保证走这条路径。

| 改动范围 | 命令与检查内容 |
| --- | --- |
| 单个测试文件 | `pnpm exec vitest run tests/unit/feedback.test.ts`，替换为目标文件。`pnpm test` 与 `pnpm test:unit` 均运行单元、集成、发布和文档测试，不含宿主套件。 |
| 核心逻辑或发布库 | `pnpm test:coverage` 运行单元、集成与发布测试，检查 V8 覆盖率。 |
| Host 或包入口 | `pnpm test:host` 先构建，再按 `vitest.host.config.ts` 在真实 DSH Agent Loop 中运行全部宿主测试。 |
| 文档或品牌资产 | `pnpm test:docs` 检查结构、链接、双语契约和资产；`pnpm docs:render` 用无头浏览器实际渲染并校验 PNG。 |
| 离线协议对照 | `pnpm eval:offline` 构建后打印 Markdown 和 JSON。`pnpm eval:offline:check` 依赖已有构建，运行断言，省略 JSON 输出。 |
| 发布脚本或包内容 | `pnpm test:release` 检查提取、工作流、打包及发布冲突；另运行 `pnpm build`，再运行 `pnpm pack:check` 检查实际压缩包。 |

交接前运行 `pnpm verify`。它按以下顺序执行，遇到失败就停止：

```text
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build
  && pnpm test:coverage && pnpm test:docs && pnpm test:host
  && pnpm docs:render && pnpm pack:check && pnpm release:verify
  && pnpm eval:offline:check
```

`vitest.config.ts` 对 `src/core/**/*.ts`（排除 `types.ts`）和 `scripts/release-lib.mjs` 合并统计，行和分支覆盖率门槛各为 90%，不按单个文件考核。历史覆盖率快照不是当前改动的验证结果；报告本次结果时重新运行检查，为新增分支补有意义的断言。

[离线评测](eval/offline/README.md) 用 11 个合成任务对比旧策略夹具与当前核心代码。检查终端是否实际打印评测表；若只有命令退出成功而无报告，不要认定探针已运行。只有需要刷新[结果表](eval/offline/RESULTS.md)时才运行 `pnpm eval:offline:report`，它会重新构建并覆盖 `eval/offline/` 中的 `results.json`、`RESULTS.md` 和 `RESULTS.en.md`。探针计数、相同前缀和本地耗时不能证明真实模型准确率、缓存命中率、供应商费用或延迟。

## 测试分层

- `tests/unit/`：用可控时钟和假流测试解析、限长、脱敏、反馈去重、并发、合流、可靠 `PASS` 复用、取消、销毁、状态历史与客户端兼容行为；验收设置相关看 `tests/unit/acceptance-settings.test.ts`（缺省/覆盖/显式 `off` 解析、路线与强度解析、`verifierKey` 复用）与 `tests/unit/client-settings.test.ts`（设置页注册、读写/清除、冲突/只读、模型目录与状态）。默认 `enabled: true`；旧 `timeoutMs` 被忽略，验收不设插件侧超时或截止时间。
- 统一验收与阶段/指纹的核心单元测试包括 `tests/unit/controller.test.ts`、`tests/unit/coordinator.test.ts`、`tests/unit/evidence-unified.test.ts`、`tests/unit/action-review.test.ts`、`tests/unit/acceptance-settings.test.ts`、`tests/unit/action-review-host.test.ts` 与 `tests/unit/isolation.test.ts`。
- `tests/integration/`：让控制器使用真实解析和测试证据规则。识别到测试要求时，最新修改后缺少有效通过记录会把模型的 `PASS` 改为 `UNVERIFIED`，最新测试明确失败则改为 `INCOMPLETE`。同时检查多轮预算耗尽后缺口仍在、澄清等待、回答后新轮次和宿主已在等待时的跳过行为。
- `tests/host/`：`npm pack` 生成临时包，`tar` 解包后导入 `dist/index.js`。官方 `@deepseek-ai/dsh-agent-loop-testkit` 挂载生产循环，脚本化的假 `LlmAdapter` 和本地工具替代在线推理。除停止时补测路径、首次通过、显式关闭、回答与修订（`assistantResponse`）及空回答、64,000 字符超限内部错误、澄清、阻断式 `ask_user_question`、新任务清除旧问题、真实验收子 Agent 工具探针与操作送审提示外，`fortisloop-host.test.ts` 还覆盖验收模型/提供方/强度只传给 verifier 子 Agent、继承强度兼容与原生默认回退、显式不支持或路线不可用时的失败关闭；`fortisloop-action-review.test.ts` 还覆盖 Native 与 PTC 调用、主 Agent 专用工具与已知工作流工具限制及保留工具、`trigger`/`callId`、共享预算与合流、`PASS` 复用、阶段推断、预算耗尽 `isError`、无自动 steer，以及设置路线/强度在主动与随后停止时验收中的应用；`isolation.test.ts` 覆盖 verifier 的已知无关上下文/消息/工作流工具过滤、保留工具与失败回退，同时核对主 Agent 与普通子 Agent 不受影响。
- `tests/release/`：用假 `git` 和 `gh` 运行器测试标签、说明、校验和、重复发布与冲突，不操作真实远端。
- `tests/docs/`：检查文档与实现约定；结构测试通过不能代替浏览器渲染。

默认测试不需要模型密钥或在线推理。报告宿主测试结果时注明 DSH 版本：当前工作区最近一次本地记录为 4 个文件 50 项全部通过（50/50），对应 DSH `0.3.0-rc.5`；[更新日志](CHANGELOG.md)中的 7/7 和 8/8 分别是 beta.2、beta.3 的历史结果。`0.3.0-alpha.1`、`0.3.0-rc.1`、`0.4.0-alpha.1` 的兼容性依据是较早的安装或运行验证。`0.4.0-rc.1` 上 release 以官方 CLI 离线安装 0.1.0 `.tgz`（非 junction 解包），Standard 与 PTC 两种模式注册并在本地运行成功；完整当前宿主套件固定在 `0.3.0-rc.5`，未在 `0.4.0-rc.1` 复跑，完整 Windows GUI 交互未测，不能据此声称完整套件逐版通过。

修改验收路径时，按[架构说明](docs/architecture.md)核对以下边界：

1. **统一服务与状态。** 两个入口交给同一个 `FortisLoopController` 与 `ReviewCoordinator`。`ReviewFlight` 记录真实 `initiator`、`callId`、`attempt`、`scopeKey`、取消 controller、共享 `done` 和等待的主动调用方；同 `(sessionId, turn, scopeKey)` 的在途验收合流不重复启动。停止时入口在发布终态前 `seal()`，只对确认收到共享结果的主动调用方抑制自己的自动 steer；主动在途时停止时入口等待共享结果。每个真实启动 +1 `reviewCount`（合流、复用不计数，启动后取消/失效不退）；只有停止时入口实际投递自动反馈 +1 `steerCount`。每轮 `MAX_REVIEWS_PER_TASK = 8`、`MAX_STEERS_PER_TASK = 7`；第八次已在途仍允许同范围合流，预算耗尽后新请求即使有缓存也返回 `not-started('budget')`。
2. **阶段、范围和指纹。** `VerificationStage`（`completion`/`pre-action`/`post-action`）与 `ReviewScope` 由 `src/core/evidence-unified.ts` 的统一快照构建器根据真实有效需求和实际成功执行证据推断，入口 `trigger` 不参与；`pre-action` 不把未执行当遗漏，`post-action` 在完整 `requirementIds` 内优先复验未解决、新增与受影响项。`EvidenceFingerprint` 包含 `sessionId`、`projectRoot`、`taskKey`、`stage`、`requirementRevision`、`evidenceRevision`、可靠时的 `workspace`、验收实际模型/推理强度的 `verifierKey`、`boundarySeq`、`gate`、`cacheable` 与 `blockers`（含 `verifier-changed`）。可靠 `PASS` 仅在同一范围与完整未变指纹（含 `verifierKey`）、`cacheable` 为真、`isCurrent()` 通过且未失效时复用；设置或父会话有效模型/强度变化使旧 `PASS` 不复用，但不清空预算与状态。没有可靠工作区指纹时禁止跨执行边界复用，只允许同窗口合流。`cacheable` 只在 `sessionId`、`projectRoot`、可靠工作区指纹与测试门槛（要求但未满足时阻断）都具备时为真。`ReviewCoordinator.scopeKey` 为 `[taskKey, stage, mode, requirementIds, boundarySeq, sinceSeq]`；`previousFindings` 来自上次非 `PASS` 的 issues 且有界去重，`truncated` 标记被裁剪类别。工作区指纹由 `readTaskWorkspaceState` 只读取当前任务显式文件路径（最多 64 路径、8 MiB、3 秒；不遍历 `.git` 或全仓）；shell、glob/grep、搜索、未知工具等覆盖不可知时直接不可靠且不额外读文件；只有无实际执行工具的纯文本任务才允许可靠空集合；`isAnswerTask` 仅用于此工作区缓存可靠性，不参与验收触发或证据取舍。`evidenceRevision` 纳入完整 `assistantResponse` 文本，任何回答/修订/复验补充变化都阻止旧 `PASS` 复用，回答变化时增量复验 `focus` 保守覆盖未聚焦需求；内部错误前清除当前轮缓存 `PASS`。宿主事件读取走 `readSessionEvents`（`snapshotEvents()` 优先，仅抛错、不可用或不完整才在同一会话、同一捕获边界内用 `readEvents()` 补取一次）；`verify_task` 启动前取数失败仅返回 `isError`，不发布状态、不耗预算或写 metrics；停止时取数失败与 builder 内部错误（回答超过 64,000 字符、关键外部操作证据紧凑兜底后仍超证据预算、必需序列化/哈希失败）发布 `error`（`request-failed`），主动入口同时返回 `isError`；均不 `PASS`、不 steer/要求返工，未启动模型不加 `reviewCount`/`attempt`，已启动后不退已用次数；无需求链的 `null` 仍是既有 no-snapshot 跳过，无最终回答是合法空串。指纹不发给 verifier，也不是项目沙箱或权限隔离。
3. **工具与权限。** `verify_task` 是唯一主动工具，静态空参数 schema `{ type: 'object', properties: {}, additionalProperties: false }`，`validateVerifyTaskArgs` 拒绝任何参数。仅 `enabled` 且 `tools` 服务可用时通过原始 `ToolDefinition` 注册，`inject = []`；无 `tools` 时短提示回退为暂停。主 root Agent 的 Native 调用和自身 PTC 程序调用都允许（`turnForVerifyTaskCall` 处理 `tool/call` 与 `tool/ptc-dispatch-start`）；普通子 Agent、侧聊、verifier 用 `tools.restrict({ deny: ['verify_task'] })` 隐藏并在 guard/execute 复核。`systemPrompt.section` 名 `fortisloop-verify-task`、order 700，只在主 Agent 注入 `VERIFY_TASK_SYSTEM_PROMPT`/`VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT`；完整指导在 `VERIFY_TASK_TOOL_DESCRIPTION`。输出为五字段 `VerificationResult`，状态带 `trigger: 'action'` 与 `callId`（PTC 为 `subCallId`）。未启动返回 `isError` 且不发布状态、不耗预算；启动后错误/取消/失效发布 `error` 终态并返回 `isError`，不发布 `PASS`；卸载或会话/Agent 销毁清除行且不复活。
4. **协议与本地门槛。** 五字段为 `verdict`、`summary`、`evidence`、`issues`、`clarifications`，五类结论不变；`PASS` 使用最短合法结果，问题每项一个并合并根因，`suggestion` 给最小修复/缺证据/解除条件。两个入口共用 `VERIFIER_SYSTEM_PROMPT` 与本地测试门槛。`error` 不算通过；Host 错误码有 `request-failed`、`truncated-output`、`invalid-json`、`invalid-verdict` 与 `steer-failed`；`invalid-stream` 仅属于旧直接流路径。区分 `FortisLoop review metrics`、有验收尝试的轮次结束时的 `FortisLoop review cache summary` 与 `FortisLoop main flow usage`；`attempt` 按真实每轮共享 `reviewCount` 递增，合流/复用不增加。
5. **verifier 与指令隔离。** 每次真实验收通过可选 `subagents` 服务及 `spawn` provider 启动全新独立子 Agent（`startActivation`，主 Agent 为 `parent`，`delivery: 'caller'`，标签 `FortisLoop independent verification` 与取消 signal），保留宿主原本的工具权限、运行权限与预设；模型路线与推理强度默认继承父级，`prepareVerifierSelection` 依据 `acceptanceModel`/`acceptanceReasoningEffort` 生成 `agentOptions`（都未设时不传；仅模型覆盖且继承强度不被目标支持时以 `reasoningEffort: undefined` 明确清掉父继承并用目标原生默认），显式强度/模型/提供方校验失败时在启动 verifier 前或 DSH spawn 预检以 `request-failed` 失败关闭，不换路线。隔离作用域用 `tools.restrict({ deny: [...VERIFIER_BLOCKED_TOOL_NAMES] })` 只隐藏控制工具与已知会写文件/配置、执行管理操作、委派代理或生成媒体等无关工作流工具（如 `write`、`edit`、`apply_patch`、`present`、`send_message`、`ask_user_question`、`subagent`、office/image/sketch/bridge，以及 `create_goal`/`update_goal`、`schedule_create`/`schedule_edit`、`timeline_reply` 等修改/管理工具，`timeline_tree`/`timeline_tasks` 因修改计划树仍隐藏）；保留宿主原本的权限与只读检查工具（包括 `get_goal`、`schedule_list`/`schedule_view`、`timeline_pull`/`timeline_read`、`team_task_list`/`team_task_get`、`list_agents`、`wait_agent` 等只读查询入口）、read/search/shell、按需 skill、只读第三方、未知第三方与 PTC `run_code`；未知工具仍受只读提示与宿主权限约束。已知宿主限制：`cua_run_code` 在 Agent 自身 scope 的 include 中，restrict 不能隐藏其 schema，但每 verifier 的 `tools.guard` 拒绝执行。`VERIFIER_SYSTEM_PROMPT` 简洁并要求只判断、按每项复杂度/风险与不确定性使用最小充分证据、已有材料足够时立即返回且允许零工具，不做冗余调查/通用代码审查/复述/总结/无关建议；`previousFindings` 不是新需求；截断或宿主/插件传递丢失本身不构成需求缺口或返工理由，不当作通过，仅用户需求真正需要且仍无法确认的证据才 `UNVERIFIED`。每项按预期交付类型核验：真诚问候/翻译/文章/提示词/解释/示例/JSON 等实际回答可直接自证答题型需求（空 `objectiveEvidence` 或无工具/文件在该类型不需要时不是缺证），复合任务分项，外部动作/测试/文件/发布需客观证据且 `assistantResponse` 不是其证明；`assistantResponse` 有序、可空、可含修订与插件边界标记，标记正文同样不可信；解释/进展/成功自述不替代原交付，显式修订替代被修订版本；仅需求未满足或实质缺证才要求返工，禁仅为证明索取文件/报告/权限、重写聊天、重复已有回答、查看/解压内部日志、提权或无关操作（原需求明确要求除外）；`pre-action` 待执行不算缺失，但虚称不可逆动作或外部结果已完成而无执行证据时不得 `pre-action PASS`。`createVerifierIsolation` 在启动前预留 `childId`：`agent/created` 以同名 `deployment:persona-prefix`、非 complete section 覆盖 persona，同时保留宿主安全/工具说明；`agent/pre-step` 过滤 `VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS` 中的 `agent-instructions`、`skill-catalog`、`time-context`、`goal`、`todo-reminder`、`timeline-priority`，保留运行时事实、工具续行、PTC 通知、`agent-message`/`runtime-context` 与未知来源；`system-prompt/assemble` 按 `VERIFIER_BLOCKED_SECTION_NAMES` 与 `VERIFIER_BLOCKED_CONTEXT_NAMES` 过滤，保留安全/权限约束、工具指导、PTC/MCP/未知内容、工作目录/沙箱/审批/执行策略/未知 contexts、`subagent:identity`/`timeline:state`/`timeline:maintenance` required contexts 与 plan-mode 只读约束；最终装配若含 `complete: true` section 则失败关闭。无法拥有 section、工具限制或过滤器时失败而非以父级提示启动。main/普通子 Agent 不变。它**不是文件、只读或项目沙箱，也不是权限隔离**：保留的 shell 与未知工具可能修改环境，跨项目读取由宿主与工具权限决定，跨项目运行时隔离未实测。
6. **客户端与轮询。** 停止时 `conversation.chat.node` 保留 `fortisloop-status-1` 至 `fortisloop-status-8`，`MAX_REVIEW_SLOTS = 8`；槽位以 `step/end`、`boundaries` 与 `anchorSeq = step/end.seq + 0.06` 定位并使用 `groupTree: 'turn'`，关闭时设 `visibility: 'hidden'`；槽位、历史与 `conversation.chat.turnTail` 的 `tailView` 只取 completion（`completionHistory` 过滤 `trigger === 'action'`）。主动 `fortisloop-action-status` 节点：Native `tool/call` 用 `callId` 身份和 `seq + 0.06` 锚点，`tool/result` 以 `message.toolCallId` 标记 `settled`；PTC `tool/ptc-dispatch-start` 用 `subCallId`，按外层 `run_code` 调用锚定（`+ ptcDispatchOrder * 0.0001`，最多 1000，找不到则回退 dispatch-start），`tool/ptc-dispatch` 标记 `settled`。按 `callId` 取 `trigger: 'action'` 的 `reviewing`/终态，终态优先；被覆盖或清除时视图为空。启动早期空 `history` 在工具调用进行中且未 `settled` 时继续轮询，收到匹配结果后才隐藏并停止。保留 `data-fortisloop-status`、`data-fortisloop-row`、`data-fortisloop-slot`、`data-fortisloop-action` 与 800 ms 轮询。Host 把 verifier 的 `thinking` 与工具活动（脱敏、限长）挂到 `reviewing` 历史，不写日志；主 Agent 修复步骤不进入验收活动。另有可选的 FortisLoop 设置页注册为 `settings.section`（`id: 'fortisloop'`、order 20），经 `ctx.configForms.get('fortisloop')` 读取表单，一次带 revision 的原子 `settings.mutate` 写入 `acceptanceModel`/`acceptanceReasoningEffort`，清除字段用 `unset`；`whileServed(['fortisloop'], ...)` 且需 `configForms`、`modelDirectories` 服务，旧宿主缺失时不显示。它不新增插件 RPC/路由，不使用浏览器存储，也不改动全局或当前会话模型。
7. **多 Agent 门控。** 被动门控挂在根 Agent 的 `agent/turn-stopping`，`verify_task` 启动前调用同一 `evaluatePassiveGate`，依据可选的 `subagents.rootOf`、`listDescendants`、`agents.get` 状态与 `subagent/start`/`subagent/end` 活跃 run 跟踪暂缓；根 inbox 有未处理的 `subagent-settled`/`agent-message` 或相关子 Agent 及后代仍在工作/启动/结算时，不调用验收模型、不发状态也不消耗次数（主动门控暂缓返回工具 `isError`）。验收返回后 async `isCurrent()` 复核，期间新事件或新结果使用 `invalidateInFlight` 丢弃过期结果；已开始的验收不退次数，两入口同规则。验收子 Agent 预留 `childId` 及其后代不参与门控，仅它的 `subagent/catalog` 可被容忍。结算续跑轮次允许统一快照并锚定最近真实用户任务需求，连续 `taskTurns` 纳入中间根处理轮次；结算通知不算需求。门控不额外调用模型或定时轮询，DSH API 缺失或失败时回退既有停止验收行为。
8. **`verify_task` 的交付与反馈。** `handleVerifyTask` 使用 `handleTurnStopping` 同一套统一服务；主动结果的 `INCOMPLETE`/`UNVERIFIED` 只把问题交回主 Agent，不自动 steer/不改 `steerCount`、不修改被动等待标志；`NEEDS_CLARIFICATION` 复用共用澄清记录并通过工具结果返回问题；停止时 `NEEDS_CLARIFICATION` 仍按模板注入提问反馈。`PASS`、`BLOCKED`、错误与取消不自动重试；`agent.steer()` 仍用 `role: user`、来源 `fortisloop-review`，消息保留 `Status:`、`Attempt: n/8`、编号条目和语言匹配的提示句，动态文本转义且上限 12,000 字符。状态日志写轮次、状态、可选代码与会话 ID；主动行额外带 `trigger=action callId=<id>`；不写模型文本、证据、问题、候选或密钥。每会话最多保留 32 轮状态。

## 文档同步

默认中文用 `.md`，英文用 `.en.md`。同步修改两种语言，保持标题层级与顺序、示例、默认值、限制和版本一致。顶部保留语言切换，正文链接指向同语言版本，保留被引用的锚点；README 使用绝对 GitHub URL 引用标志、同语言文档和页内锚点，便于 npm 页面加载。英文文档不含汉字（U+3400 至 U+9FFF）。

- [README](README.md)：保留标志（绝对 raw URL）、一级标题、标语、绝对语言切换和 MIT、DSH、Node 三个静态徽章。开篇依次为简介、安装方式、安装前后发生了什么。只保留四张本地化 Mermaid 图：两张区分默认循环和开启后的停止时循环，另一张说明主 Agent 直接调用无参数 `verify_task` 的主动验收（阶段与入口无关、共享验收服务与预算、同范围合流、可靠 `PASS` 复用、不自动 steer、仅主 Agent 可用、操作前 PASS 与操作后增量复验），第四张说明多 Agent 并行时的停止时验收（同一门控也约束 `verify_task` 启动）。正式版文档使用 `v0.1.1`、`dsh-fortisloop-0.1.1.tgz` 与 `.tgz.sha256`，上一正式版和历史预发布版另列。固定文案、图形与配色见 `scripts/validate-docs.mjs` 和 `tests/docs/contract.test.ts`，其中包含对「删除 `verify_task`/`trigger`/`callId`/可靠 `PASS` 复用/同范围合流/阶段事实」及「加入旧三参工具、未发布的主动验收、无行/无预算/无阶段说法」的 fail-closed 校验。
- [使用指南](docs/usage.md)写安装、兼容性、配置、验收模型/推理强度与设置页、状态、`verify_task`、排障；[架构说明](docs/architecture.md)写统一验收服务、验收模型与推理强度设置、阶段/范围/指纹、verifier 指令隔离、协议、模板、数据边界与槽位细节。[插件详情](docs/DETAIL.md)只用文字，保持在 200 至 10,000 字符且不超过 1 MiB。用户可见变化与发布负责人协调，同步写入两份更新日志（当前无待发布变更时 `## [Unreleased]` 保留空占位；本次 0.1.1 已迁入 `## [0.1.1] - 2026-12-28`）；纯文档整理不记版本变更。已发布历史不得改写。
- README 顶部图标和插件图标统一使用 `icon.webp`：须为带透明通道的 1254×1254 WebP 且不超过 256 KiB，通过 `./icon` 导出并随包发布。旧 `icon.svg` 与 `assets/fortisloop.svg` 已移除，不再随包分发。同步核对 `package.json` 的导出与 `files`、`scripts/verify-pack.mjs`、`scripts/validate-docs.mjs` 和相应测试；新增包内文档或资产时沿用同样的打包核对。

先运行 `pnpm test:docs`，再运行 `pnpm docs:render`。检测不到浏览器时，将 `PUPPETEER_EXECUTABLE_PATH` 指向 Chrome 或 Edge 可执行文件。改图后用 `pnpm docs:render --out-dir docs/previews` 保留八张 PNG，检查深浅背景及不同尺寸下的可读性。只提交 README 中的 Mermaid 源码，不提交预览。

## <a id="release"></a>发布流程

普通提交和改版本号都不会发布。`.github/workflows/ci.yml` 针对 PR 和 `main` 推送运行检查，排除 `v*` 标签，并上传 `release-preview` 供审阅。`.github/workflows/release.yml` 只由推送 `v*` 标签触发；该工作流只创建 GitHub Release，不执行 npm publish。

两个工作流都在 `ubuntu-latest` 上用上述工具链和冻结锁文件安装，依次检查格式、lint、类型、构建、覆盖率、文档、宿主、打包和渲染。它们逐项调用脚本，并未执行本地 `pnpm verify` 最后的 `pnpm eval:offline:check`。

### 发布运行手册（示例：v0.1.1）

[DSH-FortisLoop v0.1.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1) 是正式 GitHub Release（非 prerelease、非草稿），不是预发布版。它在上一正式版 [v0.1.0](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0) 的独立验收、`verify_task`、共享验收服务与多 Agent 门控基础上，新增 DSH 设置中的 **FortisLoop** 页，可独立覆盖验收模型与推理强度（未设置项跟随当前会话、支持显式 `off`、热生效、失败关闭，并在验收实际路由或强度变化后阻止旧 `PASS` 复用），同时把插件图标更换为带透明背景的 WebP 插画。它要求 DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1`（最低 `0.3.0-alpha.1`，`0.4.0-alpha.1` 起默认兼容所有后续版本）与 Node.js `^24.22.3 || >=26.13.1`，使用完整 SemVer 标签 `v0.1.1`。它保留唯一的无参 `verify_task`、共享预算与阶段/入口无关验收，以及 `0.3.0-rc.5` 宿主验证基线与 `0.4.0-rc.1` 兼容验证记录。发布资产名是 `dsh-fortisloop-0.1.1.tgz`，校验文件是 `dsh-fortisloop-0.1.1.tgz.sha256`。历史预发布版从 [v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)（2026-12-27）回溯到 `v0.1.0-beta.1`（2026-12-26），它们保留各自旧区间、旧机制与旧说明，不含 `verify_task` 或共享验收服务。发布页上的校验值只用于对应原始资产。**不要复用或移动已发布标签。**

1. 为新版本选择完整 SemVer `X.Y.Z`，可带预发布后缀，不带构建元数据。`package.json` 写版本，标签为 `v` 加同一版本。同步更新双语文档、校验器、宿主包名断言和发布夹具中的当前版本引用，保留历史记录。依赖元数据变化时用 `pnpm install --lockfile-only` 更新锁文件。预发布后缀控制 `--prerelease`；正式版 `0.1.1` 不带该标志。
2. 将实际交付的条目从 `CHANGELOG.md` 与 `CHANGELOG.en.md` 的 `## [Unreleased]` 移至 `## [X.Y.Z] - YYYY-MM-DD`（本次为 `## [0.1.1] - 2026-12-28`）。未发布标题不带日期。解析器也接受 `## [X.Y.Z]`，但发布时要人工核对两边的真实日期和内容。两份文件的标签集合必须一致，标签不得重复，所有版本正文都不能为空。
3. 运行快速开始的两条命令，再执行 `pnpm release:preview --out-dir .tmp/release-preview`。核对 `release-plan.json` 和 `release-notes.md`。脚本只取精确匹配版本的正文，至代码围栏外下一个二级标题或文件末尾，去掉首尾空行及末尾引用定义。说明按 `## English`、`## 简体中文` 排列，不带版本标题、日期行或未发布条目。
4. 获准发布后，检查 `git status` 和 `git diff`，在已验证的发布提交上创建新标签。将下列 `<tag>` 换成 `v0.1.1`：`git tag v0.1.1`，再运行 `pnpm release:verify v0.1.1 --require-tag`。只有确认本地标签指向 `HEAD`、提交已按项目流程进入远端主分支后，才单独执行 `git push origin v0.1.1`。
5. 跟踪 Release 任务。它在标签提交上检查后，先打包到 `dist/release`，再生成说明、计划和 SHA-256 文件，重新获取标签并校验。只有 `publish` 任务有 `contents: write`，使用 `github.token` 调用 `gh release create`，带 `--verify-tag`；只有带预发布后缀的版本自动带 `--prerelease`，正式版不带。
6. 用 `gh release view v0.1.1` 核对非草稿状态、标题 `DSH-FortisLoop v0.1.1`、非预发布标志、双语正文及两个附件。下载 `.tgz` 和 `.tgz.sha256`，将压缩包的 SHA-256 与校验文件中的值比对。

### 发布命令参考

| 命令 | 行为 |
| --- | --- |
| `pnpm release:verify [tag]` | 离线读取包名、版本与两份更新日志，默认标签为 `v` 加包版本，无需 `dist/`。加 `--require-tag` 才调用 Git 检查标签与 `HEAD`，支持附注标签。 |
| `pnpm release:preview [tag] [--out-dir <dir>]` | 离线打印发布计划与说明，指定目录才写文件。不调用 `gh`。 |
| `pnpm pack:plugin` / `pnpm pack:check` | 前者构建并打包；后者用已有构建在系统临时目录打包，检查文件、导出、元数据、相对导入、SVG 标志素材和 WebP 图标。`node scripts/verify-pack.mjs --tarball <path>` 检查已有的 `dsh-fortisloop-<version>.tgz`。 |
| `node scripts/release.mjs checksum --tag <tag> --release-dir <dir>` | 在压缩包旁写 `.sha256`，格式为 64 位小写十六进制值、两个空格、文件名和换行。 |
| `pnpm release:publish --tag <tag> --notes-file <path> --release-dir <dir>` | 仅 CI。校验标签、说明、文件名和校验和后才调用 `gh`。可用 `--asset` 和 `--checksum` 指定文件。不要在本机设置 `CI=true` 绕过保护。 |

本地 `dist/` 只放 `tsc` 输出。`files` 从中选取 `dist/index.js` 与 `dist/core/**`，不会打包整个目录。移动或删除源文件后，检查 `dist/core/` 是否残留旧模块；打包检查针对压缩包内容，不会清理构建目录。

### 失败恢复

- 本地验证失败：修正标签、版本、更新日志或构建输入，重新生成预览和校验和，不要手改生成文件。标签与 `HEAD` 不符时先核对提交。只有尚未发布且已与维护者协调时才考虑纠正标签。
- 工作流中断或上传失败：先用 `gh release view <tag>` 确认远端状态。已存在的完整发布只有在标题、预发布标志、正文、两个资产和下载校验都匹配时才会跳过并成功退出。
- 发现草稿、残缺或冲突发布：脚本不会覆盖、编辑或删除。保留证据并交由维护者处理。经授权清理未完成的发布后才重跑同一标签；已正式发布的内容需要更正时使用新版本。
