# T-0012 实施报告 · 文档与契约（settings-doc）

> 状态：**设置文档与契约已定稿；未发布、未提交**。本报告只记录 settings-doc 负责的文档、契约测试与发布断言的实际修改和验证；功能实现由 settings-ui / settings-host 完成，真实 Desktop 隔离实测由 settings-check 记录于 [VALIDATION-001.md](VALIDATION-001.md)，完整校验与本地未发布 tgz 由 lead / settings-package 收尾。版本保持 `0.1.0`。

## 实际完成内容

- **双语用户文档**：
  - `README.md` / `README.en.md`：新增设置页入口 **设置 → FortisLoop** / **Settings → FortisLoop**、字段与默认继承说明、当前会话与所选提供方之间的数据流向提示、`enabled` 仍不在设置页显示、配置文件只写 `enabled` 会替换整个 `config` 并清除验收覆盖的提醒；更新费用隐私、`verify_task` 无参数按此说明与 `PASS` 复用条件（含验收入口实际模型/推理强度）。
  - `docs/usage.md` / `docs/usage.en.md`：配置章节改为“验收模型、推理强度与开关”，补充设置页字段/清除/保存/热生效/运行中稳定/失败关闭/页面状态与数据去向；给出两个可选字段的 YAML 示例与回退规则；更新排障（设置页只读/失败、`request-failed`）、费用隐私、限制与可靠 `PASS` 复用条件。
  - `docs/DETAIL.md` / `docs/DETAIL.en.md`：精简补充设置页能力、默认继承、显式 `off`、失败与 `PASS` 失效，并保持文本详情 200–10,000 字符限制（英文终稿 9824 字符）。
  - `docs/architecture.md` / `docs/architecture.en.md`：新增 `<a id="acceptance-settings">` “验收模型与推理强度设置 / Acceptance model and reasoning effort settings”章节，记录 `.volatile()` 实时读取、`parseVerifierSettings` 校验、官方 `settings.section`/`configForms`/`settings.mutate`/`whileServed` 持久化、`prepareVerifierSelection` 的 `agentOptions` 映射与 `reasoningEffort: undefined` 清除继承、显式不支持/路线失效 fail-closed、`verifierKey` 进入指纹与 `verifier-changed` 阻断复用；同步 verifier、数据边界与停止钩子配置段落。
  - `CONTRIBUTING.md` / `CONTRIBUTING.en.md`：同步设置页/路线解析文件职责、配置项扩展示例、验收设置测试与宿主测试覆盖及计数（Host 套件 4 文件 29 项 / 29 passed on 0.3.0-rc.5）。
- **变更日志**：`CHANGELOG.md` / `CHANGELOG.en.md` 的 `## [Unreleased]` 写入设置页 Added（1 条）与行为 Changed（1 条）；工作区并行图标任务追加的 WebP Changed 条目保持不动，已发布 `[0.1.0]` 及所有历史版本/fixture 未改。
- **文档契约**：`scripts/validate-docs.mjs` 新增 `STALE_SETTINGS_PATTERNS`、`findStaleSettingsPhrases`、`validateStaleSettingsWording` 并纳入 `validateDocs`，拒绝回退到“唯一配置项 enabled/无条件当前会话模型”等旧口径；为 README、usage、architecture、DETAIL、CONTRIBUTING 及 locale 增补设置页/字段/默认继承/失败关闭/`verifierKey` 等必需 token；`tests/docs/docs-modules.d.ts` 同步导出声明。
- **测试**：`tests/docs/contract.test.ts` 增加设置文档正向断言与 fail-closed 回归，更新 Host 测试计数为 `[13, 6, 8, 2]` = 29；`tests/release/changelog.test.ts` 的 Unreleased 断言改为允许并行未发布条目（中英 bullet/子标题数量一致且 ≥2），同时明确校验设置 Added/Changed 关键事实存在，并确认新条目不会混入 `[0.1.0]` 发布说明；已发布版本、fixture 哈希与字节断言不变。

## 并行差异与边界

- 本次只编辑：上述中英文档、`CHANGELOG` 两份、`scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/docs/docs-modules.d.ts`、`tests/release/changelog.test.ts`、`docs/tasks/INDEX.md` 与 T-0012 的 TASK/IMPLEMENTATION（不含 VALIDATION-001）。
- **交织提示（供隔离打包截取）**：工作区并行图标任务也改了 `scripts/validate-docs.mjs` 的 WebP 校验/导入、`tests/docs/contract.test.ts` 的 WebP 图标断言与名称、`CHANGELOG` 的 WebP 条目、`CONTRIBUTING` 的图标签约段、`package.json`/`scripts/verify-pack.mjs`/`tests/release/verify-pack.test.ts`/`tests/release/release-modules.d.ts` 等；settings-doc 未创建或修改任何图标、package 或 verify-pack 相关文件，隔离包应按设置 hunk 选择性纳入。工作区 `dist/` 与 `icon.webp` 的并行改动保持不动。

## 验证证据（settings-doc 实际运行）

- `node scripts/validate-docs.mjs` → `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`（exit 0，包含设置契约与当前 WebP 图标校验）。
- `pnpm test:docs` → **2 个文件 / 29 项通过**（`contract.test.ts` 22、`render-diagrams.test.ts` 7）。
- `pnpm test:release` → **6 个文件 / 187 项通过**（含 Unreleased 设置断言与已发布 fixture 不变断言）。
- `pnpm exec biome format --write tests/docs/contract.test.ts` 后，对 `scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/docs/docs-modules.d.ts`、`tests/release/changelog.test.ts` 运行 `biome format` 为 No fixes applied、`biome lint` 退出 0；`git diff --check` 退出 0。
- 来自并行实现的记录（非本代理重跑）：settings-host 报告非 client 单测+集成 `21 文件 / 860 项`全过、完整 Host 套件 `4 文件 / 29 项`全过（DSH `0.3.0-rc.5`）；settings-check 的 [VALIDATION-001.md](VALIDATION-001.md) 记录真实 Desktop `0.4.0-rc.1` 隔离环境 39 项检查全过（设置页可发现、保存/清除/持久化、主动与停止时验收路由、运行中改设置不重置预算/状态、旧 PASS 不复用、显式不支持或路线失效无 verifier 请求）。

## 未执行、未决与风险

- 未由 settings-doc 运行完整 `pnpm verify`、`pnpm build`、完整 `pnpm test:host`、`docs:render`、`pack:check` 或任何打包/发布；按 lead 指示由 settings-package 在隔离副本完成最终完整校验并生成 git 忽略的未发布 tgz，未打包、未改版本、未发布 npm、未提交/推送。
- VALIDATION-001 的边界：不是真实 Electron 桌面壳/真实用户 profile，使用 Node-mode Host + 无头 Edge 与临时 profile/回环模型 stub；部分前端异常态仅单测覆盖、未做暗色主题/完整无障碍/其他平台与版本实测。
- 工作区并行图标改动与设置 hunk 交织，最终提交/隔离打包需按设置范围挑选；本文档的 Host 计数与 Unreleased 断言已按当前实际测试和允许并行条目的方式同步。
