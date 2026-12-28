# T-0013：插件图标替换为透明 WebP 插画

## 目标与范围

将用户提供的「蓝发小侦探与金色放大镜」PNG 设为 DSH-FortisLoop 的插件图标，优先输出 WebP、保留透明背景，并让仓库打包与当前 `desktop` 档案的已安装副本都使用新图标。不修改插件运行逻辑、配置、会话状态或 README 原有蓝绿标志；不提交、推送、发布新版本或重新安装整个插件包。

## 实际修改

- 新增 `icon.webp`：由附件副本按原尺寸 1254×1254 转为 WebP（Pillow 12.3.0，`quality=90`、`method=6`、`alpha_quality=100`、`exact=True`），252,454 bytes，SHA-256 `a99076cca9bc6a9495c3a643c5ec36c9751fc33db015cbc3ed90fa4ad7cd3c2d`。转换前后 alpha 最大差为 0，四角 alpha 均为 0，可见像素 RGB RMSE 为 4.469。
- 删除旧的根目录 `icon.svg`；README 继续引用保留的 `assets/fortisloop.svg`。
- `package.json` 将 `./icon` 导出和 `files` 条目从 `icon.svg` 切换为 `icon.webp`。
- `scripts/verify-pack.mjs` 新增 WebP RIFF 容器校验（画布、alpha 标记、分块边界与完整性），要求 256 KiB 上限且图标保留 alpha 通道；打包检查同时保留对 `assets/fortisloop.svg` 的 SVG 校验。
- `scripts/validate-docs.mjs` 与相关文档契约、release 测试改为校验带透明通道的 1254×1254 WebP、对应哈希、导出与打包清单；新增 `validateWebp` 单元测试，覆盖合法透明/不透明样本、损坏头和截断，以及打包时拒绝超大、损坏或缺少 alpha 的图标。
- `scripts/desktop-benchmark.mjs` 与 `scripts/desktop-host-harness.mjs` 同时复制旧、新图标名，保持历史基线快照兼容。
- 同步更新中英文 `CONTRIBUTING` 的图标规范与打包命令说明，以及中英文 `CHANGELOG` 的 `Unreleased` 变更记录。
- 本机 `C:\Users\Vikrant\.dsh\profiles\desktop\node_modules\dsh-fortisloop` 安装副本只做最小同步：复制同一 `icon.webp`（哈希一致）、删除旧 `icon.svg`，并将该副本 `package.json` 的 `./icon` 导出与 `files` 条目切到 `icon.webp`。未把当前工作区其他未提交源码安装进该副本。随后执行插件管理器的 `set_plugin`（`include:fortisloop`，`enabled: true`），返回 `application: "applied"`，按管理器实现会清空元数据缓存并触发客户端刷新。

## 验证

- 附件与成品：Pillow 解码确认 PNG 输入为 RGBA、WebP 成品为 RGBA/WEBP；`icon.webp` 为 1254×1254、252,454 bytes（不超过 262,144 bytes），四角透明、alpha 极值 0..255，最大 alpha 误差 0。
- `pnpm format:check`、`pnpm typecheck`：通过。
- 本次变更代码文件的 `biome lint`：通过；全仓 `pnpm lint` 退出 0，仅报告工作区已有 warnings/infos。并行任务的只读验证记录也注明本次图标/打包改动不属于其验收范围。
- `pnpm exec vitest run tests/release/verify-pack.test.ts tests/docs/contract.test.ts`：通过；之后并行文档同步完成后重跑完整 `pnpm test:docs` 为 29/29 通过，`pnpm test:release` 为 187/187 通过。
- `pnpm pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.0.tgz (43 files)`；清单包含 `icon.webp`、不包含 `icon.svg`，校验包含 alpha 要求与 256 KiB 上限。
- 从 `profiles/desktop/package.json` 用 Node `createRequire(...).resolve('dsh-fortisloop/icon')` 解析到已安装 `icon.webp`，扩展名映射为 `image/webp`，252,454 bytes、哈希与仓库成品一致；本机 DSH 的 `readPluginMeta` 按此规则生成 `data:image/webp;base64,...` 元数据。

## 未解决问题与风险

- 当前 DSH 窗口已打开，Computer Use 的应用访问请求超时未获准，因此没有对实际插件行或详情页做屏幕截图级验收；已通过安装文件、导出解析、`set_plugin applied` 和管理器缓存失效逻辑核实资源与刷新路径。下次打开/刷新插件面板时应直接显示新图标。
- 本机已安装副本是原地更新旧发布包，不更新 `pnpm-lock.yaml` 或已发布 npm 资产；日后重新安装未发布的 `dsh-fortisloop@0.1.0` 会从注册表恢复旧图标，待包含本次改动的新版本发布或重新打包安装后才会持久生效。未执行发布或版本号变更。
- 源 PNG 大量主体像素的原始 alpha 为 253/254；成品逐像素保留相同 alpha，没有将其强改为 255，也未额外铺底色。

## 发布前补充（T-0014，2026-12-28）

用户随后在发布 `0.1.1` 前追问 GitHub README 图标，并明确要求「尽量把所有地方的图标都换掉，原来的图标文件也删掉」。因此本任务最初“README 保留蓝绿标志、`assets/fortisloop.svg` 保留”的范围已被后续修正取代：

- README 中英文顶部图标都改为新的透明 `icon.webp` raw URL 与对应插画 alt；
- 删除 `assets/fortisloop.svg`，`package.json files`、打包/文档校验和测试不再引用或要求该旧文件；当前包内只包含 `icon.webp` 作为图标；
- 本机 `desktop` 安装副本也删除 `assets/fortisloop.svg` 与空 `assets/` 目录、更新 README 顶部并移除清单中的旧资产；
- 旧图标的历史文字仅留在历史更新日志/任务记录中作为审计信息。具体修正、验证与最终发布状态以 [T-0014](../T-0014-release-0.1.1/TASK.md) 及其实施报告为准。

**发布结果（2026-12-28）**：DSH-FortisLoop `0.1.1` 的 GitHub Release 已发布，`v0.1.1` 标签指向 `c35e6c8`；README 中英文顶部与包内插件图标统一为 `icon.webp`，旧 `icon.svg`、`assets/fortisloop.svg` 已从仓库、发布包和本机 `desktop` 安装副本移除。npm 暂未发布，由用户稍后自行发布；完整证据见 [T-0014 REPORT-001](../T-0014-release-0.1.1/REPORT-001.md)。
