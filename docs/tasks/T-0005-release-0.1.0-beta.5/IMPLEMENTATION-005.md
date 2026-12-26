# T-0005 实施报告

## 交付结果

- 修正 `0.1.0-beta.4` 验收指出的版本归因错误，并以新的 `v0.1.0-beta.5` 预发布交付准确文档；`v0.1.0-beta.4`、beta.3 及更早的标签、Release 和资产保持不变。
- 发布页：<https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.5>
- 发布提交：`760d9f05a99a0eb0b24fcd085e64b158529b5e0b`（`chore(release): v0.1.0-beta.5`）。
- 附注标签：`v0.1.0-beta.5`，标签对象 `c6795bd8a7cd92bfc5dfa32e0e490c03b23a4675`，解引用指向上述提交。
- 远端 Release：`DSH-FortisLoop v0.1.0-beta.5`，预发布，发布时间 `2026-12-26T20:49:54Z`（新加坡时间 `2026-12-27 04:49:54`）。公开 Release 页面显示双语正文。
- 工作流：CI `52006639915` 与 Release `52006644701` 的公开 Actions 页面均显示 completed / success。GitHub API 在本轮核对时匿名额度耗尽，因此发布验证改用 Release 页面、Actions 页面与直接下载资产完成，未依赖 API 摘要。
- 附件：下载的 `dsh-fortisloop-0.1.0-beta.5.tgz` 为 164,984 字节，实际 SHA-256 `077167a354dc5880836b57d3d4c55ab0467151cb9559a6fa3bddd660f4a35787`，与下载的 `.sha256` 文件一致；`.sha256` 为 98 字节。Release 页面正文与本地 `release-notes.md` 的版本归因内容一致。

## 修正内容

- 双语文档统一为准确归因：
  - `v0.1.0-beta.3` 使用相同的独立子 Agent 机制，但**仍有旧排障说明**，且 `package.json` 仍包含完整的 `@mermaid-js/mermaid-cli` 开发依赖。
  - 排障说明修正、Mermaid CLI 按需化与 `node_modules` 优化属于 **`v0.1.0-beta.4`**。
  - 更早的 beta.2 使用共享 `llm` 直接请求与旧预算；beta.1 仅支持 DSH `0.3.0-rc.5`，历史说明未改动。
- 修复位置：`README.md` / `README.en.md` 兼容性说明；`CONTRIBUTING.md` / `CONTRIBUTING.en.md` 发布运行手册；`docs/usage.md` / `docs/usage.en.md` 版本表与历史安装段；`docs/architecture.md` / `docs/architecture.en.md` 兼容性段。beta.3 原 release notes 和 beta.4 fixture 保持冻结。
- `scripts/validate-docs.mjs` 增加“beta.3 修正了排障文档/按需 Mermaid CLI”类错误归因模式；`tests/docs/contract.test.ts` 对过去的双语误述增加 not-contains 断言。
- `tests/release/changelog.test.ts` 改为按版本标签查找六个区段，断言 beta.5 归因修正、beta.4 修复、beta.3 历史、beta.2 直接流与 beta.1 旧行为的冻结内容；`tests/release/fixtures/v0.1.0-beta.5-release-notes.md` 由实际 CHANGELOG 预览生成，beta.4 fixture 保留为上一版快照。

## 版本与校验

- `package.json` 升至 `0.1.0-beta.5`；双语 CHANGELOG 新增 `0.1.0-beta.5` 修复条目，beta.4/beta.3/beta.2/beta.1 均保留历史；README、usage、architecture、DETAIL、CONTRIBUTING 与校验器同步当前版本引用。
- 本轮没有运行时源码或依赖声明变更；上一轮的真实优化保留：`@mermaid-js/mermaid-cli` 不在默认 devDependencies，按需 `pnpm dlx`；`node_modules` 仍约 **197.7 MB / 4,260 文件**。
- 新增 `T-0005-release-0.1.0-beta.5` 任务记录并更新 `docs/tasks/INDEX.md`；本报告与更新后的 PROGRESS 为发布后的 `main` 文档提交。

## 验证证据

- 发布前 `pnpm verify`：**退出 0**。
  - 覆盖率/集成/发布测试：20 文件 / **449 项通过**；覆盖率 **97.66% statements / 93.61% branches / 98.43% functions / 99.29% lines**。
  - 文档契约：2 文件 / **21 项通过**；`validate-docs.mjs` 通过（16 份双语文档）；`docs:render` **4/4**（按需 Mermaid CLI）。
  - 真实 DSH Agent Loop Host：**8/8 通过**。
  - 打包检查：`dsh-fortisloop-0.1.0-beta.5.tgz`，**39 个文件**；`release:verify` 通过；离线评测断言与 `git diff --check` 通过。
- `pnpm release:verify v0.1.0-beta.5 --require-tag` 通过；发布后的公开 Release 页面、Actions 状态、压缩包与 SHA-256 校验文件均已核对。

## 未验证与剩余风险

- 未执行 npm 发布或稳定版发布；未修改、移动或重用任何既有标签或 Release。
- 因 GitHub 匿名 API 配额耗尽，本次未再次读取 Release API 的 `draft` 字段或 API 资产摘要；已通过公开 Release 页面发布时间与可下载资产、Actions 页面成功状态及本地下载 SHA-256 校验替代。
- 未在 Desktop/Web 中执行真实模型端到端会话；未执行外部独立代码审查。验收子 Agent 的只读检查仍为提示词约束而非强制沙箱。
