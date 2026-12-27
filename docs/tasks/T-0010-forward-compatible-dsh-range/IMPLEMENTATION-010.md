# T-0010 实施报告 · 默认向后兼容的 DSH 版本范围

> 候选状态：未提交工作区；插件版本仍为 `0.1.0-beta.6`，未发布。本报告只记录本轮实际完成的修改、安装结果与验证证据，不代表发布或独立审查。
>
> 脱敏说明：本记录中的本机仓库根绝对路径已替换为可读占位符 `<repo-root>`（含本地链接安装来源）；仅脱敏本机路径，未改变技术事实、时间或验证结果。

## 交付结果

- `package.json` 的 `engines.dsh` 已由 `^0.3.0-alpha.1 || 0.4.0-alpha.1` 改为 `^0.3.0-alpha.1 || >=0.4.0-alpha.1`。原 `0.3.0-alpha.1` 至 `0.4.0-alpha.1` 的兼容区间保留，`0.4.0-alpha.1` 及其全部后续版本默认通过 DSH 的版本检查。
- 当前中英文 README、贡献指南、插件详情、使用指南、架构与更新日志已同步新声明，并保留已发布版本的旧区间及其历史说明。文档契约校验、契约测试和发布测试已同步。
- 修改后的插件已通过现有 `link` 安装让 DSH 重新组合并激活。运行中的 DSH 为 `0.4.0-rc.1`，`dsh-fortisloop` 通过兼容性检查，`include:fortisloop` 为 `active`，`fortisloop_action_review` 已出现在运行中工具列表。

## 实际完成内容

### 兼容性声明

- 变更前：`^0.3.0-alpha.1 || 0.4.0-alpha.1`。旧声明接受 `0.3.0-alpha.1` 至 0.3 系列的后续版本以及精确的 `0.4.0-alpha.1`，拒绝运行中的 `0.4.0-rc.1`。
- 变更后：`^0.3.0-alpha.1 || >=0.4.0-alpha.1`。SemVer 校验在包含预发布版本的匹配方式下接受 `0.3.0-alpha.1`、`0.4.0-alpha.1`、`0.4.0-rc.1`、`0.4.0`、`0.5.0-alpha.1`、`1.0.0`，并拒绝 `0.2.9` 与 `0.4.0-alpha.0`。
- 选择联合区间而非把下限继续调整为更大的运行版本，是为了保留用户已声明的旧兼容区间并只放开未来上限；也没有删除下限。该声明只决定宿主版本准入，不保证未来版本的 API 行为一定兼容。

### 文档、校验与记录

- `README.md` / `README.en.md`：更新 DSH 徽章和安装段落；明确新范围属于未发布工作区，已发布 `v0.1.0-beta.6` 仍使用旧区间。
- `CONTRIBUTING.md` / `CONTRIBUTING.en.md`、`docs/DETAIL.md` / `docs/DETAIL.en.md`、`docs/usage.md` / `docs/usage.en.md`、`docs/architecture.md` / `docs/architecture.en.md`：更新当前声明与兼容性矩阵，补充 `0.4.0-rc.1` 的本地 `link` 安装、重新加载、激活与工具注册验证记录；后续版本仍标注未逐版实测。
- `CHANGELOG.md` / `CHANGELOG.en.md`：在 `Unreleased` 的 `变更`/`Changed` 下新增兼容范围条目，并记录本次 `0.4.0-rc.1` 验证；已发布的 beta.6 及更早条目不改写。
- `scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/release/changelog.test.ts`：校验新的包声明、徽章、文档陈述与 `Unreleased` 条目；新增断言确保当前双语文档同时说明新范围与已发布旧范围，并避免重新出现“只纳入 `0.4.0-alpha.1`”的当前声明。
- 已发布 beta.6 与更早版本的旧区间继续保留，`tests/release/fixtures/v0.1.0-beta.2-release-notes.md` 与已发布标签、资产、校验值未改动。版本号保持 `0.1.0-beta.6`，npm 未发布。
- 新增本任务的 `TASK.md`、本实施报告及 `docs/tasks/INDEX.md` 条目；未覆盖 T-0008/T-0009 的未提交记录。

### DSH 本机安装与激活

- 变更前 `list_bundles` 显示 `dsh-fortisloop` 虽已以 `link:<repo-root>` 安装并启用，但因 `engines.dsh` 不包含 `0.4.0-rc.1` 返回 `incompatible-version`。
- 修改工作区中的包声明后，以 `plugin_manager` `action: set_plugin`、精确目标 `include:fortisloop`、`enabled: true` 重新组合，返回 `application: applied`、`warnings: []`。短名 `fortisloop` 的首次调用返回 `unknown-plugin`，未产生配置变更；随后使用 `list_plugins` 给出的精确 `entryId`。
- 组合后的 `list_bundles` 条目显示 `dsh-fortisloop`、版本 `0.1.0-beta.6`、`source: link:<repo-root>`、`enabled: true`、`installed: true`，插件行为 `include:fortisloop`，无 `error`。`list_plugins` 显示 `include:fortisloop` 的 `fiberPhase: active`；`cordis_inspect` 的 `Config.listConfigs` 能列出该行；`Tool.listTools` 包含 `fortisloop_action_review`。

## 验证证据

环境：Windows，DSH 运行时 `0.4.0-rc.1`，开发依赖 DSH `0.3.0-rc.5`，Node.js `v24.22.3`，pnpm `11.28.5`，日期 `2026-12-28`。

- 变更前基线：`pnpm test:docs` 2 个文件 / 24 项通过；`pnpm test:release` 6 个文件 / 184 项通过。
- 最终文档校验：`node scripts/validate-docs.mjs` 退出码 0（16 份双语文档及链接、锚点、元数据、资源通过）。
- 最终测试：`pnpm test:docs` 2 个文件 / 25 项通过；`pnpm test:release` 6 个文件 / 184 项通过；`pnpm test` 25 个文件 / 558 项通过。
- 静态检查：`pnpm format:check` 检查 68 个文件无待修复项；`pnpm typecheck` 退出码 0；`pnpm lint` 退出码 0（全量报告 98 个 warning、1 个 info，未指向本次修改的 4 个文件；对 `scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/release/changelog.test.ts`、`package.json` 定向运行 Biome lint 无诊断）；`git diff --check` 退出码 0。
- 打包检查：`pnpm pack:check` 通过，生成的 `dsh-fortisloop-0.1.0-beta.6.tgz` 含 39 个预期文件。
- 范围边界：Node.js/SemVer 校验接受 `0.3.0-alpha.1`、`0.4.0-alpha.1`、`0.4.0-rc.1`、`0.4.0`、`0.5.0-alpha.1`、`1.0.0`，拒绝 `0.2.9` 与 `0.4.0-alpha.0`。
- 安装证据：上述 `application: applied`、`list_bundles` 无错误条目、`include:fortisloop` 为 `active`、配置行可查询、`fortisloop_action_review` 出现在本项目当前 Agent 的 `Tool.listTools`。

未执行：`pnpm test:host`、`pnpm docs:render`、`pnpm release:verify`、`pnpm eval:offline:check`、覆盖率与完整 `pnpm verify`；未在 DSH `0.4.0-rc.1` 上复跑完整宿主套件，也未在本次任务中发布任何版本。

## 残余风险与限制

- `engines.dsh` 的未来区间是准入声明，不是 API 兼容性保证。DSH 后续版本若改变本插件使用的服务、事件或客户端槽位，插件仍可能在运行时失败；这是用户要求的“默认兼容所有以后版本”带来的已知取舍，不能宣称未来版本已逐版验证。
- `0.4.0-rc.1` 只完成了版本兼容检查、重新加载、激活、配置行查询与工具注册验证；完整宿主套件的最新记录仍对应开发依赖固定的 `0.3.0-rc.5`。
- 本地链接安装直接读取工作区，工作区中的 `package.json` 版本仍为 `0.1.0-beta.6`；已发布资产和发布页校验值仍属于旧区间，查看发布资产时不能套用工作区新声明。
