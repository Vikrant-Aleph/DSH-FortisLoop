# PLAN-001 · 0.1.4 发布候选实施计划

1. 读取项目规则、贡献与发布运行手册、发布脚本、历史发布任务记录、当前 Git 状态与版本引用；登记 `T-0023` 并保留 T-0022 未提交交付。
2. 将 `package.json.version` 升至 `0.1.4`；把双语 Unreleased 交付迁入 `## [0.1.4] - 2026-12-30` 并恢复空占位；新增 `v0.1.4` 发布说明 fixture，保留 `v0.1.3` 及更早原文；更新发布测试的当前/历史标签、日期、哈希与条目断言。
3. 更新双语模板中当前版本、安装示例、发布运行手册、兼容性表与历史版本说明；同步 `validate-docs` 的日期 claim 常量；运行 `node scripts/doc-version.mjs` 生成 README、使用指南、插件详情与贡献指南。
4. 执行发布与文档定向测试，修正契约漂移；检查生成文档与模板一致、英文文档无汉字、链接与旧版本表述无残留。
5. 在 bundled Node `24.22.3` / pnpm `11.28.5` 环境（必要时使用临时 pnpm shim）运行完整 `pnpm verify`：格式、lint、类型、构建、覆盖率、文档、宿主、Mermaid 实际渲染、打包、发布校验与离线评测。若失败，最小修复并真正重跑完整命令。
6. 运行 `pnpm release:preview --out-dir .tmp/release-preview`，核对 `release-plan.json` 与 `release-notes.md`，记录资产名、日期、非 prerelease 与说明一致性。
7. 生成 `IMPLEMENTATION-001.md` 与最终 `PROGRESS.md`，记录实际变更、命令结果、关键数字、限制及未 commit/tag/push/发布的边界；向负责人报告改动文件、验证证据、剩余风险与可冻结证据。独立审查由其他 reviewer 执行，本任务不创建审查报告。
