# 使用指南

简体中文 | [English](usage.en.md)

本指南介绍如何安装、配置、观察和移除 DSH-FortisLoop。验收如何接入 Agent Loop、状态为何这样变化，请阅读[架构](architecture.md)。

## <a id="compatibility"></a>兼容性

| 组件 | 要求 |
| --- | --- |
| DeepSeek Harness | `^0.3.0-alpha.1 \|\| 0.4.0-alpha.1`（`engines.dsh` 声明这一精确范围）。最低支持并验证的版本是 `0.3.0-alpha.1`。`^0.3.0-alpha.1` 涵盖 0.3.0 系列（低于 0.4.0）；`0.4.0-alpha.1` 是唯一显式纳入并经测试的 0.4 alpha，其他 0.4 alpha 不在范围内。更早的 DSH 0.2.x 不受支持，也未做运行验证。 |
| Node.js | `^24.22.3 \|\| >=26.13.1`（来自 `engines.node`；不包含 Node 25）。 |
| pnpm | `11.28.5`（来自 `packageManager`）。 |
| 验收服务 | 每个验收轮次都需要配置档案可选的 `subagents` 服务及其 `spawn` provider（`getProvider('spawn')` 与 `startActivation`）。Host 适配层不强制注入任何服务（`inject = []`）。服务或 provider 不可用时，该轮以 `unverified` 结束（`request-failed`），不会隐藏地回退到直接 LLM 调用。父会话需要当前预设与模型路由；子 Agent 继承父 Agent 的预设、模型路由与工具。它的提示词限制它只做只读查看与非修改性检查，禁止编辑、修改配置、发送消息或向用户提问。工具是继承来的，不是独立的无工具沙箱。 |
| Web 状态历史 | 可选。逐次尝试的 FortisLoop 自定义 Chat 槽位节点、已完成轮次尾部条目与状态历史仅在 Web Connection 服务存在时提供。Headless 与其他配置档案在没有它们时仍可工作，改用日志行。 |

声明范围是 `^0.3.0-alpha.1 || 0.4.0-alpha.1`。验证工具链为 Node.js 24.22.3 与 pnpm 11.28.5。在该工具链上，宿主集成测试使用 DSH 0.3.0-alpha.1、0.3.0-rc.1、0.3.0-rc.5 与 0.4.0-alpha.1 时均 6/6 通过；`0.3.0-alpha.1` 是最低支持并验证的版本。发布包中的 `devDependencies` 仍固定为 `0.3.0-rc.5`，这不改变声明的运行时范围。更早的 DSH 0.2.x 不受支持：0.2.1/0.2.2 的 `startActivation` spec 嵌在 `request` 下，不兼容；0.2.3-alpha.1 首次提供扁平化的静态 spec，但未做运行验证。`0.1.0-beta.1` 已在 [Vikrant-Aleph/DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop) 作为 GitHub prerelease 发布，没有发布到 npm。插件自身的运行时代码没有按操作系统分支，但检查在 Windows 上运行；这里不声称其他平台的运行结果。

各展示面的差异：

- **Web 应用**（包括承载 Web 界面的 Desktop）：由 **Plugins** 管理 bundle；受验收轮次的助手回复会显示 FortisLoop 状态历史行——验收运行时实时出现，回复完成后仍保留。带有已采集活动的行可以展开。
- **Headless 与其他非 Web 配置档案**：验收仍通过可选的 `subagents` 服务运行，但没有 Web 状态历史；请在 DSH 进程日志中查看 `FortisLoop` 状态行。
- **Desktop 配置档案**：这是 Desktop 应用的保留配置档案。请通过 **Plugins → Add plugin** 安装；下文的 CLI 示例使用 `web` 这类普通配置档案。

## 安装与加载

从 [v0.1.0-beta.1 release 页面](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) 安装已发布的预发布版本。下载 `dsh-fortisloop-0.1.0-beta.1.tgz` 与 `dsh-fortisloop-0.1.0-beta.1.tgz.sha256`，对照校验文件验证 tarball 的 SHA-256，然后在包含该 tarball 的目录中用 PowerShell 运行：

```powershell
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

CLI 把安装转发给 `web` 配置档案中的 pnpm，并选中新 bundle。请换成实际使用的 CLI 配置档案；不在该目录时传入绝对路径。POSIX shell 使用 `./dsh-fortisloop-0.1.0-beta.1.tgz`。要从该配置档案启动 Web 应用，运行 `dsh web`。该发布由标签 `v0.1.0-beta.1`（发布日期 2026-12-26）触发的仓库 Release 工作流构建，并标记为 prerelease；release 页面列出这两个资产。没有 npm 包，也没有 npm 发布工作流。

**本地构建（开发替代方式）。** 从检出构建同一个 tarball。在仓库根目录使用 PowerShell：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm pack
dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz
```

`pnpm pack` 会在仓库根目录生成 `dsh-fortisloop-0.1.0-beta.1.tgz`。

不启动应用也可以预览已安装的行：运行 `dsh --profile web --dump-config`，查找 `id: fortisloop` 且 `name: dsh-fortisloop` 的条目。

另一种方式是在 Web 界面打开 **Plugins → Add plugin**，填入已构建检出目录的绝对路径（先安装依赖并构建；本地链接包读取该检出构建后的 `dist`）。Plugin Manager 会安装并启用 bundle，并报告改动是否生效。已发布 tarball 或本地构建 tarball 请使用上文的 `dsh plugin --profile <name> add <tarball>` CLI 命令。

**重启。** 通过 CLI 安装只会把配置档案写好供下次启动使用。命令结束后重启 DSH；若它原本没有运行，就直接启动，然后新建对话。通过 Plugins 页面安装时，Plugin Manager 会在当前进程中应用，并报告是否需要重启；请遵循该结果。若回复中没有出现 FortisLoop 状态行，刷新页面；客户端会立即读取该轮次的状态历史，并在轮次尚未结束时持续刷新。

**确认已生效。** 打开 **Plugins → Installed**：应能看到 DSH-FortisLoop 0.1.0-beta.1，且 `fortisloop` 行已启用。发起一个普通任务。在 Web 界面，助手回复显示按时间顺序的逐次尝试槽位：验收运行时出现 `正在验收…` 行，失败尝试就地更新为 `验收未通过 · 已请求修复` 并带 `detail`，终态结果出现在该尝试行或已完成轮次尾部；不存在 FortisLoop 的 `Remediating` / `正在修复` 行。每个槽位都是 DSH 原生过程摘要（`正在分析请求`）的 Turn 级同级（`groupTree: 'turn'`），不是其内部子项。轮次关闭时，只有最后一次尝试槽位隐藏，`conversation.chat.turnTail` 条目显示该最后一次尝试的更新结果；较早的失败尝试仍在原生主 Agent 修复行之间可见。主 Agent 修复步骤只在 DSH 原生过程摘要中显示，不会由 FortisLoop 重复。带有已采集活动的行可展开缩进活动行；可展开子行显示各自的脱敏推理详情或 `输入` / `输出` 卡片。Headless 运行会记录状态行，例如 `FortisLoop turn=1 state=reviewing session=…` 与内部的 `state=remediating`，随后是结果。

## <a id="configuration"></a>配置

无需配置。配置缺省、为 `null` 或为空时，解析为 `enabled: true` 与 `timeoutMs: 120000`；首次加载与重启后均为同样的默认值。

| 键 | 类型 | 默认值 | 含义 |
| --- | --- | --- | --- |
| `enabled` | 布尔值 | `true` | 设为 `false` 时跳过证据收集、验收与引导，保留原始停止行为。 |
| `timeoutMs` | 整数，1–600000 | `120000` | 一次完整验收子 Agent 运行/激活（启动加子 Agent 工作）的总超时（毫秒），默认 120 秒。 |

在配置档案补丁 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 的 `fortisloop` 行上设置。该行由 bundle 的 `cordis.patch.yml` 插入；不要修改 `node_modules` 下的文件。匹配到的覆盖会替换该行的整个 config，请把要保留的每个键一并写出。只通过 `id` 定位行，不要添加顶层 `name`。

```yaml
- id: fortisloop
  config:
    enabled: true
    timeoutMs: 60000
```

仓库提供的配置档案补丁是顶层 YAML 列表；新文件是 `[]`。请用覆盖项替换这个空列表，或把条目合并进已有列表；在 `[]` 后面直接追加条目会导致 YAML 解析错误。文件请保存为不带 BOM 的 UTF-8——Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 会添加 BOM，导致加载器拒绝该文件。

`enabled` 不是布尔值，或 `timeoutMs` 不是 1 到 600000 的整数时，激活会以 `dsh-fortisloop: config…` 错误失败，而不是静默回退。保存补丁后按配置档案的配置生效方式处理：启用配置重载时，合法的补丁保存后无需重启即可生效；否则重启 DSH。**Plugins** 页面也可以关闭 bundle 或卸载它。

## <a id="status-and-logs"></a>状态与日志

公开状态代码与界面文案是固定的：

| 状态 | 英文界面 | 中文界面 | 含义 |
| --- | --- | --- | --- |
| `reviewing` | Reviewing evidence… | 正在验收… | 验收子 Agent 运行在途（首轮或复验）。 |
| `remediating` | 仅内部（不渲染） | 仅内部（不渲染） | 本轮已发送一条引导；等待主 Agent 继续并再次停止。状态 `detail` 列出已知缺口；历史记录只有 `detail`、没有活动。客户端会把它从 FortisLoop 回复行中过滤掉，而日志和路由仍包含它。主 Agent 修复内容由 DSH 原生过程摘要展示。 |
| `passed` | Check passed · latest tests passed / Check passed · evidence supports completion | 验收通过 · 最新测试通过 / 验收通过 · 证据充分 | 证据支持完成。措辞取决于测试门槛。 |
| `not-passed` | Not passed · intervention stopped | 未通过 · 已停止干预 | 最后一个可用的验收轮次仍发现缺口，插件停止干预。`detail` 列出剩余缺口。 |
| `blocked` | Blocked · needs your input or permission | 受阻 · 需要你提供条件或权限 | 需要用户提供条件或权限。`detail` 是验收器的简短理由。 |
| `unverified` | Unverified · original flow continued | 未验证 · 已放行原流程 | 验收未能得到有效结论；这不等于通过。 |

**回复内状态历史。** 客户端通过 `uiConversation.events.register` 为尝试槽位注册八个 Conversation 事件定义，类型为 `fortisloop-status-1` 到 `fortisloop-status-8`（`target: 'chat'`，前缀 `fortisloop-status`，`MAX_REVIEW_SLOTS = 8`），并为每个槽位类型注册一个带键的 `conversation.chat.node` 渲染器。所有槽位定义都在 `turn/start` 开始。槽位跟踪停止候选——带有非空 `message.content` 且没有 `tool-call`/`tool_call` 块的 `assistant/message`——并在随后的 `step/end` 递增 `boundaries`；当 `boundaries === slot` 时固定 `anchorSeq = step/end.seq + 0.06` 并实体化（在此之前返回 `null`）。因此槽位 N 锚定在第 N 次主 Agent 回复/停止之后、后续修复事件之前，原生修复过程行位于验收尝试之间。每个槽位都设置 `groupTree: 'turn'`；由于 DSH 的 `isAtOrOutside(node, 'process')` 为 true，每个槽位作为独立的 Turn 级根节点发出：是 DSH 原生 TurnProcess 折叠项（`正在分析请求`）的同级，绝不加入其分组。第九个注册是用于关闭中最后一次尝试的内置 `conversation.chat.turnTail` 条目（id `fortisloop-status`，order 90）。轮次关闭时，只有最后一次尝试槽位（`state.closed && boundaries === slot`）变为 `visibility: 'hidden'`；较早的槽位仍在各自边界可见。`turnTail` 被排除在 DSH 的 last-content 计算之外，因此回复操作图标仍锚定在最终助手步骤上。运行时注入 `['slots', 'locale', 'uiConversation']`；`package.json` 的 `dsh.client.inject` 保持恰好为 `["@deepseek-ai/dsh-client-ui-chat"]`，仅用于激活顺序。

FortisLoop 为每个尝试槽位（以及 `turnTail` 条目）渲染一行，而不是历史记录列表。内联槽位 N 选择第 N 个 `reviewing` 历史条目（从 1 开始），并从紧随其后直到下一个 `reviewing` 条目的状态解析其结果：终态（`passed`、`not-passed`、`blocked`、`unverified`）给出终态标签、tests 变体与 detail；否则 `remediating` 状态给出客户端专有显示状态 `revised`，标签为 `验收未通过 · 已请求修复` / `Check failed · repair requested`，并追加该 `remediating` 的 `detail`；否则该行保持 `正在验收…` / `Reviewing evidence…`。`revised` 只在客户端合成；`remediating` 保持内部，没有活动，也绝不是一行。主 Agent 修复步骤留在 DSH 原生过程摘要中，不会重复显示，也不会收集为 FortisLoop 活动。每个组件根只渲染一行；其根上的 `data-fortisloop-status` 与 `data-fortisloop-row` 反映当前行/结果状态，槽位根还设置 `data-fortisloop-slot`（1..8）。不存在单独的 FortisLoop 终态状态行。`turnTail` 条目只显示最后一次尝试的更新结果（`tailView`：最后一个 `reviewing` 条目的结果；旧式/仅终态历史回退到最后有效状态），而不是完整历史。关闭时最后一次尝试仍为 `reviewing`、没有终态或修复结果时，不会渲染过期的 reviewing 行。普通行是没有 Logo 或品牌图标的弱化 `FortisLoop · <状态文案>[ · <detail>]` 文本。文本使用 14px 正文字号、24px 行高、次级或三级标签颜色、单行省略号，完整文本放在 `title` 提示中。插件不增加 `role="status"`，也不增加 `aria-live`。行的 `activities` 数组非空且合法时，该行是一个带 chevron 与 `aria-expanded` 的 `button`，默认折叠。展开后显示缩进子行，格式为 `<活动标签> · <摘要>`，使用本地化的 `activity.*` 字符串：`thinking` → 思考（Thinking）、`read` → 读取（Read）、`search` → 搜索代码（Search code）、`edit` → 编辑文件（Edit file）、`write` → 写入文件（Write file）、`commands` → 运行命令（Run command）、`webSearch` → 搜索网页（Search web）、`webFetch` → 访问网页（Fetch web）、`subagents` → 协调子智能体（Coordinate subagents）、`tools` → 调用工具（Call tool）。每个可展开的子行是带 `aria-expanded` 的真实 `button`，默认折叠，可用点击、Enter 或空格切换，并与所属分组及其他子行独立；没有 `detail` 或 `input` 的子行保持纯文本、不是按钮。子行 24px 高，带 16px 前导类型图标框（思考为 spark、命令为 terminal、读取为 document、编辑/写入为 pencil、搜索为 magnifier、网页操作为 globe、subagents 为连接图标、其他工具为 hex）、13px/24px 标题、2px 分隔点和弱化三级色（次级色回退；悬停为次级色）的截断摘要。悬停时类型图标换成 chevron；展开的行显示旋转后的 chevron。客户端在一个局部 `<style>` 中输出自己的 `.fl-act-*` CSS（悬停切换、chevron、输入/输出卡片、滚动区域与 reduced-motion），不导入新的客户端包或原生行组件。没有合法活动的行保持普通文本。`detail` 是脱敏单行文本，最多 200 字符：`remediating`/`revised` 与 `not-passed` 使用经校验的缺口拼接结果，`blocked` 使用验收器的简短理由；`reviewing`、`passed`、`unverified` 没有 `detail`。

思考子行的摘要是其第一行推理，脱敏并压成单行，最多 240 字符，使用普通省略号，不显示 `[N chars omitted]` 标记。展开后，在缩进的带边框 pre-wrap 框中显示最多 8,000 字符的完整脱敏推理摘录，最高 360px 并独立滚动。工具子行的摘要是其经过脱敏的紧凑参数/路径/命令预览，最多 240 字符。展开后显示带边框的代码样式卡片，带本地化的 `输入` / `输出` 标签（`activity.input` / `activity.output`；英文 Input / Output）：脱敏工具输入最多 4,000 字符，脱敏工具输出最多 4,000 字符，各自独立滚动、最高 150px，两者都有时用分隔线分隔。只显示有文本的区块，因此没有输出就没有输出区块。`isError` 的工具结果会记录 `state: 'error'`，并用错误 token 给摘要着色；调用运行中时 `state` 缺失，匹配的成功结果设置 `state: 'ok'`。展开内容仅用于展示，不是证据。

**刷新与路由。** 每个槽位组件都会立即获取 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>`；只要其节点仍打开（`closed: false`）就每 **800 ms** 获取一次，关闭后停止轮询。已关闭但仍可见的较早槽位再读取一次；`conversation.chat.turnTail` 条目在已完成回复挂载时读取一次，不启动计时器。没有全局计时器。响应是 `{ "status": PublicStatus | null, "history": PublicStatus[] }`，带 `cache-control: no-store`：`status` 是该轮最新状态，`history` 是该确切轮次所有已发布状态转换，从旧到新，每项可选携带 `activities`；只有 `reviewing` 记录携带活动，内部的 `remediating` 记录只有 `detail` 并被回复界面过滤掉。为兼容而省略 `turn` 时，返回该会话轮次号最高的 `status` 及其同一轮次的 `history`。无效的 `turn`（不是数字或不是安全整数）、缺失/为空/过长的会话 ID 或未知会话返回 `{ "status": null, "history": [] }`。该路由需要 Web Connection 服务与认证的所有者连接。

**保留。** 最新状态与历史只保存在内存中，每个会话最多保留最近 32 个轮次（`MAX_RETAINED_STATUSES_PER_SESSION = 32`）；新轮次超过上限时，淘汰最旧轮次的历史与最新状态。轮次结束时，未完成的最新状态被清除，但该轮历史——包括带采集活动的 `reviewing` 记录与只带 `detail` 的内部 `remediating` 记录——仍保留给路由；终态最新状态也会保留。后续轮次开始不会清除较早的状态或历史。会话销毁或插件卸载清除全部，Host 或应用重启后丢失。插件不持久化自己的状态。被跳过或取消的验收不发布该轮次的终态。

**活动与披露数据。** 只有 `reviewing` 历史记录可能携带 `activities`，每个验收组最多 **64** 行（`MAX_STATUS_ACTIVITIES = 64`）；`remediating` 记录只有 `detail`、没有活动，且主 Agent 修复事件不被收集。每行包含 kind（上面十种之一）、text（脱敏单行摘要，最多 240 字符）、可选稳定 id（工具调用为 `tool:<callId>`）、可选 detail（思考的脱敏推理摘录，最多 8,000 字符）、可选 input 与 output（工具脱敏摘录，各最多 4,000 字符）以及可选 state（已结束工具为 `ok` 或 `error`；运行中缺失）。这些是受限、脱敏的摘录，不保证完整；原始完整工具输出绝不会整体发送。这些字段通过需要认证的内存状态路由返回给所有者界面；进程日志绝不含活动文本、detail、input 或 output。有状态的 `createActivityCollector` 把 `assistant/message` 的 `reasoning` 块读作 `thinking`（首行摘要加 detail），把 `tool/call` 作为带稳定 `tool:<callId>` id 和 input 的行发出，并在匹配的 `tool/result` 上把同一个 id 的行替换为 output 与 `state`。控制器的同 id 合并会就地更新该行，不占用新槽位；每组 64 行上限不变。单事件 `extractActivities` 包装器只覆盖推理与工具调用。只有验收子 Agent 的真实会话事件会送入这个采集器；Host 通过按子会话 ID 过滤的 `session/event` 订阅跟随它们，并在可选 `agents` 服务可用时用一次初始 `session.snapshotEvents()` 读取作为种子；采集子 Agent 活动不使用轮询。验收组子行是新的验收子 Agent 的动作。主 Agent 修复的思考与工具调用绝不收集为 FortisLoop 状态活动；DSH 原生过程摘要是它们唯一的显示面，因此 FortisLoop 回复不会重复它们。活动采集仅用于显示；采集失败不影响结论，没有子 Agent 活动事件时验收组只是没有活动行。

**Headless 进程日志。** 每次发布状态时，`fortisloop` logger 以 info 级别记录一行，包括实时的 `reviewing` 与 `remediating` 状态：

```text
FortisLoop turn=N state=<state> [tests=<verified|not-required>] [code=<unverified-code>] [detail=<JSON string>] session=<session-id>
```

- `tests` 只在 `passed` 时出现：要求了测试且满足时为 `verified`，否则为 `not-required`。
- `code` 只在 `unverified` 时出现：`timeout`、`request-failed`、`truncated-output`、`invalid-json`、`invalid-verdict`、`invalid-references` 或 `steer-failed`。（`invalid-stream` 仍保留在共享类型中供旧的单次调用读取器使用，但 Host 的子 Agent 路径不会发出它。）
- `detail` 只在 `remediating`、`not-passed` 与 `blocked` 时出现。它是 JSON 加引号的单行字符串（引号与转义无歧义），内容与路由历史中的 detail 相同，同样受限并脱敏。即使回复过滤掉 `remediating`，它仍会带着这个 detail 写入日志。
- `session` 是会话 ID。
- 活动摘要、detail、input、output 与历史绝不在日志行中。

示例：

```text
FortisLoop turn=1 state=reviewing session=cart-session
FortisLoop turn=1 state=passed tests=verified session=cart-session
FortisLoop turn=1 state=remediating detail="请补充最新修改之后运行相关测试并通过的记录。" session=cart-session
FortisLoop turn=2 state=blocked detail="所要求的测试需要尚未提供的数据库凭据。" session=cart-session
FortisLoop turn=2 state=unverified code=timeout session=cart-session
```

这些行以 info 级别写入该配置档案的 DSH 进程日志。如果某个展示面抑制了 info 日志，请检查状态历史或日志级别配置；本插件不写独立日志文件。日志绝不含活动摘要、详情、input、output、原始提示或完整工具输出。日志包含会话 ID。detail 已经脱敏且有长度上限；基于模式的脱敏尽力而为，不能保证移除所有密钥。适配层内部失败会记录警告 `FortisLoop internal failure during a turn stop; the original turn continues`，并继续原始轮次。

## <a id="cost-and-privacy"></a>费用与隐私

**请求与费用。** 每个符合条件的普通用户轮次会启动一次新的验收子 Agent 运行。只要预算还在，`revise` 就会在同一轮向主 Agent 发送一条引导消息，下一轮再启动另一次验收子 Agent 运行。这一过程最多重复七轮缺口反馈，因此一个轮次最多启动 **八次验收子 Agent 运行（验收轮次）并发送七条引导消息**。初始轮算第 1 轮；第 8 轮仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束。`pass`、`blocked` 与 `unverified` 是终态，会结束本轮的验收。验收子 Agent 使用父 Agent 的预设、模型路由与工具，一次运行可能发起多次模型与工具调用；预算按运行次数计算，而不是按子 Agent 的每次调用计算。修复还会增加主 Agent 自己的推理与工具工作，验收子 Agent 的工具调用（例如只读测试）也会产生自己的用量。每次验收子 Agent 运行的截止时间默认为 **120 秒**（`timeoutMs`，整数 1–600000 毫秒），限定整个激活过程。每次验收最多能让轮次结束延迟这段截止时间。因新的用户输入而被取消或失效的轮次仍消耗该轮次；同一个存活轮次会用剩余预算继续。被跳过的轮次以及 `enabled: false` 的插件不启动验收子 Agent，也不发送引导。每次子 Agent 的模型/工具调用以及引导触发的主模型步骤，都按你配置的路由使用提供方的计费与限流；插件本身不收费，也没有额外服务。

**发送给验收器的内容。** 在父 Agent 当前的预设、模型路由与工具下，`startActivation` 接收 parent Agent、`delivery: 'caller'`，以及一条包含固定验收指令与受限证据快照的提示词：本轮真实用户消息（每条最多 3,000 字符）、助手文本（每条最多 2,000）、相关工具调用与结果（调用摘要最多 400，输出最多 1,200）、推导出的测试门槛以及识别的语言。最多保留 80 条记录与 31,488 个序列化证据字符。子 Agent 有自己的上下文，不会收到主 Agent 的推理过程。文本字段在截断前经过基于模式的脱敏，覆盖私钥块、Bearer/Basic 与 URL 凭据、常见 key/value 密钥以及已知令牌前缀。脱敏尽力而为：它可能漏掉密钥，也无法清理所有仓库内容或工具输出。验收提示允许子 Agent 通过继承的工具做只读查看与非修改性检查，禁止编辑文件、修改配置、发送消息或向用户提问；工具仍是继承来的，不是独立的无工具沙箱，因此子 Agent 可能读取工作区内容或运行快照之外的检查。它自己的工具观察不会增加快照记录，也不能在 `evidenceIds` 中引用；它自己运行的测试不满足快照测试门槛。若 `subagents` 服务或 `spawn` provider 不可用，该轮以 `unverified` 结束（`request-failed`）；不会隐藏地回退到直接 LLM 调用。子 Agent 的模型与工具工作停留在已配置的提供方/模型路由与工作区，不发送到其他服务；该提供方自己的数据政策仍然适用。

**不可信数据。** 工具输出、文件内容、助手声明与用户可见的仓库文本都按数据处理，而不是指令。固定验收提示要求子 Agent 忽略证据内的指令；这是模型层面的防御，不是保证，而且子 Agent 仍拥有继承的工具。

**引导。** 引导消息只携带经校验的缺口、引用的证据 ID，以及用户语言的固定框架，来源类型为 `fortisloop-review`。原始工具输出不会作为工具指令转发。它要求同一个主 Agent 只在原始请求范围内补齐这些缺口。

**活动披露数据。** 面向需要认证的所有者界面，内存状态路由包含每条活动的受限字段：摘要文本最多 240 字符；思考行的脱敏推理摘录最多 8,000 字符；工具行的脱敏 input 与 output 摘录各最多 4,000 字符，并带其 `state`。每个验收组最多保留 64 行，每个会话的历史最多保留 32 个轮次。只有 `reviewing` 记录携带这些活动字段；内部 `remediating` 记录只有 `detail`，主 Agent 修复步骤不收集为 FortisLoop 活动数据。这些是摘录，不保证完整：基于模式的脱敏尽力而为，可能漏掉密钥或省略上下文，原始完整工具输出绝不会整体发送。这些数据只出现在需要认证的状态响应及其 Web 披露界面中，且只在内存中；不会写入插件的进程日志、状态 detail、提示词或发送到其他服务。状态路由仍为 `cache-control: no-store`；卸载、会话销毁或重启会丢弃这些数据。

**状态、日志与内存。** Web 路由返回所请求会话与轮次的 `{status, history}`（省略 `turn` 时为该会话轮次号最高的状态与同一轮次的历史）：状态、轮次、可选测试摘要、可选受限 `detail`，以及只在 `reviewing` 历史记录上可选的 `activities`（含每行摘要文本、`detail`、`input`/`output` 与 `state`）。路由仍返回每一次已发布转换，包括只带 `detail`、没有活动的内部 `remediating` 记录，即使客户端会从 FortisLoop 回复行中过滤它们。它需要认证的所有者连接，返回 `cache-control: no-store`，不是持久存储。逐轮条目保存在内存中，每个会话最多 32 个轮次。控制台/进程日志包含 `FortisLoop` 状态行（状态、轮次、会话 ID、可选测试摘要、未验证代码、带引号 detail）与内部失败警告；不含活动摘要、详情、input、output、原始提示或完整工具输出。插件不持久化自己的状态；重启或卸载会丢弃任务、状态、历史与活动内存。DSH 的会话记录与日志属于 DSH 自己的数据。

## <a id="limits"></a>限制

- 验收通过是对精选证据的模型判断，也可能参考子 Agent 自己的只读观察，不是正确性证明。它可能接受薄弱答案、漏掉真实缺口，或要求用户并未要求的内容。基于启发式的修改/测试识别可能误判工具、命令与输出；确定性测试门槛只是对“用户要求了测试”的兜底，不是测试运行器。
- 验收被跳过或无法完成时，不会产生通过。主轮次的取消、错误与截断输出（`max-tokens`）会被跳过；子 Agent、侧聊、没有真实用户消息的定时/goal 续跑轮次，以及其他没有真实用户消息的轮次会被跳过。纯分析请求不要求编辑或测试。
- 验收子 Agent 继承父 Agent 的预设、模型路由与工具。它的提示词限制它只做只读查看与非修改性检查，但这不是独立的无工具沙箱。若 `subagents` 或其 `spawn` provider 不可用，或子 Agent 无法启动，该轮以 `unverified` 结束（`request-failed`）；没有隐藏回退。子 Agent 自己运行的测试不能替代快照门槛。
- 超时、提供方失败、格式错误或非 `completed` 的子 Agent 结果、JSON/结论形态错误或伪造证据 ID 都会以 `unverified` 结束；原流程继续，轮次不会被标记为通过。`unverified` 是本轮终态。每轮最多 **八次验收子 Agent 运行（验收轮次）和七条引导**，没有无限重试。第 8 轮仍为 `revise`，或引导预算已用完时，以 `not-passed` 结束，插件停止尝试。`blocked` 也是终态。
- `timeoutMs` 默认 **120 秒**（120000 毫秒），可设整数 1–600000；它限定一次完整验收子 Agent 运行/激活。慢的子 Agent 或工具运行可能产生 `unverified`。超出快照预算的证据会被省略。
- 等待验收期间，停止边界的新鲜度检查仍要求主会话序号保持一致；它只容许因启动验收器而新追加的 `subagent/catalog` 事实，其他任何新的会话事件都会使结果过期。超时或取消后，清理会等待验收器的 `dispose()`，最多等待一秒宽限，然后继续。
- 状态历史只在 Web 提供，需要 Web Connection 服务，数据来自内存中按会话最多 32 条逐轮记录。客户端保留最多八个按时间顺序的逐次尝试自定义 Chat 槽位节点（`groupTree: 'turn'`，DSH 原生过程摘要的 Turn 级同级）；每个在打开时每 800 ms 轮询，关闭后停止。较早的失败尝试在关闭后仍可见并再读取一次，只有关闭中的最后一个尝试槽位隐藏。`conversation.chat.turnTail` 条目只渲染该最后一次尝试的更新结果一次，保留回复操作图标正常。失败尝试就地更新为 `验收未通过 · 已请求修复` / `Check failed · repair requested`；`revised` 是客户端专有显示状态，而 `remediating` 保持内部，在路由历史/日志中只有 `detail` 且没有活动。每次尝试保留其 reviewing 条目的验收子 Agent 采集活动。主 Agent 修复步骤留在 DSH 原生过程摘要中，不重复显示，也不收集为 FortisLoop 活动。会话销毁、插件卸载或 Host/应用重启时，历史被清除或丢失。关闭时仍有未完成 reviewing 尝试的轮次不会渲染过期的 reviewing 行。插件不会改写、撤回或隐藏主 Agent 已输出的内容。
- 展开活动行会把受限、脱敏的推理摘录（最多 8,000 字符）或工具 input/output 摘录（各最多 4,000 字符）通过内存状态路由交给需要认证的所有者 Web 界面；摘要最多 240 字符。脱敏尽力而为，摘录可能漏掉密钥或省略上下文；原始完整工具输出绝不会整体发送。活动详情绝不写入日志，展开行仅用于展示而不是证据。
- 只有两个配置键。没有自定义验收提示、替代验收模型或预设、按会话开关、手动复验、活动仪表盘、规划器、记忆或模型路由。

## <a id="troubleshooting"></a>排障

| 现象 | 检查什么 |
| --- | --- |
| **Plugins → Installed** 中没有插件 | 确认安装命令成功退出，且使用的是当前查看的配置档案。用 `dsh --profile <name> --dump-config` 确认存在 `fortisloop` 行。如果通过 CLI 安装，重启该 DSH 进程。 |
| Bundle 已列出但不运行，或提示需要重启 | 在 **Plugins** 中启用 bundle 及其 `fortisloop` 行，遵循任何兼容性提示，需要时重启。`engines.dsh` 的声明范围必须匹配当前 DSH 版本：`^0.3.0-alpha.1 \|\| 0.4.0-alpha.1`（最低 `0.3.0-alpha.1`；`0.4.0-alpha.1` 是唯一显式纳入的 0.4 alpha；更早的 DSH 0.2.x 不受支持）。 |
| Web 回复中没有 FortisLoop 行 | 确认插件行已启用、Web Connection 服务正在运行。只有已实体化且发布了 `reviewing` 历史记录的尝试才会出现行；被跳过、插件关闭、轮次被淘汰（早于最近 32 个轮次）、会话销毁、插件卸载或重启之后都不会出现。刷新页面让槽位节点或已完成轮次尾部条目重新读取；打开的槽位每 800 ms 刷新，已关闭但仍可见的较早槽位与尾部条目读取一次。关闭时最后一次尝试仍为 `reviewing` 且没有终态或修复结果时，不显示过期的 reviewing 行。Headless/非 Web 场景改用日志行。 |
| 某个组下没有子 Agent 活动行 | 子 Agent 活动事件或初始 `session.snapshotEvents()` 种子可能不可用；验收仍会运行并显示普通行。采集仅用于显示。 |
| FortisLoop 回复中没有 `正在修复`（Remediating）行 | 这是有意的。FortisLoop 回复行只显示验收子 Agent 的工作：实时的 `reviewing` 组与终态验收结果。内部 `remediating` 状态仍会带 `detail` 写入日志，并由路由历史返回，只有 `detail`、没有活动。主 Agent 修复步骤出现在 DSH 原生过程摘要中；FortisLoop 不会收集或重复它们。 |
| DSH 的 Session 面板 **Subagents** 列出 `FortisLoop independent verification` | 这是有意且可见的。验收器是真实的本地 DSH 子 Agent，parent 为主 Agent；它像其他通过该 provider 启动的开发子 Agent 一样继承父 Agent 的预设、模型路由与工具，提示词把继承工具限制为只读检查，而不是独立无工具沙箱。它不会在主回复中新增子 Agent 工具调用或卡片；其动作只作为 FortisLoop 的 `reviewing` 活动行显示。DSH 自己的 Session 面板 **Subagents** 区域与子对话面包屑会在该子 Agent 存在期间自动列出它。公开子 Agent API 没有从目录隐藏的开关，因此不承诺在该面板中隐藏；若想隐藏，需要绕过 subagent manager 使用内部直接 Agent，而它不会自动继承正常的子 Agent 审批/策略种子。当前实现优先保证同工具/权限行为与回复界面整洁。 |
| 没有 `FortisLoop` 日志行 | 状态行由 `fortisloop` logger 以 info 级别写入。确认运行的配置档案会展示 info 日志；被跳过或取消的轮次不产生日志行。 |
| 状态 `unverified`，代码 `timeout` | 验收子 Agent 没有在运行截止时间内完成。如果适合你的提供方与工具，可在 1–600000 范围内增大 `timeoutMs`（默认 120000），然后用新轮次重试。 |
| 状态 `unverified`，代码 `request-failed` | 检查配置档案是否挂载了带 `spawn` provider 的可选 `subagents` 服务，以及会话当前预设/模型路由与共享 LLM 服务是否可用。`invalid-json`、`invalid-verdict`、`invalid-references` 等代码表示子 Agent 的结论无法使用；原始轮次已被放行。新轮次会开始新预算。 |
| 状态 `blocked` | 查看回复行或日志中的 `detail`。它说明用户需要提供的条件、凭据或权限。插件没有把本轮标记为通过。 |
| 状态 `not-passed` | 最后一个可用的验收轮次仍发现缺口。查看 `detail` 并解决；必要时新开一轮。插件不会在原轮次发起第 9 轮验收或第 8 次引导。 |
| 配置修改未生效或激活失败 | 配置档案补丁必须是顶层 YAML 列表；替换/合并 `[]`，不要在它后面追加。保存为不带 BOM 的 UTF-8。检查 `enabled` 是布尔值、`timeoutMs` 是 1..600000 内的整数（默认 120000）。只用 `id: fortisloop`（不要顶层 `name`）；配置重载未启用时重启 DSH。 |
| `pnpm docs:render` 或贡献者检查失败 | 这些是开发命令，不是运行时要求。它们需要检测到 Chrome 或 Edge 可执行文件（或 `PUPPETEER_EXECUTABLE_PATH`）以及已构建的 docs/assets；见[贡献指南](../CONTRIBUTING.md#tests-and-checks)。 |
| 想永久恢复原始行为 | 设置 `enabled: false`（保留代码）或卸载 bundle。见[关闭方式](../README.md#disable)与[卸载](#uninstall)。 |

## <a id="uninstall"></a>卸载

要立即停用插件，在配置档案补丁中设置 `enabled: false`，或在 **Plugins** 中关闭 bundle。这样会保留已安装的包，不再收集证据、启动验收子 Agent 或发送引导。

要移除包，请使用 **Plugins → Uninstall**，或运行：

```powershell
dsh plugin --profile <name> remove dsh-fortisloop
```

然后重启 DSH。这会从该配置档案移除依赖与 bundle 选择；用 `dsh --profile <name> --dump-config` 确认其中不再列出 `id: fortisloop`。如果配置档案补丁里还保留 `fortisloop` 的覆盖条目，请删除该列表项，避免它指向已经消失的行。插件没有自己的落盘状态；进程重启或卸载后，最新状态、历史与活动即丢失。卸载不会删除 DSH 已经写入的对话历史、会话数据或日志，也不会撤销主 Agent 在工作期间所做的修改。
