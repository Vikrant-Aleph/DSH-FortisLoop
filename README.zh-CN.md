<p align="left">
  <img src="assets/fortisloop.svg" width="44" height="44" alt="FortisLoop 标志：海洋蓝的执行环与翡翠绿的验收环相扣，外轮廓形成盾牌">
</p>

# DSH-FortisLoop

**为 DeepSeek Harness 打造更强健、更可靠的 Agent Loop。**

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](LICENSE)
[![DSH 0.3.0-rc.5](https://img.shields.io/badge/DSH-0.3.0--rc.5-0A9782)](docs/usage.zh-CN.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](docs/usage.zh-CN.md#compatibility)

## 简介

DSH-FortisLoop 在 DeepSeek Harness 准备结束一轮任务时，独立核对你的要求和执行证据。安装后默认开启。比如你要求运行回归测试，主 Agent 却只改了代码，FortisLoop 会指出缺少的测试记录并把缺口交还给主 Agent；每轮最多八次验收，每次修复后都会在预算内复验。

## 安装方式

DSH-FortisLoop 0.1.0 尚未发布到 npm 或 GitHub Release，请从本检出构建并安装本地包。支持的环境为 Node.js `^24.22.3 || >=26.13.1`、pnpm `11.28.5` 与 DeepSeek Harness `0.3.0-rc.5`；`engines.dsh` 只接受这一精确的 DSH 版本。本地验证过的组合为 Node.js 24.22.3、pnpm 11.28.5 与 DSH 0.3.0-rc.5。

在仓库根目录使用 PowerShell：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0.tgz
```

`pnpm pack` 会在仓库根目录生成 `dsh-fortisloop-0.1.0.tgz`。`dsh plugin --profile web add` 把安装转发给 `web` 配置档案里的 pnpm，并选中新 bundle；请把 `web` 换成你实际使用的 CLI 配置档案，不在仓库根目录时传入 tarball 的绝对路径。在 POSIX shell 中，tarball 参数写作 `./dsh-fortisloop-0.1.0.tgz`。要从该配置档案启动 Web 应用，运行 `dsh web`。

在正在运行的 DSH Web 界面（包括 Desktop 应用）中，也可以打开 **Plugins → Add plugin**，填入已构建检出目录的绝对路径。Plugin Manager 会安装并启用 bundle，并报告是否已生效。Desktop 的保留配置档案请使用 Plugins 页面。本地 tarball 请使用上文验证过的 `dsh plugin --profile <name> add <tarball>` CLI 命令。

**重启说明。** 通过 CLI 安装只会把配置档案写好供下次启动使用：命令结束后重启 DSH，再新建一个对话。通过 Plugins 页面安装时，Plugin Manager 会在当前进程中应用；如果它提示需要重启，请重启 DSH。若已完成的回复中没有出现 FortisLoop 状态行，刷新页面；该行只在这条回复渲染时获取一次。

**确认已生效。** 在 **Plugins → Installed** 中应能看到 DSH-FortisLoop 0.1.0，并且 `fortisloop` 行已启用。在 Web 对话中，由本插件验收的轮次结束后，已完成的助手回复内、回复操作图标之前会出现一行弱化的 `FortisLoop · …` 状态，例如 `FortisLoop · 验收通过 · 最新测试通过`；未通过或受阻时还会追加简短理由或剩余缺口。回复内状态行显示终态结果（验收通过、未通过、受阻或未验证）；正在验收与正在修复只是写入日志的瞬态，不会在界面中实时显示。在 headless 与其他非 Web 场景中，相同的状态转换会以 info 级别写入 DSH 进程日志，例如 `FortisLoop turn=1 state=reviewing session=…`，随后是 `state=passed tests=verified`。受阻日志会带加引号、有长度上限的理由，例如 `detail="…"`。这些日志与回复内状态行只报告验收结果，不会改写主 Agent 已经输出的答复。

费用提示：每个符合条件的用户轮次会增加一次验收推理请求；最多七轮缺口反馈各自还会带来一次主 Agent 修复（连同工具开销）和至多一次后续验收，因此每轮最多八次验收请求。你可以[关闭它](#disable)。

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
    E --> V{独立验收}
    V -->|证据充分| F([验收通过])
    V -->|首次发现可补缺口| R[反馈缺口 · 预算内继续]
    R --> B
    F ~~~ S
    R ~~~ U
    V -->|受阻或复验未过| S([说明原因并结束])
    V -->|验收异常| U([未验证 · 放行])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E base
    class V,F review
    class R retry
    class S,U endNode
```

*验收发生在准备结束时。反馈回到同一个主 Agent，预算允许时每次修复后都会复验：一次初始验收加上最多七次复验，共八次验收。验收异常放行不代表成功。*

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

验收判断由模型作出，可能出错；用户要求测试时，确定性的测试门槛还会拒绝缺少后续测试通过记录的 `pass`。如果修复后仍有缺口，反馈与复验的循环会在预算内继续；第八次验收仍为 `revise` 时以 `not-passed` 结束，插件停止干预。如果测试需要用户未提供的凭据，预期结果是 `blocked`：插件说明受阻条件并停止干预，不会伪造通过，也不会无限重试。

## 配置

无需配置：首次加载、配置缺省或为空以及重新启动后都使用默认值。在配置档案补丁（`$DSH_HOME/profiles/<name>/cordis.patch.yml`）的 `fortisloop` 行上设置键。覆盖会替换该行的整个 config，请把要保留的键一并写出。

| 键 | 类型 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `enabled` | 布尔值 | `true` | 设为 `false` 时跳过证据收集、验收推理与引导，保留原始停止行为。 |
| `timeoutMs` | 整数，1–600000 | `15000` | 单次验收请求的总超时（毫秒）。 |

例如，把单次验收请求的超时设为 20 秒：

```yaml
- id: fortisloop
  config:
    timeoutMs: 20000
```

无效值——`enabled` 不是布尔值，或 `timeoutMs` 不是 1..600000 内的整数——会在激活时报错，而不是静默回退。详情见[配置](docs/usage.zh-CN.md#configuration)。

仓库提供的配置档案 `cordis.patch.yml` 是 YAML 列表（空列表为 `[]`）。请用覆盖项替换这个空列表，或把覆盖项合并进已有的顶层列表；在 `[]` 后面直接追加列表项会导致 YAML 解析错误。补丁请保存为不带 BOM 的 UTF-8（PowerShell 5.1 的 `Set-Content -Encoding utf8` 会添加 BOM）。覆盖项只通过 `id` 定位行；不要在覆盖项里添加顶层 `name`。

<a id="disable"></a>

## 关闭方式

在配置档案补丁的 `fortisloop` 行上设置 `enabled: false`：

```yaml
- id: fortisloop
  config:
    enabled: false
```

关闭后不收集证据、不发起验收请求、也不发送引导消息；保留原始停止行为。保存补丁并重新加载配置档案；启用配置重载时会立即生效，否则重启 DSH。在 **Plugins** 中关闭 bundle 会对整个配置档案禁用该 bundle。

使用与上文相同的列表形态：替换或合并进配置档案补丁的列表，并保存为不带 BOM 的 UTF-8。

若还要移除代码，请使用 **Plugins → Uninstall**，或在终端运行 `dsh plugin --profile <name> remove dsh-fortisloop` 后重启 DSH。重新安装，或恢复该行且不设置 `enabled: false`，都会回到默认开启。

## 费用与隐私

每个符合条件的普通用户轮次会发起一次初始独立验收请求。`revise` 可以在同一轮向主 Agent 发送一条引导消息，带来主模型和工具开销，下一次验收再增加一次请求。这一过程最多重复七轮缺口反馈：每轮最多八次验收请求和七条引导消息。`pass`、`blocked` 与 `unverified` 会结束本轮的验收。被跳过的轮次与关闭插件后不会发起请求。默认单次请求超时为 15 秒，因此整个验收过程可能让轮次结束延迟相应次数乘以截止时间。

验收请求不带工具，使用当前提供方与模型路由。它接收本轮用户消息、主 Agent 文本答复、相关工具调用与结果以及推导出的测试证据，经过长度限制和脱敏；其中不包含主 Agent 的推理过程。这些数据只发送到当前配置的同一提供方，不发送到其他服务。日志只包含状态转换、会话 ID，以及修复中、未通过、受阻状态下的简短、受限、脱敏 `detail`，不包含原始提示或完整工具输出。基于模式的密钥脱敏尽力而为，不能保证移除所有密钥。详见[费用与隐私](docs/usage.zh-CN.md#cost-and-privacy)与[数据边界](docs/architecture.zh-CN.md#data-boundaries)。

## 常见问题

- **它是测试运行器或第二个 Agent 吗？** 不是。它从不运行工具，也不创建另一个 Agent。每次验收是一次无工具的模型请求；`revise` 可以向同一个主 Agent 发送缺口消息，每轮最多八次验收请求和七条引导。主模型参数、工具权限、审批与沙箱保持用户配置。
- **验收通过能证明工作正确吗？** 不能。验收通过只表示在验收规则下，可见证据支持用户的请求。模型判断与证据归类都可能出错。
- **超时或回复无效后会怎样？** 状态为未验证，原流程继续，本轮不会被标记为通过。未验证是本轮终态，不会在此基础上重试；每轮的预算上限是八次验收请求，而不是无限循环。
- **一轮最多能验收几次？** 初始验收算第 1 次；只要预算还在，`revise` 会发送一次引导，并在下一次停止后再次验收。每轮最多八次验收请求和七条引导消息。第八次验收仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束；`pass`、`blocked`、`unverified` 是终态。因新的用户输入而被取消或失效的验收仍消耗该次轮次；同一个存活轮次会用剩余预算继续。
- **哪些轮次会被验收？** 由真实用户输入发起的普通主 Agent 轮次。子 Agent、侧聊、没有真实用户消息的定时或 goal 自动续跑轮次、被取消或异常退出的轮次，以及输出被截断的轮次都会跳过。用户只要求分析的轮次不强制要求测试或修改文件。
- **在哪里看到 FortisLoop 状态？** 受验收的轮次结束后，Web 界面已完成的助手回复内、回复操作图标之前会出现一行弱化的单行状态行。它显示终态结果（验收通过、未通过、受阻或未验证）；未通过和受阻会追加简短理由或剩余缺口。该行只在这条回复渲染时获取一次，不会持续刷新。正在验收与正在修复只在日志中出现。逐轮状态保存在内存中，每个会话最多保留最近 32 个轮次；会话销毁或插件卸载时清除，DSH 重启后丢失。没有适用的保留状态时该行不出现。Headless 与其他场景改用日志行。
- **支持哪些 DSH 版本？** 仅 DeepSeek Harness 0.3.0-rc.5（由 `engines.dsh` 固定），不声称兼容其他 DSH 版本。
- **v0.1.0 已经发布了吗？** 还没有。该包在本地构建与安装；目前没有 npm 仓库或托管 Release 的安装来源。

## 文档导航

| English | 简体中文 | 内容 |
| --- | --- | --- |
| [Architecture](docs/architecture.md) | [架构](docs/architecture.zh-CN.md) | 事件时序、状态转换、预算、数据边界、失败与恢复 |
| [Usage](docs/usage.md) | [使用指南](docs/usage.zh-CN.md) | 安装、配置、状态与日志、费用、隐私、限制、排障、卸载 |
| [Contributing](CONTRIBUTING.md) | [贡献指南](CONTRIBUTING.zh-CN.md) | 本地开发、测试分层、文档同步、发版步骤 |
| [Changelog](CHANGELOG.md) | [更新日志](CHANGELOG.zh-CN.md) | 已发布变更与当前未发布条目 |
| [Plugin detail](docs/DETAIL.md) | [插件详情](docs/DETAIL.zh-CN.md) | 插件页内的精简说明 |
