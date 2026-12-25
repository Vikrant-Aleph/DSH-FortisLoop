<p align="left">
  <img src="assets/fortisloop.svg" width="44" height="44" alt="DSH-FortisLoop 图标：蓝色与绿色的流线型标志">
</p>

# DSH-FortisLoop

**为 DeepSeek Harness 打造更强健、更可靠的 Agent 循环。**

简体中文 | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](LICENSE)
[![DSH ^0.3.0-alpha.1 || 0.4.0-alpha.1](https://img.shields.io/badge/DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782)](docs/usage.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](docs/usage.md#compatibility)

## 简介

DSH-FortisLoop 在 DeepSeek Harness 准备结束一轮任务时，独立核对你的要求和执行证据。安装后默认开启。比如你要求运行回归测试，主 Agent 却只改了代码，FortisLoop 会指出缺少的测试记录并把缺口交还给主 Agent；每轮最多八次验收，每次修复后都会在预算内复验。

## 安装方式

**已发布的 beta.1 与当前 main 的区别。** 已发布的 [v0.1.0-beta.1 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1)（标签 `v0.1.0-beta.1`，2026-12-26）是标签 `v0.1.0-beta.1` 的发布工作流构建的较早版本：它要求精确的 DeepSeek Harness `0.3.0-rc.5`，使用旧的 36×36 图标、旧的 `.zh-CN.md` 文档结构与仅英文的包描述，不支持下面较宽的新范围。当前 `main` 包含 beta.1 之后尚未发布的刷新：新的 `engines.dsh` 范围、双语元数据、新图标与当前文档；`package.json` 的 `version` 仍是 `0.1.0-beta.1`，直到下一次发布。现在要使用这些改动，请从当前 `main` 本地构建并安装；否则请等待新发布。目前没有新的标签、发布日期或发布页面，npm 也未发布；`0.1.0-beta.1` 的发布页面和发布压缩包仍然是上述较早构建。

**从当前 main 本地构建并安装（尚未发布）。** 在仓库根目录使用 PowerShell：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`pnpm pack` 会在仓库根目录生成 `dsh-fortisloop-0.1.0-beta.1.tgz`；文件名与旧发布压缩包相同，但内容来自当前 `main`，因为版本号尚未更新。`dsh plugin --profile web add` 会把安装转发给 `web` 配置档案中的 pnpm，并选中新插件包；请把 `web` 换成你实际使用的命令行配置档案，不在所在目录时传入绝对路径。在 POSIX shell 中，参数写作 `./dsh-fortisloop-0.1.0-beta.1.tgz`。要从该配置档案启动网页应用，运行 `dsh web`。

当前 `main` 的运行环境要求是 Node.js `^24.22.3 || >=26.13.1` 与 DeepSeek Harness `^0.3.0-alpha.1 || 0.4.0-alpha.1`（`engines.dsh` 声明的精确范围）。pnpm `11.28.5` 是 `packageManager` 固定的开发与安装工具链版本，不是插件运行时要求。最低支持并验证的 DSH 版本是 `0.3.0-alpha.1`；`^0.3.0-alpha.1` 涵盖 0.3.0 系列（低于 0.4.0），`0.4.0-alpha.1` 仅作为经测试的例外被显式纳入，其他 0.4 alpha 版本不在匹配范围内。在已验证的 Node.js 24.22.3 与 pnpm 11.28.5 工具链上，宿主集成测试在 DSH 0.3.0-alpha.1、0.3.0-rc.1、0.3.0-rc.5 与 0.4.0-alpha.1 上均 6/6 通过；`devDependencies` 仍固定为 0.3.0-rc.5。更早的 DSH 版本（0.2.x）及其他未来 DSH 版本不受支持，也未做运行验证。验收通过配置档案可选的 `subagents` 服务及其 `spawn` 提供方、以及父会话当前的模型路由启动；两者任一不可用时，验收以 `unverified` 结束（`request-failed`），原始轮次继续。

**已发布的 `v0.1.0-beta.1` 资产（较早构建）。** 如需安装已发布的旧版本，请从 [v0.1.0-beta.1 发布页面](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) 下载 `dsh-fortisloop-0.1.0-beta.1.tgz` 与 `dsh-fortisloop-0.1.0-beta.1.tgz.sha256`，对照校验文件验证发布压缩包的 SHA-256，然后在包含该压缩包的目录中运行上文相同的 `dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz` 命令。该资产要求精确的 DSH `0.3.0-rc.5`，并带有旧图标、旧文档结构与仅英文描述；它不包含当前 `main` 的宽范围、双语元数据或新图标。

在正在运行的 DSH 网页界面（包括桌面应用）中，也可以打开 **插件 → 添加插件**，填入已构建检出目录的绝对路径。插件管理器会安装并启用插件包，并报告是否已生效。桌面应用的保留配置档案请使用**插件**页面。当前 `main` 的本地构建请使用上文的 `dsh plugin ...` 命令；已发布旧资产的安装方式与限制见上文。

下面的重启与确认步骤适用当前 `main` 构建；已发布的 beta.1 资产使用它自己的旧文档与旧图标。

**重启说明。** 通过命令行安装只会把配置档案写好供下次启动使用：命令结束后重启 DSH，再新建一个对话。通过插件页面安装时，插件管理器会在当前进程中应用；如果它提示需要重启，请重启 DSH。若回复中没有出现 FortisLoop 状态行，刷新页面；客户端会立即读取该轮次的状态历史，并在轮次尚未结束时持续刷新。

**确认已生效。** 在 **插件 → 已安装** 中应能看到 DSH-FortisLoop 0.1.0-beta.1，并且 `fortisloop` 行已启用。在网页对话中，受验收轮次的助手回复显示按时间顺序的逐次尝试槽位：验收运行时出现 `正在验收…` 行；失败尝试就地更新为 `验收未通过 · 已请求修复`，并带上对应详情；终态结果出现在该尝试行或已完成轮次尾部。不存在 FortisLoop 的“正在修复”行。每个槽位是 DSH 原生过程摘要（`正在分析请求`）的轮次级同级（`groupTree: 'turn'`），不是其内部子项。轮次结束时，较早的失败尝试仍在各自边界可见，只有最后一个尝试槽位隐藏，已完成轮次尾部的一个 FortisLoop 条目（`conversation.chat.turnTail`）显示该最后一次尝试的更新结果。主 Agent 修复步骤留在 DSH 原生过程摘要中，不会由 FortisLoop 重复。带有已采集活动的行是可折叠按钮；展开后可看到缩进的 `思考 · …`、`读取 · …`、`运行命令 · …` 等子行。每个子行也可以各自展开：思考行展开后在带边框的可滚动框中显示完整的脱敏推理摘录；工具行展开后显示有文本的受限脱敏 `输入` 与 `输出` 区块。子行与其所属分组可独立折叠。在无头模式与其他非网页场景中，相同的状态转换会以信息级别写入 DSH 进程日志，例如 `FortisLoop turn=1 state=reviewing session=…`，随后是 `state=passed tests=verified`。受阻日志会带加引号、有长度上限的理由，例如 `detail="…"`。这些日志与状态行只报告验收结果，不会改写主 Agent 已经输出的答复。

费用提示：每个符合条件的用户轮次会启动一次新的验收子 Agent 运行；最多七轮缺口反馈各自还会带来一次主 Agent 修复（连同工具开销）和另一次验收子 Agent 运行，因此每轮最多八次验收子 Agent 运行。验收子 Agent 继承父 Agent 的预设、模型路由与工具，一次运行可能发起多次模型与工具调用。你可以[关闭它](#disable)。

## 安装前后发生了什么

加载 DSH-FortisLoop 后，普通用户轮次会多一道独立验收：只要预算允许、仍存在可补缺口，它就把缺口交还给同一个主 Agent 并继续复验。

### 图 1 · DeepSeek Harness 默认循环

```mermaid
flowchart TD
    A([用户任务]) --> B[主 Agent 决策]
    B --> C{调用工具？}
    C -->|是| D[执行工具并返回结果]
    D --> B
    C -->|否| E[准备结束]
    E --> F([本轮结束])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E base
    class F endNode
```

*这是普通用户轮次的简化路径，假设没有其他插件或待处理输入介入。主 Agent 可以自主运行测试，默认流程没有本插件增加的独立验收。*

### 图 2 · 加载 DSH-FortisLoop 后的循环

```mermaid
flowchart TD
    A([用户任务]) --> B[主 Agent 决策]
    B --> C{调用工具？}
    C -->|是| D[执行工具并返回结果]
    D --> B
    C -->|否| E[准备结束]
    E --> Q{启用且满足验收条件？}
    Q -->|否| Z([不进入验收 · 原流程照常结束])
    Q -->|是| V{独立验收}
    V -->|通过| F([验收通过])
    V -->|revise 且预算尚余| R[反馈缺口 · 预算内继续]
    R --> B
    V -->|第八次 revise 或引导预算耗尽| N([未通过 · 停止干预])
    V -->|受阻| K([受阻 · 说明原因并结束])
    V -->|验收失败或异常（超时、request-failed、无效结论、验收不可用）| U([未验证 · 原流程继续（不算通过）])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E,Q base
    class V,F review
    class R retry
    class N,K,U,Z endNode
```

*只有插件已启用，且这是有真实用户消息的普通主 Agent 轮次（未被截断、未被取消）时，才会进入独立验收；不满足条件时原流程照常结束，不进入验收。每次 `revise` 在预算允许时都会把缺口反馈给同一个主 Agent，并在下一次停止后复验；一次初始验收加上最多七次复验，共八次验收、七条引导。第八次仍为 `revise` 或引导预算耗尽时以 `not-passed` 停止干预；`blocked` 会说明受阻并结束，不再重试；验收失败、超时、请求失败、无效结论或验收不可用时归为 `unverified`，放行原流程继续，并不代表通过。*

## 一次验收的样子

**购物车示例（示意）。** 这是示意，并不表示默认的 DeepSeek Harness 总会漏测；有能力的 Agent 经常会自己运行测试。当完成声明与可见证据不一致时，这项验收才体现价值。

```text
修复购物车中数量为 0 时仍计算运费的问题。
请补一个回归测试，运行相关测试，并说明结果。
```

| | 完成声明与证据 | FortisLoop 的结果 |
| --- | --- | --- |
| **修复前** | 主 Agent 宣称购物车修复已经完成。证据中只有文件修改记录，修改之后没有测试记录，而用户要求补回归测试并运行相关测试。 | `revise`。验收指出缺少测试证据，并把缺口交还给同一个主 Agent，让它在预算内再试一次。 |
| **修复后** | 同一个主 Agent 补上回归测试并运行相关测试。最新一次被识别为修改的操作之后出现了通过的测试记录。 | `pass`。复验通过，本轮以 `验收通过 · 最新测试通过` 结束。 |

验收判断由模型作出，可能出错；用户要求测试时，确定性的测试门槛还会拒绝缺少后续测试通过记录的 `pass`。每轮验收都在一个新的验收子 Agent 中运行：它继承父 Agent 的预设、模型路由与工具；提示词限制它只做只读检查与非修改性验证，禁止编辑、修改配置、发送消息或向用户提问。验收子 Agent 自己运行的测试只是上下文，不能替代快照测试门槛。如果修复后仍有缺口，反馈与复验的循环会在预算内继续；第八次验收仍为 `revise` 时以 `not-passed` 结束，插件停止干预。如果测试需要用户未提供的凭据，预期结果是 `blocked`：插件说明受阻条件并停止干预，不会伪造通过，也不会无限重试。

## 配置

无需配置：首次加载、配置缺省或为空以及重新启动后都使用默认值。在配置档案补丁（`$DSH_HOME/profiles/<name>/cordis.patch.yml`）的 `fortisloop` 行上设置键。覆盖会替换该行的整个配置，请把要保留的键一并写出。

| 键 | 类型 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `enabled` | 布尔值 | `true` | 设为 `false` 时跳过证据收集、验收推理与引导，保留原始停止行为。 |
| `timeoutMs` | 整数，1–600000 | `120000` | 一次完整验收子 Agent 运行的总超时（毫秒，默认 120 秒）。 |

例如，把一次验收子 Agent 运行的总超时设为 60 秒：

```yaml
- id: fortisloop
  config:
    timeoutMs: 60000
```

无效值——`enabled` 不是布尔值，或 `timeoutMs` 不是 1..600000 内的整数——会在激活时报错，而不是静默回退。详情见[配置](docs/usage.md#configuration)。

仓库提供的配置档案 `cordis.patch.yml` 是 YAML 列表（空列表为 `[]`）。请用覆盖项替换这个空列表，或把覆盖项合并进已有的顶层列表；在 `[]` 后面直接追加列表项会导致 YAML 解析错误。补丁请保存为不带 BOM 的 UTF-8（PowerShell 5.1 的 `Set-Content -Encoding utf8` 会添加 BOM）。覆盖项只通过 `id` 定位行；不要在覆盖项里添加顶层 `name`。

<a id="disable"></a>

## 关闭方式

在配置档案补丁的 `fortisloop` 行上设置 `enabled: false`：

```yaml
- id: fortisloop
  config:
    enabled: false
```

关闭后不收集证据、不启动验收子 Agent、也不发送引导消息；保留原始停止行为。保存补丁并重新加载配置档案；启用配置重载时会立即生效，否则重启 DSH。在**插件**中关闭插件包，会为该配置档案禁用该插件包。

使用与上文相同的列表形态：替换或合并进配置档案补丁的列表，并保存为不带 BOM 的 UTF-8。

若还要移除代码，请使用 **插件 → 卸载**，或在终端运行 `dsh plugin --profile <name> remove dsh-fortisloop` 后重启 DSH。重新安装，或恢复该行且不设置 `enabled: false`，都会回到默认开启。

## 费用与隐私

每个符合条件的普通用户轮次会启动一次新的验收子 Agent 运行。只要预算还在，`revise` 就能在同一轮向主 Agent 发送一条引导消息，下一次验收再启动一次新的验收子 Agent 运行；这一过程最多重复七轮缺口反馈，因此每轮最多启动八次验收子 Agent 运行（验收轮次）并发送七条引导消息。`pass`、`blocked` 与 `unverified` 会结束本轮的验收。被跳过的轮次与关闭插件后不会启动验收子 Agent。验收子 Agent 使用父 Agent 的预设、模型路由与工具，一次运行可能发起多次模型与工具调用；修复本身还会带来主 Agent 自己的推理与工具开销。每次验收子 Agent 运行的默认总超时为 120 秒（`timeoutMs`，整数 1–600000 毫秒）。

验收子 Agent 是通过配置档案可选的 `subagents` 服务及其 `spawn` 提供方启动的全新子 Agent。它有自己的上下文，不会收到主 Agent 的推理过程。一条提示词把只读验收指令与本轮用户消息、助手文本、相关工具调用与结果以及推导出的测试证据的受限、脱敏快照组合在一起。提示词允许它通过继承的工具做只读查看与非修改性检查，禁止编辑文件、修改配置、发送消息或向用户提问；工具是继承来的，不是独立的无工具沙箱。若该服务或 `spawn` 提供方不可用，验收以 `unverified` 结束（`request-failed`），没有隐藏回退。该运行使用当前配置的同一提供方与模型路由，不发送到其他服务。日志包含状态转换、会话 ID，以及正在修复、未通过、受阻状态的简短、受限、脱敏 `detail` 字段；不包含活动摘要或详情、原始提示或完整工具输出。只有 `reviewing` 记录携带活动行；内部 `remediating` 记录只有 `detail`。活动行是脱敏的单行摘要，正文最多 240 字符，超出时追加省略号（每个验收组最多 64 行）。主 Agent 修复的思考与工具调用不是 FortisLoop 活动行，只留在 DSH 原生过程摘要中。在需要认证的所有者网页界面中，展开思考行还会显示最多 8,000 字符的脱敏推理摘录；展开工具行显示脱敏的输入与输出摘录，各最多 4,000 字符。这些受限摘录也会通过需要认证的状态路由返回给所有者界面；脱敏尽力而为，摘录不保证完整，原始完整工具输出绝不会整体发送。基于模式的密钥脱敏尽力而为，不能保证移除所有密钥。详见[费用与隐私](docs/usage.md#cost-and-privacy)与[数据边界](docs/architecture.md#data-boundaries)。

## 常见问题

- **它是测试运行器或第二个主 Agent 吗？** 不是。默认 Agent 循环、主模型参数、工具权限、审批与沙箱保持用户配置。每个验收轮次，插件都会通过配置档案可选的 `subagents` 服务（`spawn` 提供方）启动一个新的验收子 Agent。该子 Agent 有自己的上下文，继承父 Agent 的预设、模型路由与工具；提示词限制它只做只读查看与非修改性检查，禁止编辑、修改配置、发送消息或向用户提问。这不是独立的无工具沙箱。若 `subagents` 或其 `spawn` 提供方不可用，该轮验收以 `unverified` 结束（`request-failed`）。
- **DSH 自己的子 Agent 面板里会出现验收器吗？** 会。它是一个真实的本地 DSH 子 Agent，通过配置档案可选的 `subagents` 服务及 `spawn` 提供方启动，父级为主 Agent。它像通过该提供方启动的其他开发子 Agent 一样继承父 Agent 的预设、模型路由与工具，提示词把继承的工具限制为只读检查，而不是独立无工具沙箱。它不会在主对话回复中添加子 Agent 工具调用或卡片；其动作只作为 FortisLoop 的 `reviewing` 活动行出现。由于 DSH 会登记本地子 Agent，DSH 自己的会话面板中的**子 Agent**区域（以及子对话的子级面包屑）会在该子 Agent 存在期间自动以标签 `FortisLoop independent verification` 列出它。公开的子 Agent 接口没有从目录隐藏的开关，因此不承诺在该原生面板中隐藏。若要隐藏，须绕过子 Agent 管理器使用内部直接 Agent，而它不会自动继承正常子 Agent 的审批与策略种子；当前实现优先保证所要求的同工具、同权限行为与回复界面整洁。
- **验收通过能证明工作正确吗？** 不能。验收通过只表示在验收规则下，可见证据支持用户的请求。模型判断与证据归类都可能出错。
- **能用手动提示复现失败→修复循环吗？** 对真实模型不能保证：即使提示词要求它不要先运行测试，它也可能在第一轮就自己运行测试，因此手动提示不保证产生 `revise` → 修复循环。确定性的失败→修复证据由脚本化的 `pnpm test:host` 测试套件提供；见[贡献指南](CONTRIBUTING.md#tests-and-checks)。
- **超时或回复无效后会怎样？** 状态为未验证，原流程继续，本轮不会被标记为通过。未验证是本轮终态，不会在此基础上重试；每轮的预算上限是八次验收子 Agent 运行，而不是无限循环。
- **一轮最多能验收几次？** 初始验收子 Agent 运行算第 1 轮；只要预算还在，`revise` 会发送一次引导，并在下一次停止后启动另一次验收子 Agent 运行。每轮最多八次验收子 Agent 运行（验收轮次）和七条引导消息。第八轮仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束；`pass`、`blocked`、`unverified` 是终态。因新的用户输入而被取消或失效的验收仍消耗该次轮次；同一个存活轮次会用剩余预算继续。
- **哪些轮次会被验收？** 由真实用户输入发起的普通主 Agent 轮次。子 Agent、侧聊、没有真实用户消息的定时或目标驱动自动续跑轮次、被取消或异常退出的轮次，以及输出被截断的轮次都会跳过。用户只要求分析的轮次不强制要求测试或修改文件。
- **在哪里看到 FortisLoop 状态？** 在网页界面中，客户端为逐次尝试注册了八个对话槽位定义，类型为 `fortisloop-status-1` 到 `fortisloop-status-8`（前缀 `fortisloop-status`，`MAX_REVIEW_SLOTS = 8`），每个槽位都有一个带键的 `conversation.chat.node` 渲染器；第九个注册项是已完成轮次的 `conversation.chat.turnTail` 条目（`id` 为 `fortisloop-status`，`order` 为 90）。槽位只在其对应尝试的停止边界实体化：带有非空 `content` 且不含工具调用块的 `assistant/message` 是停止候选，随后的 `step/end` 会使 `boundaries` 递增；当 `boundaries === slot` 时，槽位定位在 `step/end.seq + 0.06`。因此第 N 个槽位的行位于第 N 次主 Agent 回复之后、后续修复事件之前，DSH 原生的主 Agent 修复过程行位于验收尝试之间。每个槽位都设置 `groupTree: 'turn'`，使其成为 DSH 原生过程摘要（`正在分析请求`）的轮次级同级，而不是其内部子项。每个槽位在打开期间会立即读取，并每 800 ms 轮询该精确轮次的历史；关闭后停止轮询，已关闭但仍可见的较早槽位会再读取一次，`turnTail` 条目在已完成回复挂载时读取一次。内联的第 N 个槽位选择第 N 个 `reviewing` 历史条目（从 1 开始），并从紧随其后直到下一个 `reviewing` 条目的状态解析其结果：终态（`passed`、`not-passed`、`blocked`、`unverified`）显示对应终态标签、测试结果措辞与 `detail` 字段；`remediating` 状态显示客户端专有的 `revised` 状态，标签为 `验收未通过 · 已请求修复`，并带上该状态的 `detail` 字段；否则保持 `正在验收…`。`revised` 只由客户端合成；`remediating` 保持内部，没有活动，也绝不会成为一行；每个组件只渲染一行，而不是列表。组件根节点的 `data-fortisloop-status` 与 `data-fortisloop-row` 反映当前行与结果状态；槽位根节点还带 `data-fortisloop-slot`（1..8）。每行保留其 `reviewing` 条目的验收子 Agent 采集活动。不存在单独的 FortisLoop 终态状态行。轮次关闭时，较早的失败尝试槽位仍在其各自的时间边界可见；只有关闭中的最后一个尝试槽位（`state.closed && boundaries === slot`）变为 `visibility: 'hidden'`，而内置的 `conversation.chat.turnTail` 条目只渲染该最后一次尝试的更新结果（成功或失败提示及其活动），而不是完整历史。`tailView` 是最后一个 `reviewing` 条目的结果，或者在旧式、只有终态的历史下回退到最后一个有效状态；关闭时如果最后一次尝试仍为 `reviewing`，且没有终态或修复结果，就不会渲染过期的 `reviewing` 行。隐藏最后一个槽位，是为了让 DSH 原生的回复操作继续锚定在最终的助手步骤上（包括最后内容定位与分叉操作）；`turnTail` 不参与这项计算。这样做的代价是：轮次关闭时，最后一次尝试会移到回复尾部，而较早的失败尝试仍留在原生修复行之间。普通行是没有图标的弱化文本；带有已采集活动的行是带 `aria-expanded` 的折叠按钮，展开后显示缩进的 `思考 · …`、`运行命令 · …` 等子行。每个子行本身也是一个折叠项：24 像素高，带类型图标、弱化标题、2 像素分隔点与正文最多 240 字符、超出时追加省略号的截断摘要。悬停时图标会换成折叠箭头，展开后箭头保持旋转状态。可展开的子行是带 `aria-expanded` 的按钮，可用点击、回车键或空格键切换；没有详情或输入的行保持纯文本。思考子行展开后是缩进的带边框区域，显示最多 8,000 字符的受限脱敏推理摘录；工具子行展开后是代码样式的 `输入` / `输出` 卡片，每段脱敏摘录最多 4,000 字符并各自滚动。工具结果为失败（`state: 'error'`）时摘要使用错误颜色；没有输出文本就不会出现“输出”区块。每个子行与其所属分组可独立折叠，默认全部折叠。历史记录只保存在内存中，每个会话最多保留最近 32 个轮次，会话销毁或插件卸载时清除，DSH 重启后丢失。已完成轮次尾部只为该已关闭轮次读取一次；尾部不参与 DSH 的最后内容定位计算，因此回复操作图标仍锚定在结束回复的助手步骤上。无头模式与其他非网页场景改用日志行。
- **为什么回复里没有“正在修复”行？** 回复显示逐次尝试的验收行；失败尝试之后若有修复请求，会就地更新为客户端专有的 `revised` 状态，即 `验收未通过 · 已请求修复`，并带上对应的 `detail` 字段。`remediating` 本身保持内部，没有活动，也绝不是一行；其路由历史与日志记录仍只有 `detail` 字段。主 Agent 修复的思考与工具调用留在 DSH 原生过程摘要中，因此 FortisLoop 既不重复它们，也不把它们收集为状态活动。
- **支持哪些 DSH 版本？** 当前 `main` 的 `engines.dsh` 声明 `^0.3.0-alpha.1 || 0.4.0-alpha.1`；最低支持并验证的版本是 0.3.0-alpha.1。宿主集成测试（6/6）在 DSH 0.3.0-alpha.1、0.3.0-rc.1、0.3.0-rc.5 与 0.4.0-alpha.1 上通过；0.4.0-alpha.1 是唯一显式纳入的 0.4 alpha，其他 0.4 alpha 不作兼容声明。更早的 DSH 0.2.x 不兼容或未验证，不受支持。**注意：** 已发布的 `v0.1.0-beta.1` GitHub 预发布版是较早构建，仍要求精确的 DSH 0.3.0-rc.5，不支持这一较宽范围；新范围仅在尚未发布的 `main` 刷新中。详见[兼容性](docs/usage.md#compatibility)。Node.js `^24.22.3 || >=26.13.1` 保持不变（不包含 Node 25）。
- **DSH-FortisLoop 发布了吗，能在 npm 上安装吗？** `0.1.0-beta.1` 已在 [Vikrant-Aleph/DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop) 作为 GitHub 预发布版发布，但它是较早的构建，仍要求精确的 DSH 0.3.0-rc.5，并使用旧图标、旧的 `.zh-CN.md` 文档结构与仅英文描述；[v0.1.0-beta.1 发布页面](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) 上的发布压缩包是旧资产。当前 `main` 的新引擎范围、新图标、双语元数据与新版文档尚未发布；没有新的标签、日期或发布页面，也没有 npm 发布。现在要使用新刷新，请从当前 `main` 本地构建（见[安装方式](#安装方式)），否则请等待新发布。

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [架构](docs/architecture.md) | 事件时序、状态转换、预算、数据边界、失败与恢复 |
| [使用指南](docs/usage.md) | 安装、配置、状态与日志、费用、隐私、限制、排障、卸载 |
| [贡献指南](CONTRIBUTING.md) | 本地开发、测试分层、文档同步、发版步骤 |
| [更新日志](CHANGELOG.md) | 已发布的预发布变更与当前未发布条目 |
| [插件详情](docs/DETAIL.md) | 插件页内的精简说明 |
