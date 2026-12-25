# 使用指南

简体中文 | [English](usage.en.md)

本页面向使用或运维 DSH-FortisLoop 的用户：安装、兼容性、配置、日常表现、费用与隐私、排障和卸载。完整实现、协议与数据字段见[架构](architecture.md)。

## <a id="compatibility"></a>兼容性

| 组件 | 要求 |
| --- | --- |
| DeepSeek Harness | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1`（`engines.dsh` 声明这一精确范围）。最低支持并验证的版本是 `0.3.0-alpha.1`。`^0.3.0-alpha.1` 涵盖 0.3.0 系列（低于 0.4.0）；`0.4.0-alpha.1` 是唯一显式纳入并经测试的 0.4 alpha，其他 0.4 alpha 不在范围内。更早的 DSH 0.2.x 不受支持，也未做运行验证。 |
| Node.js | `^24.22.3 \|\| >=26.13.1`（来自 `engines.node`；不包含 Node 25）。 |
| pnpm | `11.28.5` 是已验证的开发与安装工具链，也是 `packageManager` 的固定版本；不是插件运行时要求。 |
| 验收服务 | 每个验收轮次都需要配置档案可选的 `subagents` 服务及其 `spawn` 提供方。服务或提供方不可用时，该轮以 `unverified` 结束（`request-failed`），不会隐藏地回退到直接 LLM 调用。父会话需要当前预设与模型路由；子 Agent 继承父 Agent 的预设、模型路由与工具。它的提示词限制它只做只读查看与非修改性检查，禁止编辑、修改配置、发送消息或向用户提问。工具是继承来的，不是独立的无工具沙箱。 |
| 网页状态历史 | 可选。逐次尝试的验收行与已完成轮次的结果仅在网页连接服务存在时提供；无头模式与其他配置档案没有网页结果时仍可工作，改用日志行。 |

以下兼容性事实适用于当前 `main` 上尚未发布的改动；已发布的 `v0.1.0-beta.1` GitHub 预发布版 是较早的构建，仍要求精确的 DSH `0.3.0-rc.5`，不支持这一较宽范围，并带有旧图标、旧的 `.zh-CN.md` 文档结构与仅英文描述。当前 `main` 声明的 `engines.dsh` 范围是 `^0.3.0-alpha.1 || 0.4.0-alpha.1`；最低支持并验证的版本是 `0.3.0-alpha.1`。已验证的开发与安装工具链为 Node.js 24.22.3 与 pnpm 11.28.5（pnpm 是开发与安装工具，不是插件运行时要求）。在该工具链上，宿主集成测试使用 DSH 0.3.0-alpha.1、0.3.0-rc.1、0.3.0-rc.5 与 0.4.0-alpha.1 时均 6/6 通过。更早的 DSH 0.2.x 不受支持，也未做运行验证。没有发布到 npm，当前 `main` 上这些改动没有新的发布标签或发布页面。插件自身的运行时代码没有按操作系统分支，但检查在 Windows 上运行；这里不声称其他平台的运行结果。

各展示面的差异：

- **网页应用**（包括承载网页界面的桌面应用）：由 **插件** 管理插件包；受验收轮次的助手回复会显示 FortisLoop 状态历史行——验收运行时实时出现，回复完成后仍保留。带有已采集活动的行可以展开。
- **无头模式与其他非网页配置档案**：验收仍通过可选的 `subagents` 服务运行，但没有网页状态历史；请在 DSH 进程日志中查看 `FortisLoop` 状态行。
- **桌面应用配置档案**：这是桌面应用的保留配置档案。请通过 **插件 → 添加插件** 安装；下文的命令行示例使用 `web` 这类普通配置档案。

## 安装与加载

**当前 main 的本地构建（尚未发布）。** 以下步骤适用于当前 `main` 上 beta.1 之后尚未发布的改动；`package.json` 的 `version` 仍为 `0.1.0-beta.1`，直到下一次发布。要现在使用新的 DSH 范围、双语元数据、新图标与当前文档，请在仓库根目录用 PowerShell 构建并安装：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`pnpm pack` 会在仓库根目录生成 `dsh-fortisloop-0.1.0-beta.1.tgz`；文件名与旧发布压缩包相同，但内容来自当前 `main`。`dsh plugin --profile web add` 会把安装转发给 `web` 配置档案中的 pnpm，并选中新插件包；请换成实际使用的命令行配置档案，不在该目录时传入绝对路径。POSIX shell 使用 `./dsh-fortisloop-0.1.0-beta.1.tgz`。要从该配置档案启动网页应用，运行 `dsh web`。

**已发布的 `v0.1.0-beta.1` GitHub 预发布版（较早构建）。** [v0.1.0-beta.1 发布页面](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1)（标签 `v0.1.0-beta.1`，2026-12-26）提供的 `dsh-fortisloop-0.1.0-beta.1.tgz` 与 `dsh-fortisloop-0.1.0-beta.1.tgz.sha256` 是较早构建。下载后对照校验文件验证 SHA-256，然后在包含该压缩包的目录中运行上文相同的 `dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz` 命令。该资产要求精确的 DSH `0.3.0-rc.5`，并带有旧图标、旧 `.zh-CN.md` 文档结构与仅英文描述；它不支持当前 `main` 的宽范围、双语元数据或新图标。没有新的标签、发布日期或发布页面，也没有 npm 发布。

不启动应用也可以预览已安装的行：运行 `dsh --profile web --dump-config`，查找 `id: fortisloop` 且 `name: dsh-fortisloop` 的条目。

另一种方式是在网页界面打开 **插件 → 添加插件**，填入已构建检出目录的绝对路径（先安装依赖并构建；本地链接包读取该检出构建后的 `dist`）。插件管理器会安装并启用插件包，并报告改动是否生效。当前 `main` 的本地构建请使用上文的 `dsh plugin --profile <name> add <tarball>` 命令；旧资产的安装边界见上文。

**重启。** 通过命令行安装只会把配置档案写好供下次启动使用。命令结束后重启 DSH；若它原本没有运行，就直接启动，然后新建对话。通过插件页面安装时，插件管理器会在当前进程中应用，并报告是否需要重启；请遵循该结果。若回复中没有出现 FortisLoop 状态行，刷新页面；客户端会立即读取该轮次的状态历史，并在轮次尚未结束时持续刷新。

**确认已生效。** 打开 **插件 → 已安装**：应能看到 DSH-FortisLoop 0.1.0-beta.1，且 `fortisloop` 行已启用。发起一个普通任务。在网页对话中，助手回复会显示验收行：验收运行时出现 `正在验收…`，发现缺口且预算还在时变为 `验收未通过 · 已请求修复`，并带简短说明；终态结果显示为 `验收通过 · 最新测试通过`、`验收通过 · 证据充分`、`未通过 · 已停止干预`、受阻说明或 `未验证 · 已放行原流程`。不存在 FortisLoop 的“正在修复”行；主 Agent 的修复步骤留在 DSH 原生过程摘要中。带有验收子 Agent 活动的行可展开查看脱敏摘要。完整状态、费用与日志说明见下文；排版与渲染细节见[架构](architecture.md)。

## <a id="configuration"></a>配置

无需配置。配置缺省、为 `null` 或为空时，解析为 `enabled: true` 与 `timeoutMs: 120000`；首次加载与重启后均为同样的默认值。

| 键 | 类型 | 默认值 | 含义 |
| --- | --- | --- | --- |
| `enabled` | 布尔值 | `true` | 设为 `false` 时跳过证据收集、验收与引导，保留原始停止行为。 |
| `timeoutMs` | 整数，1–600000 | `120000` | 一次完整验收子 Agent 运行/激活（启动加子 Agent 工作）的总超时（毫秒），默认 120 秒。 |

在配置档案补丁 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 的 `fortisloop` 行上设置。该行由插件包的 `cordis.patch.yml` 插入；不要修改 `node_modules` 下的文件。匹配到的覆盖会替换该行的整个配置，请把要保留的每个键一并写出。只通过 `id` 定位行，不要添加顶层 `name`。

```yaml
- id: fortisloop
  config:
    enabled: true
    timeoutMs: 60000
```

仓库提供的配置档案补丁是顶层 YAML 列表；新文件是 `[]`。请用覆盖项替换这个空列表，或把条目合并进已有列表；在 `[]` 后面直接追加条目会导致 YAML 解析错误。文件请保存为不带 BOM 的 UTF-8——Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会添加 BOM，导致加载器拒绝该文件。

`enabled` 不是布尔值，或 `timeoutMs` 不是 1 到 600000 的整数时，激活会以 `dsh-fortisloop: config…` 错误失败，而不是静默回退。保存补丁后按配置档案的配置生效方式处理：启用配置重载时，合法的补丁保存后无需重启即可生效；否则重启 DSH。**插件** 页面也可以关闭插件包或卸载它。

## <a id="status-and-logs"></a>你会看到什么

在网页对话中，受验收轮次的助手回复会显示验收行。验收进行时显示 `正在验收…`；如果发现缺口且预算还在，该尝试会就地变为 `验收未通过 · 已请求修复`，并带一段简短说明，列出它发现的具体缺口。缺口会交还给同一个主 Agent；它下一次停止后会再次验收。

| 状态 | 界面文案与含义 |
| --- | --- |
| `reviewing` | `正在验收…`：正在检查本轮证据。 |
| `remediating` | 内部状态，不会显示为一行；准备把缺口交回同一个主 Agent。它的 `detail` 字段说明已知缺口。 |
| `passed` | `验收通过 · 最新测试通过` 或 `验收通过 · 证据充分`：可见证据支持完成；要求测试时还满足测试通过要求。 |
| `not-passed` | `未通过 · 已停止干预`：最后一个可用轮次仍发现缺口，自动复验已停止。 |
| `blocked` | 受阻说明：需要你补充条件、凭据或权限，插件不会伪造通过。 |
| `unverified` | `未验证 · 已放行原流程`：验收超时、失败或结论无效，原流程继续；这不代表通过。 |

如果失败尝试之后插件请求修复，客户端会把该尝试显示为 `revised`（`验收未通过 · 已请求修复`，并带对应的 `detail` 字段）；它只存在于客户端界面，不会改变 Host 的内部状态。最终结果出现在该尝试行或已完成轮次尾部。不存在 FortisLoop 的“正在修复”行；主 Agent 的修复步骤留在 DSH 原生过程摘要中，不会由 FortisLoop 重复或收集为验收活动。

带有验收子 Agent 活动的行可以展开，查看缩进的子行，例如 `思考 · …`、`读取 · …`、`编辑文件 · …` 或 `运行命令 · …`。展开思考行会显示脱敏推理摘录；展开工具行会显示脱敏的输入与输出摘录。子行与所属分组可独立折叠，也可用点击或键盘切换。验收行只报告验收结果，不会改写主 Agent 已经输出的回答。完整的界面渲染与刷新规则见[架构](architecture.md)。

## <a id="cost-and-privacy"></a>费用与隐私

每个符合条件的普通用户轮次会启动一次新的验收子 Agent 运行。每次修复会增加主 Agent 自己的模型与工具开销，并带来下一轮验收；每轮最多八次验收子 Agent 运行和七条引导消息。默认一次完整验收运行的总超时为 120 秒（`timeoutMs`，整数 1–600000 毫秒）；超时或失败不会阻塞原流程，而是以未验证结束。

验收子 Agent 使用父 Agent 的预设、模型路由与工具，并收到本轮用户消息、助手文本、工具调用与结果的一份受限、脱敏、截断记录（证据快照），不包含主 Agent 的推理过程。它通过继承的工具做只读查看与非修改性检查；提示词禁止编辑文件、修改配置、发送消息或向用户提问，但工具并非独立沙箱。它使用当前配置的同一模型提供方，不发送到其他服务；子 Agent 自己的工具观察不属于证据快照，也不满足测试通过要求。

只有 `reviewing` 记录携带活动（每个验收组有行数上限）；`remediating` 记录只有 `detail`，没有活动。展开活动行可查看受限、脱敏的推理摘录与工具输入/输出摘录；这些摘录不保证完整，原始完整工具输出不会整体发送。基于模式的密钥脱敏尽力而为，不能保证移除全部密钥。状态的 `detail` 字段有长度上限并已脱敏。完整的数据边界与限制见[架构](architecture.md#data-boundaries)。

## <a id="limits"></a>限制

- 验收通过是对精选证据的模型判断，也可能参考子 Agent 自己的只读观察，不是正确性证明。它可能接受薄弱答案、漏掉真实缺口，或要求用户并未要求的内容。基于启发式的修改/测试识别可能误判工具、命令与输出；确定性的测试证据规则只在用户要求测试时兜底，它不是测试运行器。
- 验收被跳过或无法完成时，不会产生通过。主轮次的取消、错误与截断输出（`max-tokens`）会被跳过；子 Agent、侧聊、没有真实用户消息的定时/目标续跑轮次，以及其他没有真实用户消息的轮次会被跳过。纯分析请求不要求编辑或测试。
- 验收子 Agent 继承父 Agent 的预设、模型路由与工具。它的提示词限制它只做只读查看与非修改性检查，但这不是独立的无工具沙箱。若 `subagents` 或其 `spawn` 提供方不可用，或子 Agent 无法启动，该轮以 `unverified` 结束（`request-failed`）；没有隐藏回退。子 Agent 自己运行的测试不能替代主流程停止时记录的证据，也不满足测试通过要求。
- 超时、提供方失败、格式错误或非 `completed` 的子 Agent 结果、JSON/结论形态错误或伪造证据 ID 都会以 `unverified` 结束；原流程继续，轮次不会被标记为通过。`unverified` 是本轮终态。每轮最多 **八次验收子 Agent 运行（验收轮次）和七条引导**，没有无限重试。第 8 轮仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束，插件停止尝试。`blocked` 也是终态。
- `timeoutMs` 默认 **120 秒**（120000 毫秒），可设整数 1–600000；它限定一次完整验收子 Agent 运行/激活。慢的子 Agent 或工具运行可能产生 `unverified`。留给验收的证据有长度上限，超出部分会被省略。
- 验收运行期间如果出现新的用户输入、轮次结束，或会话、插件状态变化，尚未完成的验收会被取消或丢弃，不会用于本轮。超时或取消后，插件会等待验收子 Agent 清理资源（最多一秒的宽限）再继续。新的用户输入不能退回或扩大本轮预算。
- 验收状态历史只在网页界面提供，需要网页连接服务，并只保存在内存中，每个会话最多保留最近 32 个轮次。较早的尝试在轮次关闭后仍可查看，最终结果出现在该尝试行或回复尾部；会话销毁、插件卸载或 DSH 重启后这些内存状态会丢失。插件不会改写、撤回或隐藏主 Agent 已输出的回答。
- 展开活动行仅用于展示，不是验收证据。摘录受限且已脱敏，可能不完整或省略上下文；脱敏尽力而为，不能保证移除所有密钥。原始完整工具输出不会整体发送。完整字段、长度上限与数据边界见[架构](architecture.md#data-boundaries)。
- 只有两个配置键。没有自定义验收提示、替代验收模型或预设、按会话开关、手动复验、活动仪表盘、规划器、记忆或模型路由。

## <a id="troubleshooting"></a>排障

| 现象 | 检查什么 |
| --- | --- |
| **插件 → 已安装** 中没有插件 | 确认安装命令成功退出，且使用的是当前查看的配置档案。用 `dsh --profile <name> --dump-config` 确认存在 `fortisloop` 行。如果通过命令行安装，重启该 DSH 进程。 |
| 插件包已列出但不运行，或提示需要重启 | 在 **插件** 中启用插件包及其 `fortisloop` 行，遵循任何兼容性提示，需要时重启。`engines.dsh` 的声明范围必须匹配当前 DSH 版本：`^0.3.0-alpha.1 \|\| 0.4.0-alpha.1`（最低 `0.3.0-alpha.1`；`0.4.0-alpha.1` 是唯一显式纳入的 0.4 alpha；更早的 DSH 0.2.x 不受支持）。这是当前 main 上尚未发布的改动声明的范围；已发布的 v0.1.0-beta.1 旧资产只接受精确的 DSH 0.3.0-rc.5。 |
| 网页回复中没有 FortisLoop 行 | 确认插件行已启用、网页连接服务正在运行。只有实际进入验收并发布了状态的尝试才会出现行；被跳过、插件关闭、轮次早于最近 32 个轮次、会话销毁、插件卸载或重启后都不会出现。刷新页面重试；无头模式或其他非网页场景改用日志行。 |
| 某个组下没有子 Agent 活动行 | 子 Agent 的活动事件可能暂时不可用；验收仍会运行并显示普通行。活动采集只用于显示，不影响结论。 |
| FortisLoop 回复中没有 `正在修复`行 | 这是有意的。FortisLoop 只显示验收行；主 Agent 修复的思考与工具调用留在 DSH 原生过程摘要中，不会由 FortisLoop 重复或收集为验收活动。 |
| DSH 的会话面板 **子 Agent** 列出 `FortisLoop independent verification` | 这是有意且可见的。验收器是真实的本地 DSH 子 Agent，继承父 Agent 的预设、模型路由与工具；提示词限制它只做只读检查，但这不是独立沙箱。DSH 自己的子 Agent 面板与子对话面包屑会列出它；公开接口没有隐藏开关，插件无法隐藏它。 |
| 没有 `FortisLoop` 日志行 | 状态行由 `fortisloop` 日志记录器以信息级别写入。确认运行的配置档案会展示信息级日志；被跳过或取消的轮次不产生日志行。 |
| 状态 `unverified`，代码 `timeout` | 验收子 Agent 没有在运行截止时间内完成。如果适合你的提供方与工具，可在 1–600000 范围内增大 `timeoutMs`（默认 120000），然后用新轮次重试。 |
| 状态 `unverified`，代码 `request-failed` | 检查配置档案是否挂载了带 `spawn` 提供方的可选 `subagents` 服务，以及会话当前预设/模型路由与共享 LLM 服务是否可用。`invalid-json`、`invalid-verdict`、`invalid-references` 等代码表示子 Agent 的结论无法使用；原始轮次已被放行。新轮次会开始新预算。 |
| 状态 `blocked` | 查看回复行或日志中的 `detail`。它说明用户需要提供的条件、凭据或权限。插件没有把本轮标记为通过。 |
| 状态 `not-passed` | 最后一个可用的验收轮次仍发现缺口。查看 `detail` 并解决；必要时新开一轮。插件不会在原轮次发起第 9 轮验收或第 8 次引导。 |
| 配置修改未生效或激活失败 | 配置档案补丁必须是顶层 YAML 列表；替换/合并 `[]`，不要在它后面追加。保存为不带 BOM 的 UTF-8。检查 `enabled` 是布尔值、`timeoutMs` 是 1..600000 内的整数（默认 120000）。只用 `id: fortisloop`（不要顶层 `name`）；配置重载未启用时重启 DSH。 |
| `pnpm docs:render` 或贡献者检查失败 | 这些是开发命令，不是运行时要求。它们需要检测到 Chrome 或 Edge 可执行文件（或 `PUPPETEER_EXECUTABLE_PATH`）以及已构建的 docs/assets；见[贡献指南](../CONTRIBUTING.md#tests-and-checks)。 |
| 想永久恢复原始行为 | 设置 `enabled: false`（保留代码）或卸载插件包。见[关闭方式](../README.md#disable)与[卸载](#uninstall)。 |

## <a id="logs-and-diagnostics"></a>日志与诊断

无头模式与其他非网页场景把相同的状态写入 DSH 进程日志，使用信息级别。每发布一次状态会记录一行：

```text
FortisLoop turn=N state=<state> [tests=<verified|not-required>] [code=<unverified-code>] [detail=<JSON string>] session=<session-id>
```

- `state` 是 `reviewing`、`remediating`、`passed`、`not-passed`、`blocked` 或 `unverified`。
- `tests` 只在 `passed` 时出现：要求测试并满足时为 `verified`，否则为 `not-required`。
- `code` 只在 `unverified` 时出现，例如 `timeout`、`request-failed`、`truncated-output`、`invalid-json`、`invalid-verdict`、`invalid-references` 或 `steer-failed`。
- `detail` 只在 `remediating`、`not-passed` 与 `blocked` 时出现；它是 JSON 加引号的单行字符串，内容与路由历史中的 `detail` 相同，包括验收器的简短理由或剩余缺口。
- `session` 是会话 ID；插件不写独立日志文件。

示例：

```text
FortisLoop turn=1 state=reviewing session=example-session
FortisLoop turn=1 state=remediating detail="请补充最新修改之后运行相关测试并通过的记录。" session=example-session
FortisLoop turn=1 state=passed tests=verified session=example-session
FortisLoop turn=1 state=unverified code=timeout session=example-session
```

日志不包含活动摘要、活动级 `detail`、工具输入/输出、原始提示或完整工具输出。如果日志级别抑制了信息级消息，请检查运行配置档案的日志设置；排障时也参考[排障](#troubleshooting)。

## <a id="uninstall"></a>卸载

要立即停用插件，在配置档案补丁中设置 `enabled: false`，或在 **插件** 中关闭插件包。这样会保留已安装的包，不再收集证据、启动验收子 Agent 或发送引导。

要移除包，请使用 **插件 → 卸载**，或运行：

```powershell
dsh plugin --profile <name> remove dsh-fortisloop
```

然后重启 DSH。这会从该配置档案移除依赖与插件包选择；用 `dsh --profile <name> --dump-config` 确认其中不再列出 `id: fortisloop`。如果配置档案补丁里还保留 `fortisloop` 的覆盖条目，请删除该列表项，避免它指向已经消失的行。插件没有自己的落盘状态；进程重启或卸载后，最新状态、历史与活动即丢失。卸载不会删除 DSH 已经写入的对话历史、会话数据或日志，也不会撤销主 Agent 在工作期间所做的修改。
