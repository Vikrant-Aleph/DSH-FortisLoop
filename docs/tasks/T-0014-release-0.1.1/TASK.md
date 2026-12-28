# T-0014：发布 DSH-FortisLoop 0.1.1

> 状态：**已发布 GitHub Release `v0.1.1`（2026-12-28T12:58:15Z，非草稿、非预发布）**。远端 `main` 与 `v0.1.1` 标签均指向 `c35e6c8f08d75af19d133c7024e9710073676b16`；npm 未发布，留给用户稍后自行发布。实际发布证据见 [REPORT-001.md](REPORT-001.md)。用户于 2026-12-28 明确要求「发布新版 0.1.1，包含所有改动」；随后确认**暂不发布 npm，npm 稍后由用户自行发布**，并要求把 README 等所有图标都换成新图、删除旧图标文件。授权范围为从修正后的工作区构建正式 `0.1.1`，发布 GitHub `v0.1.1` Release；明确不包含 npm publish、修改已发布标签/资产、重发旧版本或改变 DSH 兼容声明。
>
> 历史边界：首次发布候选已提交并推送 `fcbc5bd3f39bd51f11b53a42cce96e24d8bfd0c6` 到 `origin/main`，其 README/CHANGELOG 仍声称 `0.1.1` 可在 npm 获取且 README/旧 `assets/fortisloop.svg` 尚未彻底切换。该提交没有标签或 GitHub Release。用户澄清后，本次用后续提交修正这些内容，再独立验收并给修正后的 HEAD 打 `v0.1.1`。首轮报告保留在 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md)，修正范围与证据见 [IMPLEMENTATION-002.md](IMPLEMENTATION-002.md)。

## 发布范围

- T-0012 的验收模型/推理强度设置页与验收路由行为，包括相关 Host、客户端、设置文档、契约测试和真实 Desktop 隔离验证记录。
- T-0013 的透明 WebP 插件图标：README 中英文顶部图标、`package.json` 的 `./icon` 导出与 `files`、打包/文档校验与测试统一到 `icon.webp`；根 `icon.svg`、`assets/fortisloop.svg` 与本机 `desktop` 安装副本中的旧图标文件均已删除。
- 所有当前已完成且属于本次发布的改动，包括更新日志、文档、契约/发布测试、工具脚本和任务记录；不丢弃并行任务成果。
- 版本 `0.1.0` → `0.1.1`；双语 `Unreleased` 条目迁入 `## [0.1.1] - 2026-12-28`，恢复空 `Unreleased` 占位；上一正式版 `v0.1.0` 与历史预发布版及其说明快照保持不变。
- 安装说明以 GitHub Release 为主；npm 仅作为独立更新的可选渠道，不声称 `0.1.1` 已发布到 npm。用户将自行发布 npm，不能把本机登录态或挂起的认证当成已发布。

## 修正实施摘要

- `package.json` 版本 `0.1.1`；移除 `assets/fortisloop.svg` 的打包项，只保留 `icon.webp`。
- 中英文 README 顶部 raw URL 改为 `icon.webp`，alt 文案改为蓝发小侦探与金色放大镜；安装步骤改为 GitHub 压缩包优先，npm 渠道另行说明且不固定到尚未发布的版本。
- 使用指南、贡献指南、更新日志同步 README 图标、旧资源移除与 GitHub-only 的本轮发布口径。
- 删除根 `icon.svg` 与 `assets/fortisloop.svg`；移除 `scripts/verify-pack.mjs` 对旧 SVG 品牌资源的强制要求、`scripts/validate-docs.mjs` 对旧资源的依赖，以及相关测试断言；README 旧资源不得再被引用。
- 本机 `desktop` 已安装副本最小同步：旧 `icon.svg`、`assets/fortisloop.svg` 均移除，`README.md`/`README.en.md` 顶部图标同步，`package.json` 的导出/资源清单指向 `icon.webp`；不把未发布源码安装进该副本。
- 新增 `tests/release/fixtures/v0.1.1-release-notes.md` 并刷新为最终说明，哈希 `35d18bce4b0a921f912a47b6f6518eb64c52e45a4abf634957481aea5018d057`；保留 `v0.1.0`（哈希 `d28a03035d40c7e5734bfdab4d6401c1adac5ba0760ccba7de29bba3965fed81`）与全部 beta 快照。

## 验证证据（发布前修正候选）

- `pnpm verify` 退出 0：格式、lint、类型检查、构建、覆盖率、文档、宿主、图渲染、打包、发布元数据与离线评测全部通过。
  - 覆盖率套件：29 个文件 / 1083 项通过；语句 97.34%、分支 92.56%、函数 98.52%、行 98.99%。
  - `pnpm test:docs`：2 个文件 / 29 项通过。
  - `pnpm test:host`：4 个文件 / 29 项通过（DSH `0.3.0-rc.5`）。
  - `pnpm docs:render`：8 张 PNG 渲染并验证。
  - `pnpm pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.1.tgz (42 files)`，只包含 `icon.webp`，不再包含 `icon.svg` 或 `assets/fortisloop.svg`。
  - `pnpm release:verify`：`verify: OK`、标签 `v0.1.1`、包版本 `0.1.1`、非 prerelease、双语说明一致。
  - `pnpm eval:offline:check` 通过。
- 最终本地发布暂存包：`589,388` bytes，SHA-256 `a6916065a74b4735714100faec07765ea2e27b9dc8be9e2284b7b894407be5da`；`release-notes.md` 与签入快照逐字节一致。
- T-0012 的 [VALIDATION-001.md](../T-0012-verifier-settings/VALIDATION-001.md) 记录隔离环境真实 DSH Desktop `0.4.0-rc.1` 与无头 Edge 的 39 项行为检查通过；由原任务维护，不因发布改写。
- T-0013 记录 WebP 为 1254×1254、252,454 bytes、alpha 与源 PNG 最大误差 0；本机 `desktop` 安装副本只有 `icon.webp`，旧图标文件均不存在。

## 最终发布结果（发布后更新，2026-12-28）

- 修正候选暂存后再次调用 FortisLoop `verify_task`，取得明确 `PASS`（仅覆盖给定修正候选与 GitHub-only 发布）。随后提交 `c35e6c8f08d75af19d133c7024e9710073676b16`，推送 `main`，本地/远端标签 `v0.1.1` 均指向该提交，再推送标签触发 Release 工作流。
- Release 工作流运行 52299592449 成功，`main` CI 运行 21 成功。GitHub Release URL 为 `https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1`；标题 `DSH-FortisLoop v0.1.1`、`draft=false`、`prerelease=false`，正文与 `tests/release/fixtures/v0.1.1-release-notes.md` 一致。
- 两个 Release 资产存在并已下载核对：`dsh-fortisloop-0.1.1.tgz` 为 588,299 bytes、SHA-256 `d1af24d6fbc6bbd1d5df92816447a76c1c3ae98a9b31910d4251f3b7b475417d`；`.sha256` 文件 91 bytes。下载文件哈希与校验文件一致；对下载的 tgz 独立运行 `verify-pack --tarball` 通过，42 文件，仅含 `icon.webp` 作为图标。CI 构建包与本地 Windows 临时包因 gzip 元数据大小不同而 SHA-256 不同；上游资产校验只以 Release 页面资产及其 `.sha256` 为准。
- 远端 `main` 的 `README.md`、`README.en.md` 均引用 `https://raw.githubusercontent.com/Vikrant-Aleph/DSH-FortisLoop/main/icon.webp` 且不含旧 `assets/fortisloop.svg`；该 raw URL 返回 `Content-Type: image/webp`、252,454 bytes，SHA-256 与仓库 `icon.webp` 一致。在 `v0.1.1` 标签快照请求旧 `assets/fortisloop.svg` 的 raw URL 返回 404，包清单也不含 `assets/` 或其他旧图标。
- npm registry 仍为 `latest=0.1.0`、`beta=0.1.0-beta.6`；本任务未执行 npm publish，挂起的认证进程已取消，npm 由用户自行发布。未移动、重写或删除任何既有标签/资产，未修改 `v0.1.0` 或历史 beta 说明。
