# T-0014 实施报告 · DSH-FortisLoop 0.1.1 发布候选

> 状态：**候选实施与本地完整验证完成；尚未提交、推送、打标签、发布 npm 或创建 GitHub Release**。本报告只记录发布前真实完成的工作；发布后状态在独立验收与远端核对完成后另记，不提前宣称完成。

## 实际完成内容

1. **版本与变更日志**：`package.json` 为 `0.1.1`；双语更新日志将已经交付的设置页与 WebP 图标条目从 `Unreleased` 迁入 `## [0.1.1] - 2026-12-28`，保留空 `Unreleased` 占位，未改写 `0.1.0` 与任何历史预发布记录。
2. **用户/贡献文档**：双语 README、使用指南、贡献指南的当前稳定版、npm 固定版本 `dsh-fortisloop@0.1.1`、GitHub `v0.1.1` 版本页、当前资产 `dsh-fortisloop-0.1.1.tgz(.sha256)` 与运行手册统一到 `0.1.1`；明确 `v0.1.0` 为上一正式版、`v0.1.0-beta.1..6` 为历史预发布版。兼容声明未变。
3. **契约与发布测试**：文档校验器的当前版本常量与必需 token 切到 `0.1.1`，并把 `0.1.0` 作为历史正式版保留；文档测试和发布测试区分当前、上一正式版和最后预发布版快照。新增 `tests/release/fixtures/v0.1.1-release-notes.md`，哈希 `f41a55d5d1b7682e23ec8b3cb934595639342e80086af098429bee624927c70f`；`v0.1.0-release-notes.md` 保持原哈希 `d28a03035d40c7e5734bfdab4d6401c1adac5ba0760ccba7de29bba3965fed81`。
4. **保留全部并行改动**：未删除或重写 T-0012 的设置实现/文档/验证资料、T-0013 的 WebP 图标与校验，以及工作区原有未提交修改。`docs/tasks/INDEX.md` 记录 T-0012、T-0013 与本发布任务 T-0014。
5. **未纳入本轮范围**：不改变 DSH/Node 兼容声明、不重新设计设置或图标、不改写已发布版本正文/标签/资产、不修改用户真实 DSH profile 的功能代码（仅在 T-0013 已最小同步图标/清单并重新组合）。

## 验证证据

环境：Windows，Node.js `v24.22.3`，pnpm `11.28.5`，开发/宿主测试依赖 DSH `0.3.0-rc.5`，安装/隔离实测记录另含运行中的 Desktop `0.4.0-rc.1`，时间 2026-12-28。

- `pnpm verify`（在临时 PATH 中提供本机 pnpm 入口后执行）退出 0，顺序完成：
  - `pnpm format:check`：85 个文件无待修复项。
  - `pnpm lint`：退出 0，仅报告工作区既有 warnings/infos；本次直接修改文件的定向 Biome lint/format 均通过。
  - `pnpm typecheck`、`pnpm build`：通过。
  - `pnpm test:coverage`：29 个文件 / 1084 项通过；语句 97.34%、分支 92.56%、函数 98.52%、行 98.99%。
  - `pnpm test:docs`：2 个文件 / 29 项通过。
  - `pnpm test:host`：4 个文件 / 29 项通过。
  - `pnpm docs:render`：8 个 Mermaid 图 PNG 渲染并校验。
  - `pnpm pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.1.tgz (43 files)`。
  - `pnpm release:verify`：`verify: OK`，`v0.1.1`/`0.1.1`/`prerelease: false`/双语说明一致。
  - `pnpm eval:offline:check`：通过。
- 生成 release notes 预览（离线，不发布）：`release:preview v0.1.1` 输出标签 `v0.1.1`、标题 `DSH-FortisLoop v0.1.1` 与资产名 `dsh-fortisloop-0.1.1.tgz`、`.sha256`。
- T-0012 的独立隔离实测见其 `VALIDATION-001.md`：真实 DSH Desktop `0.4.0-rc.1` 临时环境 39 项行为检查通过，未触碰真实用户 profile，使用回环模型 stub。
- T-0013 的 WebP 资源/alpha/大小及本机已安装副本证据见其 `TASK.md`。

## 未决与发布边界

- 发布前独立 FortisLoop 验收尚未在本报告生成后执行；后续必须在明确 `PASS` 后才可提交/推送/发布。
- GitHub `v0.1.1` Release、npm `0.1.1` 与远端资产校验待执行；实际发布时间、release URL、资产 SHA-256、npm 版本与标签以事后实测记录为准。
- 本机真实插件面板的截图级图标显示仍受前序 Computer Use 访问授权超时限制；不影响打包、安装副本解析或发布工件，但不在本轮宣称已完成截图验收。
