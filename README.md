<p align="left">
  <img src="https://raw.githubusercontent.com/Vikrant-Aleph/DSH-FortisLoop/main/icon.webp" width="56" height="56" alt="DSH-FortisLoop 图标：蓝发小侦探与金色放大镜">
</p>

# DSH-FortisLoop

**为 DeepSeek Harness 加入自适应的独立验收环节，打造更强大、更可靠的 Agent Loop。**

简体中文 | [English](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-2366A0)](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/LICENSE)
[![DSH ^0.3.0-alpha.1 || >=0.4.0-alpha.1](https://img.shields.io/badge/DSH-%5E0.3.0--alpha.1%20%7C%7C%20%3E%3D0.4.0--alpha.1-0A9782)](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#compatibility)
[![Node ^24.22.3 || >=26.13.1](https://img.shields.io/badge/Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0)](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#compatibility)

[安装](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#安装方式) · [查看示例](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#一次验收的样子) · [主动验收](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#irreversible-actions) · [排障](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#troubleshooting) · [费用与隐私](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#费用与隐私) · [关闭验收](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#disable) · [参与开发](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CONTRIBUTING.md)

## 简介

主 Agent 准备结束一轮任务时，FortisLoop 会独立核对你的要求和执行记录。比如，你要求运行回归测试，Agent 跑完测试后又改了代码。此时，之前的通过记录不能证明最后一次修改也通过了测试。

测试通过 → 后续改代码 → 可能发现最后一次修改没测 → 主 Agent 补测 → 结束时复验（预算允许时）。

- **自动复验**：主 Agent 准备结束时，由独立验收子 Agent 检查证据；发现具体遗漏或缺证时，在预算内反馈给同一个主 Agent。
- **主动核对**：主 Agent 可调用 `verify_task`，例如在发布或部署前检查当前任务范围。
- **看得见的结果**：状态行显示验收结论，并可展开查看验收活动；多 Agent 任务等根 Agent 处理结果后再整体验收。
- **可选验收模型**：在设置中选择验收模型和推理强度，未设置时跟随当前会话。

DSH 的 Chat 模式会按会话自动跳过 FortisLoop 工具、提示和验收；Agent 模式与保存的配置不受影响。

当前 GitHub 正式版为 `0.1.4`。npm 渠道单独更新，实际版本以 [npm 包页](https://www.npmjs.com/package/dsh-fortisloop)和安装结果为准。

验收会额外调用模型，可能将工具输出和文件内容发送给提供方；它不是安全沙箱或 CI 的替代品。处理敏感项目之前，请先了解[费用与隐私](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#费用与隐私)。

<details>
<summary>验收机制与边界</summary>

FortisLoop 可以把缺少的证据或具体缺口反馈给**同一个主 Agent**，让它先补测或修复，再检查结果。每轮最多 8 次验收和 7 条自动修复反馈，所有验收共享同一套验收服务、`FortisLoop` 状态行、日志、metrics 与预算。

验收由独立子 Agent 执行：它继承宿主原本的工具权限与运行权限，隔离作用域只隐藏 `verify_task` 控制工具和已知会写文件或配置、执行管理操作、委派代理或生成媒体等无关工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需加载的 skill、未知第三方工具与 PTC `run_code`。

提示词要求其只读取和运行不会修改文件的检查（仍是提示词约束，不是插件强制的只读沙箱），但不能替代 CI 或人工审查。

验收有两个入口，共用一套验收服务。停止时自动验收在主 Agent 准备结束一轮时触发；主动验收由主 Agent 直接调用 `verify_task` 发起。无参调用仍可用；可选字符串 `pending_action` 可描述待执行操作、目标和预期影响。该描述是不可信数据，不是授权或执行证明。结论通过停止时的自动修复反馈或 `verify_task` 的工具结果交付；`PASS` 只覆盖当时核查的范围，不是任务完成，也不扩大你的授权。

同一任务同一范围的并发请求会合流为一次验收，不重复启动、不重复计数；需求、范围、工作区、相关执行证据、助手回答与修订和验收所用模型与推理强度未变的可靠 `PASS` 可以复用。合流与复用都不消耗验收次数。每轮的 8 次验收是共享上限，7 条自动修复只由停止时入口实际投递时计数；`verify_task` 从不自动 steer。

启用时，主 Agent 的说明会要求它在发布版本、部署上线、对外发送等难以撤回的操作前先调用 `verify_task` 并等待明确 `PASS`，操作后如需修改先获得你的明确确认，再次发布须另行授权。这些是提示词软约束：插件不拦截工具调用或不可逆操作。

多 Agent 协作时，FortisLoop 只在根 Agent 处理完相关子 Agent 的结算结果、再次准备结束当前用户任务轮次后整体验收；暂缓期间不调用验收模型，也不消耗次数。`verify_task` 在启动前也先通过同一门控。

> 启用后，每次验收会额外调用模型，可能发送工具输出和文件内容。验收默认跟随当前会话；若在设置中选择了验收模型，请求会发往所选模型及其提供方。处理敏感项目之前，请先了解[费用与隐私](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/README.md#费用与隐私)。

</details>

## 安装方式

### 推荐：通过插件页面从 npm 安装

1. 在桌面或网页界面打开 **插件 → 添加插件**，输入 `dsh-fortisloop`。如需使用 npm 镜像，先选择对应的安装源。
2. 点击 **安装**；安装完成后点击 **立即启用**。直接关闭对话框会保持停用。按界面提示操作或重启。

安装需要联网并能访问 npm registry 或所选镜像。实际安装版本以安装结果为准。

npm 渠道单独更新，可用版本以 [npm 包页](https://www.npmjs.com/package/dsh-fortisloop)为准。同版本号的已发布包内容可能与本工作区不同；请以实际安装版本及对应说明为准。

### 确认已生效

界面安装按提示操作；命令行安装后启动或重启目标档案。在 Agent 模式的主对话中发送「请把 Good morning 翻译成法语，只回复译文」。在回复中查找 `FortisLoop`，或在 DSH 进程日志里查找 `state=reviewing`。看到验收记录说明插件已运行，不必刻意制造失败。成功终态例如“验收通过”（`passed`）；`error` 不代表通过。若没有记录或出现错误，查看[安装检查](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#verify-installation)和[排障](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#troubleshooting)。

<details>
<summary>兼容性、依赖服务与历史版本</summary>

0.1.4 已发布为 [GitHub v0.1.4 Release](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4)。本版本声明 DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1` 与 Node.js `^24.22.3 || >=26.13.1`，不支持 DSH `0.2.x`。验收通过 DSH 的 `subagents` 服务与 `spawn` provider 启动独立子 Agent；`verify_task` 通过可选的 `tools` 服务注册；网页状态行还需要网页连接服务。宿主套件在 DSH `0.3.0-rc.5` 上验证；`0.4.0-rc.1` 的兼容、激活与验证记录见[兼容性与验证范围](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#compatibility)。

上一正式版 [v0.1.3](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.3)（2026-12-29）在设置页新增默认开启的“独立验收”开关，并让已开启会话在后续验收时读取保存的验收模型与推理强度；[v0.1.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.2)（2026-12-28）改进回答与修订保留及关键外部操作证据处理；[v0.1.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1)（2026-12-28）新增验收模型与推理强度设置和透明 WebP 插件图标；[v0.1.0](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0)（2026-12-28）提供独立验收、`verify_task` 与共享验收服务。[v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)（2026-12-27）以及更早的 `v0.1.0-beta.1` 至 `v0.1.0-beta.5` 都是 GitHub 预发布版，版本区间、验收机制或文档与正式版不同，只在复现旧行为时使用；逐版说明见[历史版本对照](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#compatibility)。

</details>

<details>
<summary>备选安装方式：GitHub 发布包、命令行和源码构建</summary>

### 备选：安装 0.1.4 GitHub 发布包

从 [v0.1.4 版本页](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4) 将以下两个文件下载到同一目录：

- `dsh-fortisloop-0.1.4.tgz`
- `dsh-fortisloop-0.1.4.tgz.sha256`

在 PowerShell 中计算下载包的 SHA-256 并查看随附校验值：

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.4.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.4.tgz.sha256
```

将 `Hash` 与校验文件中文件名之前的 64 位值逐位比较，忽略大小写。不一致就不要安装。版本页的校验值只适用于从该页下载的资产，不适用于在本机重新打包的文件。

- **桌面或网页界面**：打开 **插件 → 添加插件**，填入宿主机器上下载的 `.tgz` 绝对路径。安装后选择 **立即启用**，不要直接关闭对话框。按界面提示重启。
- **命令行**：见下方“备选安装方式”。

### 备选：通过命令行安装 0.1.4 压缩包

在压缩包所在目录运行以下命令，把 `web` 换成实际使用的非桌面档案：

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.4.tgz
```

若没有 `dsh` 命令，可改用 `npx @deepseek-ai/dsh plugin --profile web add .\dsh-fortisloop-0.1.4.tgz`，先确认所用 CLI 版本兼容。`desktop` 档案请使用桌面应用的插件页。

### 备选：通过命令行使用 npm 渠道

[dsh-fortisloop](https://www.npmjs.com/package/dsh-fortisloop) 也可从 npm 安装；npm 渠道单独更新，可用版本以 [npm 包页](https://www.npmjs.com/package/dsh-fortisloop) 为准，可能晚于 GitHub Release。若要用 npm 包安装到所选档案，把 `web` 换成实际使用的非桌面档案：

```powershell
dsh plugin --profile web add dsh-fortisloop
```

若没有 `dsh` 命令，可改用 `npx @deepseek-ai/dsh plugin --profile web add dsh-fortisloop`，先确认所用 CLI 版本兼容。`desktop` 档案请使用桌面应用的插件页。

### 从源码构建

需要修改源码或自行构建时，还需要 pnpm `11.28.5`。在 PowerShell 中获取源码并构建：

```powershell
git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git
cd DSH-FortisLoop
pnpm install --frozen-lockfile
pnpm build
pnpm pack
```

`pnpm pack` 生成的压缩包与发布资产同名，但重新打包的哈希不保证相同。界面中可改为填入已构建仓库根目录的绝对路径，不是 `dist` 目录；命令行可在生成压缩包的目录使用“备选：通过命令行安装 0.1.4 压缩包”中的命令，把文件名换成生成的压缩包。保留这个目录及构建产物，修改源码后要重新构建。

</details>

## 安装前后发生了什么

主 Agent 仍负责执行任务。它准备停止时，FortisLoop 启动独立验收子 Agent，以独立上下文核对证据。只要验收和反馈预算还有剩余，具体遗漏或证据不足就会触发自动修复反馈；每轮最多 8 次验收、7 条反馈，第八次验收后仍有缺口时只保留结论。`verify_task` 是主 Agent 主动发起的另一条入口，和停止时验收共用同一个验收服务、同一套证据、阶段与预算规则。下面只画停止时自动验收；主动验收见图 3。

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

图中省略了其他插件和中途到达的新输入。多 Agent 协作时，相关子 Agent 及后代仍在工作会暂缓整体验收；根 Agent 处理完子 Agent 的结算结果并再次准备结束当前用户任务轮次时才整体验收，结算通知不当作新的用户需求。验收流程会跳过其他子 Agent 自己的会话、侧聊、没有真实用户输入的定时或目标续跑、已取消或截断的轮次，以及 DSH 已确认正在等待用户回答的轮次；根 Agent 处理子 Agent 结算结果的那种续跑轮次仍可验收，并锚定最近的真实用户任务需求。“符合要求”还须通过本地测试证据门槛；同范围、回答与证据及验收模型与推理强度未变的可靠 `PASS` 可以复用，复用不耗预算。

</details>

## 一次验收的样子

> 修复购物车数量为零时仍收取运费的问题，并运行回归测试。

假设主 Agent 改完代码就回复“已修复”。第一次验收可能显示 `未验证 · 证据不足`。主 Agent 收到反馈后运行 `pnpm test`，再次准备结束时，FortisLoop 会用新记录复验。如果第一次就有足够证据，整轮可能只验收一次。

| 回复中的状态 | 接下来会怎样 |
| --- | --- |
| 正在验收… | 等待模型返回结果。 |
| 验收通过 | 可见证据支持本次核查范围。仍应按项目要求审查变更。 |
| 仍有遗漏 · 需要修复 | 发现具体错误或遗漏。只要验收和反馈预算都还有剩余，就会反馈给主 Agent。 |
| 未验证 · 证据不足 | 还不能确认结果。只要验收和反馈预算都还有剩余，就会要求主 Agent 先验证现有实现。 |
| 需要澄清 · 等待你的回答 | 主 Agent 会收到提问请求。回答后若进入新轮次，验收次数重新计算。 |
| 受阻 · 需要你提供条件或权限 | 查看缺少的条件，决定是否继续。插件不再自动修复。 |
| 独立验收未完成 | 请求、响应解析或反馈投递出错。原流程继续，**不算通过**。查看[错误代码](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#error-codes)。 |

状态行还可像 DSH 的行内活动摘要一样展开：验收期间和完成后，点击状态行下方的验收子 Agent 活动子行（例如“思考”“运行命令”或“读取”），可查看脱敏、限长的推理摘录或工具输入与输出摘要。主 Agent 的修复步骤仍显示在 DSH 原生过程摘要中。

`verify_task` 的调用位置也显示同一种 `FortisLoop` 状态行：先显示 `reviewing`，随后显示终态，文案和可展开活动与停止时验收相同。它不占停止时验收的 8 个槽位，也不成为回复末尾的最后一次停止时验收。验收未启动时不显示行；已启动后验收出错、取消或失效时显示 `error` 终态行，工具返回错误，绝不批准。插件卸载或会话/Agent 销毁会立即清除该行且不复活。

## 两种验收，共享验收服务

**两个入口共用同一个验收服务、独立 verifier 子 Agent、证据与阶段规则、五类业务结论和本地测试门槛。** 业务结论为 `PASS`、`INCOMPLETE`、`UNVERIFIED`、`NEEDS_CLARIFICATION`、`BLOCKED`；`ERROR` 是插件侧失败，不是模型结论。

停止时验收可在预算内反馈缺口，主动验收则通过 `verify_task` 返回结果，不自动反馈。两者共享每轮 8 次验收上限；主动验收的 `PASS` 只覆盖调用时核查的范围，不扩大授权。

<details>
<summary>入口、预算和错误处理的详细区别</summary>

| | 停止时自动验收 | 主动验收 |
| --- | --- | --- |
| 何时发生 | 主 Agent 准备结束一轮，由插件的停止钩子触发；多 Agent 协作时先通过根门控。 | 主 Agent 在需要时直接调用 `verify_task`，可选 `pending_action` 描述待执行操作；需启用且工具服务可用。 |
| 阶段 | 普通停止时以 `completion` 核对完整交付及实际外部操作。 | `pending_action` 明确待执行操作时用于 `pre-action` 核对；操作后复验需实际执行证据。待执行操作及依赖效果本身不算遗漏。 |
| 谁来验收 | 通过 `subagents` 服务及 `spawn` provider 启动独立 verifier 子 Agent。它继承宿主原本的工具权限与运行权限，隔离作用域只隐藏控制工具以及已知写入/管理操作/代理委派/媒体生成等工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`；只读检查是提示词约束，不是沙箱。它按每项需求使用最小充分证据，已有材料足够时直接判定且允许零工具；仅对未满足的需求或实质缺证要求补证或修复，不会仅为证明索取文件、报告或权限或要求重复已有回答。 | 同一个验收服务、同一个独立 verifier 子 Agent 与工具边界，同一套只读提示约束、最小充分证据规则、本地测试门槛和五类结论。 |
| 结果怎样交付 | 发布 `reviewing`、`passed` 等状态；`INCOMPLETE`/`UNVERIFIED` 在预算内自动 steer 同一主 Agent，修复后在下一次停止时复验。 | 作为工具结果返回五字段结论：`verdict`、`summary`、`evidence`、`issues` 与 `clarifications`；不自动 steer。`PASS` 只覆盖本次核查的任务范围与该时刻的证据，不是任务完成，也不扩大原授权。 |
| 合流与复用 | 同任务同范围已有验收在途时等待共享结果，不重复启动、不重复发反馈；可靠且未变的 `PASS` 可以复用。合流与复用不耗验收次数。 | 同范围已有停止时或另一主动验收在途时合流并收到同一结论；在途的第八次验收也允许合流。可靠 `PASS` 复用需需求、范围、工作区、相关执行证据、助手回答与修订、外部操作状态指纹以及验收所用模型与推理强度的标识一致且仍有效；否则重新验收。 |
| 显示、日志与预算 | 显示 `FortisLoop` 状态行，写状态日志与 metrics；只有真正启动验收才消耗每轮 8 次验收预算的 1 次；7 条自动修复反馈只在成功投递时计数。 | 在 `verify_task` 的调用处显示同一文案与展开活动的 `FortisLoop` 行，写同一状态日志与 metrics；与停止时验收共享每轮 8 次验收上限，**从不自动 steer**，不消耗 7 条自动修复反馈。 |
| 未启动、错误或取消 | 按既有规则跳过、暂缓、发布 `error` 或取消，不发布 `PASS`。 | 权限不符、工具被禁用、在途验收无法合流、预算耗尽、等待用户或门控暂缓时不启动：工具返回 `isError`，不发状态，也不耗预算。同范围可合流；不同范围或已封存、失效的在途验收不能合流。已开始后遇到错误、取消或失效时发布 `error` 并返回工具错误；已开始的尝试不退次数。卸载或会话/Agent 销毁时立即清除状态与历史，工具仍返回错误。 |

每轮最多 8 次真实验收与 7 条自动反馈是分别计数的共享上限。用尽 7 条自动反馈不影响第 8 次验收；用尽验收预算后，新的 `verify_task` 请求即使存在缓存也返回预算耗尽错误，不返回 `PASS`。停止时入口在预算内只对 `INCOMPLETE`/`UNVERIFIED` 自动 steer；`verify_task` 的 `INCOMPLETE`/`UNVERIFIED` 只把问题交回主 Agent，由它自行修复、补证或再次调用。`NEEDS_CLARIFICATION` 复用同一澄清记录并等待回答；被停止时与主动验收合流时，不向主 Agent 另发自动反馈。

`verify_task` 是唯一的主动验收入口；可以无参调用，也可提供字符串 `pending_action` 描述待执行操作、目标和预期影响。它不是授权或执行证明，模型与推理强度仍来自 FortisLoop 设置或当前会话，不能按次指定。普通子 Agent、侧聊与 verifier 子 Agent 看不到这个控制工具，调用会被拒绝。主 Agent 可通过标准工具调用或其 PTC 程序内调用它。缺少可选的 `tools` 服务时不注册工具。配置为 `enabled: false` 或运行时关闭后，已注册的工具返回禁用错误、不返回 `PASS`，检查说明停止注入，新验收与自动反馈停止，已经启动的验收仍按启动时的设置完成；若宿主有网页连接服务，状态路由仍注册，禁用时返回 `{ status: null, history: [] }`。

这些规则仍是提示词软约束：插件不拦截实际工具调用或不可逆操作。`verify_task` 不替代停止时验收；停止时验收仍覆盖全部有效要求。范围、需求、执行证据、外部操作状态或验收模型/推理强度变化后，旧的 `PASS` 不能当作新状态的通过，需要重新验收。

</details>

### <a id="irreversible-actions"></a>遇到不可逆操作怎么验收？

> 发布版本、部署上线、对外发送等操作难以撤回。

启用时，主 Agent 的说明要求它在执行这类操作前直接调用 `verify_task`。可用 `pending_action` 描述具体操作、目标和预期影响，验收按 `pre-action` 核对；同类历史成功不证明当前操作已执行。待执行操作本身不算遗漏或缺失交付；它核对前置条件、授权、测试与就绪状态，不要求操作已经执行。只有工具成功返回且 verdict 为 `PASS`，才可在你的原授权内执行已核查的操作；`PASS` 不是任务完成，也不批准改变后的操作或更广范围。工具错误、取消、不可用，或 `INCOMPLETE`、`UNVERIFIED`、`NEEDS_CLARIFICATION`、`BLOCKED` 都不批准。`INCOMPLETE` 时先修复后重新调用；`UNVERIFIED` 时先补齐证据；`NEEDS_CLARIFICATION` 时向用户提问并在回答后重新调用；`BLOCKED`、工具错误、取消或不可用时暂停。沉默不是同意。自动触发发布的版本标签，也必须在推送前取得 `PASS`。

<details>
<summary>不可逆操作的验收流程图</summary>

```mermaid
flowchart TD
    A([难以撤回的操作：发布版本、部署上线、对外发送等]) --> B[主 Agent 直接调用 verify_task<br/>可选 pending_action 描述操作、目标和影响<br/>待执行操作不算遗漏或缺失交付]
    B --> C[FortisLoop 托管验收：同一验收服务与独立 verifier 子 Agent<br/>调用工具处显示 FortisLoop 状态行]
    C --> D{成功返回 verdict:PASS<br/>且仍在原用户授权内？}
    D -->|是| E[执行已授权的操作]
    D -->|否：非 PASS、工具错误、取消或不可用| P([暂停 · 不执行操作<br/>修复、补证或澄清后再次 verify_task])
    E --> F{操作后复查要求修改？}
    F -->|否| G([在普通对话中说明结果])
    F -->|是| H[暂停自动返工 · 说明已执行的操作、问题与拟议修复]
    H --> I{用户明确同意？}
    I -->|否| Q([保持暂停 · 不返工也不重复操作])
    I -->|是：只覆盖已说明的修复| J[只修复已说明的问题]
    J --> K{需要再次发布、部署或发送？}
    K -->|否| N[操作后需要增量复验时再次调用 verify_task<br/>停止时验收仍会覆盖全部有效要求]
    K -->|是| L([另行明确授权 · 不自行升版或重发])
    N --> G
    C -.-> M[共享每轮 8 次验收与 7 条自动修复预算<br/>同范围合流 · 可靠 PASS 复用不计预算<br/>不自动 steer · 仅主 Agent 可用 · 提示词不拦截实际工具]
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,D,E,F,I,K base
    class C review
    class H,J,N retry
    class G,P,Q,L,M endNode
```

</details>

`post-action` 复验必须依据该操作的实际执行证据，不能把操作前 `PASS` 当作执行证明；停止时仍核对所有有效需求与要求实际执行的外部步骤。如果后续复查要求修改，即使停止时验收也在要求修复，主 Agent 应先暂停返工，说明已执行的操作、问题和拟议修复，并询问你是否继续。在得到明确同意前，不改动，也不重复该操作。你的同意只覆盖说明过的修复。再次发布、部署或发送需要另行明确授权；不得自行升版重发。上述规则由主 Agent 按提示遵守，插件不拦截实际工具调用或不可逆操作。

### <a id="parallel-agents"></a>多个 Agent 并行怎么验收？

多 Agent 协作时，本插件的整体验收只属于根 Agent 的停止边界：

<details>
<summary>多 Agent 验收门控流程图</summary>

```mermaid
flowchart TD
    A([根 Agent 准备结束当前用户任务轮次]) --> B{停止的是根 Agent？}
    B -->|否：子 Agent 或嵌套子 Agent 自己结束| Z([不触发整体验收])
    B -->|是| C{相关子 Agent 或后代仍在工作？<br/>运行、启动中、结算中、外部运行<br/>空闲驻留、已完成、失败、已取消不阻塞}
    C -->|是| W([暂缓 · 不调用验收模型<br/>不消耗验收或反馈次数])
    C -->|否| D{根 inbox 仍有未处理的<br/>subagent-settled 或 agent-message？}
    D -->|是| W
    D -->|否| V[启动一次整体验收<br/>依据根答复、根会话与工作区，不聚合子 Agent 自己的证据]
    W --> G[等待 DSH 结算通知]
    G --> S[根 Agent 接收并处理结果 · 汇总到最终答复]
    S --> A
    V --> I{验收期间相关子 Agent 的新结果使依据变化？}
    I -->|是| J[丢弃过期结果 · 已用次数不退<br/>等根 Agent 处理新结果后重新验收]
    J --> S
    I -->|否| K{整体验收通过？}
    K -->|是| P([整体验收通过 · 显示 FortisLoop 行])
    K -->|否| R[按现有反馈、复验与预算规则处理]
    R --> A
    classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63
    classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46
    classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C
    classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447
    class A,B,C,D,G,S,I,K base
    class V,P review
    class J,R retry
    class Z,W endNode
```

</details>

- 只有根 Agent 准备结束当前用户任务轮次时才可能触发整体验收。子 Agent 或嵌套子 Agent 自己结束，不触发整体验收。
- 相关子 Agent 及后代仍在工作（运行、启动中、结算中，或外部运行）时暂缓；根 Agent 的 inbox 里还有未处理的 `subagent-settled` 或 `agent-message` 结果时也暂缓。暂缓时不调用验收模型，也不消耗验收或反馈次数。
- 等 DSH 发出结算通知，根 Agent 接收、处理子 Agent 的结果并汇总到自己的最终答复，再次准备结束这一轮时，才启动一次整体验收。多个子 Agent 同时或先后结束时，只在稳定的结束边界触发**一次**整体验收；不会由每个子 Agent 各自触发，也不会重复验收。
- 空闲驻留、只在等待后续输入的子 Agent 不算工作；已完成、失败或已取消的子 Agent 不阻塞验收。等待用户回答的本地子 Agent 在 DSH 仍可能报告 `running`，会延迟整体验收，但不会锁住界面，也不构成死锁；其余限制见[架构](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.md#multi-agent-gate)。
- 验收期间，如果相关子 Agent 产生新结果使依据发生变化，插件会丢弃过期结果（已开始的验收不退次数）。等根 Agent 处理新结果并再次准备结束时，才按现有机制重新验收。
- 整体验收依据根 Agent 的回答及修订、根会话记录和工作区，不聚合子 Agent 自己的工具或测试记录。验收不合并子 Agent 自己的证据，也不把结算通知当作新的用户需求。
- `verify_task` 在启动前也通过同一门控：相关子 Agent 或后代仍在工作、根 inbox 还有未处理的结算消息时，工具返回 `isError` 且不批准，不发状态也不耗预算。主动验收开始后同样受 `isCurrent()` 复核与失效机制约束；已开始的尝试不退次数。

上述门控决定停止时自动验收何时触发，也约束 `verify_task` 能否启动；它不改变两个入口共享的每轮 8 次验收与 7 条自动修复反馈上限、`enabled` 配置、权限或阶段规则。门控只在 DSH `0.3.0-rc.5` 上实证，DSH API 不可用时的回退等限制见[架构](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.md#multi-agent-gate)和[使用指南](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#proactive-vs-passive)。

## 配置

插件包启用时，`enabled` 默认为 `true`；旧的 `timeoutMs` 已忽略。验收模型与推理强度可在 DSH 的 **设置 → FortisLoop** 页选择：未设置时各自跟随当前会话，清除选择即恢复跟随；模型可位于任一已配置的提供方，推理强度包括显式的 `off`（关闭推理）。更改后对新验收生效，不需要重启插件，也不会清空验收预算或状态。无需在插件配置中填写 API 密钥。

`enabled` 是插件开关（布尔值），可在设置页通过“独立验收”更改并保存；配置文件中的 `acceptanceModel` 与 `acceptanceReasoningEffort` 可分别覆盖验收模型和推理强度，格式与生效规则见[使用指南的配置说明](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#configuration)。验收没有插件设置的超时或截止时间，提供方响应慢时，结束本轮也会变慢。

<a id="disable"></a>

## 关闭方式

要停用整个插件包，在 **插件** 页面关闭它。要保留插件加载但暂停验收，打开 **设置 → FortisLoop**，关闭 **独立验收** 并保存。也可以将以下条目合并到目标档案的 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 列表中，保留其他插件的条目：

```yaml
- id: fortisloop
  config:
    enabled: false
```

配置为 `enabled: false` 时不注入检查说明；在提供 `tools` 服务时，`verify_task` 仍保持注册，但调用返回禁用错误（不是 `PASS`）。关闭后，新验收与自动反馈停止；已经启动的验收不强制终止，完成后仍可显示结果，重新开启保留本轮预算。若宿主有网页连接服务，状态路由仍注册并可访问，禁用时只返回 `{ status: null, history: [] }`。手动修改补丁后需热重载或重启；设置页保存的更改在现有会话的下一次验收生效。参见[配置示例](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#configuration)或[卸载步骤](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#uninstall)。

该覆盖项只包含 `enabled`，会替换 `fortisloop` 行的整个 `config`；如果之前通过设置页保存过验收模型或推理强度，它们会被清除并恢复跟随当前会话。需要保留时，在 `config` 中一并写上 `acceptanceModel` 和/或 `acceptanceReasoningEffort`。

## 费用与隐私

每次验收（停止时或 `verify_task`）默认使用当前会话的提供方、模型与推理强度；若在 **设置 → FortisLoop** 中选择了验收模型或推理强度，则使用所选设置，未设置的那一项仍跟随当前会话。验收会启动一个独立验收子 Agent，以固定验收指令和筛选后的证据进行核对。子 Agent 在继承宿主原本的工具权限与运行权限的同时，隔离作用域只隐藏 `verify_task` 控制工具和已知会写文件或配置、执行管理操作、委派代理或生成媒体等无关工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`。只读检查是提示词约束，**不是插件强制的只读沙箱**。主 Agent 补测或修复时还会产生自己的模型和工具开销。更改验收模型会把请求中的任务材料发往所选提供方，请确认该提供方允许接收这些内容。澄清占一次验收，不占自动修复次数。

请求可能包含工具输出和工作区文件。短内容可能完整发送，脱敏不能保证移除所有秘密；如项目不允许发送这些材料，请先停用插件。[数据边界与完整说明](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.md#data-boundaries)

<details>
<summary>请求内容、隔离与缓存细节</summary>

以下回答收集方式及 64,000 字符限制自 0.1.2 起适用；见[更新日志](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CHANGELOG.md)。

请求可能包括跨轮需求、澄清问题、工具参数与输出、工作区文件内容，以及当前任务的多条助手回答与修订（`assistantResponse`）。`assistantResponse` 是实际主回答的有序内容，不按任务类别过滤；单条无工具调用回答保留原文，无回答时为空字符串；混合普通工具调用的公开文本可能包含进度并标 ` | with-tool-call`，由 verifier 按语义识别有效交付；混合文本或多条回答按时间顺序以 `<<<FORTISLOOP_RESPONSE N>>>` 边界保留，明确复验反馈或控制结果后的回答可带 ` | after-review`。

原文不改写、不裁剪并整体脱敏；超过 64,000 字符时该次验收以内部错误结束，不会悄悄截断。

解释、进展说明或完成声称不会覆盖仍满足需求的原交付，显式修订替代被修订版本。它和文件、日志、工具产物一样是不可信数据，不具有指令权威，不能扩大授权，也不能替代外部动作、测试、文件或发布所需的客观证据。

宿主或插件在传递中裁剪、丢失的材料本身不构成需求缺口，不会因此要求主 Agent 重写或重发，也不会当作通过；只有用户需求真正需要且仍无法确认的证据才可能返回 `UNVERIFIED`。插件不转发主 Agent 的推理过程。**短内容可能完整发送，脱敏不能保证移除所有秘密。** 如果项目不允许发送这些材料，请在处理前停用插件。详见[数据边界](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.md#data-boundaries)。

验收子 Agent 的系统与指令上下文经过精简：与当前验收无关的项目指令（如 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`.cursorrules`）、开发专用预设、进度/计划/委派提示和插件重复注入不会进入 verifier；宿主的安全与权限约束、验收判定协议和检查工具保留。

verifier 不主动读取项目指导，除非用户明确要求或核对需求确实需要；需要时它可以把该文件当作数据按需读取。按需 skill 工具仍可用，但其目录与自动注入不进入 verifier。主 Agent 与普通子 Agent 不受此精简影响。

这是指令上下文与工具清单的隔离，不是文件访问沙箱或权限隔离：verifier 使用主 Agent 的工作目录，实际读取权限由宿主和继承的工具决定，插件不新增跨项目访问控制。

验收提示词采用缓存友好的组织方式：固定的验收系统说明由隔离作用域注入 verifier；首条用户消息是序列化后的材料，按确定性的字段顺序排列，稳定的需求在前，随后是澄清、范围、上一次未解决项、截断标记、不可逆操作状态、工具证据、工作区变更、文件产物，以及末尾始终存在的 `assistantResponse`，可选部分按需省略；轮次、尝试次数、会话 ID、时间戳、预算和缓存指纹等元数据不进入模型输入。

回答与修订的完整文本参与本地证据指纹，回答或复验后的补充变化后旧 `PASS` 不复用（仅 `verify_task` 控制调用不改变回答指纹）。FortisLoop 日志会报告验收的缓存读取/写入 token 与汇总命中率。

实际缓存是否命中由当前模型提供方决定；DSH 子 Agent 自身的系统提示与工具上下文另由宿主决定，每次验收仍是新的独立子 Agent，**不保证命中**，也不依赖缓存来判断结果。可靠 `PASS` 的复用只依据上述范围和指纹校验，不依赖提供方缓存。

</details>

## 常见问题

**在哪里看到 FortisLoop 状态？** 网页对话的回复中有验收行，需要 DSH 网页连接服务。无界面运行时查看 [DSH 进程日志](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#logs-and-diagnostics)。

**`verify_task` 会显示 FortisLoop 状态行吗？** 会。主 Agent 成功启动验收后，调用该工具的位置会显示与停止时验收相同文案、同样可展开活动的 `FortisLoop` 状态行，包括 `reviewing` 和随后的终态。它使用同一个验收服务、同一个 verifier 和同一条状态路由，共享每轮 8 次验收预算，也写同一状态日志与 metrics。未启动时工具返回 `isError`，不显示行，也不耗预算。调用可不带参数，也可使用 `pending_action` 描述待执行操作。已启动后的错误产生 `error` 终态行与工具错误，绝不批准。这次验收从不自动 steer；`PASS` 只覆盖本次核查范围与该时刻的证据，不是任务完成。

**为什么这次没有重新启动验收却得到了 `PASS`？** 同任务同范围已有验收在途时，请求会合流并共享结论；如果需求、范围、工作区、相关执行证据、助手回答与修订、外部操作状态指纹以及验收所用模型与推理强度的标识都一致且仍有效，最近的可靠 `PASS` 也可以直接复用。合流与复用不消耗验收次数，也不发布新状态或日志。指纹缺失、不可靠或变化，出现新的执行证据，回答或复验补充变化，模型或推理强度改变，或者用户要求的不可逆操作已有成功执行记录时，会重新验收。

**验收会读取别的项目吗？** 插件只从当前根会话的任务与工作区选取证据，`PASS` 的复用按会话与项目根目录隔离；没有可靠工作区或身份信息时不跨边界复用。它不提供项目文件沙箱：verifier 继承主 Agent 的工作目录、工具和运行权限，基础权限决定它实际能读取什么，跨项目运行时隔离尚未实测。需要严格隔离时，请使用宿主的工作区与权限设置。

**明明跑过测试，为什么仍未验证？** 识别到测试要求后，插件检查最后一次已识别修改之后的最新测试记录。修改前的结果、未识别的自定义命令或仅有文字声明都可能不够。见[测试证据](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md#test-evidence)。

**怎么稳定复现反馈和复验？** 真实模型可能第一次就完成任务。可运行[宿主测试](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CONTRIBUTING.md#tests-and-checks)，或查看[离线评测](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/eval/offline/README.md)中的脚本化用例。

## 文档导航

[使用指南](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/usage.md) · [插件详情](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/DETAIL.md) · [架构与协议](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/docs/architecture.md) · [贡献指南](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CONTRIBUTING.md) · [更新日志](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/CHANGELOG.md) · [MIT 许可证](https://github.com/Vikrant-Aleph/DSH-FortisLoop/blob/main/LICENSE)
