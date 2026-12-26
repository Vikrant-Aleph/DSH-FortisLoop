# T-0004 实施报告

## 交付结果

- 修正了 `v0.1.0-beta.3` 独立验收发现的两个问题，并以**新的 `v0.1.0-beta.4`**完成发布；没有移动或改写 `v0.1.0-beta.3` 的标签、发布或资产。
- 发布页：<https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.4>
- 发布提交：`ecf61aa7656edd8b4c1ecfbcfe44671f131b8987`（`chore(release): v0.1.0-beta.4`）。
- 附注标签：`v0.1.0-beta.4`，标签对象 `9510b357ffb747a14c5ef8ef39d5dbcb4a72ee82`，解引用指向上述提交。
- GitHub Release：`DSH-FortisLoop v0.1.0-beta.4`，id `498834971`，非草稿、预发布，发布时间 `2026-12-26T20:36:09Z`（新加坡时间 `2026-12-27 04:36:09`）。
- 远端工作流：CI（Verify）`52005067932` completed/success（21 步成功）；Release（Publish GitHub Release）`52005073967` completed/success（24 步成功）。
- 发布附件：`dsh-fortisloop-0.1.0-beta.4.tgz` 164,182 字节，SHA-256 `38d79d04e5bfd3d124bf044478c30a67ca36c5a5716f8a1c5c64ef8bcc92fa82`，与下载的 `.tgz.sha256` 及 API digest 一致；Release 正文与本地 `release-notes.md` 预览逐字节一致（规范化换行后 1,122 字符）。

## 修复一：排障文档仍要求不存在的共享 `llm` 服务

- `docs/usage.md` / `docs/usage.en.md` 的“显示已安装但不运行 / Installed but not running”行已改为检查：插件包、插件行、`enabled`、[构建与 DSH 版本]、启动诊断、当前会话模型路由、`subagents` 服务和 `spawn` provider，以及子 Agent 继承主 Agent 工具与运行权限的能力。
- 明确当前版本没有必选服务依赖（`inject = []`）；缺少上述运行时条件时验收显示 `request-failed`。
- `scripts/validate-docs.mjs` 的新旧措辞规则增加了“必需的共享 llm 服务 / required shared llm service”模式；`tests/docs/contract.test.ts` 对中英文 usage 文档增加 not-contains 断言，防回归。
- 原先已发布的 beta.3 资产保持原样；修正内容进入本次 beta.4 及其 tarball 内文档。

## 修复二：`node_modules` 实际体积优化

- 将仅用于文档渲染的 `@mermaid-js/mermaid-cli` 从默认 `devDependencies` 移除，并更新 `pnpm-lock.yaml`；`pnpm remove` 移除了 186 个传递包。
- `scripts/render-diagrams.mjs` 保持 `pnpm docs:render` 可用：本地存在 Mermaid CLI 时优先使用；否则在 `pnpm docs:render` 下通过 `pnpm dlx @mermaid-js/mermaid-cli@11.17.1` 从项目外的 pnpm dlx 缓存按需获取。脚本对没有本地 CLI 且无 `npm_execpath` 的直接 `node` 调用给出明确错误。
- `tests/docs/render-diagrams.test.ts` 断言按需调用参数；`tests/docs/docs-modules.d.ts` 同步导出 `MERMAID_CLI_PACKAGE`。查看器/浏览器测试仍由假的 CLI 引擎覆盖，实际 `pnpm docs:render` 已用按需路径成功渲染 4/4 张 PNG。
- 实测：优化前 `node_modules` 约 **583.7 MB / 34,219 文件**；删除 `node_modules` 后按更新后的冻结锁文件全新安装为约 **197.7 MB / 4,259 文件**；完整 `pnpm verify` 后为 **197.7 MB / 4,260 文件**。约减少 386 MB（约 66%），不把 Mermaid CLI 安装回项目 `node_modules`。
- `CONTRIBUTING.md` / `CONTRIBUTING.en.md` 的“依赖与磁盘占用 / Dependencies and disk footprint”已改为实际数字和可复现策略，并说明首次按需渲染需要网络；如需离线渲染可显式 `pnpm add -D @mermaid-js/mermaid-cli@11.17.1`，但会恢复这笔开发体积。生产运行时仍只依赖 `@deepseek-ai/schemastery`，发布 tarball 39 个文件且不含 `node_modules`。

## 版本与发布记录

- `package.json` 升至 `0.1.0-beta.4`；双语 CHANGELOG 新增 `0.1.0-beta.4` 小节（文档修正、Mermaid CLI 按需化），`0.1.0-beta.3`/beta.2/beta.1 保持历史；README、usage、architecture、DETAIL、CONTRIBUTING 与校验器的当前版本引用更新为 beta.4，历史版本保留。
- 新增 `tests/release/fixtures/v0.1.0-beta.4-release-notes.md`；beta.3 fixture 保留为 `PREVIOUS_NOTES_SNAPSHOT`；`tests/docs/contract.test.ts`、`tests/release/changelog.test.ts`、`tests/release/helpers.ts`、Host 打包名断言与 validator 同步。
- 新增任务索引与报告：`T-0004-release-0.1.0-beta.4`。本报告与更新后的 PROGRESS 作为发布后的 `main` 文档提交交付；不移动标签、不改写 Release。

## 验证证据

- 最终候选 `pnpm verify`：**退出 0**。
  - 覆盖率/集成/发布测试：20 文件 / **449 项通过**；覆盖率 **97.66% statements / 93.61% branches / 98.43% functions / 99.29% lines**。
  - 文档契约：2 文件 / **21 项通过**；`validate-docs.mjs` 通过（16 份双语文档）；`docs:render` **4/4**（通过按需 Mermaid CLI 路径）。
  - 真实 DSH Agent Loop Host：**8/8 通过**（包含真实子 Agent 工具探针）。
  - 打包检查：`dsh-fortisloop-0.1.0-beta.4.tgz`，**39 个文件**；`release:verify` 通过；`git diff --check` 清洁；离线评测检查通过。
- `pnpm release:verify v0.1.0-beta.4 --require-tag` 通过；发布后下载的资产、校验文件、GitHub API digest 与 Release 正文均已再次核对。

## 未验证与剩余风险

- 未执行 npm 发布、未发布稳定版、未修改或移动 `v0.1.0-beta.3` 或更早的标签/Release。
- 未在 Desktop/Web 中执行真实模型端到端会话；真实模型判断、费用、跨平台行为不在脚本化/离线测试的证明范围内。
- `docs:render` 首次按需获取 Mermaid CLI 需要网络；离线环境需要显式安装本地 CLI（会恢复其开发依赖体积）。
- 验收子 Agent 继承父级工具与运行权限；“只读检查”是提示词约束，不是插件强制的沙箱或工具过滤。
- 未执行外部独立代码审查；验证依据为完整本地套件、对远端工作流与发布资产的下载校验。
