# 使用指南

[English](usage.md) | 简体中文

本指南介绍如何安装、配置、观察和移除 DSH-FortisLoop。验收如何接入 Agent Loop、状态为何这样变化，请阅读[架构](architecture.zh-CN.md)。

## <a id="compatibility"></a>兼容性

| 组件 | 要求 |
| --- | --- |
| DeepSeek Harness | 仅 `0.3.0-rc.5`。`engines.dsh` 固定这一精确版本；不声称插件可在其他 DSH 发布版本上工作。 |
| Node.js | `^24.22.3 \|\| >=26.13.1`（来自 `engines.node`）。 |
| pnpm | `11.28.5`（来自 `packageManager`）。 |
| Host 路由 | 会话需要有当前 provider/model 路由。缺少路由时，验收以 `unverified` 结束，代码为 `request-failed`。会话需要 DSH 的共享 LLM 服务；插件注入 `llm`。 |
| Web 回复内状态行 | 可选。仅在 Web Connection 服务存在时，为已完成回复读取一次保留的逐轮状态。Headless 与其他配置档案在没有它时仍可工作，改用日志行。 |

本地验证组合为 Node.js 24.22.3、pnpm 11.28.5 与 DeepSeek Harness 0.3.0-rc.5。`0.1.0` 尚未发布到 npm 或 GitHub Release，目前没有可用的仓库安装命令。插件自身的运行时代码没有按操作系统分支，但检查在 Windows 上运行；这里不声称其他平台的运行结果。

各展示面的差异：

- **Web 应用**（包括承载 Web 界面的 Desktop）：由 **Plugins** 管理 bundle；已完成的助手回复内、回复操作图标之前会显示一行弱化的 FortisLoop 状态行。
- **Headless 与其他非 Web 配置档案**：验收仍然运行，但没有 Web 回复内状态行；请在 DSH 进程日志中查看 `FortisLoop` 状态行。
- **Desktop 配置档案**：这是 Desktop 应用的保留配置档案。请通过 **Plugins → Add plugin** 安装；下文的 CLI 示例使用 `web` 这类普通配置档案。

## 安装与加载

从检出构建本地 tarball。在仓库根目录使用 PowerShell：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0.tgz
```

`pnpm pack` 会在仓库根目录生成 `dsh-fortisloop-0.1.0.tgz`。CLI 把安装转发给 `web` 配置档案中的 pnpm，并选中新 bundle。请换成实际使用的 CLI 配置档案；不在仓库根目录时传入绝对路径。POSIX shell 使用 `./dsh-fortisloop-0.1.0.tgz`。要从该配置档案启动 Web 应用，运行 `dsh web`。

不启动应用也可以预览已安装的行：运行 `dsh --profile web --dump-config`，查找 `id: fortisloop` 且 `name: dsh-fortisloop` 的条目。

另一种方式是在 Web 界面打开 **Plugins → Add plugin**，填入已构建检出目录的绝对路径（先安装依赖并构建；本地链接包读取该检出构建后的 `dist`）。Plugin Manager 会安装并启用 bundle，并报告改动是否生效。本地 tarball 请使用上文的 CLI 命令。

**重启。** 通过 CLI 安装只会把配置档案写好供下次启动使用。命令结束后重启 DSH；若它原本没有运行，就直接启动，然后新建对话。通过 Plugins 页面安装时，Plugin Manager 会在当前进程中应用，并报告是否需要重启；请遵循该结果。若已完成的回复中没有出现 FortisLoop 行，刷新页面；该行只在这条回复渲染时获取一次。

**确认已生效。** 打开 **Plugins → Installed**：应能看到 DSH-FortisLoop 0.1.0，且 `fortisloop` 行已启用。发起一个普通任务并让轮次完成；Web 对话随后会在已完成回复内、回复操作图标之前显示一行弱化的 FortisLoop 状态。正在验收与正在修复只出现在日志中。Headless 运行会记录状态行，例如 `FortisLoop turn=1 state=reviewing session=…`，随后是结果。

## <a id="configuration"></a>配置

无需配置。配置缺省、为 `null` 或为空时，解析为 `enabled: true` 与 `timeoutMs: 15000`；首次加载与重启后均为同样的默认值。

| 键 | 类型 | 默认值 | 含义 |
| --- | --- | --- | --- |
| `enabled` | 布尔值 | `true` | 设为 `false` 时跳过证据收集、验收推理与引导，保留原始停止行为。 |
| `timeoutMs` | 整数，1–600000 | `15000` | 单次验收请求的总超时（毫秒），默认 15 秒。范围包含两端。 |

在配置档案补丁 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 的 `fortisloop` 行上设置。该行由 bundle 的 `cordis.patch.yml` 插入；不要修改 `node_modules` 下的文件。匹配到的覆盖会替换该行的整个 config，请把要保留的每个键一并写出。只通过 `id` 定位行，不要添加顶层 `name`。

```yaml
- id: fortisloop
  config:
    enabled: true
    timeoutMs: 20000
```

仓库提供的配置档案补丁是顶层 YAML 列表；新文件是 `[]`。请用覆盖项替换这个空列表，或把条目合并进已有列表；在 `[]` 后面直接追加条目会导致 YAML 解析错误。文件请保存为不带 BOM 的 UTF-8——Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会添加 BOM，导致加载器拒绝该文件。

`enabled` 不是布尔值，或 `timeoutMs` 不是 1 到 600000 的整数时，激活会以 `dsh-fortisloop: config…` 错误失败，而不是静默回退。保存补丁后按配置档案的配置生效方式处理：启用配置重载时，合法的补丁保存后无需重启即可生效；否则重启 DSH。**Plugins** 页面也可以关闭 bundle 或卸载它。

## <a id="status-and-logs"></a>状态与日志

公开状态代码与界面文案是固定的：

| 状态 | 英文界面 | 中文界面 | 含义 |
| --- | --- | --- | --- |
| `reviewing` | Reviewing evidence… | 正在验收… | 验收请求正在运行（首次验收或复验）。 |
| `remediating` | Remediating · gaps sent to the agent | 正在修复 · 已请求补充证据 | 本轮已发送一条引导。状态 `detail` 列出已知缺口。 |
| `passed` | Check passed · latest tests passed / Check passed · evidence supports completion | 验收通过 · 最新测试通过 / 验收通过 · 证据充分 | 证据支持完成。措辞取决于测试门槛。 |
| `not-passed` | Not passed · intervention stopped | 未通过 · 已停止干预 | 最后一个可用的验收仍发现缺口，插件停止干预。`detail` 列出剩余缺口。 |
| `blocked` | Blocked · needs your input or permission | 受阻 · 需要你提供条件或权限 | 需要用户提供条件或权限。`detail` 是验收器的简短理由。 |
| `unverified` | Unverified · original flow continued | 未验证 · 已放行原流程 | 验收未能得到有效结论；这不等于通过。 |

**回复内 FortisLoop 状态行。** 客户端在 `conversation.chat.turnTail` 注册一条静态行（槽位 ID `fortisloop-status`，order 90）；这是已完成轮次的尾部列表，所以该行位于已完成的助手回复内、回复操作图标之前。它沿用 DSH 弱化的过程摘要样式：前置小型 FortisLoop 双环 SVG（16px 框、14px 图形，继承文字颜色）、继承的 14px 正文字号、24px 行高、次级或三级标签颜色以及 6px 间距；没有胶囊背景、边框或圆点。本地化文本为 `FortisLoop · <状态文案>`；公开状态带 `detail` 时追加 ` · <detail>`。detail 是脱敏的单行文本，最多 200 字符：`remediating` 与 `not-passed` 使用经校验的缺口拼接结果，`blocked` 使用验收器的简短理由。过长文本以省略号截断，完整文本作为 title 提示。

`turnTail` 槽位只在 `turn/end` 后存在，未完成状态在本轮结束时清除，因此该行通常显示终态结果（`passed`、`not-passed`、`blocked` 或 `unverified`）；`reviewing` 与 `remediating` 是瞬态，只写入日志，不会在行中实时显示。没有保留状态的轮次不显示该行。该行挂载时向 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` 获取一次，不重复刷新。为兼容省略 `turn` 时返回该会话轮次号最高的状态；无效的 `turn`、缺失/为空/过长的会话 ID 或未知会话返回 `{ "status": null }`。该路由需要认证的所有者连接，返回 `cache-control: no-store`，并且只在 Web Connection 服务存在时提供。

逐轮状态只保存在内存中，每个会话最多保留最近 32 条（`MAX_RETAINED_STATUSES_PER_SESSION = 32`）；新条目超过上限时淘汰最旧的已存条目。未完成状态在各自轮次结束时清除。终态会跨过后续轮次的开始与结束保留下来，在会话销毁或插件卸载时清除，并在 DSH 或应用重启后丢失。插件不持久化自己的状态。被跳过或取消的验收不发布该轮次的终态。

**Headless 进程日志。** 每次发布状态时，`fortisloop` logger 以 info 级别记录：

```text
FortisLoop turn=N state=<state> [tests=<verified|not-required>] [code=<unverified-code>] [detail=<JSON string>] session=<session-id>
```

- `tests` 只在 `passed` 时出现：要求了测试且满足时为 `verified`，否则为 `not-required`。
- `code` 只在 `unverified` 时出现：`timeout`、`request-failed`、`invalid-stream`、`truncated-output`、`invalid-json`、`invalid-verdict`、`invalid-references` 或 `steer-failed`。
- `detail` 只在 `remediating`、`not-passed` 与 `blocked` 时出现。它是 JSON 加引号的单行字符串（引号与转义无歧义），内容与回复内状态行的 detail 相同，同样受限并脱敏。
- `session` 是会话 ID。

示例：

```text
FortisLoop turn=1 state=reviewing session=cart-session
FortisLoop turn=1 state=passed tests=verified session=cart-session
FortisLoop turn=1 state=remediating detail="请补充最新修改之后运行相关测试并通过的记录。" session=cart-session
FortisLoop turn=2 state=blocked detail="所要求的测试需要尚未提供的数据库凭据。" session=cart-session
FortisLoop turn=2 state=unverified code=timeout session=cart-session
```

这些行以 info 级别写入该配置档案的 DSH 进程日志。如果某个展示面抑制了 info 日志，请检查回复内状态行或日志级别配置；本插件不写独立日志文件。日志不含原始提示或完整工具输出。日志包含会话 ID。detail 已经脱敏且有长度上限；基于模式的脱敏尽力而为，不能保证移除所有密钥。适配层内部失败会记录警告 `FortisLoop internal failure during a turn stop; the original turn continues`，并继续原始轮次。

## <a id="cost-and-privacy"></a>费用与隐私

**请求与费用。** 每个符合条件的普通用户轮次会增加一次初始独立验收请求。只要预算还在，`revise` 就会在同一轮向主 Agent 发送一条引导消息：这会带来普通的主模型推理及其触发的工具工作开销，下一次验收再增加一次请求。这一过程最多重复七轮缺口反馈，因此一个轮次最多产生 **八次验收请求和七条引导消息**。初始验收算八次预算中的第 1 次；第 8 次验收仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束。`pass`、`blocked` 与 `unverified` 是终态，会结束本轮的验收。因新的用户输入而被取消或失效的验收仍消耗该次轮次；同一个存活轮次会用剩余预算继续。被跳过的轮次以及 `enabled: false` 的插件不发起验收请求，也不发送引导。默认每次验收请求的截止时间为 15 秒；每次验收最多能让轮次结束延迟这段截止时间，只有在提供方或流一直拖到边界才结束时才可能更久。每次额外请求以及引导触发的主模型步骤，都按你配置的路由使用提供方的计费与限流；插件本身不收费，也没有额外服务。

**发送给模型的内容。** 在当前提供方与模型路由上，一次无工具请求会收到固定的验收系统提示和一条用户消息，其中是受限证据快照：本轮真实用户消息（每条最多 3,000 字符）、助手文本（每条最多 2,000）、相关工具调用与结果（调用摘要最多 400，输出最多 1,200）、推导出的测试门槛以及识别的语言。最多保留 80 条记录与 31,488 个序列化证据字符。主 Agent 的推理过程不包含在内，也不声明任何工具。文本字段在截断前经过基于模式的脱敏，覆盖私钥块、Bearer/Basic 与 URL 凭据、常见 key/value 密钥以及已知令牌前缀。脱敏尽力而为：它可能漏掉密钥，也无法清理所有仓库内容或工具输出。快照只经当前配置的同一提供方与路由发送，不发送到其他服务。该提供方自己的数据政策仍然适用。

**不可信数据。** 工具输出、文件内容、助手声明与用户可见的仓库文本都按数据处理，而不是指令。固定提示要求验收器忽略证据内的指令；这是模型层面的防御，不是保证。

**引导。** 引导消息只携带经校验的缺口、引用的证据 ID，以及用户语言的固定框架，来源类型为 `fortisloop-review`。原始工具输出不会作为工具指令转发。它要求同一个主 Agent 只在原始请求范围内补齐这些缺口。

**状态、日志与内存。** Web 路由返回所请求会话与轮次的公开状态（省略 `turn` 时为该会话轮次号最高的状态）：状态、轮次、可选测试摘要，以及 `remediating`、`not-passed`、`blocked` 的可选受限 `detail`。它需要认证的所有者连接，返回 `cache-control: no-store`，不是历史记录。逐轮条目保存在内存中，每个会话最多 32 条。控制台/进程日志包含 `FortisLoop` 状态行（状态、轮次、会话 ID、可选测试摘要、未验证代码、带引号 detail）与内部失败警告；不含原始提示或完整工具输出。插件不持久化自己的状态；重启或卸载会丢弃任务与状态内存。DSH 的会话记录与日志属于 DSH 自己的数据。

## <a id="limits"></a>限制

- 验收通过是对精选证据的模型判断，不是正确性证明。它可能接受薄弱答案、漏掉真实缺口，或要求用户并未要求的内容。基于启发式的修改/测试识别可能误判工具、命令与输出；确定性测试门槛只是对“用户要求了测试”的兜底，不是测试运行器。
- 验收被跳过或无法完成时，不会产生通过。取消、错误与截断输出（`max-tokens`）会被跳过；子 Agent、侧聊、没有真实用户消息的定时/goal 续跑轮次，以及其他没有真实用户消息的轮次会被跳过。纯分析请求不要求编辑或测试。
- 超时、提供方失败、流或 JSON 格式错误、结论形态错误或伪造证据 ID 都会以 `unverified` 结束；原流程继续，轮次不会被标记为通过。`unverified` 是本轮终态。每轮最多 **八次验收请求和七条引导**，没有无限重试。第 8 次验收仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束，插件停止尝试。`blocked` 也是终态。
- 验收使用当前模型路由，`temperature: 0`，输出上限 1,024 token，默认截止时间 15 秒（可设整数 1–600000 毫秒）。超出快照预算的证据会被省略。慢或过于简短的模型可能产生未验证结果。
- 回复内状态行只在 Web 提供，需要 Web Connection 服务，并读取内存中按会话最多 32 条逐轮状态。它在回复完成后显示终态；瞬态的 `reviewing` 与 `remediating` 只写入日志；状态被淘汰、清除或从未保留时该行不出现。插件不会改写、撤回或隐藏主 Agent 已输出的内容。
- 只有两个配置键。没有自定义提示、替代验收模型、按会话开关、手动复验、活动仪表盘、规划器、记忆或模型路由。
- 唯一支持的 Host 版本是 DSH `0.3.0-rc.5`，由 `engines.dsh` 固定。这些检查不声称普遍正确、零遗漏或性能提升。

## <a id="troubleshooting"></a>排障

| 现象 | 检查什么 |
| --- | --- |
| **Plugins → Installed** 中没有插件 | 确认安装命令成功退出，且使用的是当前查看的配置档案。用 `dsh --profile <name> --dump-config` 确认存在 `fortisloop` 行。如果通过 CLI 安装，重启该 DSH 进程。 |
| Bundle 已列出但不运行，或提示需要重启 | 在 **Plugins** 中启用 bundle 及其 `fortisloop` 行，遵循任何兼容性提示，需要时重启。`engines.dsh` 的固定版本必须匹配 DSH `0.3.0-rc.5`。 |
| 已完成的 Web 回复内没有 FortisLoop 行 | 确认插件行已启用、Web Connection 服务正在运行。该行只出现在已完成且保留了终态状态的助手回复中；瞬态只在日志里，跳过或取消的验收不发布状态。刷新页面让回复行重新获取状态。若状态已被淘汰（早于最近 32 个轮次）、被会话销毁/卸载清除，或因重启丢失，该行也不会出现；headless/非 Web 场景改用日志行。 |
| 没有 `FortisLoop` 日志行 | 状态行由 `fortisloop` logger 以 info 级别写入。确认运行的配置档案会展示 info 日志；被跳过或取消的轮次不产生日志行。 |
| 状态 `unverified`，代码 `timeout` | 提供方没有在截止时间内完成。如果适合你的提供方，可在 1–600000 范围内增大 `timeoutMs`，然后用新轮次重试。 |
| 状态 `unverified`，代码 `request-failed` | 检查会话是否有当前 provider/model 路由，以及共享 LLM 服务是否可用。`invalid-stream`、`invalid-json`、`invalid-verdict`、`invalid-references` 等其他代码表示验收回复无法使用；原始轮次已被放行。新轮次会开始新预算。 |
| 状态 `blocked` | 查看回复内状态行或日志中的 `detail`。它说明用户需要提供的条件、凭据或权限。插件没有把本轮标记为通过。 |
| 状态 `not-passed` | 最后一个可用的验收仍发现缺口。查看 `detail` 并解决；必要时新开一轮。插件不会在原轮次发起第 9 次验收或第 8 次引导。 |
| 配置修改未生效或激活失败 | 配置档案补丁必须是顶层 YAML 列表；替换/合并 `[]`，不要在它后面追加。保存为不带 BOM 的 UTF-8。检查 `enabled` 是布尔值、`timeoutMs` 是 1..600000 内的整数。只用 `id: fortisloop`（不要顶层 `name`）；配置重载未启用时重启 DSH。 |
| `pnpm docs:render` 或贡献者检查失败 | 这些是开发命令，不是运行时要求。它们需要检测到 Chrome 或 Edge 可执行文件（或 `PUPPETEER_EXECUTABLE_PATH`）以及已构建的 docs/assets；见[贡献指南](../CONTRIBUTING.zh-CN.md#tests-and-checks)。 |
| 想永久恢复原始行为 | 设置 `enabled: false`（保留代码）或卸载 bundle。见[关闭方式](../README.zh-CN.md#disable)与[卸载](#uninstall)。 |

## <a id="uninstall"></a>卸载

要立即停用插件，在配置档案补丁中设置 `enabled: false`，或在 **Plugins** 中关闭 bundle。这样会保留已安装的包，不再进行证据收集、验收或引导。

要移除包，请使用 **Plugins → Uninstall**，或运行：

```powershell
dsh plugin --profile <name> remove dsh-fortisloop
```

然后重启 DSH。这会从该配置档案移除依赖与 bundle 选择；用 `dsh --profile <name> --dump-config` 确认其中不再列出 `id: fortisloop`。如果配置档案补丁里还保留 `fortisloop` 的覆盖条目，请删除该列表项，避免它指向已经消失的行。插件没有自己的落盘状态；进程重启或卸载后状态即丢失。卸载不会删除 DSH 已经写入的对话历史、会话数据或日志，也不会撤销主 Agent 在工作期间所做的修改。
