# T-0005 执行记录

- 文档修正：README、usage、architecture、CONTRIBUTING 的双语版本说明改为 beta.4 包含排障修正/按需 Mermaid CLI/`node_modules` 优化；beta.3 使用相同子 Agent 机制但仍有旧排障说明和完整 Mermaid CLI 开发依赖；其余历史版本归因保持准确。
- 契约保护：`scripts/validate-docs.mjs` 增加 beta.3 修复归因错误模式；`tests/docs/contract.test.ts` 对过去误述增加中英文 not-contains 断言；changelog 测试覆盖六段版本结构、beta.5 归因修正内容与 beta.4 及更早冻结快照。
- 版本准备：`package.json` 升至 `0.1.0-beta.5`；双语 CHANGELOG 新增 `0.1.0-beta.5` 归因修正条目；当前版本引用、release fixture（beta.4 保留为上一版快照）与宿主打包断言同步。
- 本地完整验证：`pnpm verify` 退出 0；覆盖率/发布套件 449 项、文档契约 21 项、真实 DSH Host 8 项通过；覆盖率 97.66% statements / 93.61% branches / 98.43% functions / 99.29% lines；docs render 4/4；打包检查 `dsh-fortisloop-0.1.0-beta.5.tgz` 39 个文件；`release:verify`、离线评测与 `git diff --check` 通过；`node_modules` 仍约 197.7 MB / 4,260 文件。
- 发布提交：`760d9f05a99a0eb0b24fcd085e64b158529b5e0b`（`chore(release): v0.1.0-beta.5`）；附注标签 `v0.1.0-beta.5` 标签对象 `c6795bd8a7cd92bfc5dfa32e0e490c03b23a4675`，解引用指向同一提交。已推送 `origin/main` 与标签，未改动 beta.4 及更早发布。
- 远端工作流页面显示 CI `52006639915` 与 Release `52006644701` 均已 completed / success（GitHub API 在本轮核对时已耗尽匿名额度，改用公开 Actions/Release 页面与资产下载核实）。
- 远端 Release：`DSH-FortisLoop v0.1.0-beta.5`，预发布，发布时间 `2026-12-26T20:49:54Z`（新加坡时间 `2026-12-27 04:49:54`）；公开页面正文显示修正后的双语版本归因。
- 附件核验：`dsh-fortisloop-0.1.0-beta.5.tgz` 164,984 字节，SHA-256 `077167a354dc5880836b57d3d4c55ab0467151cb9559a6fa3bddd660f4a35787`，与随附 `.sha256` 完全一致；`.sha256` 98 字节。
- 发布结果已记录在[实施报告](IMPLEMENTATION-005.md)；报告作为后续 `main` 文档提交交付，不移动 beta.5 标签或改写 Release。
