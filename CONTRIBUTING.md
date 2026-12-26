# 为 DSH-FortisLoop 做贡献

简体中文 | [English](CONTRIBUTING.en.md)

## 快速开始

在 [DSH-FortisLoop](https://github.com/Vikrant-Aleph/DSH-FortisLoop) 仓库根目录使用 Node.js `24.22.3` 和 pnpm `11.28.5`。完整检查还需要 `npm`、`tar` 和 Chrome 或 Edge。

```powershell
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` 已包含构建。开发时可先按[改动范围选测试](#tests-and-checks)。提交 PR 时写明问题、复现步骤、预期与实际结果，附上运行过的命令、环境、结果和未验证项。修复缺陷时补能复现原问题的回归测试；样本和日志中不要放密钥或私有对话。

## 开发环境

`package.json` 的 `engines` 声明 Node.js `^24.22.3 || >=26.13.1` 和 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`，最低支持 DSH `0.3.0-alpha.1`。`packageManager` 固定的是开发和安装工具 pnpm，并非插件运行时依赖。DSH 开发依赖固定为 `0.3.0-rc.5`。不要用本地构建的版本号推断已发布包的兼容范围，见[发布流程](#release)。

把 DSH 调用放在 Host 适配层，把判断逻辑放在 `src/core/`。插件只在符合条件的主 Agent 轮次准备停止时核对完成情况。不要修改已安装的 DSH，也不要另建 `AgentFactory` 或改变主 Agent 的模型路由、工具权限、审批、沙箱与 `/goal` 行为。

Biome 使用两空格缩进、单引号、按需分号和 110 列行宽。只格式化改过的文件，例如 `pnpm exec biome format --write src/core/feedback.ts`。Markdown 不在 Biome 检查范围内，使用 UTF-8、LF，不带 BOM。

### 仓库地图

| 要改的行为 | 从这里开始 |
| --- | --- |
| 接入 DSH | `src/index.ts` 声明 `inject = ['llm']`，监听 `agent/turn-stopping`，读取会话事件、工具结果和工作区内变更文件，处理用户回答、状态路由与日志。 |
| 选择证据、发起验收 | `src/core/evidence.ts` 划定任务范围，`prompt.ts` 构造输入，`review.ts` 读取模型流，`verdict.ts` 校验结论并检查测试证据。 |
| 控制复验与反馈 | `src/core/controller.ts` 管理预算、澄清、取消和状态历史；`feedback.ts` 生成反馈与公开详情；`metrics.ts` 汇总用量。 |
| 网页、配置与插件详情 | `client/client.js` 渲染状态；`cordis.patch.yml` 插入 `fortisloop` 行；`src/core/config.ts` 解析配置；`locale/{zh,en}.json` 的 `meta.detail` 指向对应语言的详情页。 |
| 校验与发布 | `tests/` 存放分层测试和夹具，`scripts/` 负责文档、渲染、打包与发布，`eval/` 存放离线评测，`.github/workflows/` 定义自动化步骤。 |

## <a id="tests-and-checks"></a>测试与检查

要复现“缺少测试证据，补测后通过”，运行 `pnpm test:host`。当前宿主套件共 7 项测试，第一项在同一轮断言 `reviewing → unverified → reviewing → passed`、两次独立验收请求和一条反馈。真实模型可能自行先跑测试，手动提示不保证走这条路径。

| 改动范围 | 命令与检查内容 |
| --- | --- |
| 单个测试文件 | `pnpm exec vitest run tests/unit/feedback.test.ts`，替换为目标文件。`pnpm test` 与 `pnpm test:unit` 均运行单元、集成、发布和文档测试，不含宿主套件。 |
| 核心逻辑或发布库 | `pnpm test:coverage` 运行单元、集成与发布测试，检查 V8 覆盖率。 |
| Host 或包入口 | `pnpm test:host` 先构建，再按 `vitest.host.config.ts` 在真实 DSH Agent Loop 中运行 7 项测试。 |
| 文档或品牌资产 | `pnpm test:docs` 检查结构、链接、双语契约和资产；`pnpm docs:render` 用无头浏览器实际渲染并校验 PNG。 |
| 离线协议对照 | `pnpm eval:offline` 构建后打印 Markdown 和 JSON。`pnpm eval:offline:check` 依赖已有构建，运行断言，省略 JSON 输出。 |
| 发布脚本或包内容 | `pnpm test:release` 检查提取、工作流、打包及发布冲突；另运行 `pnpm build`，再运行 `pnpm pack:check` 检查实际压缩包。 |

交接前运行 `pnpm verify`。它按以下顺序执行，遇到失败就停止：

```text
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build
  && pnpm test:coverage && pnpm test:docs && pnpm test:host
  && pnpm docs:render && pnpm pack:check && pnpm release:verify
  && pnpm eval:offline:check
```

`vitest.config.ts` 对 `src/core/**/*.ts`（排除 `types.ts`）和 `scripts/release-lib.mjs` 合并统计，行和分支覆盖率门槛各为 90%，不按单个文件考核。历史 `coverage/coverage-summary.json` 快照记录了行 99.20%（1,629/1,642）、分支 93.72%（1,433/1,529）。这不是全仓库覆盖率，也不是当前改动的验证结果。报告本次结果时重新运行检查，为新增分支补有意义的断言。

[离线评测](eval/offline/README.md) 用 11 个合成任务对比旧策略夹具与当前核心代码。检查终端是否实际打印评测表；若只有命令退出成功而无报告，不要认定探针已运行。只有需要刷新[结果表](eval/offline/RESULTS.md)时才运行 `pnpm eval:offline:report`，它会重新构建并覆盖 `eval/offline/` 中的 `results.json`、`RESULTS.md` 和 `RESULTS.en.md`。探针计数、相同前缀和本地耗时不能证明真实模型准确率、缓存命中率、供应商费用或延迟。

## 测试分层

- `tests/unit/`：用可控时钟和假流测试解析、限长、脱敏、反馈去重、并发、取消、销毁、状态历史与客户端兼容行为。默认 `enabled: true`；旧 `timeoutMs` 被忽略，验收不设插件侧超时或截止时间。
- `tests/integration/`：让控制器使用真实解析和测试证据规则。识别到测试要求时，最新修改后缺少有效通过记录会把模型的 `PASS` 改为 `UNVERIFIED`，最新测试明确失败则改为 `INCOMPLETE`。同时检查复验后缺口仍在、澄清等待、回答后新轮次和宿主已在等待时的跳过行为。
- `tests/host/`：`npm pack` 生成临时包，`tar` 解包后导入 `dist/index.js`。官方 `@deepseek-ai/dsh-agent-loop-testkit` 挂载生产循环，脚本化的假 `LlmAdapter` 和本地工具替代在线推理。除补测路径外，还覆盖首次通过、显式关闭、解释类交付、澄清后继续、阻断式 `ask_user_question` 和仅含 `user-question-reply` 的回答，以及新任务清除旧问题。检查逐轮状态路由、用量和连接清理。
- `tests/release/`：用假 `git` 和 `gh` 运行器测试标签、说明、校验和、重复发布与冲突，不操作真实远端。
- `tests/docs/`：检查文档与实现约定；结构测试通过不能代替浏览器渲染。

默认测试不需要模型密钥或在线推理。报告“七宿主测试”结果时注明 DSH 版本：[更新日志](CHANGELOG.md)记录的 7/7 对应 `0.3.0-rc.5`。`0.3.0-alpha.1`、`0.3.0-rc.1` 和 `0.4.0-alpha.1` 的兼容性依据是较早的安装或运行验证，不能据此声称完整套件逐版通过。

修改验收路径时，按[架构说明](docs/architecture.md)核对以下边界：

1. 每次验收按当前会话的提供方和模型路由调用一次 `ctx.llm.stream`。使用固定系统提示和一条独立用户消息，不启动子 Agent，不传主 Agent 的工具、推理、会话 ID 或完整历史。输入依次为 `requirements`（可带 `context`）、可选 `priorClarifications`、`objectiveEvidence`、可选 `artifacts`、可选 `deliverable`。测试变更文件只读、脱敏、截断和任务隔离。
2. 五字段输出为 `verdict`、`summary`、`evidence`、`issues`、`clarifications`。每任务最多 2 次验收，自动修复最多 1 条反馈。仅 `INCOMPLETE` 和 `UNVERIFIED` 可在预算内触发修复与复验。`NEEDS_CLARIFICATION`（需要澄清）占用验收次数，不占修复反馈预算；请主 Agent 一次问清，等待回答，不自动复验。用户回答进入新轮次后预算重置。`PASS`、`BLOCKED`、错误和取消不触发修复。
3. `agent.steer()` 把插件生成的消息交回同一主 Agent，使用 `role: user` 和来源 `fortisloop-review`，不得计为真实需求。`<fortisloop-verification>` 内保留 `Status:`、`Attempt: n/2`、编号条目和提示句。动态文本折叠换行及控制字符，把 `<`、`>` 替换为 `‹`、`›`；消息上限 12,000 字符。
4. `error`（独立验收未完成）不算通过。错误代码有 `request-failed`、`truncated-output`、`invalid-json`、`invalid-verdict`、`invalid-stream` 和 `steer-failed`。状态日志记录轮次、状态、可选代码与会话 ID，不写模型文本、证据、问题或密钥。区分逐次 `FortisLoop review metrics` 与有验收尝试的轮次结束时记录的 `FortisLoop review cache summary`、`FortisLoop main flow usage`。主流程取可选 `tokenUsage` 差值；请求数、延迟及不可用的计数均为 `unknown`。
5. 每会话最多保留 32 轮状态。`conversation.chat.node` 保留 `fortisloop-status-1` 至 `fortisloop-status-8`（`MAX_REVIEW_SLOTS = 8`）以兼容历史数据，正常只用前两个槽位。用 `step/end`、`boundaries`、`anchorSeq = step/end.seq + 0.06`、`groupTree: 'turn'` 检查定位。轮次结束时最后槽位设为 `visibility: 'hidden'`，由 `conversation.chat.turnTail` 的 `tailView` 显示结果。保留 `data-fortisloop-status`、`data-fortisloop-row`、`data-fortisloop-slot` 和轮次开启时的 800 ms 轮询。Host 不采集验收活动，旧活动渲染只用于兼容。

## 文档同步

默认中文用 `.md`，英文用 `.en.md`。同步修改两种语言，保持标题层级与顺序、示例、默认值、限制和版本一致。顶部保留语言切换，正文链接指向同语言版本，保留被引用的锚点。英文文档不含汉字（U+3400 至 U+9FFF）。

- [README](README.md)：保留本地标志、一级标题、标语、语言切换和 MIT、DSH、Node 三个静态徽章。开篇依次为简介、安装方式、安装前后发生了什么。只保留两张本地化 Mermaid 图，区分默认循环和安装后的循环，反馈回到同一主 Agent。固定文案、图形与配色见 `scripts/validate-docs.mjs` 和 `tests/docs/contract.test.ts`。
- [使用指南](docs/usage.md)写安装、配置、状态与排障；[架构说明](docs/architecture.md)写协议、模板、数据边界与槽位细节。[插件详情](docs/DETAIL.md)只用文字，保持在 200 至 10,000 字符且不超过 1 MiB。用户可见变化与发布负责人协调，同步写入两份更新日志；纯文档整理不记版本变更。
- `assets/fortisloop.svg` 与 `icon.svg` 须逐字节一致。保留 560×560 画布、`viewBox="25 31 560 560"` 和无障碍标题，不加可见文本、脚本、样式或外部资源。新增包内文档或资产时核对 `package.json` 的 `files`、`scripts/verify-pack.mjs` 与相应测试。

先运行 `pnpm test:docs`，再运行 `pnpm docs:render`。检测不到浏览器时，将 `PUPPETEER_EXECUTABLE_PATH` 指向 Chrome 或 Edge 可执行文件。改图后用 `pnpm docs:render --out-dir docs/previews` 保留四张 PNG，检查深浅背景及不同尺寸下的可读性。只提交 README 中的 Mermaid 源码，不提交预览。

## <a id="release"></a>发布流程

普通提交和改版本号都不会发布。`.github/workflows/ci.yml` 针对 PR 和 `main` 推送运行检查，排除 `v*` 标签，并上传 `release-preview` 供审阅。`.github/workflows/release.yml` 只由推送 `v*` 标签触发，发布到 GitHub，不发布到 npm。

两个工作流都在 `ubuntu-latest` 上用上述工具链和冻结锁文件安装，依次检查格式、lint、类型、构建、覆盖率、文档、宿主、打包和渲染。它们逐项调用脚本，并未执行本地 `pnpm verify` 最后的 `pnpm eval:offline:check`。

### 发布运行手册（示例：已发布的 v0.1.0-beta.2）

[DSH-FortisLoop v0.1.0-beta.2](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.2) 是 2026-12-27 的 GitHub prerelease，要求 DSH `^0.3.0-alpha.1 || 0.4.0-alpha.1`。它的发布资产名是 `dsh-fortisloop-0.1.0-beta.2.tgz`，校验文件是 `dsh-fortisloop-0.1.0-beta.2.tgz.sha256`。较早的 [v0.1.0-beta.1](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1)（2026-12-26）仍只支持 DSH `0.3.0-rc.5`，资产是 `dsh-fortisloop-0.1.0-beta.1.tgz` 与同名 `.sha256` 文件；发布页上的校验值只用于对应原始资产。**不要复用或移动已发布标签。**

1. 为新版本选择完整 SemVer `X.Y.Z`，可带预发布后缀，不带构建元数据。`package.json` 写版本，标签为 `v` 加同一版本。同步更新双语文档、校验器、宿主包名断言和发布夹具中的当前版本引用，保留历史记录。依赖元数据变化时用 `pnpm install --lockfile-only` 更新锁文件。
2. 将实际交付的条目从 `CHANGELOG.md` 与 `CHANGELOG.en.md` 的 `## [Unreleased]` 移至 `## [X.Y.Z] - YYYY-MM-DD`。未发布标题不带日期。解析器也接受 `## [X.Y.Z]`，但发布时要人工核对两边的真实日期和内容。两份文件的标签集合必须一致，标签不得重复，所有版本正文都不能为空。
3. 运行快速开始的两条命令，再执行 `pnpm release:preview --out-dir .tmp/release-preview`。核对 `release-plan.json` 和 `release-notes.md`。脚本只取精确匹配版本的正文，至代码围栏外下一个二级标题或文件末尾，去掉首尾空行及末尾引用定义。说明按 `## English`、`## 简体中文` 排列，不带版本标题、日期行或未发布条目。
4. 获准发布后，检查 `git status` 和 `git diff`，在已验证的发布提交上创建新标签。将下列 `<tag>` 换成新标签：`git tag <tag>`，再运行 `pnpm release:verify <tag> --require-tag`。只有确认本地标签指向 `HEAD`、提交已按项目流程进入远端主分支后，才单独执行 `git push origin <tag>`。
5. 跟踪 Release 任务。它在标签提交上检查后，先打包到 `dist/release`，再生成说明、计划和 SHA-256 文件，重新获取标签并校验。只有 `publish` 任务有 `contents: write`，使用 `github.token` 调用 `gh release create`，带 `--verify-tag`；预发布版本自动带 `--prerelease`。
6. 用 `gh release view <tag>` 核对非草稿状态、标题 `DSH-FortisLoop <tag>`、预发布标志、双语正文及两个附件。下载 `.tgz` 和 `.tgz.sha256`，将压缩包的 SHA-256 与校验文件中的值比对。

### 发布命令参考

| 命令 | 行为 |
| --- | --- |
| `pnpm release:verify [tag]` | 离线读取包名、版本与两份更新日志，默认标签为 `v` 加包版本，无需 `dist/`。加 `--require-tag` 才调用 Git 检查标签与 `HEAD`，支持附注标签。 |
| `pnpm release:preview [tag] [--out-dir <dir>]` | 离线打印发布计划与说明，指定目录才写文件。不调用 `gh`。 |
| `pnpm pack:plugin` / `pnpm pack:check` | 前者构建并打包；后者用已有构建在系统临时目录打包，检查文件、导出、元数据、相对导入和 SVG。`node scripts/verify-pack.mjs --tarball <path>` 检查已有的 `dsh-fortisloop-<version>.tgz`。 |
| `node scripts/release.mjs checksum --tag <tag> --release-dir <dir>` | 在压缩包旁写 `.sha256`，格式为 64 位小写十六进制值、两个空格、文件名和换行。 |
| `pnpm release:publish --tag <tag> --notes-file <path> --release-dir <dir>` | 仅 CI。校验标签、说明、文件名和校验和后才调用 `gh`。可用 `--asset` 和 `--checksum` 指定文件。不要在本机设置 `CI=true` 绕过保护。 |

本地 `dist/` 只放 `tsc` 输出。`files` 从中选取 `dist/index.js` 与 `dist/core/**`，不会打包整个目录。移动或删除源文件后，检查 `dist/core/` 是否残留旧模块；打包检查针对压缩包内容，不会清理构建目录。

### 失败恢复

- 本地验证失败：修正标签、版本、更新日志或构建输入，重新生成预览和校验和，不要手改生成文件。标签与 `HEAD` 不符时先核对提交。只有尚未发布且已与维护者协调时才考虑纠正标签。
- 工作流中断或上传失败：先用 `gh release view <tag>` 确认远端状态。已存在的完整发布只有在标题、预发布标志、正文、两个资产和下载校验都匹配时才会跳过并成功退出。
- 发现草稿、残缺或冲突发布：脚本不会覆盖、编辑或删除。保留证据并交由维护者处理。经授权清理未完成的发布后才重跑同一标签；已正式发布的内容需要更正时使用新版本。
