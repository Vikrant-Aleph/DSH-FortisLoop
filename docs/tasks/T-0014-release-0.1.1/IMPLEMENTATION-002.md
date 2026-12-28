# T-0014 实施报告 002 · 0.1.1 发布候选修正（GitHub-only 与全量图标替换）

> 状态：**修正候选实现与本地完整验证完成；尚未提交修正提交、推送、打标签或创建 GitHub Release**。本报告补充并部分替代 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md) 中关于 npm 发布口径、README 图标与旧 `assets/fortisloop.svg` 保留的内容。历史候选提交 `fcbc5bd` 已推送到 `origin/main`，但没有标签或 Release；以最终修正后的候选为准。

## 变更原因与授权

1. 首次候选验证后尝试 npm 发布，npm registry 返回 `EOTP`，需要账号持有人浏览器 2FA；随后用户明确选择「暂不发布 npm，仅完成 GitHub Release」，并补充「npm 稍后我自己发布」。因此本任务只发布 GitHub `v0.1.1`；不得重试 npm publish、修改凭据或在文档中声称 `0.1.1` 已在 npm。
2. 用户追问 GitHub README 图标并明确要求「尽量把所有地方的图标都换掉，原来的图标文件也删掉」。因此将此前保留的 README 旧标志与 `assets/fortisloop.svg` 纳入修正范围，删除所有实际旧图标文件（根 `icon.svg` 已在首轮候选删除），只保留新的透明 `icon.webp`。
3. 修正与发布均在原用户需求及后续澄清授权内；首轮 FortisLoop `PASS` 仅覆盖当时的候选，对修正后内容不自动沿用，须重新验收。

## 实际修正

### 图标与品牌资源

- `README.md`、`README.en.md` 顶部 `<img>` 的 `src` 从旧 SVG raw URL 改为 `https://raw.githubusercontent.com/Vikrant-Aleph/DSH-FortisLoop/main/icon.webp`，alt 改为蓝发小侦探与金色放大镜（中英文）。
- 删除仓库中的 `assets/fortisloop.svg`（与 `icon.svg` 内容相同的旧 560×560 蓝绿标志）；`assets/` 不再保留旧图标。`package.json` 的 `files` 移除 `assets/fortisloop.svg`，仅保留 `icon.webp` 作为 `./icon`。
- 本机 `desktop` profile 已安装副本：删除 `icon.svg`（首轮已完成）与 `assets/fortisloop.svg`，删除成为空的 `assets/` 目录，更新其 README 顶部为新 absolute raw `icon.webp` URL，并从其 `package.json` `files` 移除旧资产。该副本仍只做图标/元数据最小同步，未安装未发布源码。
- `scripts/verify-pack.mjs` 移除打包必选的旧 SVG 资源及对 `assets/fortisloop.svg` 的品牌校验；WebP 必需文件、256 KiB 上限、RIFF/alpha 校验保持不变。通用 `validateSvg` helper 仍保留给其独立单元测试，不参与当前包资源校验。
- `scripts/validate-docs.mjs` 的 README logo URL 改为 `icon.webp`，要求的包内文件、README 事实 token、验证清单移除旧 SVG；WebP/alpha/1254×1254/哈希校验保留。`tests/docs/contract.test.ts` 更新 logo/相对链接负例/资源断言，并断言 `icon.svg`、`assets/fortisloop.svg` 均不在包清单且文件不存在；`tests/release/verify-pack.test.ts` 去除旧 SVG 示例文件和品牌资源恶意用例，WebP 校验测试保持通过。

### 发布渠道与版本文档

- README 与 `docs/usage` 中英文版本改为：`0.1.1` 是 GitHub Release；npm 包页是单独更新的可选渠道，可用版本以包页为准，不声称当前版本已在 npm。推荐安装改为 GitHub 压缩包优先，npm 步骤去掉了 `dsh-fortisloop@0.1.1` 固定版本，保留 npm 渠道可用的历史 `0.1.0`/后续版本安装说明。
- README H3 从“npm/Add plugin 优先”改为 GitHub 下载优先；保留 Add plugin UI、npm registry/mirror、命令行与源码构建说明。中英文 fenced command blocks 保持完全一致。
- `CONTRIBUTING` 镜像和 README 文档说明更新：只有透明 WebP 图标，旧 SVG 资源不再随包分发。
- `CHANGELOG.md`/`CHANGELOG.en.md` 的 `## [0.1.1] - 2026-12-28`：图标条目改写为插件图标与 README 顶部图标均替换，并移除旧 `icon.svg`/`assets/fortisloop.svg`。`[0.1.0]` 与历史 beta 正文字节不变（只保留它们自身的历史描述）。
- `tests/release/changelog.test.ts` 的当前 release facts 与提取断言匹配新图标文案；重新生成 `tests/release/fixtures/v0.1.1-release-notes.md`。当前说明 SHA-256 为 `35d18bce4b0a921f912a47b6f6518eb64c52e45a4abf634957481aea5018d057`；`v0.1.0` fixture 和 beta fixture 哈希保持原值。
- T-0013 的原记录保留为历史；其“README 保留旧 SVG”的初轮范围被本修正取代，见 [TASK.md](../T-0013-webp-plugin-icon/TASK.md) 末尾补充。

## 最终验证证据

环境：Windows x64，Node.js `v24.22.3`，pnpm `11.28.5`，开发/宿主测试依赖 DSH `0.3.0-rc.5`，2026-12-28。

- `pnpm verify` 退出 0：
  - `pnpm format:check`：85 文件无待修复项。
  - `pnpm lint`：退出 0（工作区既有 warnings/infos，非本次引入）；本次编辑文件定向 Biome format/lint 无诊断。
  - `pnpm typecheck`、`pnpm build`：通过。
  - `pnpm test:coverage`：29 个文件 / 1083 项通过（较首轮少 1 项，来源于删除的品牌资源无效 SVG 打包用例）；覆盖率：语句 97.34%、分支 92.56%、函数 98.52%、行 98.99%。
  - `pnpm test:docs`：2 个文件 / 29 项通过。
  - `pnpm test:host`：4 个文件 / 29 项通过。
  - `pnpm docs:render`：8 张 PNG 渲染并验证。
  - `pnpm pack:check`：`verify-pack: OK — dsh-fortisloop-0.1.1.tgz (42 files)`；清单无 `assets/fortisloop.svg`、无 `icon.svg`，只含 `icon.webp`。
  - `pnpm release:verify`：`verify: OK`（`v0.1.1` / `0.1.1` / `prerelease: false` / 双语说明一致）。
  - `pnpm eval:offline:check`：通过。
- 本地最终发布暂存物（git 忽略、未发布）：`.tmp/release-0.1.1-final/` 中 `dsh-fortisloop-0.1.1.tgz` 588,389 bytes，SHA-256 `a6916065a74b4735714100faec07765ea2e27b9dc8be9e2284b7b894407be5da`；独立 `verify-pack --tarball` 通过（42 文件）；checksum 文件与 tarball 一致；`release-notes.md` 与签入 `v0.1.1` 快照一致。
- 发布前最终预检应确认：工作区已暂存/提交、`git diff --check` 无问题、`origin/main` 包含修正提交、无 `v0.1.1` 标签、npm registry 仍未被本代理修改（`latest=0.1.0`）、`desktop` 安装副本仅 `icon.webp` 且引用正确。

## 未决与后续

- **尚未执行**：修正提交、推送、`v0.1.1` 标签、GitHub Release。须在修正候选内容上重新请求 FortisLoop 独立验收；只有明确 `PASS` 才执行。上一轮 `PASS` 不可自动沿用。
- **npm 明确排除**：用户自行发布；不能重试 npm publish 或声称已发布。GitHub Release 验证完成前不得把任务标为完成。
- **剩余图标边界**：仓库历史文档/任务记录和旧版 CHANGELOG 中保留对旧图标/`icon.svg` 的历史文字描述，这是历史追溯，不是当前使用的图像资源或包文件；`scripts/desktop-*` 保留复制旧名能力兼容历史基准快照，当前树与安装副本均不存在旧图标文件。真实插件面板截图级目视仍未验证（前序 Computer Use 授权超时）。
