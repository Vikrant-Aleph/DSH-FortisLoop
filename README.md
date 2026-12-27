<p align="left">
  <img src="assets/fortisloop.svg" width="56" height="56" alt="DSH-FortisLoop 图标：蓝绿双色的环形标志">
</p>

# DSH-FortisLoop

**在 DeepSeek Harness 结束任务前，独立检查交付结果。**

简体中文 | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](LICENSE)
[![DSH ^0.3.0-alpha.1 || 0.4.0-alpha.1](https://img.shields.io/badge/DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782)](docs/usage.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](docs/usage.md#compatibility)

[安装](#安装方式) · [查看示例](#一次验收的样子) · [排障](docs/usage.md#troubleshooting) · [费用与缓存](#费用与隐私) · [关闭验收](#disable) · [参与开发](CONTRIBUTING.md)

## 简介

主 Agent 准备结束一轮任务时，FortisLoop 会独立核对你的要求和执行记录。比如，你要求运行回归测试，Agent 跑完测试后又改了代码。此时，之前的通过记录不能证明最后一次修改也通过了测试。

FortisLoop 可以把缺少的证据反馈给**同一个主 Agent**，让它先补测，再检查结果。每轮最多 8 次验收和 7 条自动修复反馈。验收由独立子 Agent 执行，它继承主 Agent 的工具与运行权限；提示词要求其只读取和运行不会修改文件的检查（不是插件强制的只读沙箱），但不能替代 CI 或人工审查。

多 Agent 协作时，FortisLoop 只在根 Agent 的当前用户任务轮次准备结束时整体验收：相关子 Agent 及其后代仍在工作则暂缓，等根 Agent 收到并处理子 Agent 的结算结果、再次准备结束这一轮时才验收；空闲驻留且只在等待后续输入的子 Agent 不算工作，结算通知不当作新的用户需求。启用后，主 Agent 的操作送审提示还会要求在发布版本、部署上线、对外发送等难以撤回的操作前先送审，并在操作后如需修改时先获得你的明确确认；这是提示词约束，不拦截工具调用。

> 启用后会额外调用当前会话的模型，可能发送工具输出和文件内容。处理敏感项目之前，请先了解[费用与隐私](#费用与隐私)。

## 安装方式

当前 GitHub 预发布版是 [v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)。它要求 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1` 与 Node.js `^24.22.3 || >=26.13.1`。验收通过 DSH 的 `subagents` 服务与 `spawn` provider 启动独立子 Agent；目标配置档案需要可用的会话模型路由，网页状态行还需要网页连接服务。当前版本加入主 Agent 操作送审提示，并在多 Agent 协作时等根 Agent 处理完相关子 Agent 的结果、再次准备结束当前用户任务轮次后才整体验收；空闲驻留等待输入的子 Agent 不算工作，结算通知不当作新的用户需求。这不改变操作送审提示、每轮 8 次验收和 7 条自动修复反馈的预算、权限或配置。不支持 DSH 0.2.x，npm 尚未发布。上一版 `v0.1.0-beta.5` 使用相同的独立子 Agent 机制，修正了 `0.1.0-beta.4` 的版本归因文档；更早的 `v0.1.0-beta.4` 包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化；`v0.1.0-beta.3` 使用相同的独立子 Agent 机制，但仍有旧排障说明并包含完整 Mermaid CLI 开发依赖；`v0.1.0-beta.2` 使用共享 `llm` 的直接请求和旧预算；`v0.1.0-beta.1`（2026-12-26）是较早的构建，仅支持精确的 DSH `0.3.0-rc.5`。见[兼容性与验证范围](docs/usage.md#compatibility)。

### 安装 GitHub 预发布版

从 [v0.1.0-beta.6 发布页](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6) 将以下两个文件下载到同一目录：

- `dsh-fortisloop-0.1.0-beta.6.tgz`
- `dsh-fortisloop-0.1.0-beta.6.tgz.sha256`

在 PowerShell 中计算下载包的 SHA-256 并查看随附校验值：

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.0-beta.6.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.0-beta.6.tgz.sha256
```

将 `Hash` 与校验文件中文件名之前的 64 位值逐位比较，忽略大小写。不一致就不要安装。发布页的校验值只适用于从该页下载的资产，不适用于在本机重新打包的文件。

- **桌面或网页界面**：打开 **插件 → 添加插件**，填入宿主机器上下载的 `.tgz` 绝对路径。安装后选择 **立即启用**，不要直接关闭对话框。按界面提示重启。
- **命令行**：在压缩包所在目录运行以下命令。把 `web` 换成实际使用的非桌面档案：

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.6.tgz
```

若没有 `dsh` 命令，可改用 `npx @deepseek-ai/dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.6.tgz`，先确认所用 CLI 版本兼容。

### 从源码构建

需要修改源码或自行构建时，还需要 pnpm `11.28.5`。在 PowerShell 中获取已包含 `v0.1.0-beta.6` 的源码并构建：

```powershell
git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git
cd DSH-FortisLoop
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```

`pnpm pack` 生成的压缩包与预发布资产同名，但重新打包的哈希不保证相同。界面中可改为填入已构建仓库根目录的绝对路径，不是 `dist` 目录；命令行可在生成压缩包的目录使用上例命令。保留这个目录及构建产物，修改源码后要重新构建。

### 确认已生效

命令行安装后启动或重启目标档案；界面安装按提示操作。在普通主对话中发送「请把 Good morning 翻译成法语，只回复译文」。在回复中查找 `FortisLoop`，或在 DSH 进程日志里查找 `state=reviewing`。看到验收记录说明插件已运行，不必刻意制造失败。若没有记录，查看[安装检查](docs/usage.md#verify-installation)。

## 安装前后发生了什么

主 Agent 仍负责执行任务。它准备停止时，FortisLoop 启动独立验收子 Agent，以独立上下文核对证据。只要验收次数和反馈预算还有剩余，具体遗漏或证据不足就会触发自动修复反馈；每轮最多 8 次验收、7 条反馈，第八次验收后仍有缺口时只保留结论。

<details>
<summary>对照流程图：普通轮次与开启验收后的分支</summary>

### 未加载 FortisLoop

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

### 开启 FortisLoop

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
    V -->|符合要求| F([验收通过])
    V -->|需要你参与| H{缺少什么？}
    H -->|决定| K([需要澄清 · 等待你的回答])
    H -->|外部条件| L([受阻 · 需要你提供条件或权限])
    V -->|失败或无法完成| X([独立验收未完成])
    V -->|可继续处理| G{发现什么？}
    G -->|具体错误| I[仍有遗漏 · 需要修复]
    G -->|缺少记录| U[未验证 · 证据不足]
    I & U --> W{还有复验次数？}
    W -->|否| T([保留本次结论])
    W -->|预算内发反馈并复验| R[反馈缺口 · 主 Agent 修复]
    R --> B
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,E,Q base
    class G,H,W base
    class T endNode
    class V,F review
    class R retry
    class I,U,K,L,X,Z endNode
```

图中省略了其他插件和中途到达的新输入。多 Agent 协作时，相关子 Agent 及后代仍在工作会暂缓整体验收；根 Agent 处理完子 Agent 的结算结果并再次准备结束当前用户任务轮次时才整体验收，结算通知不当作新的用户需求。验收流程会跳过其他子 Agent 自己的会话、侧聊、没有真实用户输入的定时或目标续跑、已取消或截断的轮次，以及 DSH 已确认正在等待用户回答的轮次；根 Agent 处理子 Agent 结算结果的那种续跑轮次仍可验收，并锚定最近的真实用户任务需求。“符合要求”还须通过本地测试证据门槛。

</details>

## 一次验收的样子

> 修复购物车数量为零时仍收取运费的问题，并运行回归测试。

假设主 Agent 改完代码就回复“已修复”。第一次验收可能显示 `未验证 · 证据不足`。主 Agent 收到反馈后运行 `pnpm test`，再次准备结束时，FortisLoop 会用新记录复验。如果第一次就有足够证据，整轮可能只验收一次。

| 回复中的状态 | 接下来会怎样 |
| --- | --- |
| 正在验收… | 等待模型返回结果。 |
| 验收通过 | 可见证据支持完成。仍应按项目要求审查变更。 |
| 仍有遗漏 · 需要修复 | 发现具体错误或遗漏。只要验收和反馈预算都还有剩余，就会反馈给主 Agent。 |
| 未验证 · 证据不足 | 还不能确认结果。只要验收和反馈预算都还有剩余，就会要求主 Agent 先验证现有实现。 |
| 需要澄清 · 等待你的回答 | 主 Agent 会收到提问请求。回答后若进入新轮次，验收次数重新计算。 |
| 受阻 · 需要你提供条件或权限 | 查看缺少的条件，决定是否继续。插件不再自动修复。 |
| 独立验收未完成 | 请求、响应解析或反馈投递出错。原流程继续，**不算通过**。查看[错误代码](docs/usage.md#error-codes)。 |

状态行还可像 DSH 的行内活动摘要一样展开：验收期间和完成后，点击状态行下方的验收子 Agent 活动子行（例如“思考”“运行命令”或“读取”），可查看脱敏、限长的推理摘录或工具输入与输出摘要。主 Agent 的修复步骤仍显示在 DSH 原生过程摘要中。

## 配置

插件包启用后，唯一的配置项 `enabled` 默认为 `true`。无需填写模型或密钥。它只接受布尔值；旧的 `timeoutMs` 已忽略。验收没有插件设置的超时或截止时间，提供方响应慢时，结束本轮也会变慢。

<a id="disable"></a>

## 关闭方式

要停用整个插件包，在 **插件** 页面关闭它。要保留插件加载但暂停验收，将以下条目合并到目标档案的 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 列表中，保留其他插件的条目：

```yaml
- id: fortisloop
  config:
    enabled: false
```

重载配置或重启该档案后，插件跳过证据快照构建、验收请求和反馈。改回 `true` 可恢复验收。参见[配置示例](docs/usage.md#configuration)或[卸载步骤](docs/usage.md#uninstall)。

## 费用与隐私

每次验收都使用当前会话的提供方和模型，启动一个独立验收子 Agent，以固定验收指令和筛选后的证据进行核对。子 Agent 继承主 Agent 的工具与运行权限；只读检查是提示词约束，**不是插件强制的只读沙箱**。主 Agent 补测或修复时还会产生自己的模型和工具开销。澄清占一次验收，不占自动修复次数。

请求可能包括跨轮需求、澄清问题、工具参数与输出、工作区文件内容，以及翻译等任务的答案正文。插件不转发主 Agent 的推理过程。**短内容可能完整发送，脱敏不能保证移除所有秘密。** 如果项目不允许发送这些材料，请在处理前停用插件。详见[数据边界](docs/architecture.md#data-boundaries)。

验收提示词也采用缓存友好的组织方式：插件提交给子 Agent 的首条任务消息中，固定验收说明在前，材料按确定性的字段顺序序列化，稳定的需求在前，可能变化的工具证据、文件产物和交付文本依次靠后，可选部分按需省略；轮次、尝试次数、会话 ID、时间戳和预算等易变元数据不进入提示。FortisLoop 日志会报告验收的缓存读取/写入 token 与汇总命中率。实际缓存是否命中由当前模型提供方决定；DSH 子 Agent 自身的系统提示与工具上下文另由宿主决定，每次验收仍是新的独立子 Agent，**不保证命中**，也不依赖缓存来判断结果。

## 常见问题

**在哪里看到 FortisLoop 状态？** 网页对话的回复中有验收行，需要 DSH 网页连接服务。无界面运行时查看 [DSH 进程日志](docs/usage.md#logs-and-diagnostics)。

**明明跑过测试，为什么仍未验证？** 识别到测试要求后，插件检查最后一次已识别修改之后的最新测试记录。修改前的结果、未识别的自定义命令或仅有文字声明都可能不够。见[测试证据](docs/usage.md#test-evidence)。

**怎么稳定复现反馈和复验？** 真实模型可能第一次就完成任务。可运行[宿主测试](CONTRIBUTING.md#tests-and-checks)，或查看[离线评测](eval/offline/README.md)中的脚本化用例。

## 文档导航

[使用指南](docs/usage.md) · [插件详情](docs/DETAIL.md) · [架构与协议](docs/architecture.md) · [贡献指南](CONTRIBUTING.md) · [更新日志](CHANGELOG.md) · [MIT 许可证](LICENSE)
