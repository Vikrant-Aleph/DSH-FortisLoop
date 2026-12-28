# T-0014 发布报告 · DSH-FortisLoop 0.1.1

> 结论：**GitHub Release `v0.1.1` 已实际发布并完成远端验证**；npm 未发布，用户将自行发布。本报告记录已发生的外部结果，不等同于先前候选的 `PASS` 或把未执行事项写成完成。

## 实际发布

- 修正后的发布提交：`c35e6c8f08d75af19d133c7024e9710073676b16`（`Release DSH-FortisLoop 0.1.1: unify WebP icon and GitHub-only docs`）。
- 发布前第二轮 FortisLoop `verify_task` 返回明确 `PASS`，范围限定为提交推送、创建 `v0.1.1` 标签和 GitHub Release，不含 npm。随后才提交/推送、本地验证标签与 HEAD 一致、推送标签。
- 远端核对：`refs/heads/main` 与 `refs/tags/v0.1.1` 都指向 `c35e6c8...`；原有 `v0.1.0`/beta 标签与资产未修改。
- GitHub Release：`https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.1`，标题 `DSH-FortisLoop v0.1.1`，`draft=false`、`prerelease=false`、`published_at=2026-12-28T12:58:15Z`。Release workflow 运行 `52299592449` 成功（run #8）；`main` CI run #21 成功（同一提交 `c35e6c8`）。

## 发布内容

- 版本 `0.1.0` → `0.1.1`；`[0.1.1] - 2026-12-28` 包含 FortisLoop 验收模型/推理强度设置页与行为变更，以及插件图标与 README 顶部图标换成透明 WebP、移除旧图标文件。
- 当前全部改动按用户要求纳入：T-0012 设置实现/文档/测试/隔离实测、T-0013 图标及本机安装副本同步、发布元数据/契约/任务记录。历史 `v0.1.0` 与 beta 说明/fixture 保持不变。
- 当前文档准确区分渠道：`v0.1.1` 是 GitHub Release；npm 为独立更新的可选渠道并指向包页，不声称 `0.1.1` 已在 npm。
- 图标是 `icon.webp`（1254×1254、透明、252,454 bytes、alpha 与源 PNG 最大误差 0）；README 中英文顶部、`./icon` 导出、包内图标和本机 `desktop` 安装副本均指向它。旧 `icon.svg`、`assets/fortisloop.svg` 已从当前源树、包清单与本机安装副本删除。

## 远端产物验证

| 项目 | 实际结果 |
| --- | --- |
| Release 正文 | 与 `tests/release/fixtures/v0.1.1-release-notes.md` 一致（英文与简体中文、无 Unreleased） |
| 资产集合 | 恰好 `dsh-fortisloop-0.1.1.tgz` 与 `dsh-fortisloop-0.1.1.tgz.sha256` |
| 下载的 tgz | 588,299 bytes，SHA-256 `d1af24d6fbc6bbd1d5df92816447a76c1c3ae98a9b31910d4251f3b7b475417d`（API digest 与计算一致） |
| 下载的 `.sha256` | 内容与下载 tgz 的计算哈希及文件名一致；独立 `verify-pack --tarball` 通过，42 文件，无旧 SVG 图标 |
| 远端 README 图标 | raw `main/icon.webp` 返回 `image/webp`、252,454 bytes，哈希 `a99076cca9bc6a9495c3a643c5ec36c9751fc33db015cbc3ed90fa4ad7cd3c2d` 与仓库一致；中英文 raw README 均引用新 URL、无旧链接 |
| 旧资源 | `v0.1.1` 标签的 `assets/fortisloop.svg` raw URL 返回 404；校验后的发布包清单无 `assets/` 或旧图标 |
| npm | 未发布；`npm view dsh-fortisloop version dist-tags` 为 `latest=0.1.0`、`beta=0.1.0-beta.6`；留给用户自行发布 |

发布前本地完整 `pnpm verify` 退出 0：29 个测试文件 / 1083 项、文档 2 文件 / 29 项、宿主 4 文件 / 29 项、覆盖率 97.34%/92.56%/98.52%/98.99%、8 图渲染、42 文件包校验、release 元数据与离线评测均通过。本地 Windows 暂存包为 589,388 bytes / SHA-256 `a6916065...`，仅用于发布前验证；远端 CI 从同一提交重新打包得到上表资产，两者 gzip 元数据不同导致哈希不同，不混用校验值。

## 未执行与剩余边界

- **npm 0.1.1 未发布**；用户明确将自行发布。README 的 npm 说明是版本中立的渠道信息；用户发布后无需为此改动本标签文档。发布前由用户自行核对 npm 包内容、2FA 与发布凭据；本代理未保存或输出任何密码/验证码/令牌。
- 未改任何已发布旧标签、旧资产、历史日志正文或历史 fixture；未创建新的代码版本。
- 实际 DSH 插件面板截图级目视图标显示仍受先前 Computer Use 授权超时限制；已用安装副本资源、导出解析、管理器组合逻辑与 GitHub raw 图标的真实 HTTP `image/webp` 检查代替证据，不宣称做过屏幕截图验收。
- GitHub 仓库头像/社交预览、npm 包 README 等外部平台渲染由平台及用户后续 npm 发布决定；本次已确认代码仓库 README 的远端源文件与 raw 图标可用。
