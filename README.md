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

本页面向使用 DeepSeek Harness 的用户与运维人员：安装、配置和了解插件在日常使用中的表现。实现细节与数据边界见[架构](docs/architecture.md)；完整操作、兼容性、排障与卸载见[使用指南](docs/usage.md)；开发与发布见[贡献指南](CONTRIBUTING.md)。

## 安装方式

当前 `main` 上的改动尚未发布；要现在使用，请从仓库本地构建并安装。

### 本地构建安装（当前 main，尚未发布）

在仓库根目录使用 PowerShell：

```powershell
git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git
cd DSH-FortisLoop
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

把 `web` 换成你的 DSH 配置档案。若终端里没有 `dsh`，改用 `npx @deepseek-ai/dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz`。本地生成的压缩包仍名 `dsh-fortisloop-0.1.0-beta.1.tgz`，因为 `package.json` 的版本仍是 `0.1.0-beta.1`。

在正在运行的 DSH 界面中，也可以打开 **插件 → 添加插件**，填入已构建检出目录的绝对路径；安装后重启该配置档案，或按界面提示重启。

已发布的 [v0.1.0-beta.1 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) 是较早的构建，只支持精确的 DSH `0.3.0-rc.5`，不包含当前 `main` 的新兼容范围、新图标与当前文档；npm 尚未发布。

当前 `main` 需要 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`（最低并验证 `0.3.0-alpha.1`；`0.4.0-alpha.1` 显式纳入并验证，更早的 DSH 0.2.x 不支持）与 Node.js `^24.22.3 || >=26.13.1`。完整兼容矩阵与 pnpm 工具链说明见[使用指南](docs/usage.md#compatibility)；安装后如何确认生效见[使用指南](docs/usage.md#status-and-logs)。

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
    V -->|验收发现可补的缺口且预算尚余| R[反馈缺口 · 预算内继续]
    R --> B
    V -->|第八次仍需修复或引导预算耗尽| N([未通过 · 停止干预])
    V -->|受阻| K([受阻 · 说明原因并结束])
    V -->|验收失败或无法完成（超时、请求失败、无效结论、验收不可用）| U([未验证 · 原流程继续（不算通过）])
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E,Q base
    class V,F review
    class R retry
    class N,K,U,Z endNode
```

*只有插件已启用，且这是有真实用户消息的普通主 Agent 轮次（未被截断、未被取消）时，才会进入独立验收；不满足条件时原流程照常结束，不进入验收。每次验收发现可补的缺口且预算允许时，都会把缺口反馈给同一个主 Agent，并在下一次停止后复验；一次初始验收加上最多七次复验，共八次验收、七条引导。第八次仍发现可补的缺口或引导预算耗尽时，以“未通过”停止干预；需要你补充条件或权限时会说明受阻并结束，不再重试；验收失败、超时、请求失败、无效结论或验收不可用时，以“未验证”放行原流程继续，并不代表通过。*

## 一次验收的样子

例如，你让主 Agent 修复一个缺陷，补上回归测试并运行相关测试。如果它只改了代码而没有运行测试，独立验收会指出缺少测试证据，并把缺口交还给同一个主 Agent；它补上测试并运行成功后，下一次停止时复验通过，本轮结束。

| 你可能看到的结果 | 含义 |
| --- | --- |
| `验收通过 · 最新测试通过` / `验收通过 · 证据充分` | 可见证据支持完成；要求测试时还满足测试通过要求。 |
| `验收未通过 · 已请求修复` | 验收发现缺口，插件已把缺口交还给同一个主 Agent；下一次停止后会再验收。 |
| `未通过 · 已停止干预` | 最后一次验收仍发现缺口且预算用完；不会再自动重试。 |
| `受阻 · …` | 需要你提供条件或权限；插件停止干预。 |
| `未验证 · 已放行原流程` | 验收超时、失败或未完成，原流程继续；这不代表通过。 |

验收结论由模型判断，可能出错；通过表示在验收规则下可见证据支持完成，不是正确性证明。完整说明与排障见[使用指南](docs/usage.md#status-and-logs)。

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

补丁的完整 YAML 写法、BOM 和重载规则见[配置](docs/usage.md#configuration)。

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

每个符合条件的普通用户轮次会启动一次新的验收子 Agent 运行；每次修复会增加主 Agent 自己的模型与工具开销，并带来下一次验收。每轮最多八次验收子 Agent 运行和七条引导消息；默认一次验收总超时为 120 秒（`timeoutMs`），可在配置中调整。

验收子 Agent 使用父 Agent 的预设、模型路由与工具，并收到本轮用户消息、助手文本、工具调用与结果的一份受限、脱敏、截断记录（证据快照），不包含主 Agent 的推理过程。它被提示为只读查看与非修改性检查，但工具继承自父 Agent，因此不是独立沙箱。该运行使用当前配置的同一模型提供方，不发送到其他服务。

展开活动行可查看脱敏推理摘录和工具输入/输出摘录；摘录有长度上限，脱敏尽力而为，不能保证移除所有密钥，原始完整工具输出不会整体发送。详见[费用与隐私](docs/usage.md#cost-and-privacy)与[数据边界](docs/architecture.md#data-boundaries)。

## 常见问题

- **DSH-FortisLoop 是什么？** 它在主 Agent 准备结束一轮普通任务时独立检查是否真正完成了你的要求；发现缺口且预算还在时，会把具体缺口交还给同一个主 Agent 修复并复验。它不是测试运行器，也不是第二个主 Agent。
- **验收子 Agent 是什么，能隐藏吗？** 每轮验收由一个新的 DSH 子 Agent 执行；它继承父 Agent 的预设、模型路由和工具。提示词要求它只读查看和非修改性检查，但继承工具不是严格的安全沙箱。DSH 自己的子 Agent 面板会以 `FortisLoop independent verification` 列出它，插件没有隐藏该目录项的开关。
- **验收通过能证明工作正确吗？** 不能。通过表示在验收规则下，可见证据支持你的请求；模型判断与证据归类都可能出错。要求测试时，缺少后续测试通过记录不会被判为通过。
- **超时、无效回复或验收服务不可用会怎样？** 状态为未验证，原流程继续，本轮不会被标记为通过，也不会在此基础上重试。验收子 Agent 自己运行的测试只是上下文；它不会替代主流程停止时记录的证据，也不满足测试通过要求。
- **一轮最多验收几次？** 最多八次验收子 Agent 运行和七条引导消息。第八次仍发现缺口，或预算已用完时，以未通过结束并停止自动干预；受阻会说明原因并停止干预；未通过、通过、受阻和未验证都是终态。
- **哪些轮次会被验收？** 由真实用户输入发起、插件已启用且未被截断或取消的普通主 Agent 轮次。子 Agent、侧聊、没有真实用户消息的定时或自动续跑轮次会被跳过。
- **能用手动提示复现失败→修复循环吗？** 对真实模型不能保证：它可能在第一轮就自己运行测试，手动提示不保证出现“失败→修复”的循环。脚本化测试方法见[贡献指南](CONTRIBUTING.md#tests-and-checks)。
- **支持哪些 DSH 版本？** 当前 `main` 的 `engines.dsh` 范围是 `^0.3.0-alpha.1 || 0.4.0-alpha.1`，最低支持并验证 `0.3.0-alpha.1`；`0.4.0-alpha.1` 是唯一显式纳入的 0.4 alpha。已发布的 `v0.1.0-beta.1` 旧资产仍要求精确的 DSH `0.3.0-rc.5`，不支持这个较宽范围；新范围只存在于 `main` 上尚未发布的改动中。更早的 DSH 0.2.x 不受支持。详见[兼容性](docs/usage.md#compatibility)。
- **发布到 npm 了吗？** 没有。`0.1.0-beta.1` 已作为 GitHub 预发布版发布，但它是较早构建；[v0.1.0-beta.1 发布页面](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) 上的是旧资产。当前 `main` 上这些改动尚未发布，没有新的标签、日期或发布页面。现在要使用这些改动，请从当前 `main` 本地构建，见[安装方式](#安装方式)。
- **在哪里看到 FortisLoop 状态？** 在网页对话中查看验收行并可展开子行；无头模式与其他非网页场景写入 DSH 进程日志。完整说明见[使用指南](docs/usage.md#status-and-logs)，实现细节见[架构](docs/architecture.md)。

## 文档导航

| 文档 | 适合谁 | 内容 |
| --- | --- | --- |
| [使用指南](docs/usage.md) | 用户与运维人员 | 安装、兼容性、配置、日常表现、费用与隐私、排障与卸载 |
| [架构](docs/architecture.md) | 维护者与开发者 | 实现结构、时序、数据边界与接口细节 |
| [贡献指南](CONTRIBUTING.md) | 贡献者 | 开发环境、测试、文档同步与发布流程 |
| [插件详情](docs/DETAIL.md) | 评估或安装插件的用户 | 精简介绍与关键信息 |
| [更新日志](CHANGELOG.md) | 想了解版本变更的人 | 已发布的预发布版本与未发布条目 |
