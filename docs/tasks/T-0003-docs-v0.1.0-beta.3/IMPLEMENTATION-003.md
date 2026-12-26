# T-0003 实施报告

## 交付结果

- 已完成文档与代码的全面同步、交接结构整理，并成功发布 `v0.1.0-beta.3`。发布页：<https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3>
- 版本与发布提交：`package.json` 为 `0.1.0-beta.3`；提交 `b92ed20d11fb862c2d51e22e51d5b8b7bf18d01f`（`chore(release): v0.1.0-beta.3`）。
- 附注标签：`v0.1.0-beta.3`，标签对象 `5ce94c059aa2712488d63f8f68358385a15e6dd0`，解引用指向发布提交。
- GitHub Release：`DSH-FortisLoop v0.1.0-beta.3`，非草稿、预发布，id `498818323`，发布时间 `2026-12-26T20:16:28Z`（新加坡时间 `2026-12-27 04:16:28`）。
- 远端分支与标签已推送；发布时 `origin/main` 指向 `b92ed20…`。本报告与更新后的 PROGRESS 是后续 `main` 文档提交，不改变已发布标签或远端 Release。

## 本轮做了什么

### 文档正确性修复

- 修正被缓存/旧设计遗留的 `2 次验收 / 1 条反馈`、`reviewCount < 2 / steerCount < 1`、首次验收限定、复验后停止、无工具/强制只读等错误叙述；统一为每轮 8 次验收 / 7 条反馈、独立 `spawn` 子 Agent、继承工具与运行权限、只读为提示词约束而非强制沙箱。
- 统一 `review.ts` 的定位：它是旧直接流解析/离线协议路径，Host 运行时使用 `index.ts` 的 `verifyWithHost`、`prompt.ts` 与 `verdict.ts`；Host 错误代码不再把 `invalid-stream` 列入可达路径。
- 修正错误码映射：`request-failed` 覆盖缺失 `subagents`/`spawn`、启动/结果异常与非 completed 结束；`truncated-output` 仅对应子 Agent `max-tokens`；`invalid-json`/`invalid-verdict`/`steer-failed` 保持各自含义。移除提示词中已不再执行的 32,000 字符硬性指令，并同步 `truncated-output` 面向用户文案。
- 补充工具定义/运行上下文的数据边界、`subagent/catalog` 父会话书签事件与 `isCurrent()` 容忍规则、`verifier` 活动与缓存指标来源。

### 交接与上手结构

- README：突出当前 `v0.1.0-beta.3` 验收机制、安装/校验、关键事实与费用/缓存导航；保留版本历史并用单独的历史安装说明链接旧发布页。
- 架构：新增“30 秒数据流”与核心不变量、术语速查（轮次/任务/profile/subagents/steer/Web Connection）、明确的角色/工具/协议/本地测试门槛顺序，并在开头保留问题 → 代码入口 → 测试表。
- CONTRIBUTING：新增常见改动路线（协议、活动类型、配置、提示词/缓存、宿主集成）与依赖体积说明；发布运行手册和命令参考更新到 `v0.1.0-beta.3`。
- 使用指南：补充术语表、兼容性机制表、工具与只读边界、错误码；将旧版安装压缩为简明的历史入口。
- 提示词缓存设计（读数固定、字段顺序、易变元数据省略、实际命中不保证）已写入双语 README，并同步架构与测试断言。

### 版本、发布与验证资产

- `package.json` 升至 `0.1.0-beta.3`；CHANGELOG 将五条未发布条目转入 `## [0.1.0-beta.3] - 2026-12-27`，新增文档同步条目，保留 beta.2/beta.1 历史并恢复空的 Unreleased。
- 更新 `scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/release/helpers.ts`、`tests/release/changelog.test.ts`、Host 打包断言；新增 `tests/release/fixtures/v0.1.0-beta.3-release-notes.md`，beta.2/beta.1 夹具不改。
- 离线评测把当前核心驱动到真实 8/7 终止状态并刷新 `eval/offline/results.json`、`RESULTS.md`、`RESULTS.en.md` 与双语说明；结果从旧策略 26 次请求/15 条反馈，变为当前核心 33/23，明确它是协议对照而非实时成本/准确率比较。
- 新增 `T-0003` 任务记录并更新 `docs/tasks/INDEX.md`。

## 对 `node_modules` 体积的回答与处理

- 未通过删除开发依赖来缩小目录：`pnpm verify`、`pnpm docs:render`、Vitest/Biome/TypeScript 需要它们；发布 tarball 不含 `node_modules`（39 个文件）。实测当前目录逻辑大小约 **583.7 MB**，主要由 Biome 平台二进制、Mermaid CLI/渲染链（ELK/ZenUML/Canvas 等）和 TypeScript/Vitest 占用。
- `pnpm prune` 未发现可移除的冗余包。已在 CONTRIBUTING 增加“依赖与磁盘占用”：需要临时瘦身时可在已构建后使用 `pnpm install --prod --frozen-lockfile`（仅生产依赖），重新开发/验证前再 `pnpm install --frozen-lockfile`；若长期减少开发安装体积，应把 `docs:render` 的 Mermaid CLI 链拆为可选依赖，但会改变完整验证体验，本次未擅自做该依赖变更。

## 验证证据

- 本地 `pnpm verify`：**退出 0**（发布提交前再次运行）。
  - 覆盖率/集成/发布测试：**20 个文件 / 449 项通过**；覆盖率 **97.66% statements / 93.61% branches / 98.43% functions / 99.29% lines**。
  - 文档契约：**2 个文件 / 21 项通过**；`validate-docs.mjs` 通过（16 份双语文档）；`docs:render` 4/4 通过。
  - 真实 DSH Agent Loop Host：**8/8 通过**（包含真实子 Agent 工具探针）。
  - 打包检查：`dsh-fortisloop-0.1.0-beta.3.tgz`，39 个文件；`release:verify` 通过；`eval:offline:check` 通过；`git diff --check` 清洁。
- `pnpm release:verify v0.1.0-beta.3 --require-tag`：通过；标签与 HEAD 一致，标题、预发布标志、双语说明与资产名正确。
- 远端 GitHub API 核对：
  - CI（Verify）`52002710528`：completed / success，21 个步骤全部成功。
  - Release（Publish GitHub Release）`52002732780`：completed / success，24 个步骤全部成功。
  - Release 非草稿且 `prerelease: true`，标题 `DSH-FortisLoop v0.1.0-beta.3`，恰好两个附件。
  - 下载的 `.tgz` 为 162,781 字节，实际 SHA-256 `952390b2bc87683dc907c5752fa447cc22dadb630e8cc62b0d83712d2eb50ad2`，与随附 `.sha256` 及 GitHub API digest 一致；下载正文与本地生成预览一致。

## 未验证与剩余风险

- 未执行 npm 发布（项目明确不做）；没有发布稳定版或移动既有标签。
- 本轮没有在已安装的 Desktop/Web 应用中进行真实模型端到端验收；真实模型判断、费用与跨平台行为不在离线/脚本化测试的证明范围内。
- 使用子 Agent 的真实 Host 测试覆盖工具继承与运行权限，但工具/权限的“只读”仍依赖提示词约束和父级权限，并不是安全沙箱。
- 未执行外部独立代码审查；文档审计以读式子代理完成，验证以完整本地套件与 CI 结果为依据。
