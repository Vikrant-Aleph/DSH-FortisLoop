# T-0014：发布 DSH-FortisLoop 0.1.1

> 状态：**发布候选已完成本地完整验证，等待独立验收与正式发布**。用户于 2026-12-28 明确要求「发布新版 0.1.1，包含所有改动」。授权范围为本版本从当前工作区的全部已完成改动构建正式版，并按项目现有渠道发布 GitHub `v0.1.1` Release 与 npm `dsh-fortisloop@0.1.1`；不包括修改任何已发布标签/资产、重发旧版本或改变 DSH 兼容声明。

## 发布范围

- T-0012 的验收模型/推理强度设置页与验收路由行为，包括相关 Host、客户端、设置文档、契约测试和真实 Desktop 隔离验证记录。
- T-0013 的透明 WebP 插件图标，包括 `package.json` 导出/打包清单、WebP/alpha/尺寸校验、文档、测试，以及本机 `desktop` 已安装副本的最小同步。
- 所有已跟踪与新增的当前工作区改动（含任务记录、changelog、文档契约与发布测试），不丢弃并行任务成果。
- 版本 `0.1.0` → `0.1.1`；双语 `Unreleased` 条目迁入 `## [0.1.1] - 2026-12-28`，恢复空 `Unreleased` 占位；上一正式版 `v0.1.0` 与历史预发布版及其说明快照保持不变。

## 实际准备内容

- `package.json` 版本升为 `0.1.1`。
- 中英文 `README`、`docs/usage`、`CONTRIBUTING` 的当前版本引用、npm 固定版本、GitHub 资产名、兼容表与发布运行手册更新为 `0.1.1`，并明确 `v0.1.0` 为上一正式版、`v0.1.0-beta.1..6` 为历史预发布版。
- `scripts/validate-docs.mjs` 当前版本/标签/包名/Tarball 切换为 `0.1.1`；`tests/docs/contract.test.ts` 区分当前 `0.1.1`、上一正式版 `0.1.0`、最后预发布版 `0.1.0-beta.6`。
- `tests/release/helpers.ts`、`tests/release/changelog.test.ts`、`tests/release/tags-and-files.test.ts` 与安全快照更新：新增 `tests/release/fixtures/v0.1.1-release-notes.md`，保留并验证 `v0.1.0` 与全部 beta 的历史 fixture 哈希和内容。
- 本记录单独跟踪发布协调与验证；不改变 T-0012 功能/T-0013 图标各自的历史范围描述。

## 验证证据（发布前候选）

- `pnpm verify` 退出 0：格式、lint、类型检查、构建、覆盖率、文档、宿主、图渲染、打包、发布元数据与离线评测全部通过。
  - 覆盖率套件：29 个文件 / 1084 项通过；语句 97.34%、分支 92.56%、函数 98.52%、行 98.99%。
  - `pnpm test:docs`：2 个文件 / 29 项通过。
  - `pnpm test:host`：4 个文件 / 29 项通过（DSH `0.3.0-rc.5`）。
  - `pnpm docs:render`：8 张 PNG 渲染并验证。
  - `pnpm pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.1.tgz (43 files)`，包含 `icon.webp`，无旧 `icon.svg`，压缩包内容通过 WebP alpha 与 256 KiB 限制校验。
  - `pnpm release:verify`：`verify: OK`、标签 `v0.1.1`、包版本 `0.1.1`、非 prerelease、双语说明一致。
  - `pnpm eval:offline:check` 通过。
- T-0012 的 [VALIDATION-001.md](../T-0012-verifier-settings/VALIDATION-001.md) 记录隔离环境真实 DSH Desktop `0.4.0-rc.1` 与无头 Edge 的 39 项行为检查通过；该记录由原任务维护，不由本次发布改写。
- T-0013 记录 WebP 为 1254×1254、252,454 bytes、alpha 与源 PNG 最大误差 0；本机 `desktop` 安装副本已同步并返回 `set_plugin applied`。

## 尚未执行（发布前）

- 尚未创建发布提交、`v0.1.1` 标签或推送 `main`；尚未发布 npm `0.1.1` 或触发 GitHub Release。
- 发布前必须取得 FortisLoop 独立验收的明确 `PASS`；发布后须核对远端标签/提交、GitHub Release 非草稿/非 prerelease、双语正文、两个附件与下载校验和，以及 npm registry 的 `0.1.1` 版本与 dist-tags。
