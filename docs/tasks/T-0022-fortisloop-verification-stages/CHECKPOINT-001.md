# T-0022 · CHECKPOINT-001：子代理模型绑定的宿主侧原始证据

状态：已提取并只读交叉核对（证据生成时间 2026-12-29T19:28Z，即本地 2026-12-30 03:28 +08）。本次只新增本证据文档；未修改源码、测试、profile、配置或应用，未提交、推送、发布或调用联网模型。

范围：当前 DSH Desktop 0.4.0-rc.1 的 root 会话 `session-0838939c-92e4-4cdb-b20f-f444d861ab5b`，以及本次由 root 启动、名称为 `ds-verify`、`ds-docs`、`ds-review`、`ds-evidence` 的子代理。本次提取会话 `ds-host-evidence` 作为补充单列。根日志的 catalog 中还包含其他子代理条目，本证据只摘录上述目标及补充会话，未读取其他子 Session 文件。

## 结论

宿主持久化的 Session events 已提供可以客观核对的模型绑定与实际执行证据，并非只有路由名或子代理名：

1. root 会话中，紧邻每个 `subagent` 工具调用的 `assistant/message` 的 `source.kind` 为 `model`，`source.provider` 为 `command-code`，`source.model` 为 `deepseek/deepseek-v4.1-flash`；其 `source.replayState.response` 也记录 `provider: "command-code"`、`model: "deepseek/deepseek-v4.1-flash"`、`stopReason: "toolUse"`，且 `responseId`（去掉 `chatcmpl-` 前缀并以 `_<index>` 结尾）与随后 `subagent` 工具调用的 `callId` 一一对应。也就是说，宿主把发起这些启动调用的模型响应归属于 `command-code` 的该模型。
2. root 会话中四个 `tool/call`（`seq` 1515、1521、1634、1852）的 `data.name` 均为 `subagent`，`data.arguments` 解析后显式包含 `name`、`description`、`provider: "command-code"`、`model: "deepseek/deepseek-v4.1-flash"`。对应 `tool/result`（`seq` 1517、1523、1636、1854）返回 `started subagent <name>`，并带有 `meta: {"kind":"activation","name":"<name>"}`。
3. root 会话的 `subagent/catalog` 事件把上述名称映射到具体子 Session id。
4. 每个子 Session 的持久化日志独立记录了 `subagent/descriptor`（`provider: "spawn"`、`mode: "continuable"`）、`model/selection`、初始 `request/header.header.config`、`request/context`，以及**每一条** `assistant/message` 的 `source` 与 `replayState.response`；这些字段全部一致为 `command-code` / `deepseek/deepseek-v4.1-flash`。子会话还存在实际工具调用（105、131、116、45 次）和已完成的 turn（`turn/end.reason.kind = "completed"`，分别为 1、4、3、1 个 turn）。四个子代理实际生成的 `assistant/message` 数量分别为 63、87、66、11，且没有出现其他 provider/model 的 assistant 消息。

因此，对这四个子代理而言，“实际执行的模型/路由”在宿主记录层面有双重证据：root 启动记录的显式参数，以及子 Session 中实际请求配置和每条模型输出的来源/回放元数据。

## 读取环境、来源文件与只读方式

- 运行中的 DSH：`0.4.0-rc.1`（`cordis_inspect` Host `Runtime.getVersion` 返回 `{"version":"0.4.0-rc.1"}`）。
- 环境变量：`DSH_PROFILE=desktop`、`DSH_HOME=%USERPROFILE%\.dsh`、`DSH_PROFILE_DIR=%USERPROFILE%\.dsh\profiles\desktop`、`DSH_INSTALL_DIR=%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh`、`DSH_WEB_URL=http://127.0.0.1:53820`。
- 证据来源均为 DSH 官方持久化的 Session 日志文件 `session.v4.jsonl.zstd`（每行一个 JSON 事件；首行为 Session header，其余事件含 `type`、`seq`、`time`、`data`）。
- 只读方式：使用随应用提供的 Node `v24.22.3`（`$env:ELECTRON_RUN_AS_NODE='1'`、`$env:DSH_NODE_EXECUTABLE`），通过 `node:zlib.zstdDecompressSync` 解压 zstd 字节后按行 `JSON.parse`；只读取下面列出的 5 个子代理/根会话文件（补充核对时额外读取当前提取会话自身文件）。没有写入 `%USERPROFILE%\.dsh`、profile、应用目录或业务树内任何文件（除新增本文件外）；只读脚本位于系统临时目录 `%TEMP%\dsh-host-evidence\`。
- 同时用 `cordis_inspect` 只读查看了 Host 服务契约：`sessions`、`sessionData`、`sessionPersistence`、`sessionQuery`、`subagents`、`subagentModelSelection`。契约确认存在按 Session 读取日志的公共方法（如 `sessionQuery.readSession(sessionId)`、`sessionPersistence.open(id, {mode:'read'})`）以及 `assistant/message` 的 `source`/`replayState` 字段定义。实际取证直接读取了同一持久化存储文件，因此不需要调用 CLI/API 桥接，也未修改任何实时状态。

令基础目录 `S = %USERPROFILE%\.dsh\sessions\--D-project-dsh-fortisloop--`。文件快照信息（读取字节的 SHA-256，快照时间 2026-12-29T19:28:15Z）：

| 对象 | 会话文件路径 | 字节数 | SHA-256（快照） |
| --- | --- | ---: | --- |
| root 会话 | `S\session-0838939c-92e4-4cdb-b20f-f444d861ab5b\session.v4.jsonl.zstd` | 1695163 | `FD07FCCBFDFDE4240A9A2333CE9B3B9AE593613BDC4911347C9413F740A2B56E` |
| `ds-verify` | `S\a3ebbf5e-cd54-485a-82d1-f3c43f664413\session.v4.jsonl.zstd` | 590083 | `93C2F2FD63B9C6FD00DC8FCA8EA8DFFD9ED4B12823C90083597071A18FD1D3C8` |
| `ds-docs` | `S\2a3777ea-1702-4dd3-9c02-e3b659483543\session.v4.jsonl.zstd` | 816170 | `99E0AA2F1D484C9F209EBAB40D3745C53B08E107F9ABF9747B4ABFDA74EC159F` |
| `ds-review` | `S\409a9280-c25e-4753-870e-e052ba3634d0\session.v4.jsonl.zstd` | 708625 | `488E3DA7957F3B45AE11F7FD3EA8DA79CBC4E1E1A3379B96F4D079004DC8C537` |
| `ds-evidence` | `S\b669f0d7-d2d8-4548-99eb-2afd7ea2ba62\session.v4.jsonl.zstd` | 227430 | `18BD92B82005A64BCE3936AB40B97314177F81C077768DD3B0A45A75F006ACD8` |
| `ds-host-evidence`（补充） | `S\91217bb3-5c94-480c-8901-f8c6e5d3d14a\session.v4.jsonl.zstd` | 250453 | `96558D654B28369C64F03C760724BC4DB03F8594BC9CFEB5E9CD343DA44EF23E` |

SHA-256 是 zstd 压缩文件的快照；root 与会话日志是追加写入的，后续继续运行会使大小/哈希变化，但事件 `seq` 是日志内的稳定位置标识。

## 一、root 会话：模型响应与启动调用

root Session header（文件首行原始字段）：

```json
{"type":"session","version":4,"id":"session-0838939c-92e4-4cdb-b20f-f444d861ab5b","createdAt":1798551735640,"cwd":"D:\\project\\dsh-fortisloop","isSeeded":false,"delegationDepth":0,"agentPreset":"standard"}
```

root 在启动这四个子代理前已选择并请求同一模型路由：

```json
{"type":"model/selection","seq":1457,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
{"type":"model/selection","seq":1458,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"high"}}
{"type":"request/header","seq":1468,"data":{"header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"high"}},"reason":"change"}}
{"type":"request/context","seq":1469,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
```

（以上为相关字段节选，时间从略。）

### 1.1 响应与启动调用的一一对应

| 子代理 | 紧邻的 root `assistant/message` | 该消息的 `replayState.response.responseId` | root `subagent` 调用 `callId` |
| --- | --- | --- | --- |
| `ds-verify` | seq 1514，`source.provider=command-code`，`source.model=deepseek/deepseek-v4.1-flash`，`stopReason=toolUse` | `chatcmpl-req_azp111_01MB1HXX2KX2YJ4Z6C52XQDVHC` | `call_req_azp111_01MB1HXX2KX2YJ4Z6C52XQDVHC_0`（seq 1515） |
| `ds-docs` | seq 1520，同上 | `chatcmpl-req_azp111_01MB1HY7SWDCMA6FGZB95YZ62M` | `call_req_azp111_01MB1HY7SWDCMA6FGZB95YZ62M_0`（seq 1521） |
| `ds-review` | seq 1633，同上 | `chatcmpl-req_azp111_01MB1JDEPGXP0CNYFAJPZ88J2Z` | `call_req_azp111_01MB1JDEPGXP0CNYFAJPZ88J2Z_0`（seq 1634） |
| `ds-evidence` | seq 1851，同上 | `chatcmpl-req_azp111_01MB1KTE9CXQH582HVJSS561MY` | `call_req_azp111_01MB1KTE9CXQH582HVJSS561MY_0`（seq 1852） |
| `ds-host-evidence`（补充） | seq 1886，同上 | `chatcmpl-req_azp111_01MB1M2A17NWMZEBF8XVCT740X` | `call_req_azp111_01MB1M2A17NWMZEBF8XVCT740X_1`（seq 1888） |

四个目标对应的 root `assistant/message` 完整 `source` 字段（节选 `replayState.response`；`blocks` 从略）示例（`ds-verify`，seq 1514）：

```json
{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","version":2,"api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp111_01MB1HXX2KX2YJ4Z6C52XQDVHC","stopReason":"toolUse"}}}
```

其余 `ds-docs`（seq 1520）、`ds-review`（seq 1633）、`ds-evidence`（seq 1851）的 `source.provider`、`source.model`、`replayState.response.{provider,model}` 与上表相同，仅 `responseId` 不同；`stopReason` 均为 `toolUse`（见上方对应表与验证脚本的 76 项检查）。

### 1.2 root 启动调用原始事件（prompt 已脱敏）

`tool/call` 原始行的 `data.arguments` 是 JSON 字符串；下面仅把其中 `prompt` 的值替换为 `<redacted: N chars>`，其他字段逐字保留。

```json
{"type":"tool/call","seq":1515,"time":1798569925613,"data":{"turn":18,"step":6,"callId":"call_req_azp111_01MB1HXX2KX2YJ4Z6C52XQDVHC_0","name":"subagent","arguments":"{\"name\":\"ds-verify\",\"description\":\"深索修复候选自检\",\"provider\":\"command-code\",\"model\":\"deepseek/deepseek-v4.1-flash\",\"prompt\":\"<redacted: 1236 chars>\"}"}}
{"type":"tool/call","seq":1521,"time":1798569933513,"data":{"turn":18,"step":7,"callId":"call_req_azp111_01MB1HY7SWDCMA6FGZB95YZ62M_0","name":"subagent","arguments":"{\"name\":\"ds-docs\",\"description\":\"更新深索候选任务记录\",\"provider\":\"command-code\",\"model\":\"deepseek/deepseek-v4.1-flash\",\"prompt\":\"<redacted: 874 chars>\"}"}}
{"type":"tool/call","seq":1634,"time":1798570432955,"data":{"turn":18,"step":22,"callId":"call_req_azp111_01MB1JDEPGXP0CNYFAJPZ88J2Z_0","name":"subagent","arguments":"{\"name\":\"ds-review\",\"description\":\"深索独立复核修复候选\",\"provider\":\"command-code\",\"model\":\"deepseek/deepseek-v4.1-flash\",\"prompt\":\"<redacted: 921 chars>\"}"}}
{"type":"tool/call","seq":1852,"time":1798571929850,"data":{"turn":18,"step":49,"callId":"call_req_azp111_01MB1KTE9CXQH582HVJSS561MY_0","name":"subagent","arguments":"{\"name\":\"ds-evidence\",\"description\":\"深索路由实跑证据复核\",\"provider\":\"command-code\",\"model\":\"deepseek/deepseek-v4.1-flash\",\"prompt\":\"<redacted: 741 chars>\"}"}}
```

对应的 `tool/result` 原始事件（逐字保留；包含 `meta.kind=activation` 与 `sourceEventSeqs`）：

```json
{"type":"tool/result","seq":1517,"time":1798569925636,"data":{"turn":18,"step":6,"message":{"role":"tool","source":{"kind":"tool","callId":"call_req_azp111_01MB1HXX2KX2YJ4Z6C52XQDVHC_0"},"toolCallId":"call_req_azp111_01MB1HXX2KX2YJ4Z6C52XQDVHC_0","content":[{"type":"text","text":"started subagent ds-verify"}],"isError":false,"id":"27b3673d-533e-462a-a8d7-66c54459a379"},"meta":{"kind":"activation","name":"ds-verify"}},"sourceEventSeqs":[1515],"surfaceOp":"append"}
{"type":"tool/result","seq":1523,"time":1798569933537,"data":{"turn":18,"step":7,"message":{"role":"tool","source":{"kind":"tool","callId":"call_req_azp111_01MB1HY7SWDCMA6FGZB95YZ62M_0"},"toolCallId":"call_req_azp111_01MB1HY7SWDCMA6FGZB95YZ62M_0","content":[{"type":"text","text":"started subagent ds-docs"}],"isError":false,"id":"5c249da9-df3a-4fdc-8375-0f728f93064e"},"meta":{"kind":"activation","name":"ds-docs"}},"sourceEventSeqs":[1521],"surfaceOp":"append"}
{"type":"tool/result","seq":1636,"time":1798570432976,"data":{"turn":18,"step":22,"message":{"role":"tool","source":{"kind":"tool","callId":"call_req_azp111_01MB1JDEPGXP0CNYFAJPZ88J2Z_0"},"toolCallId":"call_req_azp111_01MB1JDEPGXP0CNYFAJPZ88J2Z_0","content":[{"type":"text","text":"started subagent ds-review"}],"isError":false,"id":"0a3254af-8a50-4192-bb57-e6ea64ef5d13"},"meta":{"kind":"activation","name":"ds-review"}},"sourceEventSeqs":[1634],"surfaceOp":"append"}
{"type":"tool/result","seq":1854,"time":1798571929877,"data":{"turn":18,"step":49,"message":{"role":"tool","source":{"kind":"tool","callId":"call_req_azp111_01MB1KTE9CXQH582HVJSS561MY_0"},"toolCallId":"call_req_azp111_01MB1KTE9CXQH582HVJSS561MY_0","content":[{"type":"text","text":"started subagent ds-evidence"}],"isError":false,"id":"271ce19e-4011-44a0-a802-57df144b1e52"},"meta":{"kind":"activation","name":"ds-evidence"}},"sourceEventSeqs":[1852],"surfaceOp":"append"}
```

### 1.3 root `subagent/catalog` 名称到子 Session id 的映射

```json
{"type":"subagent/catalog","seq":1516,"time":1798569925636,"data":{"version":3,"childId":"a3ebbf5e-cd54-485a-82d1-f3c43f664413","childCreatedAt":1798569925617,"mode":"continuable","label":"深索修复候选自检","name":"ds-verify"}}
{"type":"subagent/catalog","seq":1522,"time":1798569933536,"data":{"version":3,"childId":"2a3777ea-1702-4dd3-9c02-e3b659483543","childCreatedAt":1798569933517,"mode":"continuable","label":"更新深索候选任务记录","name":"ds-docs"}}
{"type":"subagent/catalog","seq":1635,"time":1798570432975,"data":{"version":3,"childId":"409a9280-c25e-4753-870e-e052ba3634d0","childCreatedAt":1798570432959,"mode":"continuable","label":"深索独立复核修复候选","name":"ds-review"}}
{"type":"subagent/catalog","seq":1853,"time":1798571929876,"data":{"version":3,"childId":"b669f0d7-d2d8-4548-99eb-2afd7ea2ba62","childCreatedAt":1798571929860,"mode":"continuable","label":"深索路由实跑证据复核","name":"ds-evidence"}}
{"type":"subagent/catalog","seq":1890,"time":1798572183718,"data":{"version":3,"childId":"91217bb3-5c94-480c-8901-f8c6e5d3d14a","childCreatedAt":1798572183700,"mode":"continuable","label":"提取深索子代理宿主绑定记录","name":"ds-host-evidence"}}
```

## 二、子 Session：实际模型绑定与实际执行

四个目标子 Session 的关键字段汇总：

| 子代理 | childId | descriptor（label / provider / mode） | `model/selection` | `request/header` 的 config | `assistant/message` 数 / `tool/call` 数 | 全部 assistant 的 source 与 replayState.response provider/model | turn/end |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ds-verify` | `a3ebbf5e-cd54-485a-82d1-f3c43f664413` | 深索修复候选自检 / `spawn` / `continuable` | seq 1：`command-code` / `deepseek/deepseek-v4.1-flash` | seq 16 initial，`reasoningEffort: "off"` | 63 / 105 | 全部 `command-code` / `deepseek/deepseek-v4.1-flash` | 1 个 turn，`completed` |
| `ds-docs` | `2a3777ea-1702-4dd3-9c02-e3b659483543` | 更新深索候选任务记录 / `spawn` / `continuable` | seq 1：同上 | seq 16 initial、439 resume、534 resume、585 resume，均同一 provider/model、`reasoningEffort: "off"` | 87 / 131 | 全部同上 | 4 个 turn，`completed` |
| `ds-review` | `409a9280-c25e-4753-870e-e052ba3634d0` | 深索独立复核修复候选 / `spawn` / `continuable` | seq 1：同上 | seq 16 initial、490 resume、501 resume，均同一 provider/model、`reasoningEffort: "off"` | 66 / 116 | 全部同上 | 3 个 turn，`completed` |
| `ds-evidence` | `b669f0d7-d2d8-4548-99eb-2afd7ea2ba62` | 深索路由实跑证据复核 / `spawn` / `continuable` | seq 1：同上 | seq 16 initial，`reasoningEffort: "off"` | 11 / 45 | 全部同上 | 1 个 turn，`completed` |

四个子 Session 的 header 均满足：`type = "session"`、`version = 4`、`cwd = "D:\\project\\dsh-fortisloop"`、`parentSession = "session-0838939c-92e4-4cdb-b20f-f444d861ab5b"`、`isSeeded = false`、`origin = "subagent"`、`delegationDepth = 1`、`agentPreset = "standard"`。

以下按子代理给出原始字段节选。`request/header` 的 `tools` 数组、`assistant/message` 的正文/`stream` 与 `replayState.blocks` 因与模型绑定无关且体积很大而省略；`content` 等未列出。字段名、值与 `seq` 均直接取自对应日志。

### 2.1 `ds-verify`（`S\a3ebbf5e-cd54-485a-82d1-f3c43f664413\session.v4.jsonl.zstd`）

```json
{"type":"session","version":4,"id":"a3ebbf5e-cd54-485a-82d1-f3c43f664413","createdAt":1798569925617,"cwd":"D:\\project\\dsh-fortisloop","parentSession":"session-0838939c-92e4-4cdb-b20f-f444d861ab5b","isSeeded":false,"origin":"subagent","delegationDepth":1,"agentPreset":"standard"}
{"type":"subagent/descriptor","seq":0,"time":1798569925628,"data":{"version":3,"mode":"continuable","provider":"spawn","label":"深索修复候选自检"}}
{"type":"model/selection","seq":1,"time":1798569925628,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
{"type":"request/header","seq":16,"time":1798569925668,"data":{"reason":"initial","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/context","seq":17,"time":1798569925669,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","contextWindow":1000000}}
{"type":"assistant/message","seq":18,"time":1798569930858,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","version":2,"api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp103_01MB1HY79NXA264B3RRBV7W5TT","stopReason":"toolUse"}}}}}}
{"type":"assistant/message","seq":516,"time":1798570994771,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp103_01MB1JY0MT4YXRA500ATAXZZ6R","stopReason":"stop"}}}}}}
{"type":"turn/end","seq":518,"time":1798570994772,"data":{"turn":1,"reason":{"kind":"completed"}}}
```

统计：`assistant/message` 63 条，全部 `source = {kind:"model", provider:"command-code", model:"deepseek/deepseek-v4.1-flash"}` 且 `replayState.response.provider/model` 相同；`tool/call` 105 次（`pwsh`、`read`、`grep`、`apply_patch`、`send_message`）。

### 2.2 `ds-docs`（`S\2a3777ea-1702-4dd3-9c02-e3b659483543\session.v4.jsonl.zstd`）

```json
{"type":"session","version":4,"id":"2a3777ea-1702-4dd3-9c02-e3b659483543","createdAt":1798569933517,"cwd":"D:\\project\\dsh-fortisloop","parentSession":"session-0838939c-92e4-4cdb-b20f-f444d861ab5b","isSeeded":false,"origin":"subagent","delegationDepth":1,"agentPreset":"standard"}
{"type":"subagent/descriptor","seq":0,"time":1798569933529,"data":{"version":3,"mode":"continuable","provider":"spawn","label":"更新深索候选任务记录"}}
{"type":"model/selection","seq":1,"time":1798569933529,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
{"type":"request/header","seq":16,"time":1798569933567,"data":{"reason":"initial","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/header","seq":439,"data":{"reason":"resume","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/header","seq":534,"data":{"reason":"resume","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/header","seq":585,"data":{"reason":"resume","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/context","seq":17,"time":1798569933568,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","contextWindow":1000000}}
{"type":"assistant/message","seq":18,"time":1798569938925,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","version":2,"api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp100_01MB1HYEYPJ2BNVPFA704WBY25","stopReason":"toolUse"}}}}}}
{"type":"assistant/message","seq":613,"time":1798571716715,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp100_01MB1KMQHHDQDRPV4X534CQHM7","stopReason":"stop"}}}}}}
{"type":"turn/end","seq":431,"data":{"turn":1,"reason":{"kind":"completed"}}}
{"type":"turn/end","seq":526,"data":{"turn":2,"reason":{"kind":"completed"}}}
{"type":"turn/end","seq":577,"data":{"turn":3,"reason":{"kind":"completed"}}}
{"type":"turn/end","seq":615,"time":1798571716716,"data":{"turn":4,"reason":{"kind":"completed"}}}
```

统计：`assistant/message` 87 条，全部来源与 `replayState.response` 均为 `command-code` / `deepseek/deepseek-v4.1-flash`（含 3 次 resume 后的消息）；`tool/call` 131 次。

### 2.3 `ds-review`（`S\409a9280-c25e-4753-870e-e052ba3634d0\session.v4.jsonl.zstd`）

```json
{"type":"session","version":4,"id":"409a9280-c25e-4753-870e-e052ba3634d0","createdAt":1798570432959,"cwd":"D:\\project\\dsh-fortisloop","parentSession":"session-0838939c-92e4-4cdb-b20f-f444d861ab5b","isSeeded":false,"origin":"subagent","delegationDepth":1,"agentPreset":"standard"}
{"type":"subagent/descriptor","seq":0,"time":1798570432969,"data":{"version":3,"mode":"continuable","provider":"spawn","label":"深索独立复核修复候选"}}
{"type":"model/selection","seq":1,"time":1798570432969,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
{"type":"request/header","seq":16,"time":1798570433002,"data":{"reason":"initial","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/header","seq":490,"data":{"reason":"resume","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/header","seq":501,"data":{"reason":"resume","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/context","seq":17,"time":1798570433003,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","contextWindow":1000000}}
{"type":"assistant/message","seq":19,"time":1798570438622,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","version":2,"api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp109_01MB1JDPTQYKHPJ9S99RNK2G0G","stopReason":"toolUse"}}}}}}
{"type":"assistant/message","seq":560,"time":1798571533560,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp109_01MB1KF4319VWET50A8W6ZH1B7","stopReason":"stop"}}}}}}
{"type":"turn/end","seq":482,"data":{"turn":1,"reason":{"kind":"completed"}}}
{"type":"turn/end","seq":493,"data":{"turn":2,"reason":{"kind":"completed"}}}
{"type":"turn/end","seq":562,"time":1798571533561,"data":{"turn":3,"reason":{"kind":"completed"}}}
```

统计：`assistant/message` 66 条，全部来源与 `replayState.response` 均为 `command-code` / `deepseek/deepseek-v4.1-flash`（含 2 次 resume 后的消息）；`tool/call` 116 次。

### 2.4 `ds-evidence`（`S\b669f0d7-d2d8-4548-99eb-2afd7ea2ba62\session.v4.jsonl.zstd`）

```json
{"type":"session","version":4,"id":"b669f0d7-d2d8-4548-99eb-2afd7ea2ba62","createdAt":1798571929860,"cwd":"D:\\project\\dsh-fortisloop","parentSession":"session-0838939c-92e4-4cdb-b20f-f444d861ab5b","isSeeded":false,"origin":"subagent","delegationDepth":1,"agentPreset":"standard"}
{"type":"subagent/descriptor","seq":0,"time":1798571929871,"data":{"version":3,"mode":"continuable","provider":"spawn","label":"深索路由实跑证据复核"}}
{"type":"model/selection","seq":1,"time":1798571929872,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
{"type":"request/header","seq":16,"time":1798571929900,"data":{"reason":"initial","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/context","seq":17,"time":1798571929901,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","contextWindow":1000000}}
{"type":"assistant/message","seq":18,"time":1798571935615,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","version":2,"api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp108_01MB1KVCT1ZAYKMB3KNZEPDV8Y","stopReason":"toolUse"}}}}}}
{"type":"assistant/message","seq":154,"time":1798572141324,"data":{"message":{"source":{"kind":"model","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","replayState":{"response":{"kind":"pi-ai","api":"openai-completions","provider":"command-code","model":"deepseek/deepseek-v4.1-flash","responseId":"chatcmpl-req_azp108_01MB1M1A17GJASCHQZQWCHF5R6","stopReason":"stop"}}}}}}
{"type":"turn/end","seq":156,"time":1798572141327,"data":{"turn":1,"reason":{"kind":"completed"}}}
```

统计：`assistant/message` 11 条，全部来源与 `replayState.response` 均为 `command-code` / `deepseek/deepseek-v4.1-flash`；`tool/call` 45 次（`pwsh`、`read`、`grep`、`send_message`）。

## 三、只读交叉检查结果（test result）

使用系统临时目录中的只读脚本 `%TEMP%\dsh-host-evidence\validate-evidence.mjs`，通过随应用提供的 Electron Node 执行：

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
& $env:DSH_NODE_EXECUTABLE '%TEMP%\dsh-host-evidence\validate-evidence.mjs'
```

脚本读取 root 与四个子 Session 的 5 个 `session.v4.jsonl.zstd`，对每个目标检查 19 项（四个目标共 76 项），包括：root `tool/call` 名称/参数；`arguments` 解析后的 name/provider/model；`tool/result` 的 callId 匹配、`isError=false`、文本 `started subagent <name>`；`subagent/catalog` 的名称→childId；root assistant 的 `responseId` 与 subagent `callId` 对应及该响应 provider/model；子 header 的 id/parent/origin/delegationDepth/agentPreset；子 descriptor 的 `provider=spawn`/`mode=continuable`；`model/selection`；所有 `request/header` 与 `request/context` 的 provider/model；初始 `request/header` 的 `reasoningEffort=off`；每条 `assistant/message` 的 `source` 与 `replayState.response.provider/model`；所有 `turn/end` 为 `completed`。

结果：

```text
SUMMARY: 76/76 checks passed; targets=4
INFO ds-verify: childId=a3ebbf5e-cd54-485a-82d1-f3c43f664413 assistantMessages=63 toolCalls=105 turnsCompleted=1 rootAssistantSeq=1514
INFO ds-docs: childId=2a3777ea-1702-4dd3-9c02-e3b659483543 assistantMessages=87 toolCalls=131 turnsCompleted=4 rootAssistantSeq=1520
INFO ds-review: childId=409a9280-c25e-4753-870e-e052ba3634d0 assistantMessages=66 toolCalls=116 turnsCompleted=3 rootAssistantSeq=1633
INFO ds-evidence: childId=b669f0d7-d2d8-4548-99eb-2afd7ea2ba62 assistantMessages=11 toolCalls=45 turnsCompleted=1 rootAssistantSeq=1851
```

脚本退出时无失败项；`CHECKPOINT-001.md` 写入后未重新改动证据源文件。

## 四、脱敏与取舍

- 保留：Session id、子 Session id、事件类型/`seq`/`time`、`callId`、`responseId`（用于 root 响应与子代理启动调用关联，不是凭据）、`provider`、`model`、`agentPreset`、`origin`、`delegationDepth`、`descriptor` 的 `mode`/`provider`/`label`、`reasoningEffort`、`contextWindow`、`stopReason`、`meta.kind=activation`、`meta.name`、工具调用/turn 完成统计。
- 脱敏/省略：四个启动调用和补充启动调用的 `prompt` 值分别替换为 `<redacted: 1236 chars>`、`<redacted: 874 chars>`、`<redacted: 921 chars>`、`<redacted: 741 chars>`、`<redacted: 1136 chars>`；root/子代理的 assistant 文本、推理内容、`replayState.blocks`、工具调用参数与工具输出未抄录；`request/header` 的 `tools`、`system` 等大数组未抄录。上述省略不影响 provider/model/执行统计的核对。
- 未读取：`%USERPROFILE%\.dsh\.credentials.yaml` 或其他凭据文件；profile 配置；应用文件（除只读查看服务契约与运行时版本）；其他无关用户会话。根日志中出现的其他子代理 catalog 条目未摘录，也未读取其子 Session 文件。
- 除本文件外未修改业务树。读取脚本只在系统临时目录创建，未改动 DSH 用户数据。

## 五、限制与未验证事项

- 证据源是持久化 Session 日志快照；root 会话仍可继续追加事件，因此文件字节数与 SHA-256 可能变化，但引用的事件 `seq` 不会改写。子日志的哈希在 19:25Z–19:28Z 两次读取间未变化。
- 本次通过直接读取官方 `session.v4.jsonl.zstd` 取得原始事件；没有额外调用实时 `sessionQuery`/`sessionPersistence` RPC 或 DSH CLI，因此未对“在线/离线一致”做第二次 API 对照，但文件首行格式（`"type":"session","version":4`）与事件字段与官方服务契约一致。
- 这些记录证明的是 DSH 宿主记录和归属的模型路由、显式启动参数、实际请求配置，以及每条 assistant 输出的 provider/model 元数据和实际工具执行；没有独立抓取网络流量、上游服务端内部实现、计费或硬件信息。
- 本次未执行项目测试/构建命令（这是只读证据提取任务，不是代码修改任务）；上面的 76 项为证据一致性交叉检查。

## 六、补充：当前提取会话 `ds-host-evidence`

root 在 seq 1888 以相同参数（`provider: "command-code"`、`model: "deepseek/deepseek-v4.1-flash"`、`name: "ds-host-evidence"`）启动本会话；`tool/result` seq 1891 文本为 `started subagent ds-host-evidence`，`meta` 为 `{"kind":"activation","name":"ds-host-evidence"}`；catalog seq 1890 映射到 `childId: "91217bb3-5c94-480c-8901-f8c6e5d3d14a"`。紧邻的 root `assistant/message` seq 1886 的 `source.provider/model` 与 `replayState.response.provider/model` 为 `command-code` / `deepseek/deepseek-v4.1-flash`，`responseId` 为 `chatcmpl-req_azp111_01MB1M2A17NWMZEBF8XVCT740X`，与 callId `call_req_azp111_01MB1M2A17NWMZEBF8XVCT740X_1` 对应。

本会话自身日志 `S\91217bb3-5c94-480c-8901-f8c6e5d3d14a\session.v4.jsonl.zstd`（快照 250453 字节，SHA-256 `96558D654B28369C64F03C760724BC4DB03F8594BC9CFEB5E9CD343DA44EF23E`）记录：

```json
{"type":"session","version":4,"id":"91217bb3-5c94-480c-8901-f8c6e5d3d14a","createdAt":1798572183700,"cwd":"D:\\project\\dsh-fortisloop","parentSession":"session-0838939c-92e4-4cdb-b20f-f444d861ab5b","isSeeded":false,"origin":"subagent","delegationDepth":1,"agentPreset":"standard"}
{"type":"subagent/descriptor","seq":0,"data":{"version":3,"mode":"continuable","provider":"spawn","label":"提取深索子代理宿主绑定记录"}}
{"type":"model/selection","seq":1,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash"}}
{"type":"request/header","seq":16,"data":{"reason":"initial","header":{"config":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","reasoningEffort":"off"}}}}
{"type":"request/context","seq":17,"data":{"provider":"command-code","model":"deepseek/deepseek-v4.1-flash","contextWindow":1000000}}
```

在 19:28:15Z 快照中，本会话全部 assistant/message 的 `source` 与 `replayState.response` 也都是 `command-code` / `deepseek/deepseek-v4.1-flash`，turn 仍在进行中（本文件写入前尚无 turn/end）。本条为补充说明，不改变上述四个目标的结论。
