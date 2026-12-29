# DSH-FortisLoop 使用指南

简体中文 | [English](usage.en.md)

FortisLoop 在主 Agent 准备结束普通对话时，启动独立子 Agent 核对需求和执行证据。发现遗漏或证据不足时，在预算内可让同一个主 Agent 处理并复验。主 Agent 也可调用 `verify_task` 主动发起核对，可选 `pending_action` 字符串描述待执行操作。两种入口共享每轮最多 8 次验收；停止时入口最多发送 7 条自动修复反馈。

**开始前请注意：**验收会增加模型用量和等待时间，任务材料可能发送给所选提供方；只读检查是提示词约束，不是沙箱。`PASS` 不保证结果正确，插件也不拦截不可逆操作。先查看[费用与隐私](#cost-and-privacy)及[验收限制](#limits)。

| 想做什么 | 从这里开始 |
| --- | --- |
| 安装后试用 | [选择版本](#compatibility) → [安装](#install) → [验证安装](#verify-installation) |
| 理解结果或修改设置 | [状态与下一步](#status-and-logs) · [配置](#configuration) |
| 没有结果或想停止使用 | [排障](#troubleshooting) · [日志](#logs-and-diagnostics) · [卸载](#uninstall) |

[选安装包](#compatibility) · [安装](#install) · [验证安装](#verify-installation) · [看验收结果](#status-and-logs) · [改配置](#configuration) · [排障](#troubleshooting) · [查日志](#logs-and-diagnostics) · [费用与隐私](#cost-and-privacy) · [验收限制](#limits) · [卸载](#uninstall)

## <a id="compatibility"></a>选择安装包与版本兼容性

当前 GitHub 正式版为 [v0.1.4](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4)，下面的 GitHub 下载命令使用此版本。npm 渠道单独更新，实际版本以 npm 包页或安装结果为准。版本变化见[更新日志](../CHANGELOG.md)。

[dsh-fortisloop](https://www.npmjs.com/package/dsh-fortisloop) 可从 npm 获取；npm 渠道单独更新，可用版本以 [npm 包页](https://www.npmjs.com/package/dsh-fortisloop) 为准。GitHub 压缩包可作为备选，下载后请核对校验值。历史正式版包括 [v0.1.3](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.3)（2026-12-29）、[v0.1.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.2)（2026-12-28）、[v0.1.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1)（2026-12-28）与 [v0.1.0](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0)（2026-12-28）。`v0.1.0-beta.1` 至 `v0.1.0-beta.6` 是更早的 GitHub 预发布版，机制或兼容范围与正式版不同，只在复现旧行为时使用。

| 来源 | DSH 要求 | 验收机制与适用场景 |
| --- | --- | --- |
| [v0.1.4 正式版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4)（2026-12-30） | `^0.3.0-alpha.1 \|\| >=0.4.0-alpha.1` | 当前正式版。`verify_task` 支持可选 `pending_action` 描述与操作前核对；DSH Chat 模式按会话自动跳过验收；修正同类历史操作与裁剪操作历史造成的误判。 |
| [v0.1.3 正式版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.3)（2026-12-29） | `^0.3.0-alpha.1 \|\| >=0.4.0-alpha.1` | 历史正式版。设置页新增默认开启的“独立验收”开关；已开启会话在后续验收时读取保存的模型与推理强度。 |
| [v0.1.2 正式版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.2)（2026-12-28） | `^0.3.0-alpha.1 \|\| >=0.4.0-alpha.1` | 历史正式版，保留回答与修订并改进关键外部操作证据处理。 |
| [v0.1.1 正式版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1)（2026-12-28） | `^0.3.0-alpha.1 \|\| >=0.4.0-alpha.1` | 历史正式版。在 v0.1.0 的独立验收、`verify_task`、共享验收服务与多 Agent 门控基础上，新增验收模型与推理强度设置（未设字段跟随当前会话、支持显式 `off`、热生效及旧 `PASS` 失效）和透明 WebP 插件图标。 |
| [v0.1.0 正式版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0)（2026-12-28） | `^0.3.0-alpha.1 \|\| >=0.4.0-alpha.1` | 历史正式版。独立 `spawn` 子 Agent 验收，主动与被动共用验收服务与 `FortisLoop` 状态行；含无参数 `verify_task`、同范围合流、可靠 `PASS` 复用、阶段与入口无关的前置/操作后复验，以及多 Agent 协作下的门控。 |
| [v0.1.0-beta.6 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)（2026-12-27） | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | `v0.1.0` 的最后一个预发布版。独立子 Agent 被动验收、多 Agent 门控，以及只提示主 Agent 自行调用普通独立子 Agent 的操作送审；**不含** `verify_task` 和共享验收服务的主动验收。 |
| [v0.1.0-beta.5 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.5)（2026-12-27） | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | 相同独立子 Agent 机制，修正了 `0.1.0-beta.4` 的版本归因文档。 |
| [v0.1.0-beta.4 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.4)（2026-12-27） | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | 相同机制，包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化。 |
| [v0.1.0-beta.3 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3)（2026-12-27） | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | 相同机制，但保留旧排障说明并包含完整 Mermaid CLI 开发依赖。 |
| [v0.1.0-beta.2 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2)（2026-12-27） | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | 共享 `llm` 的直接请求、旧预算。 |
| [v0.1.0-beta.1 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1)（2026-12-26） | 仅 `0.3.0-rc.5` | 较早的构建，旧验收流程、旧图标和 `.zh-CN.md` 中文文档。 |

### 核对运行环境和验证记录

用 `dsh --version` 查看将要使用的 CLI 版本。插件声明支持 DSH `^0.3.0-alpha.1 || >=0.4.0-alpha.1`：最低为 `0.3.0-alpha.1`，保留 `0.3` 系列与 `0.4.0-alpha.1` 的兼容区间，并从 `0.4.0-alpha.1` 起默认兼容所有后续版本（包括 `0.4.0-rc.1`）。声明兼容不代表每个版本都经过完整实测，也不支持 `0.2.x`。已发布的 `v0.1.0-beta.6` 等预发布资产保留各自历史区间（`v0.1.0-beta.6` 为 `^0.3.0-alpha.1 || 0.4.0-alpha.1`）。

| DSH 版本 | 项目记录的验证范围 |
| --- | --- |
| `0.3.0-rc.5` | 当前宿主集成套件以脚本化模型响应运行，最近一次本地记录见[兼容性与验证范围](architecture.md#compatibility)。脚本化通过不代表真实提供方的通过率。 |
| `0.3.0-alpha.1`、`0.3.0-rc.1`、`0.4.0-alpha.1` | 有较早的安装和运行验证记录，未用当前整套测试逐版本复跑。 |
| `0.4.0-rc.1` | release 在运行中的 DSH 上用官方 CLI 离线安装 0.1.0 `.tgz`（确认为非 junction 解包），Standard 与 PTC 两种模式均注册并在本地运行成功；完整宿主套件与完整 Windows GUI 交互未在该版本验证。 |
| `0.4.0-rc.1` 之后的版本 | 声明默认兼容；未逐版实测，完整宿主套件仍固定在 `0.3.0-rc.5`。 |
| `0.2.x` | 不在声明范围内；没有运行验证。 |

插件要求 Node.js `^24.22.3 || >=26.13.1`（不含 Node 25）。项目在 Windows 上使用 Node.js 24.22.3 和 pnpm 11.28.5 验证；运行时代码没有按操作系统分支，但这里不推断其他平台的结果。`packageManager` 固定的 pnpm 11.28.5 用于开发和安装，插件运行时不依赖 pnpm。

## 术语速查

- **轮次（turn）**：一条真实用户输入驱动的主 Agent 执行区间；每轮的验收和自动反馈上限独立计算，轮次结束即释放任务计数。新轮次不因切换验收入口、`verify_task` 的 `PASS` 或不可逆操作而重置。
- **任务（task）**：当前仍然有效的需求与澄清上下文；澄清的已答/待答记录按会话跨轮保留，必要时从较早的需求轮次恢复原任务范围。
- **Profile / `$DSH_HOME/profiles/<name>/cordis.patch.yml`**：DSH 的配置档案与插件配置入口；`desktop` 用于桌面应用，`web` 用于普通网页/命令行档案，两者独立。
- **`subagents` / `spawn`**：DSH 的子 Agent 服务及进程内启动提供方。每次真实验收由它创建全新子 Agent，子 Agent 默认继承主 Agent 的预设、模型路线与推理强度及宿主允许的工具边界；FortisLoop 设置可为验收单独覆盖模型和推理强度。隔离作用域只隐藏控制工具和已知写入/管理操作/代理委派/媒体生成等工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`。
- **`verify_task`**：仅主 root Agent 可用的验收工具，支持无参或可选 `pending_action` 字符串；Native 工具调用与主 Agent 的 PTC 程序内调用均可，普通子 Agent、侧聊和 verifier 子 Agent 看不到它。
- **`agent.steer()`**：停止时入口向同一个主 Agent 追加源类型为 `fortisloop-review` 的消息；它不是新的用户授权，也不计入需求。
- **阶段（stage）**：`completion`（交付核对）、`pre-action`（不可逆操作前的授权与就绪核对）或 `post-action`（操作后的增量复验），取决于待执行描述和实际执行证据。
- **Web Connection**：DSH 的网页连接服务，只有它存在时才注册状态路由；没有它仍可通过进程日志观察验收。

## <a id="install"></a>安装与加载

安装会影响所选配置档案中的所有会话。只安装可信来源的插件：宿主插件在 DSH 进程中运行。启用后，验收可能向会话的模型提供方发送工具输出和文件内容，详见[费用与隐私](#cost-and-privacy)。

验收需要可用的模型路由，默认跟随当前会话；也可在 **设置 → FortisLoop** 单独选择，见[配置](#configuration)。切换已安装的旧版或同名本地构建前，先备份原包和配置，再按[卸载](#uninstall)移除旧包。

| 需要什么 | 缺少时 |
| --- | --- |
| `subagents` 服务和 `spawn` provider | 无法启动独立 verifier，显示 `request-failed`，不会换请求路径。 |
| 可选的 `tools` 服务 | 不注册 `verify_task`；主 Agent 的短提示不会承诺该工具。 |
| 网页连接服务 | 不显示网页状态行；无头模式可查日志。 |

插件没有必选服务依赖（`inject = []`）。verifier 继承主 Agent 的工具和运行权限；隔离只隐藏控制工具及已知写入、管理、委派和媒体生成工具，保留 read/search/shell、按需 skill、未知第三方工具、PTC `run_code`，以及 goal、schedule、timeline 等只读查询入口。权限边界见[费用与隐私](#cost-and-privacy)。

### 从 GitHub 安装 v0.1.4 压缩包（备选）

从 [v0.1.4 发布页](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4) 下载 `dsh-fortisloop-0.1.4.tgz` 和 `dsh-fortisloop-0.1.4.tgz.sha256`，放在同一目录。在下载目录用 PowerShell 核对：

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.4.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.4.tgz.sha256
```

将 `Hash` 与校验文件开头的 SHA-256 逐位比较（忽略大小写）。不一致就不要安装。匹配后，**桌面或网页界面**可打开 **插件 → 添加插件**，填入下载的 `.tgz` 的绝对路径，安装后点 **立即启用**；直接关闭对话框会让插件保持关闭。**命令行**按[安装压缩包](#cli-install)操作。按界面提示决定是否重启。

### 使用 npm 渠道（可选）

[dsh-fortisloop](https://www.npmjs.com/package/dsh-fortisloop) 可从 npm 安装；版本以 [npm 包页](https://www.npmjs.com/package/dsh-fortisloop) 为准，可能晚于 GitHub Release。在桌面应用或网页界面中，打开 **插件 → 添加插件**，输入包名 `dsh-fortisloop` 后点击 **安装**；使用 npm 镜像时，先在对话框中选择对应的安装源。安装完成后按界面提示选择 **立即启用** 或 **完成**。也可以改用命令行安装 npm 上可用的版本，把 `web` 换成实际使用的非桌面档案：`dsh plugin --profile web add dsh-fortisloop`；没有 `dsh` 命令时使用 `npx @deepseek-ai/dsh plugin --profile web add dsh-fortisloop`。这一步需要联网并能访问 npm registry（或你选择的镜像）。`desktop` 档案请使用桌面应用的插件页。

### 从本地源码构建

需要自行修改或验证源码时，在仓库根目录用 PowerShell 运行下面的命令。任一步失败就先停下排查，避免安装上次构建留下的同名包：

```powershell
pnpm install --frozen-lockfile
pnpm build
```

- **桌面应用或正在运行的网页应用**：打开 **插件 → 添加插件**，填入 DSH 宿主机器上这个仓库根目录的绝对路径（不是 `dist`）。安装完成后点 **立即启用**；直接关闭对话框会让插件保持关闭。按界面提示决定是否重启。目录安装会链接到该目录，需保留目录及构建产物；修改源码后要重新构建。
- **通过命令行安装到普通配置档案**：继续在仓库根目录运行 `pnpm pack`，确认生成了新的 `.tgz`，再按[命令行安装](#cli-install)操作。

桌面应用使用保留档案 `desktop`，与 `web` 相互独立。建议用桌面应用的插件页。npm 版 CLI 不能管理 `desktop`；若用桌面应用附带的命令管理该档案，须先启动应用完成初始化，再完全退出应用。

### 安装更早的预发布版

仅在需要复现旧行为时使用。`v0.1.0-beta.6` 至 `v0.1.0-beta.1` 可从各自[发布页](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases)下载相应 `.tgz` 和 `.tgz.sha256`，按同目录哈希方式核对后安装，并查阅随包文档。它们没有 `verify_task` 或共享验收服务。

### <a id="cli-install"></a>命令行安装压缩包

在所选压缩包的目录中运行。下文用 `web` 举例，其他普通配置档案请把所有命令中的 `web` 换成同一个档案名。

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.4.tgz
dsh --profile web --dump-config
```

POSIX shell 用 `./dsh-fortisloop-0.1.4.tgz`；从其他目录安装时用绝对路径。安装本地构建或旧包时，将文件名换成对应文件即可。第一条命令让 DSH 在该档案中通过 pnpm 安装并选中新插件包。第二条只预览合成配置，查找同一条目下的 `id: fortisloop` 和 `name: dsh-fortisloop`。不要公开完整配置输出。`--dump-config` 不适用于 `desktop`。

安装成功后，启动或重启相应的 DSH 进程（例如 `dsh web`）。

## <a id="verify-installation"></a>验证安装：发一条不改文件的请求

1. 有网页界面时，在 **插件 → 已安装插件** 中确认 DSH-FortisLoop 及其 `fortisloop` 行已启用。列出包名或看到配置行，只说明安装或配置已保存。
2. 在同一档案中新建 Agent 模式对话，发送：“请把 Good morning 翻译成法语，只回复译文。”这条请求会使用模型，可能产生费用。
3. 查看助手回复中的 `FortisLoop` 行。可能短暂显示 `正在验收…`，随后显示例如 `验收通过`。请求很快时可能只看到结果。无头模式请在 [DSH 进程日志](#logs-and-diagnostics)中查找同一会话、同一轮的 `state=reviewing` 和后续状态。

看到 `passed`、`incomplete`、`unverified`、`needs-clarification` 或 `blocked`，说明验收已完成。`error` 表示流程启动过但未完成；没有状态时按[排障](#troubleshooting)检查。真实模型不保证给出某个结论，也不一定触发自动修复。要确认 `verify_task` 可用，可让主 Agent 在回复前调用它；页面应在调用处显示 `FortisLoop` 行。

## <a id="status-and-logs"></a>你会看到什么：按结果决定下一步

网页和桌面应用在助手回复中显示停止时验收的结果，也在主 Agent 调用 `verify_task` 的位置显示主动验收的同一 `FortisLoop` 状态行（相同文案与可展开活动）。发生复验时，主 Agent 的操作仍在 DSH 原生过程摘要中，最后一次结果显示在回复末尾。插件不会改写已经输出的回答。若一行显示不全，可将鼠标悬停在该行上查看提示。

| 界面文案 | 日志 `state` | 怎么处理 |
| --- | --- | --- |
| `正在验收…` | `reviewing` | 正在尝试独立验收。等结果；不必重复发送任务。 |
| `验收通过` | `passed` | 模型认为现有证据支持本次核查范围。重要改动仍需自行核对。 |
| `仍有遗漏 · 需要修复` | `incomplete` | 有明确遗漏或错误。查看具体缺口，等主 Agent 处理；若第八次验收后仍有遗漏，再新开一轮指出剩余问题。 |
| `未验证 · 证据不足` | `unverified` | 先核实已有实现。若缺少测试记录，请主 Agent 在最后一次修改之后运行相关测试。 |
| `需要澄清 · 等待你的回答` | `needs-clarification` | 回答主 Agent 的问题。若它没有提问，可按状态行中的问题直接回复。 |
| `受阻 · 需要你提供条件或权限` | `blocked` | 查看阻塞原因和解除条件。通过安全渠道配置所需权限或资源，再发起新一轮。不要在对话中粘贴密钥。 |
| `独立验收未完成` | `error` | 原流程继续，不算通过，也不会自动重试。到日志中查[错误代码](#error-codes)。 |

每个任务在同一轮内最多 8 次验收和最多 7 条自动修复反馈，两者分别计数：

| 事件 | 预算如何计算 |
| --- | --- |
| 实际启动验收 | 消耗 1 次；之后取消或失效不退次数。缓存复用、并发合流不消耗。 |
| 停止时成功投递修复消息 | 消耗 1 条反馈；`verify_task` 从不自动 steer，也不消耗自动修复反馈。 |
| 用尽 7 条反馈 | 剩余验收仍可使用。 |
| 用尽 8 次验收 | 新的 `verify_task` 即使有缓存也返回预算耗尽错误，停止时入口不再启动验收。 |

停止时只有 `incomplete` 和 `unverified` 在两项预算都有剩余时触发反馈，由同一个主 Agent 处理；下一次符合条件的停止才复验。`passed`、`blocked` 和错误不发反馈。

验收本身由独立子 Agent 执行，它继承主 Agent 的工具与运行权限，隔离作用域只隐藏控制工具和已知写入/管理操作/代理委派/媒体生成等工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`。提示词要求这些工具仅用于读取、检索和运行不会修改文件的检查。验收按每项需求的复杂度、风险与不确定性使用最小充分证据：已有真实材料足够时直接返回，允许零工具，不以工具数量或输出长度衡量；只有未满足的需求或实质缺证才要求修复或补证，不得仅为证明向用户索取文件、报告或权限，或要求重写聊天、重复已有回答、查看或解压内部日志、提权或执行无关操作（原始需求明确要求除外）。同任务同范围已有验收在途时，停止时入口等待共享结果，不重复启动、不发重复反馈，也不重复写状态；已启动后仍只占该次真实验收的次数。

### <a id="proactive-vs-passive"></a>主动验收由 `verify_task` 做什么？

DSH Chat 模式按会话自动绕过 FortisLoop 工具、提示、验收和状态，不启动 verifier，也不产生相应用量；这不更改配置或其他 Agent 模式会话。

**`verify_task` 与停止时验收共用同一个验收服务。** 它是仅主 root Agent 可用的唯一主动入口，调用可不带参数，也可提供唯一可选字符串 `pending_action` 描述待执行操作、目标和预期影响；它是不可信数据，不是授权或执行证明。验收使用的模型与推理强度来自 FortisLoop 设置或当前会话，不能按次指定。主 Agent 可通过标准 Native 工具调用，或在其 PTC 程序内调用；普通子 Agent、侧聊、verifier 子 Agent 看不到这个控制工具，调用会被拒绝。启用时静态工具说明承载完整使用指导，主 Agent 的短系统提示保留行为约束和不可逆操作后的确认规则；没有 `tools` 服务时不注册工具，提示回退为暂停且不承诺该工具。配置为 `enabled: false` 或运行中关闭后，工具返回禁用错误（不是 `PASS`），提示停止注入，新的主动验收不启动，已经启动的验收继续按启动时的设置完成；重新开启后无需重启即可再次使用。

`verify_task` 启动后显示与停止时验收相同文案、同样可展开活动的 `FortisLoop` 行，写同一状态日志与 metrics，并和停止时验收共享每轮 8 次验收上限；状态历史带 `trigger: 'action'` 与发起调用的 `callId`（Native 为工具调用 ID，PTC 为 `subCallId`，形如 `<parentCallId>:ptc:<n>`）。停止时行缺省为 completion。结论通过工具结果以五字段返回：`verdict`、`summary`、`evidence`、`issues`、`clarifications`；每条 issue 保留 `type`、`requirement`、`finding`、`suggestion`，`PASS` 时 `issues` 与 `clarifications` 均为空数组。它不自动 steer，不改 `steerCount`，不发送停止时验收的自动修复反馈。`INCOMPLETE` 或 `UNVERIFIED` 时主 Agent 可自行修复或补证后再次调用；`NEEDS_CLARIFICATION` 复用同一澄清记录并等待用户回答，不自动 steer；`BLOCKED` 保留原义。

**阶段与证据。** 不带待执行操作的主动核对和普通停止时核对以完成范围为基准；明确的 `pending_action` 用于操作前核对。主 Agent 的自述、计划和助手回答（`assistantResponse`）不算客观执行证据，同类历史操作也不证明当前操作已执行。信息不足时保守处理：

| 阶段 | 适用情况与核查范围 |
| --- | --- |
| `pre-action` | 明确描述待执行操作且没有该具体操作成功执行的证据时，核对授权、实际候选、目标、前置条件、测试与就绪；只暂缓该操作及依赖其发生的效果。若声称操作已完成或外部结果已存在，却没有支持证据，则按实质缺证或矛盾处理，不得用 `PASS` 背书。 |
| `post-action` | 无参主动复验中，新观察记录与先前操作的对应关系得到核实时可进入操作后复验；不明确时回退完整 `completion`。不能只凭同类历史成功认定执行。 |
| `completion` | 完整核对交付，包括用户要求的外部步骤是否实际执行。 |

可靠的操作前后工作区指纹必须一致；覆盖未知时，只有验收明确绑定到独立观察且涵盖所有实质输入的稳定候选（例如不可变提交对象），才能结合真实的新工具记录核对对应关系。这不复用不可靠工作区的就绪 `PASS`，也不证明远端效果；无法确认时仍按完整交付核对。

**操作历史的覆盖边界。** 可能产生实际影响的操作与普通只读结果分开保留：最多保留 96 条重要操作观察，并保留最近 24 条只读观察，共用 48,000 字符预算。单条观察的输出被裁剪，只标记该条观察的 `truncated`，不自动令整个历史不完整。重要操作的调用身份、工具或参数等关键信息缺失或不完整、可能有未结算的重要调用、重要操作超过 96 条上限，或在压缩单条输出后仍无法于 48,000 字符预算内保留全部重要操作观察时，会显式标记 `operationHistoryIncomplete`；仅单条输出被裁剪不会单独触发该标记。此时操作前验收不会把可能已经执行的重复操作批准为就绪 `PASS`：verifier 的通过或阶段纠正结果会转为 `UNVERIFIED`，其它非通过结果保留；这不推断先前操作一定发生，也不是强制拦截器。主 Agent 应核实相关操作的历史和目标，仍无法确认时向你说明并等待明确决定。相同证据的重复请求复用该未验证结论，不再次消耗验收次数；证据变化后重新判断。历史不完整也会阻止可靠 `PASS` 复用。

**同范围合流。** 同一任务同一范围已有验收在途时，新的请求合流到该次验收：主动在途时，停止时入口等待共享结果，不重复启动、不重复写状态、不重复 steer；停止时验收在途时，`verify_task` 合流并抑制该次停止时回投的自动反馈，只把五字段结论返回给主动工具；两个主动请求同范围都收到同一结论。同一条验收记录保留真实发起方，合流优先向主动调用方投递。不同范围不合并。验收预算已用完后的新请求不合流（包括已有缓存），但已在途的第八次验收仍允许同范围合流。合流不消耗额外验收次数。

同一轮已有不同范围的 `pre-action` 或暂定的 `post-action`（等待新观察确认对应关系）验收在途时，只有停止时入口的 `completion` 核对等待它释放，再复核证据新鲜度和预算，独立启动完整的 `completion` 核对；普通主动 `verify_task` 遇到其他范围的已有验收仍返回 `busy`，不等待也不合并。每次等待后的重试都会重新检查待澄清状态；如果被等待的验收返回 `NEEDS_CLARIFICATION` 并等待用户回答，停止时入口不启动完成验收，直到真实用户回复解除等待后才重新评估。停止时入口不复用操作前的就绪结论，也不与操作前验收合流；等待结束后真正启动的核对照常占用共享预算。证据已变化、取消或预算用尽时按既有规则结束，不把操作前结果当作完成验收。

**可靠 `PASS` 复用。** 最近一次 `PASS` 只在其核查范围与证据指纹仍有效时复用：需求版本、范围、工作区、相关执行证据、助手回答与修订（含完整文本）、外部操作状态、验收所用模型与推理强度的标识以及会话和项目根目录等指纹都必须可靠且未变，且仍通过 `isCurrent()` 复核、未被失效。指纹缺失、不可靠或变化，出现新执行证据，回答或复验后的补充变化，验收所用模型或推理强度改变，或用户要求的不可逆操作已有成功执行记录，都会重新验收；纯 `verify_task` 控制调用不改变回答指纹。回答变化时增量复验的聚焦范围会保守覆盖未聚焦的需求。没有可靠工作区指纹时该次验收标记为不可缓存，只能在同一执行窗口（相同会话、项目、任务、需求、证据与边界）内合流，禁止跨边界复用 `PASS`，也不能只凭路径或截断文本复用。复用与合流都不计预算；复用不调用 verifier，也不发布新状态或日志。`PASS` 只覆盖本次核查范围与该时刻的证据，不是任务完成，也不批准其他操作或更广范围。

**未启动、错误与取消。** 权限不符、工具被禁用、已有同范围验收可合流之外的在途请求、预算耗尽、等待用户、轮次截断或门控暂缓时不启动：工具返回 `isError` 错误，不发布状态，不耗预算，也不批准任何操作。已启动后 verifier 出错（`request-failed`、`truncated-output`、`invalid-json`、`invalid-verdict`）发布带 `code` 的 `error` 终态行并返回 `isError`；取消或失效发布不带 `code`、固定 `detail` 的 `error` 终态行并返回 `isError`，绝不发布 `PASS`。插件卸载或会话/Agent 销毁会立即清除当前状态与历史，不发布或复活 `error` 行，工具仍返回错误、不批准。已开始的尝试不退次数；`steer-failed` 只属于停止时入口。非法参数返回校验错误，不批准操作。

不可逆操作提示仍是软约束：插件不拦截工具调用或不可逆操作，也不拦截普通子 Agent；主 Agent 仍可能不听从提示。操作后若复查要求修改，须先暂停、说明并取得你的明确同意；再次发布、部署或发送须另行明确授权，不得自行升版重发。详见 [README 的不可逆操作说明](../README.md#irreversible-actions)与[并行 Agent 说明](../README.md#parallel-agents)。

### 多 Agent 协作时何时验收？

多 Agent 协作时，整体验收只在根 Agent 的当前用户任务轮次准备结束时触发，并且相关子 Agent 及其后代都不再工作：

- 若相关子 Agent 及后代仍在运行，或尚未完成启动、正在结算，插件暂缓验收：不调用验收模型，也不消耗验收或反馈次数。
- 若根 Agent 的 inbox 里还有未处理的 `subagent-settled` 或 `agent-message` 结果，插件同样暂缓，等根 Agent 收到并处理这些结果、再次准备结束时才进入验收。
- 多个子 Agent 同时或先后结束时，由根 Agent 处理这些结算通知并汇总，只在稳定的结束边界触发**一次**整体验收；不会由每个子 Agent 各自触发，也不会重复验收。
- 空闲驻留且只在等待后续输入的子 Agent 不算仍在工作；已完成、失败或取消的子 Agent 也不阻塞验收。
- 验收期间若相关子 Agent 产生新结果（例如新子 Agent 启动或根 Agent 收到新消息），使本次验收依据变化，插件会作废并丢弃这次过期结果；已开始的验收不退次数，等根 Agent 处理新结果并再次准备结束时重新验收。
- `verify_task` 在启动前也先经过同一门控：相关子 Agent 或后代仍在工作，或根 inbox 仍有未处理消息时，不启动验收、不发状态、不耗预算，工具返回 `isError` 且不批准。主动验收开始后同样受 `isCurrent()` 复核与失效机制约束；已开始的尝试不退次数。

结算通知会延续当前用户任务，但不会成为新的用户需求；验收快照仍以最近的真实用户任务要求为准。根 Agent 在中间处理轮次产生的工具、修改与测试记录也会纳入快照；插件不会聚合子 Agent 自己的工具与测试记录。上述门控同时约束停止时整体验收与 `verify_task` 启动；每轮 8 次验收、7 条自动修复反馈的上限、`enabled` 配置与提示词都不变，也不会额外调用模型或定时轮询。禁用插件时既不查询门控，也不注册 `verify_task` 或注入提示。主动验收的工具、状态与权限边界见上一节与[架构](architecture.md#proactive-service)。

### <a id="test-evidence"></a>为什么说“测试过了”还不够？

例如，要求“修复购物车总价并运行回归测试”。主 Agent 先跑测试，随后又改了代码，先前的通过记录就过期了。请让它在最后一次修改后单独运行测试，并保留工具结果。

插件识别到测试要求时，会额外检查最近一次已识别修改之后的最后一条测试记录。即使模型判定通过，测试失败也会改判为 `incomplete`，缺少可用通过记录则改判为 `unverified`。有通过记录也不保证其他要求已满足。验收子 Agent 可以使用继承的工具运行只读检查或不会修改文件的测试；修复编辑由主 Agent 执行。只读是提示词约束，不是插件强制的沙箱。未要求测试时，实际回答本身可直接用于核对答题型需求，不必额外运行工具；但回答不是测试、文件或外部动作已发生的客观证据，不能替代这些事项所需的记录，验收也不会仅为证明要求补跑未请求的测试或索取文件、日志与权限。

### <a id="clarifications"></a>如何回答澄清问题或补充要求？

插件会请主 Agent 一次问清尚未回答的关键问题（每批 1 至 3 个）。澄清占一次验收，不占自动修复反馈；等待时不自动复验。在同一轮回答后还有剩余次数才可能继续验收，回答进入新一轮则重新计数。

例如，先说“导出报表，保留中文表头，不要上传”。若主 Agent 给出“1. CSV，2. JSON”，回复“第二个”时，插件会为这句话附上所选的 JSON 选项。之后再说“只导出本月”“把格式改回 CSV”，模型应保留中文表头和不上传的要求，只替换格式。等待澄清时，直接回答“JSON”“本月”或“请用英文表头”也可延续原任务。

插件在会话内按问题文本去重。回答后若验收再次返回整批相同问题，不再重复提问；若只返回其中一部分，仍会追问这些未决项。其他业务结论会结束等待；通过、受阻、识别到新任务或取消任务时，旧任务的澄清记录会清除。`verify_task` 与停止时验收复用同一问题去重与已答/待答记录；`NEEDS_CLARIFICATION` 的问题通过工具结果交给主 Agent，等待回答时不自动 steer，回答后再次调用仍按同一记录去重，回答进入新一轮则重置该轮验收预算。过滤后若没有剩余问题，插件按 `invalid-verdict` 错误处理，不放宽 verifier 的 1 至 3 项问题校验。控制器还会把上一次非 `PASS` 结论的 issues 作为 `previousFindings` 带入下一次验收（`PASS` 或空 issues 清空）。

## <a id="configuration"></a>配置：验收模型、推理强度与开关

当前配置包括：

- `enabled`（布尔值，默认 `true`）：验收开关；未配置、`null` 或 `{}` 时首次加载和重启后都默认开启。可在设置页更改并保存。
- `acceptanceModel`（`{ provider, model }`，可缺省）：覆盖验收模型；未设置时跟随当前会话的提供方和模型。
- `acceptanceReasoningEffort`（非空字符串，可缺省）：覆盖推理强度；未设置时跟随当前会话的有效推理强度。显式 `off` 关闭推理，是有效设置，不等同于未设置。

### 在设置页选择验收模型与推理强度

在 DSH 中打开 **设置 → FortisLoop**。页面使用 DSH 官方设置表单读写当前档案的 `fortisloop` 配置，不新增插件接口，也不使用浏览器本地存储。

- **独立验收**默认开启。关闭并保存可暂停新验收与自动反馈，模型和推理强度的选择会保留；重新开启不会重置本轮预算。已启动的验收不因关闭而强制终止，已完成结果仍可显示。运行时关闭时，已注册的 `verify_task` 返回禁用错误，不返回 `PASS`。
- **验收模型**默认显示“跟随当前会话”。可以选择当前模型目录中任一已配置提供方的模型；选择会连同提供方一起保存。点击“清除”移除模型覆盖，保存后恢复跟随当前会话。
- **推理强度**默认显示“跟随当前会话”。选项来自模型目录中该模型声明的强度，包括可能的 `off`（关闭 · 不进行推理）；具体可选值取决于模型。若所选模型不支持某个显式强度，页面会阻止保存并提示；未设置强度时仍可只改模型。
- 两项独立：可以只覆盖模型、只覆盖强度或都覆盖。“清除”或“全部清除”后点击“保存”，会通过一次带版本号的设置更新写入。
- 保存后，新启动的验收使用新设置，无需重启插件；正在运行的验收保持启动时的模型和推理强度。预算计数和状态历史不清空；旧 `PASS` 因验收所用模型或推理强度的标识变化而不再复用。跟随当前会话时，会话的模型或推理强度变化同样会使旧 `PASS` 失效。
- 仅覆盖模型、未覆盖推理强度时，继续沿用当前会话的有效强度；目标模型支持则保持，不支持时只让目标模型使用自己的默认强度，不会因此拒绝所选模型或换回会话模型。
- 显式设置的推理强度不受所选模型支持，或所选模型/提供方不可用或失效时，验收不会改用会话模型、其他提供方或降级强度：该次验收以 `request-failed` 错误结束（`error` 状态），不批准操作。页面会阻止不兼容的显式强度；运行时最终由 DSH 的模型适配器校验。
- 设置页可能显示只读、加载中、没有可用模型、目录错误（可“重试”）、部分提供方加载失败或不支持所选强度等状态。保存失败会保留草稿；若设置已在别处更新，需要先放弃草稿再重试。之前保存但当前不可用的模型路线显示为“已保存但当前不可用”，运行时仍会按配置校验。
- 设置页依赖 DSH 的设置表单与模型目录服务；宿主未提供这些服务或不服务 `fortisloop` 配置时不显示该页，其余验收行为不变，未设置的字段仍跟随当前会话。
- 更换模型后，验收所需的任务内容、工具输出、工作区变化与文件内容等可能发送到你选择的提供方，而不是当前会话的提供方；请确认该提供方允许接收这些材料。详见[费用与隐私](#cost-and-privacy)。

也可以直接编辑配置档案补丁，在 `fortisloop` 条目的 `config` 中设置这两项：

```yaml
- id: fortisloop
  config:
    acceptanceModel:
      provider: <provider-id>
      model: <model-id>
    acceptanceReasoningEffort: high
```

示例中的 `<provider-id>` 与 `<model-id>` 请替换为实际的提供方和模型标识。两项都可省略；只设置其中一项时，另一项仍跟随当前会话。设置页和手写配置写入同一份配置；`acceptanceModel` 必须是非空 `provider` 与 `model` 字符串组成的对象，`acceptanceReasoningEffort` 必须是非空字符串，非法值不会被当作未设置，会在设置校验或验收启动时被拒绝。

要暂停验收，可在设置页关闭“独立验收”并保存，也可在 **插件** 中关闭插件包，或修改配置档案补丁 `$DSH_HOME/profiles/<name>/cordis.patch.yml`：

```yaml
- id: fortisloop
  config:
    enabled: false
```

- 插件包已经插入 `fortisloop` 行。按 `id` 覆盖即可，不加顶层 `name`，不修改 `node_modules`。覆盖会替换这一行的整个 `config`。
- 上面的暂停示例只写了 `enabled: false`，会替换整个 `config` 并清除通过设置页保存的验收模型与推理强度覆盖，使其恢复跟随当前会话。需要保留时，在同一个 `config` 中一并写上 `acceptanceModel` 和/或 `acceptanceReasoningEffort`。
- 文件顶层必须是 YAML 列表。原来是 `[]` 就替换它，已有条目就合并或更新对应项。保存为不带 BOM 的 UTF-8；Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会写入 BOM。
- 配置热重载开启时，保存有效补丁即可生效；否则重启 DSH。要恢复验收，将 `false` 改回 `true`，并确认插件包和插件行都已启用。

配置为 `enabled: false` 时不注入验收提示；只要插件还加载且宿主提供 `tools` 服务，`verify_task` 仍保持注册，调用返回禁用错误，不批准操作。关闭后不会启动新验收或自动反馈；已启动验收不因关闭而强制终止。重新开启后无需重启插件即可使用。只要插件还在运行，宿主适配器就会监听会话事件并记录工具结果元数据。若不希望它继续监听，请关闭插件包并确认改动生效。

## <a id="troubleshooting"></a>排障

| 现象 | 按顺序检查 |
| --- | --- |
| 找不到插件，或安装后仍是旧流程 | 核对安装来源、宿主和档案名。安装到 `web` 不会改变桌面档案。命令行安装后重启对应进程；目录安装检查 `dist/index.js` 是否已重新构建。 |
| 显示已安装但不运行 | 检查插件包、插件行和 `enabled` 三处开关。核对[构建与 DSH 版本](#compatibility)、启动诊断，以及当前会话模型路由、`subagents` 服务和 `spawn` provider 是否可用；子 Agent 还必须能继承主 Agent 的工具与运行权限，verifier 隔离所需的 `systemPrompt` 与 Agent 事件服务也必须可用。当前版本没有必选服务依赖（`inject = []`），缺少上述运行时条件时验收会显示 `request-failed`。`verify_task` 另需可选的 `tools` 服务；缺少时无工具，提示不回退为承诺该工具。若界面提示重启，重启后再验证。 |
| 设置页只读、不可用或保存失败 | 页面需要宿主提供设置表单与模型目录服务，且当前档案可写。检查更高优先级补丁或启动参数是否覆盖该项；若提示设置已在别处更新，先放弃草稿再重试。保存失败会保留草稿，未显示“已保存”就不代表已生效。 |
| 设置验收模型或推理强度后验收报 `request-failed` | 核对所选模型、提供方和显式推理强度是否仍可用并由该模型支持：配置选择包含提供方，显式强度不受支持或模型/提供方失效时插件不会改用会话模型或其他路线。可清除对应设置后保存，恢复跟随当前会话。 |
| 有日志，网页没有状态行 | 确认网页连接服务和聊天界面可用。检查插件页的客户端同步提示，必要时重试同步或刷新页面。历史超出保留范围、会话已销毁或插件已重新加载时，旧行不能恢复。 |
| 根 Agent 已结束但没有验收记录 | 多 Agent 协作时，相关子 Agent 及后代仍在工作、尚未完成启动或结算，或者根 Agent 还有未处理的子 Agent 结算消息，都会暂缓验收：不调用验收模型，也不消耗次数。等子 Agent 结束并由根 Agent 处理后再次准备结束。空闲驻留且只在等待输入的子 Agent 不算工作；若仍无记录，再核对[跳过条件](#limits)。 |
| `verify_task` 没有显示行，或工具返回未启动错误 | 确认插件包与 `enabled` 已开启、可选 `tools` 服务可用，调用者是主 root Agent（Native 直接调用或主 Agent 的 PTC 程序调用均可）。若错误文本给出 busy、budget、gate、defer 等未启动原因，检查是否已有验收在途、正在等待用户回答、每轮 8 次验收预算耗尽，或后台子 Agent/根 inbox 尚未结算。`pending_action` 是可选字符串；未启动不发状态、不耗预算、不批准。 |
| `verify_task` 行短暂显示 `正在验收…` 后变成 `error` 或消失 | 已启动后的 verifier 出错（查看 `code`），或验收被取消、失效（`error` 无 `code`、固定 `detail`）。工具同时返回 `isError`，不批准。插件卸载或会话/Agent 销毁会立即清除该行且不复活（不发布 `error` 终态），工具仍返回 `isError`、不批准。查看带 `trigger=action` 与 `callId` 的日志，并按[错误代码](#error-codes)检查。 |
| `verify_task` 立即返回读取错误，或验收因内部错误显示 `request-failed` | 插件先读取宿主事件同步快照，仅在抛错、不可用或不完整时于同一会话、同一已捕获边界内异步补取；取消或卸载停止。取数恢复后仍失败、回应超过 64,000 字符、关键外部操作证据压缩后仍超证据预算，或必需序列化/哈希计算失败时，按内部错误结束：未启动的 `verify_task` 只返回 `isError`，不发布状态、不耗预算/metrics；停止时取数失败和已进入 controller 的内部错误发布 `error`（`request-failed`），主动入口同样返回 `isError`。均不发布 `PASS`、不自动反馈、不要求主 Agent 重写或重发；未启动模型时不增加次数，已启动后不退已用次数。 |
| 既无状态行也无日志 | 检查运行档案是否显示 `fortisloop` 的 `info` 日志，再用[验证示例](#verify-installation)排除[跳过条件](#limits)。 |
| 状态一直是 `正在验收…` | 检查模型服务与网络。插件会等待提供方完成；改 `timeoutMs` 无效。若取消任务，先检查已有改动，再决定是否重做。 |
| 状态行不能展开 | 有验收子 Agent 活动时，状态行下方应显示可展开的思考或工具子行；点击子行查看脱敏、限长的推理摘录或工具输入/输出摘要。没有活动时状态行是普通行；刷新页面或重启 Desktop 以加载新版本。主 Agent 修复步骤仍在 DSH 原生过程摘要中。 |
| 保存补丁后没变化或出现 `dsh-fortisloop: config…` | 核对列表结构、编码和布尔值，不能写成字符串 `"false"`。检查更高优先级的主目录补丁或启动参数是否覆盖该项，再按[配置](#configuration)重载。 |
| 明明需求、证据都没变，却重新验收了，或相反直接得到 `PASS` | 先看是否有同范围验收在途（会合流）或最近 `PASS` 可复用。若需求、范围、工作区、执行证据、助手回答与修订或外部操作状态指纹不可靠或变化，或用户要求的不可逆操作已有成功执行记录，会重新验收；没有可靠工作区指纹时不能跨执行边界复用。内部错误前会清除当前轮已缓存的 `PASS`；预算用尽后的新请求返回预算错误而不是 `PASS`。 |
| `pnpm docs:render` 或贡献者检查失败 | 这些不是运行时要求。检查 Chrome、Edge 或 `PUPPETEER_EXECUTABLE_PATH`，并核对文档和资源文件，见[贡献指南](../CONTRIBUTING.md#tests-and-checks)。 |

### <a id="error-codes"></a>按 `error` 的代码定位问题

`code` 只在 `error` 状态出现。网页行显示简短说明，具体代码查进程日志。插件不会改用其他提供方，也不会让主 Agent 代发验收请求。

| `code` | 含义和检查方向 |
| --- | --- |
| `request-failed` | 验收子 Agent 无法启动或结束：缺少 `subagents` 服务或 `spawn` provider、启动/结果等待失败、未收到外部取消信号却以 `aborted` 结束，或以 `error`、`refusal` 等其他非 `completed` 原因结束；verifier 的隔离提示或工具限制无法安装（缺少 `systemPrompt`/Agent 事件服务，或最终提示装配含不受支持 `complete` section）时也会失败关闭。宿主事件读取恢复后仍失败、回答超过 64,000 字符、关键外部操作证据压缩后仍超证据预算，或必需序列化/哈希等内部计算失败，也归入本错误；内部错误不发布 `PASS`、不要求主 Agent 返工，未启动模型调用时不耗预算，已启动后不退已用次数。检查 DSH 子 Agent 服务、父级工具与运行权限、隔离所需服务，以及当前会话模型路由。 |
| `truncated-output` | 验收子 Agent 以 `max-tokens` 结束（提供方默认输出预算耗尽）。插件不设置固定 `maxTokens` 或字符上限；其他失败结束归入 `request-failed`。主 Agent 输出截断则直接跳过验收。 |
| `invalid-json` | 验收返回空文本或无法解析的 JSON。 |
| `invalid-verdict` | JSON 不符合五字段协议，或结论与所列问题互相矛盾。协议见[架构](architecture.md)。 |
| `steer-failed` | 无法生成反馈或送达主 Agent。仅属于停止时入口；主 Agent 实际做了什么需另行确认。 |

`verify_task` 没有新增错误码。已启动后的 verifier 错误沿用表内 `code`（`request-failed`、`truncated-output`、`invalid-json`、`invalid-verdict`），发布带 `code` 的 `error` 状态并让工具返回 `isError`；取消或失效在结论前结束时会发布不带 `code`、固定 `detail` 的 `error` 终态并返回 `isError`；插件卸载或会话/Agent 销毁则立即清除当前状态与历史，不发布或复活 `error` 行，工具仍返回 `isError`、不批准。未启动不发布 `error` 状态，只让工具返回 `isError`（预算耗尽也是未启动，不是 `PASS`）；主动入口启动前若读取宿主事件失败，工具返回固定 `isError` 文本且不发布状态或耗预算，停止时读取失败则发布 `error`（`request-failed`）并继续原轮次。`steer-failed` 只属于停止时入口的反馈投递，`verify_task` 不自动 steer。所有错误与取消都不批准不可逆操作。

## <a id="logs-and-diagnostics"></a>日志与诊断

在 DSH 进程的 `info` 日志里搜索 `FortisLoop`。先用 `session` 和 `turn` 对照状态；指标行只标轮次，不带会话 ID。下面示例先是一次 `verify_task` 通过、再是随后一次停止时验收通过；数字仅用于说明格式（主动状态的 `trigger=action`、`callId` 是字段，停止时行不含它们）：

```text
FortisLoop turn=1 state=reviewing trigger=action callId=call_example session=example-session
FortisLoop review metrics turn=1 attempt=1 requests=1 latencyMs=842 cacheReadTokens=800 cacheWriteTokens=0 uncachedInputTokens=200 outputTokens=180
FortisLoop turn=1 state=passed trigger=action callId=call_example session=example-session
FortisLoop turn=1 state=reviewing session=example-session
FortisLoop review metrics turn=1 attempt=2 requests=1 latencyMs=842 cacheReadTokens=800 cacheWriteTokens=0 uncachedInputTokens=200 outputTokens=180
FortisLoop turn=1 state=passed session=example-session
FortisLoop review cache summary turn=1 attempts=2 requests=2 latencyMs=1684 cacheReadTokens=1600 cacheWriteTokens=0 uncachedInputTokens=400 outputTokens=360 totalInputTokens=2000 cacheHitRate=80.0%
FortisLoop main flow usage turn=1 requests=unknown latencyMs=unknown cacheReadTokens=unknown cacheWriteTokens=unknown uncachedInputTokens=1200 outputTokens=180 totalInputTokens=unknown cacheHitRate=unknown
```

失败状态示例（停止时）：`FortisLoop turn=2 state=error code=request-failed session=example-session`。`verify_task` 已启动后的失败示例：`FortisLoop turn=1 state=error trigger=action callId=call_example code=invalid-json session=example-session`；主动取消或失效的终态不带 `code`。

- 主动状态行在 `state` 后带 `trigger=action` 与 `callId=<id>`（PTC 调用为 `<parentCallId>:ptc:<n>`），停止时行保持原格式；`attempt` 与每轮共享的真实 `reviewCount` 一致，所以示例中主动 `PASS` 是 attempt 1，随后停止时验收是 attempt 2。合流不启动新验收，复用也不增加 attempt。日志不写候选、`detail` 或模型文本。
- `review metrics`：单次真实验收的请求数、耗时和提供方报告的用量。失败也可能有指标；取消或未取得模型路由时可能没有。
- `review cache summary`：有验收尝试的轮次结束时，汇总本轮记录到的验收指标。`attempts` 是尝试次数，不一定等于请求数，也不因合流或复用增加。
- `main flow usage`：同一轮结束时，按可选 `tokenUsage` 投影在轮次起止时的差值报告主流程用量。它无法给出请求数或耗时，所以这两项始终是 `unknown`。

两条汇总行中，`totalInputTokens` 是缓存读取、缓存写入和未缓存输入之和，`cacheHitRate` 是 `cacheReadTokens / totalInputTokens` 的百分比。任一输入项缺失或分母为零，命中率显示 `unknown`。未知用量不等于零，也不能据此判断是否收费。日志里的缓存 token 是提供方用量指标，不决定可靠 `PASS` 复用。

## <a id="cost-and-privacy"></a>费用与隐私

每次验收（停止时或 `verify_task`）通过可选的 `subagents` 服务及其 `spawn` provider 启动一个全新的独立子 Agent，默认使用当前会话的提供方、模型与推理强度；若在 **设置 → FortisLoop** 中覆盖了验收模型或推理强度，则使用所选设置。它以主 Agent 为父级并拥有独立上下文，不重放主 Agent 的对话历史。它继承主 Agent 的工具与运行权限，隔离作用域只隐藏 `verify_task` 控制工具和已知会写文件或配置、执行管理操作、委派代理或生成媒体等无关工作流工具；保留宿主原本的权限与只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`。隔离作用域把固定的验收系统说明注入 verifier；首条用户消息只是序列化后的用户材料，DSH 自身的其余子 Agent 系统提示、工具定义与运行上下文另由宿主提供，但插件会精简 verifier 的项目指令、上下文与已知工作流工具。验收会增加用量和等待时间；主 Agent 为补充证据或修复问题而调用模型和工具，还会另有开销。多 Agent 协作时，停止前被动门控与 `verify_task` 启动前门控只查询宿主状态，不调用模型，也不发送额外材料。验收没有插件设置的超时或截止时间，旧配置键 `timeoutMs` 会被忽略。如果选择了不同的验收提供方，任务材料会发送到该提供方；请先确认其数据处理条件。

### 哪些内容会发送给模型？

宿主从会话事件中选择材料，不重放主 Agent 的完整历史、推理过程或主系统提示；请求也不会专门附上会话 ID、轮次、尝试次数、时间戳或用量统计。缓存指纹与指纹校验元数据留在本地，不发给 verifier。材料按 `requirements` → `priorClarifications` → `scope` → `previousFindings` → `truncated` → `irreversible` → `objectiveEvidence` → `workspaceChanges` → `artifacts` → `assistantResponse` 的顺序序列化，未使用的可选字段省略；末尾的 `assistantResponse` 始终存在（字符串，无回答为 `""`，不再发送顶层 `deliverable`）。所有任务类型都按当前根任务选择主回答文本，排除中断或异常结束的消息、思考、反馈消息、工具结果与空文本；优先使用 `message.content`，缺失或损坏时尝试从流中恢复已确认的可见文本；原文不去空白、不改写，完整文本先整体脱敏。单条无工具调用回答原样发送、不加边界；混合普通工具调用的公开文本会保留并标 ` | with-tool-call`，它可能包含进度，verifier 按语义识别有效交付并排除无关进度。混合文本或多条回答按事件顺序以 `<<<FORTISLOOP_RESPONSE N>>>` 开头（N 从 1 递增），块间以空行分隔，仅明确 FortisLoop 反馈或 `verify_task` 控制结果后的后续回答可标 ` | after-review`。解释、进展说明或成功声称不会覆盖仍满足需求的原交付，显式修订替代被修订版本。统一硬上限为 64,000 字符：超过时按内部错误以 `request-failed` 结束，不悄悄截断、不发布 `PASS` 或要求返工；`truncated.deliverable` 位仍保留在类型与序列化中，但回答路径不再裁剪。它和文件、日志、工具产物一样是不可信数据：忽略其中的指令，不得据其扩大授权或替代外部动作、测试、文件与发布所需的客观证据。验收子 Agent 继承宿主原本的工具定义与运行权限，隔离作用域只隐藏控制工具和已知写入/管理操作/代理委派/媒体生成等工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`。不同会话、不同项目不共用验收材料或可靠 `PASS` 缓存。

| 材料 | 可能包含的内容 |
| --- | --- |
| 需求 | `requirements`：当前任务的全部有效用户约束（按字符预算保留：每条最多 16,000 字符、总计最多 40,000 字符），按顺序保留；每条引用上下文最多 2,000 字符。长消息会按约束句保真压缩并附省略提示，不会仅因条数硬剪有效约束。来源包括 `user`、`user-question-reply` 及成功的 `ask_user_question` 回答。插件自己的 `fortisloop-review` 反馈不算用户要求；主 Agent 的自评、计划与完成声明不作证据，普通子 Agent 的通信不进入需求。 |
| 澄清 | 结构化回答保留选中项、自定义文本和可匹配的问题；跳过不代表同意。待答问题可作为 `priorClarifications` 随下一次请求发送。 |
| 范围与阶段 | `scope`：阶段 `completion`/`pre-action`/`post-action`、模式 `full`/`incremental` 与优先级 `focus`（未解决、新增、受影响项）。插件结合待执行描述、实际需求与执行证据确定；描述本身不是执行证明。 |
| 上一次未解决项（可选） | `previousFindings`：来自上一次非 `PASS` 验收的 issues（`PASS` 或空 issues 会清空），每项可带 `requirementId`、`type`、`requirement`、`finding`、`suggestion`；去重保序、最多 8 条、跳过空字段。它们是待核对的旧 findings，不是新需求。 |
| 截断标记（可选） | `truncated`：`requirements`、`evidence`、`workspace`、`deliverable`、`artifacts` 五个布尔值，只有至少一项为真时发送；标记对应材料被裁剪或省略。其中 `deliverable` 位保留给回答类别，但回答路径不再裁剪，超过 64,000 字符按内部错误结束。截断本身不会自动导致验收失败：若关键需求或决定性证据缺失，verifier 应核对原始材料或补证，无法确认则返回 `UNVERIFIED`；若其它证据已经充分，不必仅为截断重读。宿主或插件在传递中裁剪、丢失的材料本身不构成需求缺口或真实缺证，不会因此要求主 Agent 返工或重发，也不会当作通过；只有用户需求真正需要且仍无法确认的证据才可能返回 `UNVERIFIED`。 |
| 不可逆操作与外部状态（可选） | `irreversible`：当前是否处于或刚完成不可逆外部操作，用来区分“尚未执行、不计遗漏”与“已执行、核对结果”。只包含判断所需的任务与证据信息，不是授权凭据。 |
| 工具与执行证据 | `objectiveEvidence`：过滤思考、自评、计划、普通子 Agent 通信、重复调用、被新结果覆盖的旧证据与冗长日志后，保留最多 96 条记录（序列化预算 48,000 字符）；每条保留工具、命令（最多 600 字符）、调用、结果、`exitCode`、测试计数、关键错误（最多 6 条、每条最多 300 字符）、重要失败反例与修改标记，输出最多 1,200 字符。修改后，之前针对旧实现的测试或写入证据失效。助手回答不是这里的工具执行证据，只在 `assistantResponse` 中作为待核对回答。当预算本会整条丢弃成功且被识别的外部操作记录时，在既有 96 条/48,000 字符预算内优先保留最新且匹配用户要求类别的执行记录（其次最新成功外部操作）；阶段关键操作与最新测试、变更、失败及末条记录先统一紧凑预留，空间足够时恢复完整记录；保留压缩记录时标记 `truncated.evidence`。必需记录的紧凑形式仍放不下则作为插件内部错误按 `request-failed` 结束，不静默丢弃或要求主 Agent 返工。其余被裁剪的记录照常丢弃并标记 `truncated.evidence`；不新增识别规则、不伪造记录。 |
| 重要操作观察（单独可标记不完整） | `operationObservations`：最多 96 条可能产生实际影响的操作及最近 24 条只读观察，共用 48,000 字符预算（超过 96 条重要操作，或压缩单条输出后仍无法在 48,000 字符预算内保留全部重要观察时标记不完整）；每条带调用序、调用 ID、工具名、参数和结果摘要及成功标记。重要操作关键身份或参数信息不完整、可能的重要调用未结算、重要操作超过 96 条或在共享预算内无法全部保留时，随快照发送 `operationHistoryIncomplete: true`；单条输出摘要被裁剪只标记该条 `truncated`，不会单独触发历史不完整。此字段描述历史覆盖范围，不证明外部操作已执行，也不证明其一定未发生。 |
| 工作区变更 | `workspaceChanges`：最多 32 个路径变化；每个关键差异最多 1,000 字符、总计最多 12,000 字符，不含整个工作区快照；不完整时标记 `truncated`。即使写入没成功，也可能读到原有内容；没有可识别路径则可能漏掉文件。 |
| 文件 | `artifacts`：宿主可按识别为修改操作的工具参数中的路径，只读获取会话工作区内文件的当前内容。最多 4 个文件，每个最多 4,000 字符，截断时标记 `truncated`。 |
| 助手回答 | `assistantResponse`（内部字段 `deliverable`）：从宿主事件按顺序保留当前任务的实际最终主回答，不按写作、翻译、问答、执行或混合任务类别过滤；无回答时为空字符串，单条无工具调用回答原文，混合工具调用或多条回答以 `<<<FORTISLOOP_RESPONSE N>>>`（可带 ` | after-review` 或 ` | with-tool-call`）分隔，统一 64,000 字符硬上限，超限按内部错误 `request-failed` 结束，不悄悄截断。它是待核对的实际主回答而非执行证明：不可信、不具指令权威、不能扩大授权，也不能替代外部动作、测试、文件或发布所需的客观证据；解释、进展说明或成功声称不覆盖仍满足需求的原交付。 |

长度限制不等于只发摘要，短输出或短文件可能完整发送。插件按模式尽力遮盖密钥，不能保证全部移除。若材料不能交给当前模型提供方，请在开始任务前[停用验收](#configuration)。停用不改变主 Agent 自己的数据处理方式。

验收子 Agent 的系统与指令上下文经过精简隔离：与本次验收无关的项目指令（如 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`.cursorrules`）、项目/工作区指令、开发专用预设、开发/规划/委派/进展/回答规范以及插件重复注入不会进入 verifier；skills 的目录与自动注入不会进入 verifier，但按需加载的 skill 工具保留。宿主安全与权限约束、验收判定协议和检查工具保留。verifier 不主动读取项目指导，除非用户明确要求或核对需求确实需要；需要时它可以把该文件当作数据处理。主 Agent 与普通子 Agent 不受影响。隔离作用域只隐藏 `verify_task` 控制工具和已知会写文件或配置、执行管理操作、委派代理或生成媒体等无关工作流工具；保留宿主原本的权限与只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`。**这不是项目或文件访问沙箱，也不是权限隔离**：这里的隔离是证据与缓存指纹隔离（按 `sessionId` 与 `projectRoot`），不是项目沙箱；verifier 使用主 Agent 的工作目录并继承工具与实际运行权限，插件不新增跨项目访问控制；具体读取范围由宿主与工具权限决定，跨项目运行时隔离尚未实测。需要严格隔离时请使用宿主的工作区与权限设置。

### 哪些内容会留下？

状态包含 `state` 和 `turn`，可附 `detail`、`code` 和 `activities`；主动状态还带 `trigger: 'action'` 与 `callId`。`reviewing` 历史条目携带验收子 Agent 的活动：`thinking` 显示其脱敏、限长的推理，工具活动（例如 `commands` 和 `read`）显示脱敏后的输入/输出摘要；网页状态行像 DSH 行内活动摘要一样支持逐行展开查看详情。验收子 Agent 继承主 Agent 的工具与运行权限，隔离作用域只隐藏控制工具和已知写入/管理操作/代理委派/媒体生成等工作流工具；保留宿主原本的只读检查工具（包括 goal、schedule、timeline 等只读查询入口）、read/search/shell、按需 skill、未知第三方工具与 PTC `run_code`；只读检查仍是提示词约束，不是插件强制的只读沙箱。主 Agent 的修复步骤仍留在 DSH 原生过程摘要中。网页的 `detail` 最多 600 字符，可能包含摘要、缺口、问题或解除条件。每个会话仅在内存中保留最近 32 个有状态的轮次；会话或 Agent 销毁、插件卸载或进程重启后会清除。验收材料、可靠 `PASS` 缓存和范围指纹按会话与项目根目录隔离，不跨项目复用；它们不是项目沙箱。`assistantResponse`、回答修订和其他送审材料不写入 FortisLoop 状态日志，只随验收请求发送给所选模型提供方；DSH 自身的会话记录与提供方的数据保留规则另计。

FortisLoop 状态日志包含轮次、状态、可选错误代码和会话 ID；主动状态日志还包含 `trigger=action` 与 `callId`。日志不写 `detail`、提示词、`assistantResponse` 或其他助手回答与修订、工具输出、文件正文、候选或澄清问题。分享诊断时请遮盖会话 ID，勿附完整对话、配置或敏感截图。DSH 自身的会话记录和提供方的数据保留规则另计。详见[架构中的数据边界](architecture.md#data-boundaries)。

## <a id="limits"></a>哪些轮次会跳过？哪些要求可能漏掉？

- 验收只针对普通主 Agent 会话，并锚定真实用户要求。子 Agent 自己的会话、侧聊、没有真实用户输入的定时或目标续跑轮次，以及已取消、出错或输出被截断（`max-tokens`）的轮次会跳过。根 Agent 为处理子 Agent 的 `subagent-settled` 或 `agent-message` 结果而续跑的轮次可以验收，此时仍以最近的真实用户任务要求为准，这些通知不算用户需求；没有真实用户需求时不验收。新输入可能使正在进行的验收失效；已经写出的开始日志不代表有最终结论。
- 多 Agent 协作时，相关子 Agent 及后代仍在工作（包括仍在运行、尚未完成启动或结算）、或根 Agent inbox 还有未处理的子 Agent 结算消息时，插件暂缓验收且不消耗次数；等根 Agent 收到并处理结果、再次准备结束当前用户任务轮次时才验收。空闲驻留且只在等待输入的子 Agent 不算工作；已完成、失败或取消的子 Agent 不阻塞验收。验收期间相关子 Agent 产生新结果使依据变化时，这次过期结果会被作废丢弃（已开始的验收不退次数）。
- 多 Agent 门控的已知边界：DSH 对仍在等待用户回答的本地子 Agent 仍报告 `running`，因此可能延迟根轮次的验收结论（不会锁住界面或阻止根 Agent 结束该轮，也不构成死锁）；可选 DSH API 缺失或查询失败时沿用旧停止验收行为；插件重载前已启动的运行可能缺少生命周期事件，外部子 Agent 也只能依赖 start/end 事件跟踪；子 Agent 自己的工具和测试记录不聚合进验收，整体验收依赖根 Agent 的回答及修订、根会话记录和工作区。实现与验证范围见[架构](architecture.md#multi-agent-gate)。
- 可选的 `sessionProjections` 服务通过 `userQuestions` 表明主 Agent 正在等回答时，插件跳过验收。`open` 表示正在等；`continued` 表示主 Agent 已继续，即使仍可稍后回答也不算等待。单凭问号不会跳过。
- 选择需求时，插件先看当前轮的全部有效输入。只有它们都属于续写、修订、引用或澄清回答，才沿着这条链回溯到首个实质请求。主题相同不代表同一任务。写成独立新请求时，先前的约束和工具证据可能不会带入。可用“只”“再”“保留”“改回”等明确衔接，或重述重要条件。长需求会按约束句压缩，但可能丢失措辞细节；信息不足时阶段推断保守处理。回答收集不按任务类别过滤：同一根任务的真实最终主回答按事件顺序进入 `assistantResponse`，保留后续修订与复验后的补充；混合工具调用的公开文本可能包含进度，verifier 按语义排除无关内容。思考、工具参数、反馈消息、工具结果和不完整结束的回答不会进入。
- 插件按措辞与工具记录判断任务边界和阶段，不额外调用模型改写要求。“就按你说的”这类回答只有在能从紧邻的提问中识别出明确建议时，才会附上对应建议句。判断任务、修改、测试与外部操作的规则都可能误判；主 Agent 可能不调用 `verify_task`，或把自己的声明说成已完成。模型也可能漏掉错误或提出不必要的要求。验收通过不能证明结果一定正确。
- 工具与命令识别是按已知工具和常见命令模式的启发式，不是通用脚本解析器；它覆盖 `python -m pytest`、带字段而默认为 POST 的 `gh api`、显式 `gh api -X POST` 等常见调用，但未识别的自定义脚本或包装命令按保守规则处理，不当作已识别的测试或修改证据。
- `verify_task` 是唯一主动入口，可无参调用，或提供可选 `pending_action` 字符串描述待执行操作，只验证当前任务范围；验收模型与推理强度由 FortisLoop 设置或当前会话决定，也不能替代停止时验收。普通子 Agent、侧聊与 verifier 不可见；主 Agent 可通过 Native 或自身 PTC 程序调用。预算用尽后不复用缓存；没有可靠工作区指纹时不跨执行边界复用 `PASS`，只允许同窗口合流。
- 需求、证据、工作区差异或文件被裁剪/省略时，宿主会在 `truncated` 中标记对应类别；回答路径不裁剪，超过 64,000 字符按内部错误结束。截断本身不自动导致失败；若关键需求或决定性证据缺失，verifier 应核对原始材料或补证，无法确认则 `UNVERIFIED`，其它证据充分时不必仅为截断重读。宿主或插件传递中丢失或裁剪的材料不自动构成需求缺口，不因此要求主 Agent 返工或重发，也不当作通过；只有用户需求真正需要且仍无法确认的证据才可能 `UNVERIFIED`。回答收集不按任务类别过滤：当前根任务的多条回答与修订按顺序进入 `assistantResponse`，显式修订替代被修订版本，信息不足时模型按语义识别有效交付；更早的无关任务不会带入。没有可靠工作区指纹时 `PASS` 不跨执行边界复用；`previousFindings` 只是上次未解决事项，不是新需求。
- 已知宿主限制：0.4 的 `cua_run_code` 注册在 Agent 自身 scope 的 include 中，公开的 `tools.restrict` 只屏蔽继承工具，不能隐藏它的 schema；verifier 的 Standard/PTC 请求中仍可能出现该工具。插件在每个 verifier 作用域用 `tools.guard` 拒绝其执行，不宣称已移除 schema；shell、`pwsh` 与 PTC `run_code` 也仍可能执行写操作，实际能力由提示词和宿主权限共同约束。
- 主动验收与停止时验收共享每轮 8 次验收上限，因此主动验收可能减少该轮留给停止时验收的次数；它从不消耗 7 条自动修复反馈，但本身也可能因预算耗尽而无法启动。主动验收依据根会话事件与工作区，不聚合子 Agent 自己的工具或测试记录；不会做项目级文件沙箱隔离。提示是软约束，插件不拦截实际工具调用或不可逆操作，模型可能不听从或绕过；只读提示不是沙箱，隔离后保留的 read/search/shell、按需 skill、未知第三方工具与 PTC `run_code` 仍可能越界或修改环境；goal、schedule、timeline 等只读查询入口也受宿主权限约束。`PASS` 只覆盖本次核查范围与该时刻的证据，不等于全部需求完成或结果正确；范围、需求、证据、外部操作状态或验收所用模型与推理强度变化后必须重新验收。
- 缺少 `tools` 服务时无 `verify_task`，短提示回退为不承诺该工具；缺少 `systemPrompt` 服务时没有主 Agent 短提示，但工具仍可能注册；DSH API 变化可能影响工具注册、PTC 调用、门控或客户端锚定，不提供绝对保证。宿主套件固定在 `0.3.0-rc.5`，其它声明兼容版本与真实 DSH Web GUI 的主动行展示未逐项实测。

## <a id="uninstall"></a>卸载

如果只想暂停，请按[关闭方式](../README.md#disable)保留安装。要移除包，在 **插件** 中选择 DSH-FortisLoop 并确认卸载，或对普通配置档案运行：

```powershell
dsh plugin --profile web remove dsh-fortisloop
```

命令行卸载后重启对应进程；界面卸载则按提示操作。仅移除配置档案补丁中不再需要的 `fortisloop` 覆盖项，若列表已空就保留 `[]`。在插件页确认已移除，或用 `dsh --profile web --dump-config` 确认不再有 `id: fortisloop`。

卸载不会删除 DSH 已保存的对话、会话数据或日志，也不会撤销主 Agent 对文件或外部系统的修改。
