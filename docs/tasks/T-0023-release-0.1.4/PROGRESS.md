# T-0023 · 动态进度

- 基线：`main` 分支 HEAD `9b7a9b9`，`package.json` 版本 `0.1.3`；工作树包含 T-0022 大量未提交实现、测试、文档与任务记录，以及 `CHECKPOINT-001.md` 等，全部保留并承接为 0.1.4 候选。已在 [INDEX.md](../INDEX.md) 登记 T-0023，并在 T-0022 的 TASK/PROGRESS 追加承接记录。
- 已读取 AGENTS.md、CONTRIBUTING（含发布运行手册）、`scripts/release.mjs`、`scripts/release-lib.mjs`、`scripts/doc-version.mjs`、`scripts/validate-docs.mjs`、`scripts/render-diagrams.mjs`、T-0014/T-0016/T-0020 发布记录与 T-0022 实施/复核记录。
- 已把 `package.json.version` 升至 `0.1.4`；双语 CHANGELOG 的 Unreleased 实际交付迁入 `## [0.1.4] - 2026-12-30`，保留空 Unreleased 占位；新增 `tests/release/fixtures/v0.1.4-release-notes.md`，保留 `v0.1.3` 原文并加入哈希 `65e56eb0d757cfced00ace736fa2b00a71cf95ebc15925d60a195c22d9d988ed`。
- 发布测试已加入 `0.1.3` 历史标签/日期/哈希、更新 `0.1.4` 日期为 `2026-12-30` 与当前说明断言，并把当前条目/子标题计数更新为 4/2；`v0.1.3` 及更早历史说明保持不变。
- 双语模板已更新当前版本引用、安装示例、兼容性表（`0.1.3` 转为历史行）、README 历史摘要、发布运行手册（`0.1.4`、`2026-12-30`、`v0.1.3` 历史行）与贡献指南维护说明；`validate-docs.mjs` 新增 `2026-12-30`、`2026-12-29` 的日期 claim 常量。已运行 `node scripts/doc-version.mjs` 生成文档，`--check` 通过（`0.1.4`）。
- 定向发布与文档测试已实际执行：`pnpm exec vitest run tests/release tests/docs --reporter=dot`，8 个文件、219 项通过；日志 `.tmp/t0023-targeted-release-docs.log`。
- 完整 `pnpm verify` 已在 bundled Node `v24.22.3` / pnpm `11.28.5` 环境实际执行并退出 0（日志 `.tmp/t0023-verify.log`）：format:check 98 文件无修复；lint 退出 0（208 条既有 warnings）；typecheck/build 通过；test:coverage 37 文件 / 1164 项通过（语句 96.17%、分支 91.55%、函数 97.45%、行 98.06%）；test:docs 2 文件 / 33 项；test:host 4 文件 / 50 项；docs:render 实际渲染并验证 8 张 PNG；pack:check 通过 `dsh-fortisloop-0.1.4.tgz`（44 文件）；release:verify 通过 `v0.1.4` 非 prerelease 与双语说明/资产名；eval:offline:check 退出 0 并打印 11 个合成任务表。
- 离线发布 preview 已生成：`pnpm release:preview --out-dir .tmp/release-preview` 退出 0，`release-plan.json` 为 `v0.1.4`、`prerelease: false`、资产 `dsh-fortisloop-0.1.4.tgz` 与 `.sha256`；`release-notes.md` 与 `v0.1.4-release-notes.md` 逐字节一致（SHA-256 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`）。日志与产物位于 `.tmp/t0023-release-preview.log`、`.tmp/release-preview/`。
- 已生成 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md)，记录实际变更、验证证据、限制、候选冻结哈希与“尚未 commit/tag/push/发布”；T-0022 历史报告与复核记录保持原样。当前 HEAD 仍为 `9b7a9b9`，无 `v0.1.4` 标签，工作树变更未提交。
