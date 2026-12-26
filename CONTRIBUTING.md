# 为 DSH-FortisLoop 做贡献

简体中文 | [English](CONTRIBUTING.en.md)

本指南面向贡献者。安装与日常使用请读 [README](README.md) 与[使用指南](docs/usage.md)；实现细节见[架构](docs/architecture.md)。

## 快速开始

在仓库根目录使用 Node.js 24.22.3 与 pnpm 11.28.5：

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm verify
```

`pnpm verify` 是本地门槛：依次运行格式检查、lint、类型检查、构建、覆盖率测试、文档测试、宿主测试、Mermaid 渲染、打包校验与发布元数据校验。完整命令表与各环节说明见下文。`docs:render` 需要可用的 Chrome 或 Edge；可用 `PUPPETEER_EXECUTABLE_PATH` 指定。

## 开发环境

DSH-FortisLoop 为 DeepSeek Harness 的 Agent 循环增加一次独立完成度核对。贡献应保持这个范围：默认循环、模型设置、工具权限、审批、沙箱与 `/goal` 都不改动；插件不增加另一个主 Agent 或 `AgentFactory`、自动规划、记忆、模型路由、通用子 Agent 编排、仪表盘或额外服务。每个验收轮次会通过配置档案可选的 `subagents` 服务及其 `spawn` 提供方启动一个新的验收子 Agent；该子 Agent 继承父 Agent 的预设、模型路由与工具，提示词限制它只做只读查看与非修改性检查。由于它是真实的本地 DSH 子 Agent，DSH 自己的会话面板 **子 Agent** 区域与子级面包屑会以 `FortisLoop independent verification` 列出它；公开子 Agent API 没有从目录隐藏的开关，因此不承诺在该面板中隐藏它。它不会在主回复中添加子 Agent 卡片。声明的 Host 范围是 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`；最低支持并验证的版本是 0.3.0-alpha.1，六项宿主集成测试已在 0.3.0-alpha.1、0.3.0-rc.1、0.3.0-rc.5 与 0.4.0-alpha.1 上通过。这些范围与测试结果描述当前 main 上尚未发布的改动；已发布的 `v0.1.0-beta.1` 较早构建只要求精确的 DSH 0.3.0-rc.5。

仓库中所有面向用户与贡献者的文档都维护英文与简体中文两个版本。代码与文档不一致时，请在同一项改动中修正不一致，不要把文档落下。

仓库在 Windows 上使用 Node.js `24.22.3` 与 pnpm `11.28.5` 工具链验证。运行时范围由 Node.js `^24.22.3 || >=26.13.1` 与 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`（见 `engines`）声明；pnpm `11.28.5` 是 `packageManager` 固定的开发与安装工具链版本，不是插件运行时要求。这些范围与测试结果描述当前 main 上尚未发布的改动；已发布的 `v0.1.0-beta.1` 较早构建只要求精确的 DSH 0.3.0-rc.5。最低支持并验证的 DSH 版本是 0.3.0-alpha.1；在 Node.js 24.22.3 与 pnpm 11.28.5 工具链上，宿主集成测试在 DSH 0.3.0-alpha.1、0.3.0-rc.1、0.3.0-rc.5 与 0.4.0-alpha.1 上均 6/6 通过。`devDependencies` 仍固定为 0.3.0-rc.5。CI 工作流面向 `ubuntu-latest`，使用 Node.js 24.22.3 与 pnpm 11.28.5。仓库远端为 [Vikrant-Aleph/DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop)；推送标签会通过 GitHub Actions 运行发布工作流。当前发布是日期为 2026-12-26 的 GitHub prerelease `v0.1.0-beta.1`。


仓库根目录的常用入口：

| 命令 | 用途 |
| --- | --- |
| `pnpm format:check` / `pnpm lint` / `pnpm typecheck` | Biome 格式与 lint，然后在严格设置下运行 `tsc --noEmit`。 |
| `pnpm build` | 把 Host 构建输出到 `dist/`（`tsc -p tsconfig.build.json`）。`dist/` 只保留 tsc 输出。 |
| `pnpm test:unit` | 通过 Vitest 运行 `tests/unit`、`tests/integration`、`tests/release` 与 `tests/docs`。 |
| `pnpm test:coverage` | 单元、集成与发布测试，带 V8 覆盖率阈值。 |
| `pnpm test:host` | 先构建，再按 `vitest.host.config.ts` 运行真实 DSH 宿主套件。 |
| `pnpm test:docs` | 文档结构、双语、链接、资产与校验辅助测试。 |
| `pnpm docs:render` | 通过 mermaid-cli 实际渲染 README 中的每张 Mermaid 图，并校验 PNG 输出。 |
| `pnpm test:release` | 发布说明提取、标签校验、发布与工作流测试。 |
| `pnpm pack:check` | 在操作系统临时目录打包，并校验包内文件清单与元数据。 |
| `pnpm verify` | 一条命令的本地门槛；见下文。 |
| `pnpm release:verify [tag]`、`pnpm release:preview [tag]`、`pnpm release:publish …` | 离线发布校验与预览；仅 CI 发布。见[发布流程](#release)。 |

`pnpm verify` 当前按顺序运行：

```text
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build
  && pnpm test:coverage && pnpm test:docs && pnpm test:host
  && pnpm docs:render && pnpm pack:check && pnpm release:verify
```

这是文档化的单命令门槛。`docs:render` 需要可用的 Chrome 或 Edge 可执行文件（自动检测；可用 `PUPPETEER_EXECUTABLE_PATH` 覆盖）；`ubuntu-latest` CI 使用系统 Chrome。`pack:check` 与 `release:verify` 需要已构建的 `dist/`、`docs/DETAIL.md`、`docs/DETAIL.en.md`、`assets/fortisloop.svg`、`icon.svg` 以及两份更新日志。`dist/` 只保留 tsc 输出。`files` 只打包 `dist/index.js` 与 `dist/core/**`，而不是整个目录；`verify-pack.mjs` 会拒绝意外进入包内的文件。不要把草稿、预览或 `dist/release*` 输出放进 `dist/`：发布工作流先打包再往该处写预览，本地预览应放到 `.tmp/`。

格式使用 Biome：两个空格、单引号、TypeScript/JavaScript 不写分号、行宽 110。只格式化自己改动的文件，例如 `pnpm exec biome format --write tests/docs scripts/render-diagrams.mjs`。不要运行会重写无关工作的全局格式化工具。`.editorconfig` 与 `.gitattributes` 保持 LF 行尾和 UTF-8；Markdown 文件不能带 BOM。

### 仓库地图

| 路径 | 内容 |
| --- | --- |
| `src/index.ts` | 薄 Host 适配层：监听器、通过可选 `subagents`（`spawn` 提供方）调用 `startActivation` 启动新的验收子 Agent、仅采集验收子 Agent 的活动、`agent.steer()`、可选状态历史 Fetch 路由与状态日志格式。 |
| `src/core/` | 与 Host 无关的配置、控制器、证据快照、验收提示、严格结论解析、测试门槛、引导渲染、带受限 detail/input/output 与稳定 id 工具合并的活动提取、脱敏与文本辅助。 |
| `client/client.js` | 网页逐次尝试的自定义 Chat 槽位节点：八个对话定义 `fortisloop-status-1` … `fortisloop-status-8`（前缀 `fortisloop-status`，`MAX_REVIEW_SLOTS = 8`）及其带键 `conversation.chat.node` 渲染器，另有一个 `conversation.chat.turnTail` 条目（id `fortisloop-status`，order 90）。槽位在 `turn/start` 开始，在停止候选后的 `step/end` 实体化（`boundaries === slot`，`anchorSeq = step/end.seq + 0.06`），设置 `groupTree: 'turn'` 并带 `data-fortisloop-slot`。每个槽位为第 N 个 `reviewing` 尝试渲染一行：终态标签，或当 `remediating` 紧随其后时显示客户端专有 `revised`（`验收未通过 · 已请求修复` / `Check failed · repair requested`）；`remediating` 保持内部、绝不渲染。关闭时只有最后一个尝试槽位隐藏，以便 `turnTail` 承载该最后一次尝试结果（`tailView`）。思考/工具子行折叠和局部 `.fl-act-*` 样式元素不变。运行时注入 `slots`、`locale`、`uiConversation`；`dsh.client.inject` 保持 `["@deepseek-ai/dsh-client-ui-chat"]`。 |
| `cordis.patch.yml` | 插入 `fortisloop` 行，`name` 为 `dsh-fortisloop`，`config: {}`。 |
| `locale/en.json`、`locale/zh.json` | 插件管理器展示元数据：标题、固定描述、本地化 `meta.detail`。 |
| `assets/fortisloop.svg`、`icon.svg` | 两者是同一份 DSH-FortisLoop 品牌 SVG（宽度与高度均为 560，`viewBox` 为 `25 31 560 560`，蓝色主体与绿色鳍和尾飘带，`title` 为 `DSH-FortisLoop`）的精确副本，分别用作 README 标志与包图标。SVG 为手写文件，不含字体、脚本或远程引用。 |
| `docs/` | 架构、使用指南、插件详情页以及被忽略的预览目录。 |
| `scripts/` | Mermaid 渲染器、文档校验器、打包校验器、发布命令行与库。 |
| `tests/` | 单元、集成、宿主、发布、文档测试与共享辅助。 |
| `.github/workflows/` | 针对 pull request 与 `main` 推送的 CI；标签驱动的发布工作流。 |

Host 相关调用保留在适配层，判断保留在 `src/core/`。不要修改已安装的 DSH 源码，也不要添加第二个 AgentFactory。

## <a id="tests-and-checks"></a>测试与检查

默认测试套件不需要真实模型、API 密钥或在线推理。宿主测试使用官方 DSH Agent Loop testkit、脚本化的假 `LlmAdapter` 与本地测试工具，并从打包后的发布压缩包导入生产插件。六个宿主测试既覆盖通过已安装的 `@deepseek-ai/dsh-subagent` 与 `@deepseek-ai/dsh-subagent-spawn-in-process` devDependencies 运行的真实进程内 `spawn` 激活（子 LLM/工具路径由脚本控制），也覆盖用于脚本化结论的确定性假 `subagents` 服务场景。发布测试使用注入的假 `gh` 运行器。不要把模型提供方、GitHub 或 npm 放进默认路径。

| 分层 | 位置 | 验证什么 |
| --- | --- | --- |
| 单元 | `tests/unit/` | 配置默认值（含 `timeoutMs: 120000`）与校验、证据归类与测试门槛、严格结论解析与门槛覆盖、子 Agent 结果处理、控制器预算、取消与去重、逐轮最新状态与有序历史（每会话至多 32 轮）、带 detail/input/output/state 与稳定 id 工具合并的活动提取、240/8,000/4,000/64 披露上限、客户端思考/工具/错误披露与独立折叠、八个槽位定义与 `step/end` 锚点、逐次尝试结果解析（`revised`、终态标签/tests/detail）、仅最后槽位隐藏与 turnTail 仅最后尝试/旧式回退、关闭后无过期 reviewing 行、脱敏、文本边界、引导文案。 |
| 集成 | `tests/integration/` | 与 Host 无关的核心决策流程（首次通过、缺证修复、复验通过/失败、受阻、纯分析、过期/矛盾证据、伪造引用、超时、取消与销毁），使用可控时钟与请求计数。 |
| 宿主 | `tests/host/` | 通过真实 DSH 运行时（`@deepseek-ai/dsh-agent-loop-testkit`，导入构建后的发布压缩包）运行六个测试。一个测试使用已安装的 `@deepseek-ai/dsh-subagent` 与 `@deepseek-ai/dsh-subagent-spawn-in-process` devDependencies 启动真实进程内 `spawn` 激活，子 LLM/工具路径由脚本控制，验证验收组采集到子 Agent 的 `pwsh` 活动，并在稳定 id 下捕获/更新工具 input/output。其他场景使用确定性的假 `spawn` 子 Agent 服务来脚本化结论，包括用 `withoutSubagents` 证明 `unverified`/`request-failed`。它们还断言内部 `remediating` 历史记录只有 `detail`、没有活动，且主 Agent 修复内容留在 DSH 原生过程摘要中而不是 FortisLoop 活动行。覆盖预算内循环（最多八次验收子 Agent 运行与七条引导）、同轮继续、带采集活动的逐轮状态历史与精确轮次路由、无递归、首次通过只验收一次、显式关闭、新鲜度谓词以及清理等待。 |
| 发布 | `tests/release/` | 更新日志提取（精确版本、CRLF、代码围栏、中文、缺失/重复小节）、发布说明组合、标签与包版本校验、使用假 `gh` 的幂等/冲突发布、工作流结构、打包校验。 |
| 文档 | `tests/docs/` | 双语配对与内容同步、README 开篇顺序、恰好两个 Mermaid 块且标签随语言、标志引用与 SVG 合法性、相对链接、品牌/版本/徽章规则、验收子 Agent 与状态历史事实、可展开活动披露与隐私事实、逐次尝试槽位架构（`fortisloop-status-1` … `fortisloop-status-8`、`MAX_REVIEW_SLOTS = 8`、停止候选与 `step/end` 锚点、`boundaries`、`revised` 与 `验收未通过 · 已请求修复` / `Check failed · repair requested`、`tailView`/仅最后尝试的 turnTail、`data-fortisloop-slot`）、Turn 级 `groupTree: 'turn'` 摆放与原生子 Agent 目录披露、旧措辞扫描。 |
| 发布说明覆盖率 | `pnpm test:coverage` | 对 `src/core/**/*.ts`（不含 `src/core/types.ts`）与 `scripts/release-lib.mjs` 应用至少 90% 的行与分支阈值。文档测试与宿主测试分别运行，不在覆盖率目标集合内。 |

`pnpm test:docs` 是快速的结构测试。`pnpm docs:render` 是实际渲染门槛，也是 `pnpm verify` 与两个工作流的组成部分：它从每份 README 提取两个 `mermaid` 围栏块，使用 `@mermaid-js/mermaid-cli` 通过无头 Chrome/Edge 逐个渲染，断言 PNG 非空且签名与尺寸有效，并清理临时文件。浏览器优先取 `PUPPETEER_EXECUTABLE_PATH`，然后检测 Windows Edge/Chrome、macOS 与 Linux 的常见路径，例如 `/usr/bin/google-chrome`。机器上没有这些浏览器时，`pnpm docs:render` 会明确失败；`pnpm test:docs` 仍可运行。可选预览写入被忽略的 `docs/previews/`（或通过命令行参数指定任意目录）；`README.md`（中文默认）生成 `zh-figure-*.png`，`README.en.md` 生成 `en-figure-*.png`；不要提交生成的 PNG。

`pnpm test:host` 会先构建。`pnpm pack:check` 在 `pnpm build` 之后打包；它会拒绝 `dist/` 下出现预览目录、发布目录等意外文件。`pnpm release:verify` 要求两份更新日志都包含所请求的版本小节。只改文档时，快速循环是 `pnpm test:docs && pnpm docs:render`，交接前再运行 `pnpm verify`。

## 测试分层

- **单元**测试守住核心契约：严格四字段结论、真实证据 ID、每轮最多 8 次验收子 Agent 运行（验收轮次）与 7 条引导、预算内反复反馈缺口、第八轮 `revise` 以 `not-passed` 结束、`pass`/`blocked`/未验证为终态、逐轮最新状态加有序历史（每会话至多 32 轮）、带受限 `detail`/`input`/`output` 字段与稳定 id 工具合并的活动提取（每组 64 行、摘要 240 字符、推理 8,000 字符、工具摘录 4,000 字符）、`timeoutMs: 120000` 默认值、最新被识别修改之前的旧测试不算通过、受限且脱敏的证据。客户端测试还覆盖思考、命令输入/输出、错误/仅输入与独立子行折叠、八个 `fortisloop-status-1` … `fortisloop-status-8` 槽位定义与 `step/end` 边界锚点、逐次尝试结果解析（`revised` 与 `验收未通过 · 已请求修复`、终态标签/tests/detail、turnTail 仅最后尝试与旧式回退）、较早关闭槽位可见而仅关闭中最后尝试隐藏、`groupTree: 'turn'`、关闭后未完成尝试不显示过期 reviewing 行，以及 `remediating` 绝不渲染而只有 `reviewing` 记录携带活动。使用可控时钟与假子 Agent 结果；超时测试不要真的等待。
- **集成**测试用假件通过控制器走决策与生命周期流程：并发会话、重复停止事件、用户打断与新消息、轮次结束、会话销毁、卸载清理、预算耗尽、纯分析、受阻与未验证代码。汇报时与真实宿主层分开。
- **宿主**测试是真实 DeepSeek Harness 集成：官方 testkit 挂载生产 Agent Loop 与服务；插件来自打包后的发布压缩包；脚本化假模型/工具与脚本化的子 LLM/工具路径替代在线推理。六项测试既覆盖通过已安装的 `@deepseek-ai/dsh-subagent` 与 `@deepseek-ai/dsh-subagent-spawn-in-process` devDependencies 运行的真实进程内 `spawn` 激活，也覆盖用于脚本化结论的确定性假 `subagents` 服务场景。真实激活测试验证验收组采集到子 Agent 的 `pwsh` 工具活动，并在稳定 id 下捕获/更新 input/output。宿主场景断言内部 `remediating` 历史记录只有 `detail`、没有活动，而主 Agent 修复内容留在 DSH 原生过程摘要中。场景覆盖反复缺口反馈与预算边界（包括到达上限时的 `not-passed`）、同轮继续、带采集活动的逐轮状态历史与精确轮次状态路由、无递归、关闭后的原始行为，以及 `withoutSubagents` 返回 `unverified`/`request-failed` 且无回退。它们还校验新鲜度谓词（只容许因启动验收器而新追加的 `subagent/catalog` 事实）以及超时/取消后等待 `dispose()` 最多一秒。不要把这类测试称为“真实模型提供方”或“远端”运行。
- **发布**测试让发布保持失败即关闭：校验失败绝不调用 `gh`；已存在且内容完全一致的完整发布会跳过；草稿、残缺发布、额外资产、错误的说明/标题/预发布标志或校验和不匹配都算冲突，绝不覆盖。发布说明只从匹配版本的小节逐字提取。所有 GitHub 行为都在本地用假运行器验证。
- **文档**测试保护 README 与本指南中的契约：双语配对、固定的开篇文案与标语、标志、每份 README 恰好两张语言对应的 Mermaid 流程图、参数与命令、八轮验收/七条引导的预算与旧的单轮说法的缺席、验收子 Agent 与状态历史事实（含 `timeoutMs: 120000` 默认值与 `{status, history}` 路由）、可展开子行活动披露与隐私事实、逐次尝试槽位架构（`fortisloop-status-1` … `fortisloop-status-8`、`MAX_REVIEW_SLOTS = 8`、停止候选与 `step/end` 锚点、`boundaries`、`revised` 与 `验收未通过 · 已请求修复` / `Check failed · repair requested`、`tailView`/仅最后尝试的 turnTail、`data-fortisloop-slot`）、Turn 级 `groupTree: 'turn'` 与原生子 Agent 目录标签、旧验收器/界面措辞的缺席、资产命名、版本声明，以及不虚构远端 URL 或 CI 徽章。`pnpm docs:render` 提供实际渲染证据；仅通过结构测试不算渲染成功。

覆盖率阈值针对核心决策与发布提取模块，不针对文档或全部脚本。不要降低阈值，也不要用凑数的断言达标；为新分支补真实断言。`tests/.tmp` 与 `coverage/` 是生成物并被忽略。

## 文档同步

双语配对为：

- [README.md](README.md) ↔ `README.en.md`
- [docs/architecture.md](docs/architecture.md) ↔ `docs/architecture.en.md`
- [docs/usage.md](docs/usage.md) ↔ `docs/usage.en.md`
- [CONTRIBUTING.md](CONTRIBUTING.md) ↔ `CONTRIBUTING.en.md`
- [docs/DETAIL.md](docs/DETAIL.md) ↔ `docs/DETAIL.en.md`
- [CHANGELOG.md](CHANGELOG.md) ↔ `CHANGELOG.en.md`（由发布负责人维护；修改前先协调）

每一对文件顶部都有指向另一份文件的语言切换，默认以中文基础页面（`.md`）作为首篇，英文翻译为 `.en.md`。英文文档不得包含任何汉字（U+3400–U+9FFF），中文文档可以保留字面标识符与不可避免的技术术语。两种语言要保持相同的标题数量与顺序、命令、配置默认值（`enabled: true`、`timeoutMs: 120000`、整数 1..600000）、版本固定（Node `^24.22.3 || >=26.13.1`、pnpm `11.28.5`、DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`）、示例与限制。不要翻译产品标识：`DSH-FortisLoop` 是全名与一级标题；`FortisLoop` 是品牌简称；`dsh-fortisloop` 是小写的包名/安装名/锁文件/工作流名称；发布标题是 `DSH-FortisLoop <tag>`（当前为 `DSH-FortisLoop v0.1.0-beta.1`）；资产是 `dsh-fortisloop-X.Y.Z.tgz` 与 `dsh-fortisloop-X.Y.Z.tgz.sha256`。英文主标语为 “A stronger, more dependable Agent Loop.”，中文主标语为 “为 DeepSeek Harness 打造更强健、更可靠的 Agent 循环。”。默认中文 README 使用纯中文行文：语言切换链接是唯一的英文链接，字面标识符、命令、URL 与不可避免的产品名保持原样。双语项目简介由 GitHub 仓库简介与 npm `package.json` 描述提供；英文 README 保持纯英文。locale 元数据描述在两种语言中同步，并继续描述每轮最多八次验收和七条缺口引导的预算。

测试会执行的 README 规则：

1. 前三部分依次为简介、安装、安装前后发生了什么；简介之前没有目录或横幅。
2. 简介开头紧凑排列 `assets/fortisloop.svg` 小标志（对应语言的替代文本）、一级标题、本语言主标语、语言切换与少量真实徽章。MIT 许可、DSH 版本与 Node 范围的少量静态 shields.io 徽章是唯一的远程图片；没有 CI 徽章，也没有虚构 URL。可以在有帮助的地方链接真实仓库 URL。
3. 安装部分要简短直接：说明当前 main 的改动尚未发布；给出从仓库本地构建安装的 PowerShell 代码块（`git clone`、`cd`、`pnpm install --frozen-lockfile`、`pnpm build`、`pnpm pack`、`dsh plugin --profile web add .\dsh-fortisloop-0.1.0-beta.1.tgz`），说明替换 `web` 配置档案以及终端没有 `dsh` 时改用 `npx` 回退；一句说明在 DSH 界面用 **插件 → 添加插件** 填本地检出路径并在需要时重启；再用短段落说明已发布的 `v0.1.0-beta.1` 是较早构建、只支持精确 DSH `0.3.0-rc.5`、不含当前 main 的新兼容范围/新图标/当前文档，npm 未发布；最后给出当前 main 的 DSH 范围（含最低与例外/不支持版本）和 Node.js 范围的单句要求并链接使用指南兼容性。不要在 README 安装部分放来源表、校验文件下载细节、长确认段落、YAML/BOM 配置说明、详细旧资产历史或重复费用/隐私说明；这些留在使用指南。插件未发布到 npm。
4. “安装前后发生了什么”先用一句话点题，再依次给出恰好两个独立的 `mermaid` 块：默认 DSH 循环与加载插件后的循环。README 中不存在其他 Mermaid 块。保留节点、形状、方向、翻译后的标签与图注，以及配色：`#EFF6FF` 基础节点、`#E2F9F1` 验环节点、只有修复节点使用琥珀色 `#FFF5E3`、终态节点 `#F5F8FB`。两张图使用相同布局、字体处理与连线风格；缺口反馈始终回到同一个主 Agent。图注要如实说明预算内的循环（一次初始验收加上最多七次复验，共八次验收），以及未验证即放行。不要暗示缺口只会反馈一轮。
5. 图后依次是一次验收的典型场景与结果表、精简配置表、关闭、费用与隐私、FAQ、双语文档导航。场景要直接、真实（例如修复缺陷、补回归测试并运行相关测试），不要使用与缺陷修复无关的比喻或任意故事；必须说明验收结果由模型判断、可能出错，不能暗示默认 DSH 总会漏测。还要说明手动提示不保证复现失败→修复循环，因为有能力的真实模型可能在第一轮就自己运行测试；确定性的证据来自脚本化的 `pnpm test:host` 套件。
6. 命令与路径要能在已验证的 PowerShell 环境复制运行，同时给出 POSIX 的发布压缩包写法；在有用处使用真实仓库 URL，不要声称已发布到 npm。无头模式日志示例与界面文案必须匹配 `src/index.ts` 与 `client/client.js`：状态为 `reviewing`、`remediating`、`passed`、`not-passed`、`blocked`、`unverified`；通过时 `tests=verified|not-required`；未验证时 `code=…`；`remediating`、`not-passed` 与 `blocked` 时带 JSON 加引号、200 字符上限、脱敏的 `detail`。`remediating` 是内部状态代码，仍写入日志并由路由历史/status 返回，但 FortisLoop 回复只渲染验收子 Agent 的行（`reviewing` 组与终态验收结果），没有可见的 Remediating / 正在修复行或对应客户端字典项。主 Agent 修复内容留在 DSH 原生过程摘要中。不要记录可见的 FortisLoop 修复标签。`timeoutMs` 默认 `120000`，限定一次完整验收子 Agent 运行。
7. 描述逐次尝试的槽位界面。客户端为尝试槽位注册八个对话事件定义（`fortisloop-status-1` … `fortisloop-status-8`，`target: 'chat'`，前缀 `fortisloop-status`，`MAX_REVIEW_SLOTS = 8`），每个槽位类型一个带键 `conversation.chat.node` 渲染器。所有定义都在 `turn/start` 开始；槽位跟踪停止候选（带有非空 `message.content` 且没有 `tool-call`/`tool_call` 块的 `assistant/message`），在随后的 `step/end` 递增 `boundaries`，并仅在 `boundaries === slot` 时用 `anchorSeq = step/end.seq + 0.06` 实体化（在此之前为 null）。因此槽位 N 位于第 N 次主 Agent 回复/停止之后、后续修复事件之前，原生修复行位于验收尝试之间。每个槽位在可见与隐藏状态下都设置 `groupTree: 'turn'`；DSH 的 `isAtOrOutside(node, 'process')` 会把原生 TurnProcess 折叠项（`正在分析请求`）先刷出，并将它作为独立的 Turn 级根节点发出，绝不放入该分组。第九个槽位注册是内置 `conversation.chat.turnTail` 条目（id `fortisloop-status`，order 90）。轮次关闭时，只有关闭中的最后尝试槽位（`state.closed && boundaries === slot`）变为 `visibility: 'hidden'`（保持注册；保留原生最后内容/分叉回复操作锚定）；较早的槽位仍在各自的时间边界可见，已关闭但仍可见的较早槽位停止轮询。自定义节点使用带键的 `conversation.chat.node` 渲染器；运行时注入 `['slots', 'locale', 'uiConversation']`，`dsh.client.inject` 恰好为 `["@deepseek-ai/dsh-client-ui-chat"]`。`turnTail` 被排除在 DSH 的最后内容计算之外，因此回复操作图标仍锚定在结束回复的助手步骤上。它只渲染最后一次尝试的更新结果（`tailView`：最后一个 `reviewing` 条目的结果，或旧式/仅终态历史的最后有效状态回退），而不是完整历史，也不是单独的终态行。运行时注入 `['slots', 'locale', 'uiConversation']`，`dsh.client.inject` 恰好为 `["@deepseek-ai/dsh-client-ui-chat"]`。每个内联槽位选择第 N 个 `reviewing` 历史条目（从 1 开始），并从紧随其后的状态直到下一个 `reviewing` 条目解析其结果：终态给出终态标签、测试结果措辞与 detail；`remediating` 状态给出客户端专有显示状态 `revised`，标签为 `Check failed · repair requested` / `验收未通过 · 已请求修复`，并带 detail；否则为 `Reviewing evidence…` / `正在验收…`。`remediating` 本身绝不是一行，没有活动且保持内部。每个组件根只渲染一行（不是列表）；根的 `data-fortisloop-status` 与 `data-fortisloop-row` 反映当前结果，槽位根还带 `data-fortisloop-slot`（1..8）。关闭时最后一次尝试仍为 `reviewing` 且没有终态或修复结果时，不渲染过期的 reviewing 行。普通行是没有图标或标志的弱化文本；带合法非空 `activities` 的行是带折叠箭头与 `aria-expanded` 的默认折叠按钮，展开后显示缩进的本地化活动子行；每个可展开的子行本身是带 `aria-expanded` 的按钮，默认折叠，可用点击、回车键或空格切换，并与分组及其他子行独立；没有 `detail` 或 `input` 的子行保持纯文本。子行头部 24px 高，带 16px 前导类型图标（悬停换成折叠箭头；展开时旋转）、13px/24px 标题、2px 分隔点以及最多 240 字符的三级弱化摘要。客户端在一个局部 `<style>` 中输出自己的 `.fl-act-*` CSS（悬停切换、折叠箭头、输入/输出卡片、滚动区域与 reduced-motion），不导入新的客户端包或原生行组件；没有 live-region role 或 `aria-live`。思考子行显示首行推理作为脱敏摘要，最多 240 字符，使用普通省略号，不显示 `[N chars omitted]` 标记；展开后在带边框的 pre-wrap 框中显示最多 8,000 字符的完整脱敏推理摘录，最高 360px 并独立滚动。工具子行显示脱敏的紧凑参数/路径/命令摘要，最多 240 字符；展开后显示代码样式的 `输入` / `输出` 卡片（`activity.input` / `activity.output`；英文 Input / Output），脱敏 input 与 output 各最多 4,000 字符，各自独立滚动、最高 150px，两者都有时用分隔线分隔，只显示有文本的区块。`isError` 结果给出 `state: 'error'` 与错误色摘要；成功结果为 `state: 'ok'`。轮次打开时立即获取 `GET /api/fortisloop.status?sessionId=<id>&turn=<n>` 并每 800 ms 刷新；已关闭轮次的尾部条目只读取一次且不启动计时器。响应为 `{status, history}`，`turn` 可省略以回退到最高轮次，无效查询返回 `{status: null, history: []}`，需要认证所有者连接并带 `cache-control: no-store`。只有 `reviewing` 历史记录携带 `activities`；内部 `remediating` 记录只有 `detail`（仍写入日志并由路由历史/status 返回，不带活动）。验收活动行使用十种 kind（`thinking`、`read`、`search`、`edit`、`write`、`commands`、`webSearch`、`webFetch`、`subagents`、`tools`）：每行含最多 240 字符的摘要 `text`、可选稳定 `id`（`tool:<callId>`）、思考的可选 `detail`（最多 8,000 字符）、工具的可选 `input`/`output`（各最多 4,000 字符）以及可选 `state`（`ok` 或 `error`；运行中缺失）；每个验收组最多 64 行。匹配的工具结果会就地更新同 id 的行，64 行上限统计的是行而非更新。这些受限、脱敏的摘录只通过需要认证的内存状态路由披露给所有者界面；它们不保证完整，原始完整工具输出绝不会整体发送。日志绝不含活动摘要或详情。验收组子行是验收子 Agent 的动作。主 Agent 修复的思考与工具调用绝不收集为 FortisLoop 活动：它们只留在 DSH 原生过程摘要中，因此 FortisLoop 回复不会重复它们。Host 通过按子会话 ID 过滤的 `session/event` 订阅跟随验收子 Agent 的真实事件，并在 `agents.get(childId)` 可用时以一次初始 `snapshotEvents()` 读取作为种子；采集子 Agent 活动不使用轮询。历史保存在内存中，每会话最多最近 32 轮；未完成的最新状态在轮次结束时清除而历史保留；后续轮次开始不清除较早历史；会话销毁或插件卸载清除；重启丢失。描述轮次打开与关闭后的混合呈现，不要写旧界面或旧读取行为。

文档改动还要检查每个相对 Markdown 链接可解析、被引用的锚点存在、标志与图标仍是合法 SVG，并且 SVG 资产没有引入远程图片。`pnpm test:docs` 会校验这些；新的不变式应增加针对性的测试，而不是临时列路径。`docs/DETAIL.md` 与 `docs/DETAIL.en.md` 是 `meta.detail` 指向的插件页详情文档；保持精简、纯文本，并控制在 1 MiB 内（实际很小）。`files` 已包含两份详情文档、两份 README、两份更新日志、locale 文件、图标、标志与许可。若新增需要打包的文档或资产，请与维护者协调更新 `package.json` 的 `files` 并扩展 `scripts/verify-pack.mjs` 的测试。

改完文档后先运行 `pnpm test:docs`，再运行 `pnpm docs:render`。如果改动了图，请在完整尺寸与小尺寸、浅色与深色背景下检查渲染出的 PNG；预览文件放在 `docs/previews/`（被忽略）或 `.tmp/`，不要提交。README 里的 Mermaid 源码是唯一事实来源。不要给品牌 SVG 加字体、脚本、样式表、依赖外部资源的滤镜或远程图片；`<title>` 只保留用于无障碍名称，不添加可见的 `<text>` 元素。

## <a id="release"></a>发布流程

发布只由标签驱动。推送普通提交或只改版本文件不会发布。`Release` 工作流（`.github/workflows/release.yml`）只在 `push.tags: ['v*']` 时触发；`CI` 在 pull request 与推送到 `main` 时运行，并忽略标签。

只有 `v` 加完整 SemVer `X.Y.Z`（可带预发布后缀）的标签才有效，例如 `v0.1.0-beta.1` 或 `v0.2.0-rc.1`。构建元数据会被拒绝。`package.json` 的 `version` 必须等于去掉 `v` 的标签版本；发布标题为 `DSH-FortisLoop <tag>`（当前为 `DSH-FortisLoop v0.1.0-beta.1`），`.prerelease` 由 `semver.prerelease()` 自动决定（因此 `v0.1.0-beta.1` 与其他 `vX.Y.Z-*` 标签自动标为预发布；稳定标签不加该标记）。

`CHANGELOG.en.md` 与 `CHANGELOG.md` 使用相同的机器可读二级标题：`## [Unreleased]` 与 `## [X.Y.Z]`，可选 `## [X.Y.Z] - YYYY-MM-DD`（当前版本在两份文件中都带日期：`## [0.1.0-beta.1] - 2026-12-26`）。版本按完整字符串精确匹配（`0.1.0` 不等于 `0.1.0-rc.1`，`0.1.00` 无效）。请求的小节必须非空、在两份文件中各出现一次，并正确跳过代码围栏；下一个同级标题或文件末尾结束该小节。页脚引用链接定义会被去掉。`[Unreleased]` 永远不会进入发布说明。说明固定组合为 `## English`、英文正文、`## 简体中文`、中文正文。任何一侧缺失或为空、重复小节或版本不一致都会立即失败——脚本绝不生成半份发布说明。使用真实发布日期，并在提交被标记的提交前确保两份更新日志日期一致；不要编造或倒填日期。

### 发布运行手册（示例：已发布的 v0.1.0-beta.1）

仓库远端为 [Vikrant-Aleph/DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop)。已发布的 `v0.1.0-beta.1`（2026-12-26）是较早构建：它要求精确的 DSH `0.3.0-rc.5`，并带有旧 36×36 图标、旧 `.zh-CN.md` 文档与仅英文描述。当前 `main` 包含 beta.1 之后尚未发布的改动（新的 DSH 范围、双语元数据、新图标与当前文档），`package.json` 的 `version` 仍为 `0.1.0-beta.1`；目前没有新的版本、标签或发布页面。不要为这批 `main` 改动复用 `v0.1.0-beta.1` 标签，下一次发布应选择新版本与真实日期。下面的 `v0.1.0-beta.1` 数值是已发布旧版本的示例；下一次发布替换为新的 `X.Y.Z`/`vX.Y.Z` 与真实日期。推送标签会运行发布工作流；只有 CI 发布。

1. **准备版本与两份更新日志。** 已发布示例使用 `0.1.0-beta.1`；下一次发布先选择新的版本与标签，不要复用已发布的 `v0.1.0-beta.1`（当前 `main` 的 `package.json` `version` 仍是 `0.1.0-beta.1`，因为新版本尚未选定）。把本次发布的真实条目保留在两份 `CHANGELOG.en.md` 与 `CHANGELOG.md` 中对应的带日期版本标题下；本次是 `## [0.1.0-beta.1] - 2026-12-26`，两份文件都要一致。`[Unreleased]` 留给不属于本次发布的变更，不要进入提取说明。同时更新两种语言中声明发布状态或版本的文档。依赖元数据若有变化，用 `pnpm install --lockfile-only` 刷新锁文件（普通版本更新通常不影响它）。使用真实发布日期并保持两份文件一致；不要编造日期。
2. **本地安装并检查。** 在仓库根目录、Node 24.22.3 与 pnpm 11.28.5 下：先 `pnpm install --frozen-lockfile`，再 `pnpm verify`。它覆盖格式、lint、类型检查、构建、覆盖率、文档测试、宿主测试、实际 Mermaid 渲染、打包校验与发布元数据校验。渲染步骤需要 Chrome/Edge；检测失败时设置 `PUPPETEER_EXECUTABLE_PATH`。
3. **离线预览并检查。** 已发布示例运行 `pnpm release:verify v0.1.0-beta.1` 与 `pnpm release:preview v0.1.0-beta.1 --out-dir .tmp/release-preview`；下一次发布替换为新的 `vX.Y.Z` 与真实日期。检查打印输出与 `release-notes.md`：标签 `v0.1.0-beta.1`、包版本 `0.1.0-beta.1`、预发布标志为 **on**、标题 `DSH-FortisLoop v0.1.0-beta.1`、两个资产名 `dsh-fortisloop-0.1.0-beta.1.tgz` 与 `dsh-fortisloop-0.1.0-beta.1.tgz.sha256`，以及日期为 2026-12-26 的完整中英文说明。`.tmp/release-preview` 被忽略。不要把本地预览或发布输出指向 `dist/`：`files` 只打包 `dist/index.js` 与 `dist/core/**`，但检出中仍应让 `dist/` 只保留 tsc 输出。发布工作流使用干净的运行器，并在把预览写入 `dist/release` 之前完成打包，所以后续步骤不会污染发布压缩包。
4. **提交并为已检查的树打标签。** 检查 `git status` 与 `git diff`，提交发布改动，并在该提交上创建本地标签：`git tag v0.1.0-beta.1`。`pnpm release:verify v0.1.0-beta.1 --require-tag` 必须报告 OK，并证明本地标签指向 `HEAD`。把提交推送到主分支，并只推送标签：`git push origin v0.1.0-beta.1`（如果提交尚未在远端）。这些远端命令有意不由文档或本地检查执行。附注标签会被解引用到其提交，因此同样可用。这是已发布旧版本的示例；`v0.1.0-beta.1` 标签已经存在，不要为当前 `main` 上尚未发布的改动重建或移动它；下一次发布使用新的版本与标签。
5. **跟踪发布工作流。** 推送标签会为该标签启动 `.github/workflows/release.yml`。它检出被标记的提交（`fetch-depth: 0`），准备 Node 24.22.3 与 pnpm 11.28.5，用冻结锁文件安装，并在该标签提交上重新运行格式、lint、类型检查、构建、覆盖率、文档测试、宿主测试、打包校验与 Mermaid 渲染。随后打包到 `dist/release`，运行 `pnpm release:preview "$TAG" --out-dir dist/release`，用 `node scripts/release.mjs checksum --tag "$TAG" --release-dir dist/release` 写出 SHA-256 文件，再调用 `pnpm release:publish --tag "$TAG" --notes-file dist/release/release-notes.md --release-dir dist/release`。只有发布任务拥有 `contents: write`，并使用内置的 `github.token`；其他任务不能写入。`gh release create <tag> --verify-tag --title "DSH-FortisLoop <tag>" --notes-file <path> [--prerelease] <tgz> <sha256>` 接收参数数组，不会把更新日志文本拼进 shell。
6. **核对结果。** 在 `v0.1.0-beta.1` 的 Actions 运行中，发布任务应为绿色。在 [v0.1.0-beta.1 发布页面](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1) 确认：不是草稿；标题为 `DSH-FortisLoop v0.1.0-beta.1`；当前版本的预发布标志为 **on**（任何 `vX.Y.Z-*` 标签都会自动带 `--prerelease`；稳定版本保持关闭）；双语说明与预览一致并带 2026-12-26 日期；恰好附加 `dsh-fortisloop-0.1.0-beta.1.tgz` 与 `dsh-fortisloop-0.1.0-beta.1.tgz.sha256`。`gh release view v0.1.0-beta.1` 应显示相同内容；可下载发布压缩包与校验文件做独立哈希校验。仓库不存在 npm 发布工作流；发布资产是 GitHub 发布页面上的发布压缩包与校验文件。这是对已发布旧版本的核对；当前 `main` 上这些改动尚未发布，没有新版本、标签或发布页面。

后续发布重复同样序列，把 `X.Y.Z` 与标签 `vX.Y.Z` 换成新版本，并使用该版本的真实日期。任何 `vX.Y.Z-*` 预发布（包括当前的 `v0.1.0-beta.1`）都要求相同的 `package.json` 版本，并自动带 `--prerelease`；稳定标签保持预发布标志关闭。不要复用已有发布的标签或版本。

### 发布命令参考

| 命令 | 行为 |
| --- | --- |
| `pnpm release:verify [vX.Y.Z]` | 对标签语法、包版本与两份更新日志做严格离线校验。标签默认取 `v<package.json version>`。默认不调用 git 或 gh；`pnpm release:verify v0.1.0-beta.1 --require-tag` 还要求本地标签指向 HEAD。 |
| `pnpm release:preview [vX.Y.Z] [--out-dir <dir>]` | 离线预览：打印标签、版本、预发布标志、标题、资产清单与完整双语说明。`--out-dir` 写出 `release-notes.md` 与 `release-plan.json`。绝不发布，也不调用 `gh`。 |
| `pnpm test:release` | 使用假 `gh`/git 运行器的发布库与工作流测试。 |
| `pnpm pack:check` | 在 `pnpm build` 之后，于操作系统临时目录打包，并校验文件、exports、engines、图标大小，以及不含源码/测试/草稿文件。不在仓库留下发布压缩包。`node scripts/verify-pack.mjs --tarball <path>` 校验已有发布压缩包；文件名必须是 `dsh-fortisloop-<version>.tgz`。 |
| `node scripts/release.mjs checksum [tarball] --tag <tag> --release-dir <dir>` | 写出 `<64 位小写十六进制>  <文件名>\n` 到 `<tarball>.sha256`；发布工作流使用它。 |
| `pnpm release:publish --tag <tag> --notes-file <path> --release-dir <dir>` | **仅 CI。** 在 `CI=true` 之外会拒绝。在任何 `gh` 调用之前重新校验 HEAD 处的标签、说明、发布压缩包名称与校验和；随后创建发布，或安全跳过完全一致的已有发布。 |

`release:publish` 也接受 `--asset` 与 `--checksum` 路径。工作流传入 `--release-dir` 与 `--notes-file`。不要在工作站发布，即使设置 `CI=true` 也不行。

### 失败恢复

- **本地或发布前校验失败。** 没有任何内容发送到 GitHub。修正报告的问题（无效标签、包与标签不一致、缺失或空的更新日志小节、双语说明不一致、资产名错误、校验和不匹配、标签不在 HEAD），重跑离线 verify/preview 后再继续。发布前的失败绝不调用 `gh`。
- **发布工作流在发布前的检查失败。** 没有创建发布。在新提交中修复；如果已推送标签指向错误提交且该标签还没有发布，要有意删除该标签、移到修正后的提交并重新推送。与其他维护者协调；不要改写已有发布的标签。已有发布后，发布修正的新版本才是安全路径。
- **已存在完全一致的完整发布。** 重跑工作流会跳过发布并成功退出。标题、草稿状态、预发布标志、说明、恰好两个资产，以及下载后的发布压缩包哈希都必须匹配。这是唯一会自动重跑成功的情形。
- **存在草稿、残缺、冲突或损坏的发布。** 脚本以明确冲突退出，不做任何修改——不覆盖、不编辑、不删除。用 `gh release view <tag>` 检查（必要时下载资产），然后选择恢复方式：在 GitHub 界面或 `gh release delete <tag> --yes` 中有意删除损坏的发布（只删发布；除非也打算移动标签，否则不要删标签），或发布新版本。删除损坏发布后，重新运行该标签失败的发布工作流。绝不要手改生成的 `.sha256` 或说明来强行匹配。
- **`gh release create` 中途失败。** 可能留下残缺发布。重跑会检测到它并报告冲突，而不是覆盖。使用上面的手动检查与有意删除路径，然后重跑工作流。脚本绝不尝试修复或覆盖发布。
- **在本地尝试发布命令。** 除非 `CI=true`，否则会拒绝；请保持这个保护。不要设置 `CI=true` 来绕过。
- **标签存在但不在 HEAD。** `--require-tag` 与发布都会失败。检出被标记的提交；或者仅在尚无发布、并与维护者协调后修正/重建标签。`release:publish` 绝不会从不同提交发布。

离线发布命令与测试可以在本地安全运行。远端命令、标签与 GitHub 发布页面由维护者或标签触发的发布工作流处理；没有 npm 发布或 npm 发布工作流。发布工具的测试注入假运行器，不接触真实远端。
