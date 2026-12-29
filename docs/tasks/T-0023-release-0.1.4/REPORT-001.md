# T-0023 · 发布报告 001 · DSH-FortisLoop 0.1.4 正式发布

> 结论：**DSH-FortisLoop 0.1.4 已通过 `.github/workflows/release.yml` 实际发布为正式 GitHub Release**；发布提交 `a3195be666edc22b2cd12ec3ae2872e15473e42e`、附注标签 `v0.1.4`、Release id `502964307` 与两个官方资产，已用本地 Git、`git ls-remote`、只读 GitHub API 和实际下载重新核验。npm 未发布；活动 profile、已发布旧标签/旧资产与历史发布说明未改。本报告是发布后记录，不重写 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md) 与 [REVIEW-001.md](REVIEW-001.md) 的候选阶段历史。

## 授权、执行与记录范围

- 用户已明确授权发布 `0.1.4`；旧验收插件门槛已解除，且用户说明不要管它。
- 正式发布由 `release-execute` 子代理执行：提交并推送 `main`、创建附注标签 `v0.1.4`、推送标签触发既有 Release 工作流，并完成发布与资产核验。其真实工具输出是本报告的事实来源之一；本次发布后记录任务又以只读 Git/API/下载/registry 查询独立核对了关键事实。
- 本报告、`TASK.md`、`PROGRESS.md`、`docs/tasks/INDEX.md` 的 T-0023 标题与 T-0022 `PROGRESS.md` 的一行交接，构成发布后记录；由本次记录任务在文档校验后提交并推送 `origin/main`。该记录不重发 Release、不创建或移动标签、不发布 npm、不改 profile、不修改 Release 正文/资产。
- 本地与远端核验均为只读操作：`git rev-parse`/`git show`/`git cat-file`/`git ls-remote`、GitHub REST API `GET`、下载公开资产与只读 npm registry 查询。未输出或保存任何令牌。

## 发布提交、标签与远端

- 发布提交：`a3195be666edc22b2cd12ec3ae2872e15473e42e`，主题 `Release DSH-FortisLoop 0.1.4`，提交时间 `2026-12-30 04:09:56 +0800`；`git show --stat` 显示 70 files changed、5188 insertions(+)、433 deletions(-)。70 个文件与 [REVIEW-001.md](REVIEW-001.md) 记录为待提交的 70 个条目（69 个候选条目 + `REVIEW-001.md`）一致。发布提交中 `package.json.version` 为 `0.1.4`，`CHANGELOG.md` 含 `## [0.1.4] - 2026-12-30`，`tests/release/fixtures/v0.1.4-release-notes.md` 存在。
- 附注标签：`v0.1.4` 的标签对象为 `0e3db806a11fd4a9a910861de7c5c4da1767d560`（`git cat-file -t v0.1.4` 为 `tag`），消息 `DSH-FortisLoop v0.1.4`，解引用指向发布提交 `a3195be666edc22b2cd12ec3ae2872e15473e42e`。
- 远端（发布后、记录提交前）：`git ls-remote origin` 返回 `refs/heads/main` = `a3195be666edc22b2cd12ec3ae2872e15473e42e`、`refs/tags/v0.1.4` = `0e3db806a11fd4a9a910861de7c5c4da1767d560`、`refs/tags/v0.1.4^{}` = `a3195be666edc22b2cd12ec3ae2872e15473e42e`，即 `origin/main` 与 `origin` 的 `v0.1.4` 标签均已推送。
- `v0.1.3` 标签未变：标签对象 `463fe42ed918eb23de6e2b2a3ccf6fdd9833a85e`，peeled `fe9f9c3163021d5a67f95b62c6727fc60fe530f1`，本地与远端一致；`v0.1.3` 标签内 `package.json` 版本为 `0.1.3`。远端 11 个 `v*` 标签对象与本地同名标签对象逐一相同。

## Release 工作流

| 项目 | 已核实结果 |
| --- | --- |
| 工作流/运行 | `.github/workflows/release.yml`，[run 52603980717](https://github.com/Vikrant-Aleph/DSH-FortisLoop/actions/runs/52603980717)，run_number 11 |
| 触发 | event `push`，head_branch `v0.1.4`，head_sha `a3195be666edc22b2cd12ec3ae2872e15473e42e` |
| 时间/结果 | created `2026-12-29T20:10:25Z`，updated `2026-12-29T20:11:38Z`，status `completed`，conclusion `success` |
| Job | 唯一 job `Publish GitHub Release`，completed/success（`2026-12-29T20:10:31Z`–`2026-12-29T20:11:37Z`） |
| Steps | 主 steps 1–20 全部 `success`（Set up job 至 Publish GitHub Release），post steps 38–41 亦全部 `success` |

其中 steps 6–14 在标签提交上重跑了格式检查、lint、类型检查、构建、覆盖率/发布/文档测试、文档校验、宿主测试、打包校验与 Mermaid 渲染，step 15–19 核对 CLI、生成发布包与校验和、获取远端标签并核对，step 20 执行 `Publish GitHub Release`。这些步骤均为真实 GitHub Actions runner 结果，不是本地预演。

## GitHub Release 与发布正文

| 项目 | 已核实结果 |
| --- | --- |
| Release | [v0.1.4](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.4)，id `502964307` |
| 标签/标题 | tag `v0.1.4`，name `DSH-FortisLoop v0.1.4` |
| 状态 | `draft=false`，`prerelease=false`（正式版） |
| 时间 | created `2026-12-29T20:10:04Z`，published `2026-12-29T20:11:35Z`（UTC+8 为 `2026-12-30 04:11:35`） |
| 正文 | 与 `tests/release/fixtures/v0.1.4-release-notes.md` 逐字节一致，UTF-8 SHA-256 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`，1479 字符 |

正文核验方式：从只读 API 响应写出 Release body，对 UTF-8 无 BOM 内容计算 SHA-256，得 `97dc23b5c69aefaf44913b47aa060f90a261523823e78b241cf7db397b34deb2`，与发布提交中的 fixture（`git show a3195be:tests/release/fixtures/v0.1.4-release-notes.md`）及本地 fixture 一致；body 字符数为 1479。

## 官方资产核验

GitHub API 返回的资产恰好 2 个，无其他资产；本地从各资产的下载 URL 实际下载后重算摘要并核对内容：

| 资产 | API size | GitHub digest | 本地下载核验 |
| --- | --- | --- | --- |
| `dsh-fortisloop-0.1.4.tgz` | 633,089 bytes | `sha256:ba2fb6236d21641ee7ccc4af5d4463e74dac56cf0fb69ed6bae0398167085f5b` | 633,089 bytes；实算 SHA-256 `ba2fb6236d21641ee7ccc4af5d4463e74dac56cf0fb69ed6bae0398167085f5b`，与 digest 一致 |
| `dsh-fortisloop-0.1.4.tgz.sha256` | 91 bytes | `sha256:fe5a8fd1920e4d436e0607bae04ff7d0450d08624b83c6e9abf602f84e51c6f5` | 91 bytes；实算 SHA-256 `fe5a8fd1920e4d436e0607bae04ff7d0450d08624b83c6e9abf602f84e51c6f5`，与 digest 一致 |

- 校验文件内容（UTF-8，LF 结尾）：`ba2fb6236d21641ee7ccc4af5d4463e74dac56cf0fb69ed6bae0398167085f5b  dsh-fortisloop-0.1.4.tgz\n`；其中的哈希值与文件名均与下载的 tarball 实算 SHA-256 一致（`checksum_matches_tarball=true`）。
- Tarball 解包核验（下载副本位于被 Git 忽略的 `.tmp/verify-release-0.1.4/`）：tar 列表 44 个条目全部为普通文件、无目录项，解包 44 个文件共 1,529,684 bytes；顶层仅 `package/`，`package/package.json` 的 `name=dsh-fortisloop`、`version=0.1.4`；列表与解包文件中未见 `tests/`、`src/`、`.tmp/`、`.env`、`*.log`、`*.pem`、`*.key` 或凭据/secret 命名文件。

## 已发布内容摘要

- 版本 `0.1.3` → `0.1.4`：`package.json.version` 为唯一版本来源，发布提交中为 `0.1.4`；Release 为正式版（非 prerelease）。
- 交付内容：T-0022 的验收阶段识别（completion/pre-action/post-action 显式阶段与阶段纠正、可选 `pending_action`、Chat 模式隔离、相关回归）及其双语文档；T-0023 的版本同步、双语 `CHANGELOG` 的 `## [0.1.4] - 2026-12-30`、模板与生成文档、文档 claim、`v0.1.4` 发布说明 fixture 与测试契约、任务记录及独立复核。候选阶段的完整改动、命令与数字见 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md)；本报告不重复维护其细节。
- 已发布历史（`v0.1.3` 及更早的标签/说明/fixture）未在本轮改写；`v0.1.3` 标签对象仍为 `463fe42ed918eb23de6e2b2a3ccf6fdd9833a85e`，peeled 仍为 `fe9f9c3163021d5a67f95b62c6727fc60fe530f1`。

## 发布前证据（保留、不改写）

- [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md)：候选实施报告原文未改。记录完整 `pnpm verify` 退出 0（37 个测试文件 / 1164 项、docs 2/33、host 4/50、8 张 Mermaid、44 文件打包），离线 preview 与候选冻结哈希；当时明确未 commit/tag/push/Release。
- [REVIEW-001.md](REVIEW-001.md)：独立复核报告原文未改，结论为未发现阻断发布的问题；独立重跑定向 8 文件 / 219 项、类型检查、只读 `release:verify`、`doc-version --check`、`git diff --check` 与候选指纹。
- 上述是候选阶段证据，不因正式发布而改写；发布时 Release 工作流又在 `a3195be` 上实际重跑整套检查并全部成功（见上表）。

## 发布后记录校验（本次实际执行）

环境：Windows x64；项目 bundled Node.js `v24.22.3`（直接调用仓库内已安装的脚本与 vitest 入口），未联网发布、未安装依赖、未修改源码、版本或已发布文档。

| 检查 | 实际结果 |
| --- | --- |
| `node scripts/doc-version.mjs --check` | `docs: current version references match package.json (0.1.4)`，退出 0 |
| `node scripts/validate-docs.mjs` | `docs: OK — 16 bilingual documents, relative links and anchors, metadata, and brand assets validated`，退出 0 |
| `node node_modules/vitest/vitest.mjs run tests/release tests/docs --reporter=dot` | 8 个文件、219 项全部通过，退出 0 |
| `git diff --check` | 退出 0，无空白错误输出 |

- 发布后记录提交（`docs: record v0.1.4 release`）仅包含新增/修改的任务记录：本报告、`TASK.md`、`PROGRESS.md`、`docs/tasks/INDEX.md` 的 T-0023 标题与 T-0022 `PROGRESS.md` 的一行交接；`IMPLEMENTATION-001.md`、`REVIEW-001.md` 及源码/版本/已发布文档/CHANGELOG/夹具均未改动。
- 该提交只推进 `origin/main`；`v0.1.4` 标签在本地与远端继续指向 `a3195be666edc22b2cd12ec3ae2872e15473e42e`。其提交 SHA、推送结果及触发的 `ci.yml`（非 `release.yml`）run 结果在交付给负责人的最终回报中给出，不在同一提交内自引用。

## 未执行事项、边界与剩余风险

- **npm 0.1.4 未发布**：只读 npm registry 查询显示 `dist-tags` 为 `latest=0.1.3`、`beta=0.1.0-beta.6`，`versions` 中无 `0.1.4`。Release 工作流只创建 GitHub Release，不含 npm publish；npm 渠道由用户/负责人另行决定。
- **未改动**：据 `release-execute` 的实际工具输出与本次只读核验，活动 profile、已安装插件副本、旧标签/旧资产与已发布历史说明未改；本次发布后记录未触碰 Release 正文/资产，未调用 release 流程重发，未创建新标签。
- 本任务未重跑完整本地 `pnpm verify`，未重复离线 preview 或 `docs:render`；发布前完整验证见 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md)，发布时 Release 工作流在 `a3195be` 上重跑 steps 6–14 并成功。本次仅执行上表的文档校验、定向发布/文档测试与 `git diff --check`。
- 记录提交触发的 `main` CI（`.github/workflows/ci.yml`）结果在推送后观察并回报负责人；若失败，不发布新标签、不重发 Release，由负责人决定后续处理。
- 证据文件位于被 Git 忽略的 `.tmp/verify-release-0.1.4/`（下载的 tarball、校验文件、Release 正文副本、tar 列表与解包目录），仅作本机核验辅助，不入库；GitHub API 结果与命令输出不构成签名或第三方审计结论。
