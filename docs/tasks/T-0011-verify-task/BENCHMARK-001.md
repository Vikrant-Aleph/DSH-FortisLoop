# BENCHMARK-001 · 0.1.0 性能、隔离与本机 Desktop 宿主实测

> 最终实测。基线为未提交工作区的 `0.1.0-beta.6`，候选为定稿源树构建的 `0.1.0`。冻结基线是工作区当时的未提交内容，不是 `HEAD`（`d306b384826c8fb355a6c569f27b454b08e97dd1`）。主测量（3 次重复）绑定源快照 `82370b9f…`；其后仅局部测试识别修正后的最终源码 `d0f3c7d5…` 已做一次候选复现核对，结果与主测量一致（见 8.4）。
>
> 本机真实宿主：Windows 安装的 `@deepseek-ai/dsh-desktop-host` **0.4.0-rc.1** Node-mode 进程；模型是仅回环的确定性 OpenAI-compatible stub。没有向付费/远程模型发请求，没有联网查版本，没有提交、打标签或推送。桌面窗口/GUI 渲染不在本机 Node-mode 测试范围。

## 1. 最终结果摘要

- **同任务、同脚本化模型、同临时项目夹具对比**。候选冻结源树 SHA-256 `82370b9faf19d122effaa8b135a40b8406e4c3990f72d4b54df5dccc459e87cb`（`src/` 16 文件；构建 `dist` 树 SHA-256 `5490093b68ed0d420bd482eea65d51ebc02c776dbf8ea1fdbd682d0542d0b5e4`）。基线源树 SHA-256 `ccc3e7c2a95937f06b5a181ce8ff0cf57187fa7cbe0bf46755d1dc893ecb0a4c`、`dist` 树 `6785e7aa27a2f4986d4fb433cf60037235904281e9f7e0fd6a3e0cfac71d7363`。
- 基线 3 次重复共 17 个场景运行、**51** 个模型请求（30 主 + 21 verifier，0 辅助）；候选 **57** 个（33 主 + 24 verifier，0 辅助；多出的 6 个来自 PTC 主动流程在候选上真实运行）。所有场景组按预期落定。
- Standard 被动验收一次的总模型请求字节从 **114,018 降到 76,605（-32.81%）**；其中 verifier 从 **61,406 降到 25,974（-57.70%）**。PTC 被动从 **161,556 降到 115,071（-28.77%）**；verifier 从 **85,000 降到 40,433（-52.43%）**。
- Standard/PTC 的 `verify_task` 主动流程均真实工作（主 Agent 用 `{}` 直接调用，或 PTC 程序内 `await tools.verify_task({})`）；主动 PASS、执行本地安全哨兵、随后被动 PASS，每场景 3 主 / 2 verifier，状态 `reviewing:action → passed:action → reviewing → passed`。
- 候选 verifier 隔离后不再收到项目 AGENTS.md、skills 目录、time-context 或父 Agent 原始 user 消息；`VERIFIER_SYSTEM_PROMPT` 只在 system 的 `deployment:persona-prefix` 出现一次，user 仅保留不可信 fence 数据。普通委托子 Agent 仍完整继承原上下文，未被隔离误伤。
- 确定性背压有效：要求测试但无测试记录时，stub 的结构合法 PASS 被改为 `UNVERIFIED` 并真实 steer；真实 `write` 与 `pwsh node --test` 成功后才 `PASS`。结构非法 PASS 被拒为 `invalid-verdict`。这不是实际模型判断质量/误判测量。
- 按定稿实现重新生成 `eval/offline` 的三份快照；当前核心累计固定提示从 9,772 字符降到 5,332，累计输入字符 335,684 → 204,950，历史旧快照已过时。详见第 7 节。
- 最终源码定位 `d0f3c7d599f74d489419c85d506b6b86cdf506734df4f2a02ebd427a0be42e36`（在原 3 次主测量源 `82370b9f…` 后只合入局部测试识别修正）做了单次 9 场景组复现：计数、状态、19 个 Standard verifier 工具、18 个 PTC verifier SDK 绑定、system/tools 哈希、artifacts 去重均一致；裸请求字节仅随临时 workspace 绝对路径标签 `candidate-repro` 的 6 字符路径长度变化。`eval:offline:check` 通过，除生成时间/耗时外结果与快照一致，无需再次重写 eval。

## 2. 身份、环境与限制

| 项 | 实测值 |
|---|---|
| 基线 / 候选 | `dsh-fortisloop` `0.1.0-beta.6` / `0.1.0` |
| DSH / Desktop | `@deepseek-ai/dsh` **0.4.0-rc.1**、`@deepseek-ai/dsh-desktop` **0.4.0-rc.1**（运行中 `Runtime.getVersion` 与打包 manifest 核对） |
| OS / 硬件 | Windows 11 `10.0.26300` x64；Intel i5-14600K，20 逻辑核；31.6 GiB，空闲约 12.6–19.3 GiB；本机时区 `Asia/Singapore` |
| 宿主运行时 | 安装的 `resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js`，Electron 作 Node（打包 Node `24.22.3` / Electron `44.11.5`）；基准脚本自身 Node `v24.18.0` |
| 安装（仅隔离） | 系统临时 `DSH_HOME/profiles/desktop`；真实 base + web-app + 临时编译插件包 + desktop-host；profile 内 `node_modules/dsh-fortisloop` junction。没有网络安装。 |
| profile patch | 本地 provider `bench-local`（`openai-completions`，回环 `http://127.0.0.1:<临时端口>/v1`）、主/辅助默认模型均指向它、禁用标题 LLM、测试用 `fortisloop.enabled=true/false` |
| 会话权限 | 仅隔离临时 workspace 的测试会话设为 `danger-full-access`，以便真实 `write`/`pwsh` 进入工具管道；未改用户设置 |

基线冻结副本位于系统临时目录 `%TEMP%\dsh-fortisloop-baseline-20261228-025009`：`src/` 13 个文件、`package.json`、两个 tsconfig、`cordis.patch.yml`；捕获期无漂移。该快照未含 UI 等非运行时静态资产，基线编译包中的 `client/ locale/ docs/ icon.svg LICENSE` 由相邻工作区同名文件补齐（不影响宿主模型请求/裁决被测部分）；候选用自己的完整冻结树。基线无 `verify_task`；候选包同时检出 `verify_task`，旧 `fortisloop_action_review` 不再注册。

### 2.1 真实宿主 API 与升级指南核对

通过 `dsh-doc` / `dsh-upgrade-plugin` 核对安装版本，不凭记忆或联网。Desktop 宿主私有的 `desktop-auth` IPC 认证后返回真实 Web URL；Remote 调用走 `/api/<namespace>/<method>`。本次实际使用 `session/create`、`session/selectModel`、`permissionPresets/set`、`session/prompt`、`session/events`、`session/state`、`session/cancel`、`session/events` 的 subagent 地址、`pluginManager/listPlugins`，以及 `GET /api/fortisloop.status`。0.4.0-rc.1 相关指南核对结果：

- `v0.4.0-alpha.1/subagent-parent-options`：旧 `parentAgentOptionsForDelegation` 不再导出；实现通过 `ctx.subagents.startActivation({provider:'spawn',parent,…})` 启动，真实 child 记录 `mode=continuable`。
- `v0.4.0-alpha.2/agent-loop-create`：插件不调用 `ctx.agentLoop.create`，会话由 `session/create` 创建。
- `v0.4.0-alpha.2/ptc-remove-execution-mode`：PTC 为严格 `scoped-repl`，顶层声明、无顶层 `return`。实际请求沿用 `const result = await tools.verify_task({}); inspect(result);` 并成功完成主动/被动流程。
- `v0.4.0-alpha.2/agent-carrier`、`v0.3.0-rc.4/subagent-results`、`v0.3.0-rc.4/tool-registry-selector`、`v0.4.0-alpha.3/llm-type-map-declarations`：插件未导入已移除接口，未给 `startActivation` 传 `outputSchema`，未依赖旧 selector；子 Agent 以 `stopReason=completed` 的最终 assistant 文本返回，五字段 JSON 解析成功。`/types` 迁移是类型面变化，不影响运行时。
- `@deepseek-ai/dsh-system-prompt` 0.4.0-rc.1 README：`complete:true` section 独占并取代此前所有 system sections，离开时恢复普通 sections。默认 Standard/PTC 组合没有 complete section；本次真实请求未触发“同名普通 section 对 complete 的 shadow”分支，该专项仅由隔离实现及定向测试覆盖，本文不把它列为实机已验证。

## 3. 方法与口径

### 3.1 同任务对与真实宿主流程

每个场景在基线/候选使用相同用户任务、同一脚本化模型、相同临时项目（`AGENTS.md` 标记 `BENCH_AGENTS_MARKER_739`、`src/module.js` 与 `node:test` 用例）。每次新建 Session，标题 LLM 关闭，无跨场景缓存。`stub` 延迟主请求 35 ms、verifier 70 ms；这些延迟是脚本化设置，不是付费模型延迟。

| 场景 | 预期/覆盖 |
|---|---|
| `standard-passive-pass` | 解释任务；主回答后 1 主 / 1 verifier，`passed` |
| `standard-active` | 主动工具（基线旧 action / 候选 `verify_task`）PASS → 本地 `pwsh` 安全哨兵 → 回答 → 停止时被动验收；3 主 / 2 verifier |
| `ptc-passive-pass` | PTC 解释任务；主只直接有 `run_code`，程序 SDK 可见工具 |
| `ptc-active` | 基线尝试旧工具嵌套失败、仅随后被动验收；候选 `tools.verify_task({})` 成功 → 安全哨兵 → 回答 → 被动验收 |
| `standard-recovery` | `write` 改文件 → 回答缺测试证据 → verifier 首轮 PASS 被压为 UNVERIFIED → steer → `pwsh node --test` → 回答 → 第二次 PASS；4 主 / 2 verifier |
| `standard-invalid-pass` | verifier 返回带 issue 的非法 PASS → `error/invalid-verdict` |
| `standard-concurrent` | 两个独立 Session 同时执行解释任务（stub 收齐两个主请求后统一放行） |
| `standard-disabled` / `standard-reenabled` | 运行时临时 profile patch 写 `enabled:false`，固定等 1.8 s 后新会话；再写回 true 并等 1.8 s 后新会话。测启禁生效，不测精确 HMR 延迟 |

前四个场景各 3 次；恢复、非法 PASS、并发、禁用、重启用各 1 次。共 17 次运行/版本。

### 3.2 请求、计时、缓存与误判口径

- `requestBytes` 是 HTTP server 收到的完整 JSON body 字节；`systemBytes`、`userBytes`、`toolsDefinitionBytes` 是角色文本或工具定义 JSON 的 UTF-8 字节；`envelopeAndOverheadBytes = requestBytes - Σ消息内容字节 - 工具 JSON 字节`，包含 JSON 语法/role/content/参数等外框。表中四项相加等于总请求。
- 注入统计按实际 wire 消息文本匹配，报字符/UTF-8 字节，包含 `<system-reminder>` 包装与整条消息正文。工具定义数量以实际请求 `tools` 数组为准；PTC 的工具在 system 的 `tools:sdk` section（order 5000）里，不是直接工具 schema。
- `firstVerificationStartDelayMs`：紧邻 verifier 的上一主模型响应结束到 verifier 请求到达；`firstVerificationVerdictMs`：该主响应结束到 verifier 响应结束；`feedbackToNextMainMs`：实际 steer 后 verifier 结束到下一主请求；`verdictToNextMainMs`：主动结果返回后主 Agent 继续下一次请求；`firstPassToSecondVerdictMs`：首主响应结束到第二轮 verifier 结束（含中间真实工具执行）；`elapsedMs`：含创建/选模型/设权限/提示到场景落定的总墙钟。它们不是线上模型服务等级。
- **合成 usage 不是实际 token 或计费**：stub 固定返回主 `prompt_tokens=2000/completion_tokens=40`、verifier `5000/80`。真实供应商缓存命中与费用未测。
- 缓存只核对前缀稳定性：verifier system 文本哈希、tools JSON 哈希、同任务相邻两次原始 HTTP body 的公共前缀字节；不是供应商缓存命中率。离线评测的合成 40/60=66.7% 也只是公式示例。
- **真实模型误判率不可测**。可测的是协议/门控误判防线：固定脚本的合法 PASS 在缺测试证据时被改判，结构非法 PASS 被拒，取消/错误/非 PASS 不产生工具或状态通过。不能据此声称真实模型准确率。
- **未测**：付费/远程模型质量、真实 token/缓存/价格/延迟；Desktop 渲染 UI 与截图；正式 GitHub 资产安装流程的联网包解析；0.3.0-rc.5 实机重跑（本机只有其 devDependencies 链接，未发现完整 CLI/Desktop 安装）。不包含在 0.3.0-rc.5 真实宿主上重跑的结果。

## 4. 最终请求组装与规模对比

### 4.1 Standard（中位数口径；字节）

| 请求 | 版本 | 总字节 | system 字节 | user 字节 | 工具定义字节 | 其他外框字节 | 直接 tools 数 |
|---|---|---:|---:|---:|---:|---:|---:|
| 被动主请求 | 基线 | 52,612 | 9,070 | 5,086 | 37,863 | 593 | 34 |
| 被动主请求 | 候选 | **50,631** | 7,859 | 5,087 | 37,094 | 591 | 34（含 `verify_task`） |
| 被动 verifier | 基线 | 61,406 | 6,679 | 18,270 | 35,726 | 731 | 33 |
| 被动 verifier | 候选 | **25,974** | 6,513 | **2,068** | **16,894** | 499 | **19** |
| 主动首 verifier | 基线 | 61,653 | 6,679 | 18,503 | 35,726 | 745 | 33 |
| 主动首 verifier | 候选 | **26,036** | 6,513 | 2,130 | 16,894 | 499 | 19 |

实际注入字符/字节（Standard 被动，按整个来源消息计）：

| 来源 | 基线主 | 候选主 | 基线 verifier | 候选 verifier |
|---|---:|---:|---:|---:|
| 项目 AGENTS.md（`agent-instructions`） | 354 / 354 | 354 / 354 | **354 / 354** | **0 / 0** |
| skills 目录（`skill-catalog`） | 3,399 / 3,403 | 3,399 / 3,403 | **3,399 / 3,403** | **0 / 0** |
| time-context | 299 / 299 | 299 / 299 | **299 / 299** | **0 / 0** |
| runtime-context | 953 / 955 | 954 / 956 | **2,134 / 2,138** | **1,629 / 1,633** |
| 旧 verifier 提示与身份消息 | — | — | 旧 `VERIFIER_SYSTEM_PROMPT` 本体 **11,785 字符**；承载它的整条 `agent-message(relay)` 消息 **12,030 字符 / 12,076 字节**，在 user | —（只在 system 的 `deployment:persona-prefix` 出现一次）；system 共 6,495 字符/6,513 字节 |

候选 verifier 的 runtime-context 仅保留 `working-directory:current`、`sandbox:policy`、`approval:policy`、`subagent:identity`、`subagent:delegation`；基线还有 `tool:subagent:depth`、`tool:subagent_fork:depth`、`harness:source`、`app:web-surface`。

### 4.2 PTC（中位数口径；字节）

| 请求 | 版本 | 总字节 | system 字节 | user 字节 | 直接 tools 字节 | SDK 字节 | 外框字节 | 直接 tools 数 / SDK 绑定数 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 被动主请求 | 基线 | 76,556 | 63,746 | 5,081 | 4,722 | system 内 54,483 | 3,007 | 1 / 33 |
| 被动主请求 | 候选 | **74,638** | 61,843 | 5,082 | 4,722 | system 内 53,791 | 2,991 | 1 / 33（含 `verify_task`） |
| 被动 verifier | 基线 | 85,000 | 58,923 | 18,265 | 4,722 | system 内 52,051 | 3,090 | 1 / 32 |
| 被动 verifier | 候选 | **40,433** | **31,963** | **2,063** | 4,722 | **system 内 25,273** | 1,685 | 1 / **18** |
| 主动首 verifier | 基线 | 86,332 | 58,923 | 19,537 | 4,722 | system 内 52,051 | 3,150 | 1 / 32（旧 action 嵌套失败） |
| 主动首 verifier | 候选 | **40,495** | 31,963 | 2,125 | 4,722 | system 内 25,273 | 1,685 | 1 / 18 |

PTC 主 system 中 `tools:ptc-only`（order 800）157 字符、`tools:sdk`（order 5000）基线 54,483、候选 53,791 字符。PTC verifier system 中同样保留两者：基线 SDK 52,051 字符（32 绑定），候选 **25,273 字符（18 绑定）**。候选 PTC verifier 同样注入 AGENTS/skills/time 均为 0，runtime-context 仅 1,624–1,628 字节（工作目录/sandbox/approval/required subagent 身份/委派）。候选 PTC 主动请求在 `run_code` 程序内成功调用 `tools.verify_task({})`，工具执行结果 `isError=false`。

候选 Standard verifier 实际直接 19 工具（顺序以 wire 为准）：`cordis_inspect, cua_run_code, get_goal, glob, grep, job_kill, job_list, job_output, list_agents, list_subagent_models, load_workspace_dependencies, pwsh, read, read_image, schedule_list, schedule_view, skill, wait_agent, web_fetch`。相比基线 33，去掉了写文件/编辑、消息/委派创建、计划/定时修改与媒体工具；恢复了只读查询工具。`verify_task` 不在 verifier 工具中。候选 PTC SDK 18 绑定也不含 `verify_task`。

## 5. 行为、状态与时延

### 5.1 场景结果

| 场景 | 基线主/verifier | 候选主/verifier | 基线状态 | 候选状态 |
|---|---:|---:|---|---|
| Standard 被动 PASS（3 次） | 1 / 1 | 1 / 1 | `passed`；`reviewing→passed` | 同 |
| Standard 主动（3 次） | 3 / 2 | 3 / 2 | `passed`；`reviewing:action→passed:action→reviewing→passed` | 同 |
| PTC 被动 PASS（3 次） | 1 / 1 | 1 / 1 | `passed`；`reviewing→passed` | 同 |
| PTC 主动（3 次） | **2 / 1，仅被动**；旧工具 `CODE_RUN_FAILED` | **3 / 2**，主动+被动 | 只有 `reviewing→passed` | `reviewing:action→passed:action→reviewing→passed` |
| Standard recovery | 4 / 2 | 4 / 2 | `passed`；`reviewing→unverified→reviewing→passed` | 同；artifacts 去重后仅相对 `src/module.js` 一条 24 字符 |
| Standard 非法 PASS | 1 / 1；`error/invalid-verdict` | 同 | `reviewing→error` | 同 |
| Standard 并发 | 2 / 2；两个 Session 均 `passed` | 同 | 两套独立 `reviewing→passed` | 同 |
| 禁用后 | 1 / 0；无 FortisLoop/verifier/状态 | 同 | 无状态（`status=null`） | 同 |
| 重新启用后 | 1 / 1；`passed` | 1 / 1；`passed` | 恢复 | 恢复 |

候选运行中实际 `write` 与 `pwsh node --test tests/sample.test.mjs` 工具结果 `isError=false`。首轮 verifier 输出合法 PASS（`summary=ok`）但缺测试记录，被确定性测试门控改 `UNVERIFIED`；真实 `fortisloop-review` steer 后主 Agent 补测，第二次 PASS 才成立。候选 recovery 两次 verifier payload 都只列一条相对路径 artifact；首次的 scope/workspaceChanges 与第二轮的 previousFindings 为预期新增字段。

### 5.2 时延（ms；可重复场景为中位数与 [min–max]）

| 场景 | 版本 | 首 verifier 启动延迟 | 首判定延迟 | 反馈/主动→下一主请求 | 主动首判→第二轮判定 | 场景总墙钟 |
|---|---|---:|---:|---:|---:|---:|
| Standard 被动 | 基线 | 36 [34–53] | 107 [107–136] | — | — | 650 [583–772] |
| Standard 被动 | 候选 | 33 [32–51] | 108 [108–136] | — | — | 637 [566–695] |
| Standard 主动 | 基线 | 94 [94–98] | 170 [169–183] | 28 [25–28]（主动后继续） | 747 [741–755] | 1271 [1191–1273] |
| Standard 主动 | 候选 | 76 [76–90] | 153 [153–168] | 43 [28–46]（主动后继续） | 739 [720–751] | 1269 [1179–1287] |
| PTC 被动 | 基线 | 35 [30–36] | 108 [107–121] | — | — | 655 [563–664] |
| PTC 被动 | 候选 | 33 [32–36] | 108 [107–108] | — | — | 563 [545–566] |
| PTC 主动 | 基线 | 31 [31–32]（仅随后被动） | 107 [105–109] | — | — | 969 [950–976]（仅被动） |
| PTC 主动 | 候选 | 332 [332–344]（含 `run_code` 到主动验收） | 415 [411–416] | 29 [29–31] | 995 [990–996] | 1495 [1490–1498] |
| Standard recovery | 基线 | 30 | 107 | 27（真实反馈→主请求） | 753 | 1422 |
| Standard recovery | 候选 | 33 | 108 | 31 | 758 | 1339 |
| Standard 非法 PASS | 基线 / 候选 | 35 / 34 | 94 / 92 | — | — | 558 / 544 |
| Standard 并发 | 基线 / 候选 | 47 / 44（首个请求） | 121 / 123 | — | — | 759 / 782 |
| 禁用 / 重启用 | 基线 | — / 130 | — / 216 | — | — | 574 / 676 |
| 禁用 / 重启用 | 候选 | — / 75 | — / 154 | — | — | 557 / 665 |

解释：stub 自身每 verifier 延迟 70 ms，Standard/PTC 被动首判中位约 108 ms，说明本机额外的是约 38 ms（门控、spawn、组装等；具体受调度影响）。候选 Standard 被动启动/判定相较基线基本相同（107→108 ms），不把微小差异写成加速；主动首启动 94→76 ms，但主动结果到主线继续 28→43 ms，整体 1271→1269 ms 基本持平。PTC 主动在基线根本未启动，候选首启动 332 ms 是 `run_code` 程序调度加真实主动验收的成本，不能与基线失败流程作同口径性能回归比较。恢复/非法/并发各 n=1，时长是受 scripted 延迟与工具执行影响的观察值，不是 SLA。

## 6. 隔离、工具边界与缓存证据

### 6.1 真实 Session 结构化 section 与消息来源

Session 的 `system/message.message.source` 记录 `kind=system-prompt` 及 `sections[{name,order,state,contentIndex}]`；wire 只有合并文本，以下名称取自真实子 Session 事件。验证探针为 1 次普通委派（`bench-helper`）+ 1 次被动 verifier，同主机、同源冻结、无脚本化只读工具执行：

- **基线 Standard 主**：21 个 active system 段：`harness:identity(-1000)`、`deployment:persona-prefix(0)`、`behavior:progress-updates(100)`、`fortisloop-action-review(700)`、`context:file-reference(900)`、`tool:pwsh/read/write/edit/apply_patch/glob/grep/jobs/web_fetch/goal/schedule/subagent`、`computer-use:dsh-cua(3000)`、`ui:deliverable-file-references(9000)`、`harness:source(10000)`、`app:web-surface(10100)`。候选主将 action prompt 换为 `fortisloop-verify-task`，其余主上下文保持。
- **基线 Standard verifier**：20 段；只少了 action prompt，仍有 harness 身份、progress、file-reference、全部工具/子代理/CUA、deliverable-file-references、harness source、Web surface。旧 `VERIFIER_SYSTEM_PROMPT` 本体为 **11,785 字符**，被 DSH 放在 user 的 `agent-message(relay)` 消息中；**整条 relay 消息为 12,030 字符 / 12,076 字节**，差额包含发送者前缀、围栏/提示数据与排版，不能把整条消息长度当作 prompt 长度。同时仍收到 `agent-instructions`、`skill-catalog`、`time-context`、含 harness/app 的 `runtime-context`。PTC verifier 在 20 段基础上另有 `tools:ptc-only`(order 800) 与 `tools:sdk`(order 5000)，共 22 段；SDK 52,051 字符。
- **候选 Standard verifier**：**7 段**（wire system 6,495 字符 / 6,513 字节）：`deployment:persona-prefix` 5,332 字符（即 `VERIFIER_SYSTEM_PROMPT`；无重复）、`tool:pwsh` 259、`tool:read` 160、`tool:glob` 71、`tool:grep` 129、`tool:jobs` 382、`tool:web_fetch` 150。没有 `harness:identity`、progress、file-reference、write/edit/patch、goal/schedule/subagent、CUA 系统段、deliverable-file-references、harness:source、app:web-surface。
- **候选 PTC verifier**：**9 段**：上述系统段加 `tools:ptc-only` 157 与 `tools:sdk` 25,273 字符（18 绑定）；wire system 31,929 字符 / 31,963 字节。
- **候选 verifier user 消息**仅 2 条：`agent-message(relay)` 393–442 字符，仅含 `fortisloop-verification-input` fence 数据，无 verifier 指令正文；`runtime-context(snapshot)` 1,623–1,637 字符，sections=[`working-directory:current`,`sandbox:policy`,`approval:policy`,`subagent:delegation`,`subagent:identity`]。无 `agent-instructions`、`skill-catalog`、`time-context`、父 `user` 消息直发，也无 tool depth/harness/app 段。消息实测证明 `time-context` 未回归。
- **普通委托子 Agent 未被隔离**：`bench-helper` 仍有 Standard 的 20 个 system 段（`harness:identity` 在，`deployment:persona-prefix` 56 字符原人格，无 verifier 文本）、全部原始工具 33（只隐藏控制工具）、user 的 `agent-message(relay)`、`agent-instructions(instructions)` 342、`runtime-context(snapshot)` 2,148（含 harness/app 与 tool depth）、`skill-catalog(catalog)` 3,399、`time-context(snapshot)` 299；与基线普通子 Agent 相同。候选差异仅是隐藏的是 `verify_task`，基线隐藏的是旧 action 工具；普通子 Agent 不会收到 verifier 的专属提示或裁剪。

### 6.2 `cua_run_code` guard 与保留的宿主要求上下文

- DSH 0.4.0-rc.1 的 CUA 通过 Agent 自有作用域 `scope.tools.include` 注册，公开 `tools.restrict` 只遮蔽 inherited、不会移除 own 声明，所以候选 verifier 的 schema（Standard 直接 19 工具、PTC SDK 18 绑定）里 **仍能看到 `cua_run_code`**。这不是未安装或陈旧构建。
- 真实子 Session guard 探针：verifier 调用 `cua_run_code` 一次，随后收到 tool result `isError=true`，文本 **`Error: FortisLoop verifier isolation denies tool "cua_run_code"`**；子 Agent 继续第二次请求并正常返回 PASS，根状态 `reviewing→passed`。因此“仍显示 schema”与“执行被拒绝”分开记录；不宣称已从请求彻底隐藏 CUA。
- `subagent:identity` 是 DSH `required:true` 上下文，`SystemPrompt.refreshContext` 会强制恢复；候选将其与 `subagent:delegation` 一起保留（wire runtime-context sections 可见），仅去掉 `tool:subagent:depth`、`tool:subagent_fork:depth`、harness/app 段。未知/安全相关与 PTC 工具指导不被整组替换。
- 默认 Standard/PTC 真实组合没有 `complete:true` section，故本批主机实测未触发 complete shadow 分支；候选隔离 helper 对意外 complete 采用 fail-closed 检查，但这是代码/定向测试范围，不伪称本次真实宿主已验证该分支。

### 6.3 缓存前缀可靠性

- 基线 21 个 verifier 请求分为两组：15 个 Standard 请求共享 system SHA-256 `5289cd26…`、tools `a61d6ba9…`；6 个 PTC 共享 `76ee639b…` / `74b563f2…`。候选 24 个 verifier 分两组：15 个 Standard 共享 `592aed7b…` / `73b1551b…`；9 个 PTC 共享 `698a1ba0…` / `74b563f2…`（PTC 主动新增 3 个 verifier）。同一预设/版本内 system 与 tools 前缀逐字稳定，有利于供应商前缀缓存命中；不同任务的新增 user/证据尾部不同。
- recovery 同任务相邻两次 verifier：基线 system 6,679 字节、tools 35,726 字节相同，原始 body 公共前缀 **19,480** 字节（较短体 61,951 的 31.44%）；候选 system 6,513、tools 16,894 字节相同，原始公共前缀 **7,190** 字节（较短体 27,187 的 26.45%；首轮 27,187、次轮 27,715 字节）。绝对公共前缀下降主要因请求整体缩短，不将百分比直接当缓存命中优劣；实际供应商缓存命中/费用仍未知。

## 7. `eval/offline` 历史快照与刷新

旧快照（工作区原 `eval/offline`，`generatedAt` `2026-12-26T20:10:19.705Z`）是在旧实现的提示/序列化下生成的；当前统一核心的固定提示和用户载荷已改变，旧快照过时。已从**最终定稿同一冻结源**（`src` `82370b9f…`、`dist` `5490093b…`）在系统临时目录编译，并用 `eval/offline-evaluate.mjs` 重新生成：

| 指标（11 个合成任务） | 旧快照（2026-12-26） | 新快照（2026-12-27T20:07:18.824Z） |
|---|---:|---:|
| 旧策略 requests / steers | 26 / 15 | 26 / 15（固定基准，未改） |
| 当前核心 requests / steers | 33 / 23 | 33 / 23 |
| 旧策略 / 当前 fixedPromptCharsPerRequest | 3,851 / 9,772 | 3,851 / **5,332** |
| 旧策略 / 当前 userPayloadCharsTotal | 11,310 / 13,142 | 11,310 / **28,928** |
| 旧策略 / 当前 totalInputCharsWithFixed | 111,436 / 335,684 | 111,436 / **204,950**（较旧当前值 −38.95%） |
| 复验 request 对 / 相同前缀字符 / 复验文本总字符 | 22 / 224,193 / 224,401 | 22 / **135,823 / 138,678**（比例 0.9794） |
| 当前 falsePass / falseReject / extraClarification / missingClarification | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| 真实缓存命中 / 真实模型判断 / 费用 / 延迟 | unknown / unmeasured | unknown / unmeasured（未改变） |

变更文件仅三份快照：[results.json](../../../eval/offline/results.json)、[RESULTS.md](../../../eval/offline/RESULTS.md)、[RESULTS.en.md](../../../eval/offline/RESULTS.en.md)。未改 `eval/offline-evaluate.mjs`、评测语料、ground truth、judge 规则、断言或阈值。中英文结果表与 JSON 均来自同一次最终构建/运行；`elapsedMs` 是单次本机 CPU 观测（新快照旧/当前约 389 ms / 508 ms，包含每请求 5 ms 模拟等待），不应作为性能承诺或与 `BENCHMARK` 的 Desktop 数据混比。当前核心请求/反馈总数仍 33/23，`eval/offline/README*.md` 的叙述无需改数字；新快照中的固定提示已从 9,772 变为 5,332，累计输入下降，但 `userPayloadCharsTotal` 因证据范围/结构化字段增加而上升。离线脚本仍通过 11 样本断言，`pnpm eval:offline:report` 的等价临时目录流程退出 0。

关联检查（本机本次完成）：

- `node scripts/validate-docs.mjs`：**通过**（16 个双语文档、相对链接与锚点、元数据、品牌资产；`results.json` 与评测脚本仍在 `package.json.files`）。
- 最终复跑 `vitest run tests/docs/contract.test.ts tests/docs/render-diagrams.test.ts tests/release/changelog.test.ts`：**3 文件 / 62 项通过**。`validate-docs` 与关联文档/版本说明测试均通过；全套 `pnpm verify` 及独立最终验收不由本基准替代。

## 8. 局限性、隐私与复现

### 8.1 未验证与边界

- 不测真实付费/远程模型的判断质量、误判率、token、缓存计费、价格和网络延迟；stub 的 verdict 是固定剧本，合成 usage 是固定常量。所有“减少”都是**模型输入请求字节/字符**的本地真实采集，不等于账单或生产准确率。
- PTC 主动验证真实运行但首次启动 332 ms 的中位包含 `run_code` 调度，不能与基线失败路径当作同功能延迟对比；Standard 被动首判 108 ms 基本未变。3 次重复只有本机小样本，没有跨机 SLA。
- 默认预设未触发 `complete` 分支；真实 GUI 渲染未测；0.3.0-rc.5 宿主套件与历史计数未在本机重跑（工作区只保留其 devDependencies 链接，无完整 CLI/Desktop 安装）。不将 0.4.0-rc.1 的实机结果外推到所有未来 DSH 版本。
- `cua_run_code` 只是执行期 guard 拒绝；其他保留的只读工具仍受提示词约束而非文件系统/权限沙箱，宿主自身权限决定实际能力。`subagent:identity` 是必需上下文而保留，因此 verifier 仍非“零委派上下文”；全局多任务/子 Agent 聚合记录不在本测量内。

### 8.2 隐私

仓库内脚本与本文件不包含本机用户名/绝对用户路径、认证 cookie、真实 API key 或用户会话内容；使用 `DSH_*` 环境变量、系统临时目录与 `%TEMP%` 占位符。临时摘要/wire 捕获可能有本机安装路径、临时目录、临时 Session/child ID 与合成模型内容，但没有真实凭据，不能直接作为对外发布材料。基线快照在仓库外 `%TEMP%`，未提交、未推送；未覆盖其他代理工作。

### 8.3 复现命令

在仓库根目录的 DSH 会话中（提供 `DSH_NODE_EXECUTABLE`/`DSH_INSTALL_DIR`；不联网）：

```powershell
# 基线（冻结快照；已运行 3 次，输出仅写系统临时目录）
node scripts/desktop-benchmark.mjs `
  --source "$env:TEMP\dsh-fortisloop-baseline-20261228-025009" `
  --label baseline --repeats 3 `
  --out "$env:TEMP\dsh-fortisloop-bench-baseline-final.json"

# 候选（留空 --source 会先把当前 src/ 等冻结到 %TEMP% 再离线编译；不写工作区 dist）
node scripts/desktop-benchmark.mjs --label candidate --repeats 3 `
  --out "$env:TEMP\dsh-fortisloop-bench-candidate-final.json"

# 隔离/上下文对照（基线/候选各一次；当前源可省略 --source）
node scripts/desktop-isolation-probe.mjs `
  --source "$env:TEMP\dsh-fortisloop-baseline-20261228-025009" `
  --label baseline --out "$env:TEMP\dsh-fortisloop-isolation-baseline.json"
node scripts/desktop-isolation-probe.mjs --label candidate-final `
  --out "$env:TEMP\dsh-fortisloop-isolation-candidate-final.json"

# CUA guard 真实调用拒绝探针（无副作用）
node scripts/desktop-guard-probe.mjs `
  --out "$env:TEMP\dsh-fortisloop-cua-guard-final.json"

# 正常稳定源码上的离线评测刷新（本次因源并行变化，使用同一脚本在 %TEMP% 冻结构建运行）
pnpm eval:offline:report
```

本次证据文件（均在系统临时目录，不在仓库）：基线摘要 `%TEMP%\dsh-fortisloop-bench-baseline-final.json`，run `%TEMP%\dsh-fortisloop-bench-baseline-Ar114w`；候选摘要 `%TEMP%\dsh-fortisloop-bench-candidate-final.json`，run `%TEMP%\dsh-fortisloop-bench-candidate-oww7LM`；隔离探针 `%TEMP%\dsh-fortisloop-isolation-baseline.json` / `%TEMP%\dsh-fortisloop-isolation-candidate-final.json`（run `dsh-fortisloop-bench-isolation-baseline-YCm1F5` / `...-candidate-final-yjCTvY`）；guard `%TEMP%\dsh-fortisloop-cua-guard-final.json`（run `dsh-fortisloop-bench-cua-guard-42nWXP`）；离线重生成临时构建 `%TEMP%\dsh-fortisloop-bench-eval-offline-Mxalop`（源 `82370b9f…`）。摘要文件含每请求字节分解、注入统计、状态/事件与时延；原始 `wire-requests/` 仅在系统临时 run 目录内。

### 8.4 最终源码补丁复核（单次，不替换主三次统计）

- 三次主测量的源快照为 `82370b9f…`（构建 `dist` `5490093b…`），上文全部表格、中位数与范围均绑定该快照。
- 其后仅合入“局部测试识别”修正，最终源码快照为 `d0f3c7d599f74d489419c85d506b6b86cdf506734df4f2a02ebd427a0be42e36`（本次临时构建 `dist` `2772dc071e004b8165d11105d5a829dfe3027a6d96f66ba65ea26bcd240da8c7`）。按最终源只做 **一次** 候选复现（`--label candidate-repro --repeats 1`，9 个场景组；摘要 `%TEMP%\dsh-fortisloop-bench-candidate-repro.json`，run `%TEMP%\dsh-fortisloop-bench-candidate-repro-XLmpWx`），没有循环重跑三次。
- 复现结果：9 组计数与状态同原预期（Standard/PTC 主动仍 3 主/2 verifier 且 `reviewing:action → passed:action → reviewing → passed`；recovery 仍 4/2 且 `reviewing→unverified→reviewing→passed`；非法 PASS 仍 `invalid-verdict`；并发两 Session 均 `passed`；启禁仍恢复）；Standard verifier 仍 19 个工具、PTC verifier 仍 18 个 SDK 绑定、system JSON 哈希与 tools JSON 哈希逐字等于原快照对应请求；recovery 的 artifacts 仍只含单条相对 `src/module.js`。
- 原始请求字节出现固定差：复现临时 run 名比原名多 `repro-` 6 个字符，随会话 runtime-context/证据中的临时 workspace 绝对路径一起进入请求。例如 Standard 被动主请求 50,631→50,637、verifier 25,974→25,980，user/证据内每出现一次临时路径就 +6 字节；system 与工具定义哈希不变。这属于临时路径标签差异，不是协议、提示、工具集合或业务证据结构变化。单次复现的毫秒级延迟在宿主调度抖动范围内（如 Standard 被动启动/判定 57/139 ms 对比三次中位 33/108 ms，PTC 主动 324/403 ms 对比 332/415 ms），不用于替换主三次统计。
- `eval:offline:check` 复核：对最终构建（工作区重建的 `dist`）运行 `node eval/offline-evaluate.mjs --quiet` 等价流程（输出到 `%TEMP%`），退出 0；把 `generatedAt` 与全部 `elapsedMs` 归一后，JSON 与中英文 Markdown 三份结果均与已提交快照完全相同（当前核心仍 33/23、固定提示 5,332、累计输入 204,950、前缀 135,823/138,678，四类错误计数 0）。因此不为时间差异重写 `eval/offline`；快照仍绑定主测量源 `82370b9f…`，并由该最终源复核复现。
