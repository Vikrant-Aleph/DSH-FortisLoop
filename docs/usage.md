# DSH-FortisLoop 使用指南

简体中文 | [English](usage.en.md)

主 Agent 准备结束一轮普通对话时，FortisLoop 会启动独立验收子 Agent，核对你的要求和执行证据。只要当轮验收和反馈预算还有剩余，发现遗漏或缺少证据时可以请同一个主 Agent 继续处理并再次验收；每轮最多 8 次验收、7 条自动修复反馈，第八次验收后只保留结论。多 Agent 协作时，相关子 Agent 及后代仍在工作会暂缓整体验收；等根 Agent 处理完它们的结算结果、再次准备结束当前用户任务轮次时才验收，空闲驻留等待输入的子 Agent 不算工作。

[选安装包](#compatibility) · [安装](#install) · [验证安装](#verify-installation) · [看验收结果](#status-and-logs) · [改配置](#configuration) · [排障](#troubleshooting) · [查日志](#logs-and-diagnostics) · [费用与隐私](#cost-and-privacy) · [验收限制](#limits) · [卸载](#uninstall)

## <a id="compatibility"></a>选择安装包与版本兼容性

当前 GitHub 预发布版是 [v0.1.0-beta.6](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)，插件页显示 `DSH-FortisLoop 0.1.0-beta.6`。本仓库当前 `main` 的 `package.json` 版本也是 `0.1.0-beta.6`。更早的预发布版机制不同，请按版本和来源选包。

| 来源 | DSH 要求 | 验收机制与适用场景 |
| --- | --- | --- |
| [v0.1.0-beta.6 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6)（2026-12-27） | `engines.dsh` 为 `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1` | 推荐安装。独立 `spawn` 子 Agent 验收，继承主 Agent 工具与运行权限；含操作送审提示与多 Agent 协作下的被动验收触发门控，每轮 8 次验收、7 条反馈。 |
| 由当前 `main` 在本地构建的 `v0.1.0-beta.6` 源码 | 同上 | 适合修改源码或验证本地改动。版本号与发布包相同，重新打包的校验值可能不同；不要用发布页校验值核对本地构建。 |
| [v0.1.0-beta.5 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.5)（2026-12-27） | 同上 | 上一版；相同的独立子 Agent 机制，修正了 `0.1.0-beta.4` 的版本归因文档。 |
| [v0.1.0-beta.4 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.4)（2026-12-27） | 同上 | 更早版本；相同的独立子 Agent 机制，包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化。 |
| [v0.1.0-beta.3 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3)（2026-12-27） | 同上 | 更早版本；相同的独立子 Agent 机制，但保留旧排障说明并包含完整 Mermaid CLI 开发依赖。 |
| [v0.1.0-beta.2 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2)（2026-12-27） | 同上 | 更早版本；共享 `llm` 的直接请求、旧预算，不含当前子 Agent 工具继承与活动子行。 |
| [v0.1.0-beta.1 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1)（2026-12-26） | 仅 `0.3.0-rc.5` | 更早的构建，使用旧验收流程、旧图标和 `.zh-CN.md` 中文文档。 |

插件未发布到 npm。克隆[仓库](https://github.com/Vikrant-Aleph/DSH-FortisLoop)取得远端已提交的源码；要使用本地未提交的改动，请在包含这些改动的工作区构建。检查源码时还可确认 `src/index.ts` 声明了 `inject = []`，并通过可选的 `subagents` 服务与 `spawn` provider 启动独立验收子 Agent；仅凭版本号或兼容范围无法确认验收流程。

### 核对运行环境和验证记录

用 `dsh --version` 查看将要使用的 CLI 版本。`v0.1.0-beta.6` 声明支持 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`：最低为 `0.3.0-alpha.1`，覆盖从该版本起的 0.3 系列，0.4 系列只纳入 `0.4.0-alpha.1`。不支持 0.2.x。

| DSH 版本 | 项目记录的验证范围 |
| --- | --- |
| `0.3.0-rc.5` | 当前宿主集成套件共 14 项（2 个文件），当前记录为 14/14 通过。测试使用脚本化模型响应，不代表真实提供方的通过率。 |
| `0.3.0-alpha.1`、`0.3.0-rc.1`、`0.4.0-alpha.1` | 有较早的安装和运行验证记录，未用当前整套测试逐版本复跑。 |
| `0.2.x`、其他 0.4 版本 | 不在声明范围内；没有 0.2.x 运行验证。 |

`v0.1.0-beta.6` 要求 Node.js `^24.22.3 || >=26.13.1`（不含 Node 25）。项目在 Windows 上使用 Node.js 24.22.3 和 pnpm 11.28.5 验证；运行时代码没有按操作系统分支，但这里不推断其他平台的结果。`packageManager` 固定的 pnpm 11.28.5 用于开发和安装，插件运行时不依赖 pnpm。

## 术语速查

- **轮次（turn）**：一条真实用户输入驱动的主 Agent 执行区间；每轮的验收和自动反馈预算独立计算，轮次结束即释放任务计数。
- **任务（task）**：当前仍然有效的需求与澄清上下文；澄清的已答/待答记录按会话跨轮保留，必要时从较早的需求轮次恢复原任务范围。
- **Profile / `$DSH_HOME/profiles/<name>/cordis.patch.yml`**：DSH 的配置档案与插件配置入口；`desktop` 用于桌面应用，`web` 用于普通网页/命令行档案，两者独立。
- **`subagents` / `spawn`**：DSH 的子 Agent 服务及进程内启动提供方。每次验收由它创建全新子 Agent，子 Agent 继承主 Agent 的预设、模型路由、工具与运行权限。
- **`agent.steer()`**：插件向同一个主 Agent 追加源类型为 `fortisloop-review` 的消息；它不是新的用户授权，也不计入需求。
- **Web Connection**：DSH 的网页连接服务，只有它存在时才注册状态路由；没有它仍可通过进程日志观察验收。

## <a id="install"></a>安装与加载

安装会影响所选配置档案中的所有会话。只安装可信来源的插件：宿主插件在 DSH 进程中运行。启用后，验收可能向会话的模型提供方发送工具输出和文件内容，详见[费用与隐私](#cost-and-privacy)。

`v0.1.0-beta.6` 需要可用的会话模型路由；每次验收通过 `subagents` 服务及 `spawn` provider 启动独立子 Agent，并继承主 Agent 的工具与运行权限。插件没有必选服务依赖（`inject = []`）；缺少子 Agent 服务或 provider 时，验收显示 `request-failed`，不会回退到其他请求路径。网页状态行另需网页连接服务；无头模式没有状态行，可通过日志确认验收结果。如果已装过旧版或本地同名构建，请先核对来源；切换构建时保留原包和配置备份，按[卸载](#uninstall)移除旧包后再装目标包。

### 安装 v0.1.0-beta.6 GitHub 预发布版

从 [v0.1.0-beta.6 发布页](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.6) 下载 `dsh-fortisloop-0.1.0-beta.6.tgz` 和 `dsh-fortisloop-0.1.0-beta.6.tgz.sha256`，放在同一目录。在下载目录用 PowerShell 核对：

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-fortisloop-0.1.0-beta.6.tgz | Format-List Hash
Get-Content .\dsh-fortisloop-0.1.0-beta.6.tgz.sha256
```

将 `Hash` 与校验文件开头的 SHA-256 逐位比较（忽略大小写）。不一致就不要安装。匹配后，**桌面或网页界面**可打开 **插件 → 添加插件**，填入下载的 `.tgz` 的绝对路径，安装后点 **立即启用**；直接关闭对话框会让插件保持关闭。**命令行**按[安装压缩包](#cli-install)操作。按界面提示决定是否重启。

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

仅在需要复现旧行为时使用。`v0.1.0-beta.5`（相同子 Agent 机制，修正 `0.1.0-beta.4` 的版本归因文档）、`v0.1.0-beta.4`（包含排障修正、按需 Mermaid CLI 与 `node_modules` 优化）、`v0.1.0-beta.3`（相同子 Agent 机制、旧排障说明与全量 Mermaid 开发依赖）、`v0.1.0-beta.2`（共享 `llm` 的直接请求、旧预算）与 `v0.1.0-beta.1`（仅 DSH `0.3.0-rc.5`、旧验收流程与旧文档）可从各自[发布页](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases)下载 `.tgz` 和对应的 `.tgz.sha256`，按同目录哈希方式核对后安装，并查阅随包文档。当前指南只描述 `v0.1.0-beta.6`。

### <a id="cli-install"></a>命令行安装压缩包

在所选压缩包的目录中运行。下文用 `web` 举例，其他普通配置档案请把所有命令中的 `web` 换成同一个档案名。

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.6.tgz
dsh --profile web --dump-config
```

POSIX shell 用 `./dsh-fortisloop-0.1.0-beta.6.tgz`；从其他目录安装时用绝对路径。安装本地构建或旧包时，将文件名换成对应文件即可。第一条命令让 DSH 在该档案中通过 pnpm 安装并选中新插件包。第二条只预览合成配置，查找同一条目下的 `id: fortisloop` 和 `name: dsh-fortisloop`。不要公开完整配置输出。`--dump-config` 不适用于 `desktop`。

安装成功后，启动或重启相应的 DSH 进程（例如 `dsh web`）。

## <a id="verify-installation"></a>验证安装：发一条不改文件的请求

1. 有网页界面时，在 **插件 → 已安装插件** 中确认 DSH-FortisLoop 及其 `fortisloop` 行已启用。列出包名或看到配置行，只说明安装或配置已保存。
2. 在同一档案中新建普通对话，发送：“请把 Good morning 翻译成法语，只回复译文。”这条请求会使用模型，可能产生费用。
3. 查看助手回复中的 `FortisLoop` 行。可能短暂显示 `正在验收…`，随后显示例如 `验收通过`。请求很快时可能只看到结果。无头模式请在 [DSH 进程日志](#logs-and-diagnostics)中查找同一会话、同一轮的 `state=reviewing` 和后续状态。

看到 `passed`、`incomplete`、`unverified`、`needs-clarification` 或 `blocked`，说明验收已完成。`error` 表示流程启动过但未完成；没有状态时按[排障](#troubleshooting)检查。真实模型不保证给出某个结论，也不一定触发自动修复。

## <a id="status-and-logs"></a>你会看到什么：按结果决定下一步

网页和桌面应用在助手回复中显示每次验收的结果。发生复验时，主 Agent 的操作仍在 DSH 原生过程摘要中，最后一次结果显示在回复末尾。插件不会改写已经输出的回答。若一行显示不全，可将鼠标悬停在该行上查看提示。

| 界面文案 | 日志 `state` | 怎么处理 |
| --- | --- | --- |
| `正在验收…` | `reviewing` | 正在尝试独立验收。等结果；不必重复发送任务。 |
| `验收通过` | `passed` | 模型认为现有证据支持要求。重要改动仍需自行核对。 |
| `仍有遗漏 · 需要修复` | `incomplete` | 有明确遗漏或错误。查看具体缺口，等主 Agent 处理；若第八次验收后仍有遗漏，再新开一轮指出剩余问题。 |
| `未验证 · 证据不足` | `unverified` | 先核实已有实现。若缺少测试记录，请主 Agent 在最后一次修改之后运行相关测试。 |
| `需要澄清 · 等待你的回答` | `needs-clarification` | 回答主 Agent 的问题。若它没有提问，可按状态行中的问题直接回复。 |
| `受阻 · 需要你提供条件或权限` | `blocked` | 查看阻塞原因和解除条件。通过安全渠道配置所需权限或资源，再发起新一轮。不要在对话中粘贴密钥。 |
| `独立验收未完成` | `error` | 原流程继续，不算通过，也不会自动重试。到日志中查[错误代码](#error-codes)。 |

每个任务在同一轮内最多 8 次验收（首次加入最多七次复验），最多 7 条自动修复反馈。只有 `incomplete` 和 `unverified` 会在两项预算都有剩余时触发修复反馈，由同一个主 Agent 处理，下一次符合条件的停止才复验；第八次验收后不再自动继续。`passed` 和 `blocked` 不发反馈。验收本身由独立子 Agent 执行，它继承主 Agent 的工具与运行权限，但提示词要求仅用于读取、检索和运行不会修改文件的检查。

### 多 Agent 协作时何时验收？

多 Agent 协作时，整体验收只在根 Agent 的当前用户任务轮次准备结束时触发，并且相关子 Agent 及其后代都不再工作：

- 若相关子 Agent 及后代仍在运行，或尚未完成启动、正在结算，插件暂缓验收：不调用验收模型，也不消耗验收或反馈次数。
- 若根 Agent 的 inbox 里还有未处理的 `subagent-settled` 或 `agent-message` 结果，插件同样暂缓，等根 Agent 收到并处理这些结果、再次准备结束时才进入验收。
- 空闲驻留且只在等待后续输入的子 Agent 不算仍在工作；已完成、失败或取消的子 Agent 也不阻塞验收。
- 验收期间若相关子 Agent 产生新结果（例如新子 Agent 启动或根 Agent 收到新消息），使本次验收依据变化，插件会作废并丢弃这次过期结果；已开始的验收不退次数，等根 Agent 处理新结果并再次准备结束时重新验收。

结算通知会延续当前用户任务，但不会成为新的用户需求；验收快照仍以最近的真实用户任务要求为准。根 Agent 在中间处理轮次产生的工具、修改与测试记录也会纳入快照；插件不会聚合子 Agent 自己的工具与测试记录。上述门控只影响被动验收的触发时机；每轮 8 次验收、7 条自动修复反馈的预算、`enabled` 配置以及启用时的操作送审提示都不变，也不会额外调用模型或定时轮询。

### <a id="test-evidence"></a>为什么说“测试过了”还不够？

例如，要求“修复购物车总价并运行回归测试”。主 Agent 先跑测试，随后又改了代码，先前的通过记录就过期了。请让它在最后一次修改后单独运行测试，并保留工具结果。

插件识别到测试要求时，会额外检查最近一次已识别修改之后的最后一条测试记录。即使模型判定通过，测试失败也会改判为 `incomplete`，缺少可用通过记录则改判为 `unverified`。有通过记录也不保证其他要求已满足。验收子 Agent 可以使用继承的工具运行只读检查或不会修改文件的测试；修复编辑由主 Agent 执行。只读是提示词约束，不是插件强制的沙箱。

### <a id="clarifications"></a>如何回答澄清问题或补充要求？

插件会请主 Agent 一次问清尚未回答的关键问题（每批 1 至 3 个）。澄清占一次验收，不占自动修复反馈；等待时不自动复验。在同一轮回答后还有剩余次数才可能继续验收，回答进入新一轮则重新计数。

例如，先说“导出报表，保留中文表头，不要上传”。若主 Agent 给出“1. CSV，2. JSON”，回复“第二个”时，插件会为这句话附上所选的 JSON 选项。之后再说“只导出本月”“把格式改回 CSV”，模型应保留中文表头和不上传的要求，只替换格式。等待澄清时，直接回答“JSON”“本月”或“请用英文表头”也可延续原任务。

插件在会话内按问题文本去重。回答后若验收再次返回整批相同问题，不再重复提问；若只返回其中一部分，仍会追问这些未决项。其他业务结论会结束等待；通过、受阻、识别到新任务或取消任务时，旧任务的澄清记录会清除。

## <a id="configuration"></a>配置：暂停或恢复验收

唯一的配置项是布尔值 `enabled`，默认为 `true`。没有配置、配置为 `null` 或 `{}` 时，首次加载和重启后都默认开启。要保留安装但暂停验收，可在 **插件** 中关闭插件包，或修改配置档案补丁 `$DSH_HOME/profiles/<name>/cordis.patch.yml`：

```yaml
- id: fortisloop
  config:
    enabled: false
```

- 插件包已经插入 `fortisloop` 行。按 `id` 覆盖即可，不加顶层 `name`，不修改 `node_modules`。覆盖会替换这一行的整个 `config`。
- 文件顶层必须是 YAML 列表。原来是 `[]` 就替换它，已有条目就合并或更新对应项。保存为不带 BOM 的 UTF-8；Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会写入 BOM。
- 配置热重载开启时，保存有效补丁即可生效；否则重启 DSH。要恢复验收，将 `false` 改回 `true`，并确认插件包和插件行都已启用。

`enabled: false` 会跳过验收证据快照构建、模型请求和反馈，保留原始停止行为，也不会执行多 Agent 门控查询或写出门控警告。只要插件还在运行，宿主适配器就会监听会话事件并记录工具结果元数据。若不希望它继续监听，请关闭插件包并确认改动生效。

## <a id="troubleshooting"></a>排障

| 现象 | 按顺序检查 |
| --- | --- |
| 找不到插件，或安装后仍是旧流程 | 核对安装来源、宿主和档案名。安装到 `web` 不会改变桌面档案。命令行安装后重启对应进程；目录安装检查 `dist/index.js` 是否已重新构建。 |
| 显示已安装但不运行 | 检查插件包、插件行和 `enabled` 三处开关。核对[构建与 DSH 版本](#compatibility)、启动诊断，以及当前会话模型路由、`subagents` 服务和 `spawn` provider 是否可用；子 Agent 还必须能继承主 Agent 的工具与运行权限。当前版本没有必选服务依赖（`inject = []`），缺少上述运行时条件时验收会显示 `request-failed`。若界面提示重启，重启后再验证。 |
| 有日志，网页没有状态行 | 确认网页连接服务和聊天界面可用。检查插件页的客户端同步提示，必要时重试同步或刷新页面。历史超出保留范围、会话已销毁或插件已重新加载时，旧行不能恢复。 |
| 根 Agent 已结束但没有验收记录 | 多 Agent 协作时，相关子 Agent 及后代仍在工作、尚未完成启动或结算，或者根 Agent 还有未处理的子 Agent 结算消息，都会暂缓验收：不调用验收模型，也不消耗次数。等子 Agent 结束并由根 Agent 处理后再次准备结束。空闲驻留且只在等待输入的子 Agent 不算工作；若仍无记录，再核对[跳过条件](#limits)。 |
| 既无状态行也无日志 | 检查运行档案是否显示 `fortisloop` 的 `info` 日志，再用[验证示例](#verify-installation)排除[跳过条件](#limits)。 |
| 状态一直是 `正在验收…` | 检查模型服务与网络。插件会等待提供方完成；改 `timeoutMs` 无效。若取消任务，先检查已有改动，再决定是否重做。 |
| 状态行不能展开 | 有验收子 Agent 活动时，状态行下方应显示可展开的思考或工具子行；点击子行查看脱敏、限长的推理摘录或工具输入/输出摘要。没有活动时状态行是普通行；刷新页面或重启 Desktop 以加载新版本。主 Agent 修复步骤仍在 DSH 原生过程摘要中。 |
| 保存补丁后没变化或出现 `dsh-fortisloop: config…` | 核对列表结构、编码和布尔值，不能写成字符串 `"false"`。检查更高优先级的主目录补丁或启动参数是否覆盖该项，再按[配置](#configuration)重载。 |
| `pnpm docs:render` 或贡献者检查失败 | 这些不是运行时要求。检查 Chrome、Edge 或 `PUPPETEER_EXECUTABLE_PATH`，并核对文档和资源文件，见[贡献指南](../CONTRIBUTING.md#tests-and-checks)。 |

### <a id="error-codes"></a>按 `error` 的代码定位问题

`code` 只在 `error` 状态出现。网页行显示简短说明，具体代码查进程日志。插件不会改用其他提供方，也不会让主 Agent 代发验收请求。

| `code` | 含义和检查方向 |
| --- | --- |
| `request-failed` | 验收子 Agent 无法启动或结束：缺少 `subagents` 服务或 `spawn` provider、启动/结果等待失败、未收到外部取消信号却以 `aborted` 结束，或以 `error`、`refusal` 等其他非 `completed` 原因结束。检查 DSH 子 Agent 服务、父级工具与运行权限，以及当前会话模型路由。 |
| `truncated-output` | 验收子 Agent 以 `max-tokens` 结束（提供方默认输出预算耗尽）。插件不设置固定 `maxTokens` 或字符上限；其他失败结束归入 `request-failed`。主 Agent 输出截断则直接跳过验收。 |
| `invalid-json` | 验收返回空文本或无法解析的 JSON。 |
| `invalid-verdict` | JSON 不符合五字段协议，或结论与所列问题互相矛盾。协议见[架构](architecture.md)。 |
| `steer-failed` | 无法生成反馈或送达主 Agent。检查对话是否仍有效，确认主 Agent 实际做了什么，再决定如何继续。 |

## <a id="logs-and-diagnostics"></a>日志与诊断

在 DSH 进程的 `info` 日志里搜索 `FortisLoop`。先用 `session` 和 `turn` 对照状态；指标行只标轮次，不带会话 ID。下面是一次验收通过的示例，数字仅用于说明格式：

```text
FortisLoop turn=1 state=reviewing session=example-session
FortisLoop review metrics turn=1 attempt=1 requests=1 latencyMs=842 cacheReadTokens=800 cacheWriteTokens=0 uncachedInputTokens=200 outputTokens=180
FortisLoop turn=1 state=passed session=example-session
FortisLoop review cache summary turn=1 attempts=1 requests=1 latencyMs=842 cacheReadTokens=800 cacheWriteTokens=0 uncachedInputTokens=200 outputTokens=180 totalInputTokens=1000 cacheHitRate=80.0%
FortisLoop main flow usage turn=1 requests=unknown latencyMs=unknown cacheReadTokens=unknown cacheWriteTokens=unknown uncachedInputTokens=1200 outputTokens=180 totalInputTokens=unknown cacheHitRate=unknown
```

失败状态示例：`FortisLoop turn=2 state=error code=request-failed session=example-session`。

- `review metrics`：单次验收的请求数、耗时和提供方报告的用量。失败也可能有指标；取消或未取得模型路由时可能没有。
- `review cache summary`：有验收尝试的轮次结束时，汇总本轮记录到的验收指标。`attempts` 是尝试次数，不一定等于请求数。
- `main flow usage`：同一轮结束时，按可选 `tokenUsage` 投影在轮次起止时的差值报告主流程用量。它无法给出请求数或耗时，所以这两项始终是 `unknown`。

两条汇总行中，`totalInputTokens` 是缓存读取、缓存写入和未缓存输入之和，`cacheHitRate` 是 `cacheReadTokens / totalInputTokens` 的百分比。任一输入项缺失或分母为零，命中率显示 `unknown`。未知用量不等于零，也不能据此判断是否收费。

## <a id="cost-and-privacy"></a>费用与隐私

每次验收通过可选的 `subagents` 服务及其 `spawn` provider 启动一个全新的独立子 Agent，使用继承自当前会话的提供方和模型路由；它以主 Agent 为父级并拥有独立上下文，继承主 Agent 的工具与运行权限（用于读取、检索和运行不会修改文件的检查），不重放主 Agent 的对话历史。插件向子 Agent 传入一条初始任务消息：固定的验收指令在前，随后是序列化后的用户材料；DSH 自身的子 Agent 系统提示、工具定义与运行上下文另由宿主提供。它会增加用量和等待时间；主 Agent 为补充证据或修复问题而调用模型和工具，还会另有开销。多 Agent 协作时，根 Agent 停止前的被动门控只查询宿主状态，不调用模型，也不发送额外材料。验收没有插件设置的超时或截止时间，旧配置键 `timeoutMs` 会被忽略。

### 哪些内容会发送给模型？

宿主从会话事件中选择材料，不重放主 Agent 的完整历史、推理过程或主系统提示；请求也不会专门附上会话 ID、轮次、尝试次数、时间戳或用量统计。验收子 Agent 继承主 Agent 的工具定义与运行权限，这是 DSH 子 Agent 上下文的一部分。不同会话不共用验收材料。

| 材料 | 可能包含的内容 |
| --- | --- |
| 用户要求 | 当前任务最近 24 条要求，每条最多 4,000 字符，另有最多 1,600 字符的引用上下文。来源包括 `user`、`user-question-reply` 及成功的 `ask_user_question` 回答。插件自己的 `fortisloop-review` 反馈不算用户要求。 |
| 澄清 | 结构化回答保留选中项、自定义文本和可匹配的问题；跳过不代表同意。待答问题可通过 `priorClarifications` 随下一次请求发送。 |
| 工具记录 | `tool`、`call`、`ok`、`change`、`test`、`testOutcome`、`output`。调用摘要最多 400 字符，输出最多 1,200 字符。可包含命令、路径、工具返回的文本和同一任务较早轮次的有效记录。 |
| 文件 | 宿主可按识别为修改操作的工具参数中的路径，只读获取会话工作区内文件的当前内容。最多 6 个文件，每个最多 4,000 字符，截断时标记 `truncated`。即使写入没成功，也可能读到原有内容；没有可识别路径则可能漏掉文件。 |
| 交付正文 | 对识别为写作、翻译、解释或问答的任务，可附上该任务最近的助手回答文本，最多 12,000 字符。 |

长度限制不等于只发摘要，短输出或短文件可能完整发送。插件按模式尽力遮盖密钥，不能保证全部移除。若材料不能交给当前模型提供方，请在开始任务前[停用验收](#configuration)。停用不改变主 Agent 自己的数据处理方式。

### 哪些内容会留下？

状态包含 `state` 和 `turn`，可附 `detail`、`code` 和 `activities`。`reviewing` 历史条目携带验收子 Agent 的活动：`thinking` 显示其脱敏、限长的推理，工具活动（例如 `commands` 和 `read`）显示脱敏后的输入/输出摘要；网页状态行像 DSH 行内活动摘要一样支持逐行展开查看详情。验收子 Agent 继承主 Agent 的工具与运行权限，但只读检查是提示词约束，不是插件强制的沙箱；主 Agent 的修复步骤仍留在 DSH 原生过程摘要中。网页的 `detail` 最多 600 字符，可能包含摘要、缺口、问题或解除条件。每个会话仅在内存中保留最近 32 个有状态的轮次；会话或 Agent 销毁、插件卸载或进程重启后会清除。

FortisLoop 状态日志包含轮次、状态、可选错误代码和会话 ID，不写 `detail`、提示词、工具输出、文件正文或澄清问题。分享诊断时请遮盖会话 ID，勿附完整对话、配置或敏感截图。DSH 自身的会话记录和提供方的数据保留规则另计。详见[架构中的数据边界](architecture.md#data-boundaries)。

## <a id="limits"></a>哪些轮次会跳过？哪些要求可能漏掉？

- 验收只针对普通主 Agent 会话，并锚定真实用户要求。子 Agent 自己的会话、侧聊、没有真实用户输入的定时或目标续跑轮次，以及已取消、出错或输出被截断（`max-tokens`）的轮次会跳过。根 Agent 为处理子 Agent 的 `subagent-settled` 或 `agent-message` 结果而续跑的轮次可以验收，此时仍以最近的真实用户任务要求为准，这些通知不算用户需求；没有真实用户需求时不验收。新输入可能使正在进行的验收失效；已经写出的开始日志不代表有最终结论。
- 多 Agent 协作时，相关子 Agent 及后代仍在工作（包括仍在运行、尚未完成启动或结算）、或根 Agent inbox 还有未处理的子 Agent 结算消息时，插件暂缓验收且不消耗次数；等根 Agent 收到并处理结果、再次准备结束当前用户任务轮次时才验收。空闲驻留且只在等待输入的子 Agent 不算工作；已完成、失败或取消的子 Agent 不阻塞验收。验收期间相关子 Agent 产生新结果使依据变化时，这次过期结果会被作废丢弃（已开始的验收不退次数）。
- 多 Agent 门控的已知边界：DSH 对仍在等待用户回答的本地子 Agent 仍报告 `running`，因此可能延迟根轮次的验收结论（不会锁住界面或阻止根 Agent 结束该轮）；可选 DSH API 缺失或查询失败时沿用旧停止验收行为；插件重载前已启动的运行可能缺少生命周期事件，外部子 Agent 也只能依赖 start/end 事件跟踪；子 Agent 自己的工具和测试记录不聚合进验收，整体验收依赖根 Agent 的最终答复、根会话记录和工作区。实现与验证范围见[架构](architecture.md#multi-agent-gate)。
- 可选的 `sessionProjections` 服务通过 `userQuestions` 表明主 Agent 正在等回答时，插件跳过验收。`open` 表示正在等；`continued` 表示主 Agent 已继续，即使仍可稍后回答也不算等待。单凭问号不会跳过。
- 选择需求时，插件先看当前轮的全部有效输入。只有它们都属于续写、修订、引用或澄清回答，才沿着这条链回溯到首个实质请求。主题相同不代表同一任务。写成独立新请求时，先前的约束和工具证据可能不会带入。可用“只”“再”“保留”“改回”等明确衔接，或重述重要条件。
- 插件按措辞判断任务边界，不额外调用模型改写要求。“就按你说的”这类回答只有在能从紧邻的提问中识别出明确建议时，才会附上对应建议句。判断任务、修改和测试的规则都可能误判；模型也可能漏掉错误或提出不必要的要求。验收通过不能证明结果一定正确。
- 不支持按会话开关、手动复验、自定义验收提示、替换验收模型或预设，也没有独立的活动仪表盘、规划器或跨会话记忆；验收器活动以可展开子行内联在状态行中。

## <a id="uninstall"></a>卸载

如果只想暂停，请按[关闭方式](../README.md#disable)保留安装。要移除包，在 **插件** 中选择 DSH-FortisLoop 并确认卸载，或对普通配置档案运行：

```powershell
dsh plugin --profile web remove dsh-fortisloop
```

命令行卸载后重启对应进程；界面卸载则按提示操作。仅移除配置档案补丁中不再需要的 `fortisloop` 覆盖项，若列表已空就保留 `[]`。在插件页确认已移除，或用 `dsh --profile web --dump-config` 确认不再有 `id: fortisloop`。

卸载不会删除 DSH 已保存的对话、会话数据或日志，也不会撤销主 Agent 对文件或外部系统的修改。
