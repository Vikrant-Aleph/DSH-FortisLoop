# T-0012 · 验收模型与推理强度设置及 FortisLoop 设置页

> 类型：功能增强与文档契约。状态：**未发布、未提交**；功能与独立实测由 settings-ui / settings-host / settings-check 完成，完整构建、校验与本地未发布 tgz 由 lead / settings-package 在隔离副本收尾。版本仍为 `0.1.0`，不发布 npm、不改已发布 fixture 或历史版本说明。
>
> 发布后补充（2026-12-28）：本任务的功能、客户端/宿主测试、文档与契约已随 DSH-FortisLoop `0.1.1` 的 GitHub Release 发布（标签 `v0.1.1` 指向 `c35e6c8`）；npm 暂未发布，由用户稍后自行发布。上文“未发布、未提交、版本仍为 0.1.0”是任务执行时的历史状态，实际发布证据见 [T-0014 REPORT-001](../T-0014-release-0.1.1/REPORT-001.md)。

依据：用户要求在本地 DSH-FortisLoop 的设置界面新增 FortisLoop 设置页，可选择独立验收使用的模型和推理强度；未设置时各自跟随当前会话。本文件由 settings-doc 维护，只记录文档、契约测试与发布断言范围；实施与验证记录见 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md)，真实 Desktop 隔离实测见 [VALIDATION-001.md](VALIDATION-001.md)（由 settings-check 维护，本任务不改）。

## 目标与已确认契约

- DSH 设置导航中的 **FortisLoop** 页（官方 `settings.section`，`id: 'fortisloop'`、order 20）使用 `ctx.configForms.get('fortisloop')`；不新增插件 RPC/路由、不使用浏览器存储、不改全局或当前会话模型。
- `fortisloop` 配置条目保留非 volatile 的 `enabled`（boolean，默认 `true`，不在设置页显示）；新增两个独立可选 `.volatile()` 字段：`acceptanceModel`（`{ provider, model }`，两者非空）与 `acceptanceReasoningEffort`（非空字符串，显式 `off` 是合法值，不等同于未设置）。
- 未设置各自跟随当前会话提供方/模型/有效推理强度；只设置一项时另一项仍继承。清除字段通过 `unset` 移除覆盖；页面一次带 revision 的原子 `settings.mutate` 保存，失败保留草稿并提示冲突/只读/目录状态。
- 保存后对新验收生效，无需重启插件；正在运行的验收保持启动时的模型与推理强度；预算与状态不清空。仅模型覆盖时沿用当前会话有效强度，目标不支持时仅目标模型使用原生默认强度（通过 `reasoningEffort: undefined` 清除父继承），不改 provider/model。
- 显式强度不受支持、模型/提供方不可用或配置解析失败时验收 fail-closed 为插件错误（`request-failed` / `error`），不产生 verifier 模型流请求、不换模型/提供方/强度、不发布 `PASS`。
- `PASS` 身份包含验收实际路由与有效强度（`verifierKey`）；设置或父会话路线/强度变化通过 `verifier-changed` 阻止旧 `PASS` 复用，但不重置预算、状态和任务记录。
- 更改模型的页面提示及文档均说明：验收所需的任务内容与证据将发送给所选提供方。

## 范围与边界

- 文档与契约：双语 README、CHANGELOG、usage、DETAIL、architecture、CONTRIBUTING，`scripts/validate-docs.mjs`、`tests/docs/contract.test.ts`、`tests/docs/docs-modules.d.ts`、`tests/release/changelog.test.ts`、`docs/tasks/INDEX.md` 与本任务记录。
- 实现与安装：`src/`、`client/client.js`、`tests/unit/acceptance-settings.test.ts`、`tests/unit/client-settings.test.ts`、Host 测试、`scripts/desktop-settings-probe.mjs`、`VALIDATION-001.md` 由其它并行子任务负责；文档代理不编辑这些功能代码，不改 `package.json`、`scripts/verify-pack.mjs`、locale 或图标（工作区并行的 `icon.svg` → `icon.webp` 改动不属于 T-0012）。
- 不发布、不提交、不推送、不改版本或已发布 `[0.1.0]` 说明与 release fixture；不为本任务更改用户真实 DSH 安装/配置。本地未发布 tgz 由 lead 在最终校验后通过 settings-package 在隔离副本生成到 git 忽略的 `dist/`，本任务暂不打包。

## 验收标准

- 当前用户文档不再出现“唯一配置项 enabled”“每次验收都使用当前会话模型”等过时说法；中英一致说明设置页、字段、默认继承、显式 `off`、热生效、运行中稳定性、失败关闭与 `PASS` 失效。
- 文档 validator 与 docs 契约对设置事实及过时口径 fail-closed；发布测试的 `Unreleased` 断言验证设置条目存在且允许其它未发布条目，已发布版本与 fixture 字节断言不变。
- 定向 `validate-docs`、`test:docs`、`test:release` 与编辑文件格式/lint 通过；完整 `pnpm verify`、Host 套件与隔离打包由 lead / settings-package 完成并另行记录。
