# T-0004 执行记录

- 文档修正：`docs/usage.md` / `docs/usage.en.md` 的“显示已安装但不运行 / Installed but not running”排障项改为检查会话模型路由、`subagents` 服务、`spawn` provider、工具与运行权限及 `enabled`；明确当前 `inject = []`、缺少上述运行条件会显示 `request-failed`。在 `scripts/validate-docs.mjs` 加入旧“必需共享 llm 服务”模式，在 `tests/docs/contract.test.ts` 加入双语 not-contains 断言。
- 依赖优化：从默认 `devDependencies` 移除 `@mermaid-js/mermaid-cli`（及 ELK/ZenUML/Canvas 等 186 个传递包）；`docs:render` 本地有 CLI 时优先使用，否则通过 `pnpm dlx @mermaid-js/mermaid-cli@11.17.1` 在项目外缓存按需拉取。重装前约 **583.7 MB / 34,219 文件**；删除 `node_modules` 后按更新后的冻结锁文件全新安装为约 **197.7 MB / 4,259 文件**（实际验证后约 4,260 文件），节省约 386 MB。实际 `pnpm docs:render` 通过按需路径渲染 4/4，且未把 CLI 安装回项目 `node_modules`。
- 清理与测试资产：更新 `scripts/render-diagrams.mjs`、`tests/docs/render-diagrams.test.ts` 的按需调用断言与 `tests/docs/docs-modules.d.ts`；`CONTRIBUTING.md`/`.en.md` 将依赖体积说明改为实际结果并注明首次渲染需要网络。
- 版本：`package.json` -> `0.1.0-beta.4`；双语 CHANGELOG 新增 beta.4 小节（文档修正、Mermaid CLI 按需化），保留 beta.3/beta.2/beta.1 历史；README、usage、architecture、DETAIL、CONTRIBUTING 与校验器当前版本同步为 beta.4；生成 `tests/release/fixtures/v0.1.0-beta.4-release-notes.md`，beta.3 fixture 保留为上一版快照；文档/发布契约测试已同步。
- 本地完整验证：`pnpm verify` 退出 0；覆盖率/发布套件 449 项、文档契约 21 项、真实 DSH Host 8 项通过；覆盖率 97.66% statements / 93.61% branches / 98.43% functions / 99.29% lines；`docs:render` 通过（4/4，使用按需 Mermaid CLI）；打包检查 `dsh-fortisloop-0.1.0-beta.4.tgz` 39 个文件；`release:verify`、`git diff --check` 通过。`node_modules` 在完整验证后为约 197.7 MB / 4,260 文件（初始量测 583.7 MB / 34,219 文件）。
- 状况：beta.4 候选已通过本地验证，准备提交、打标签、推送并跟踪远端发布。
