# T-0011 执行记录

## 当前状态

**最终实施交付已通过完整验证与独立审查；尚未提交、打标签、推送或发布。** `package.json` 为 `0.1.0`，双语 CHANGELOG 终稿、`v0.1.0` fixture、最终源码隔离 `.tgz` 安装验证、基准终稿和 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md) 均已落盘。独立审查确认首轮四项及后续 R1/R2 全部通过（[REVIEW-001.md](REVIEW-001.md)），无待修复审查项。

用户已以“完成以后发布正式版0.1.0”明确授权正式发布 `0.1.0`。截至本记录尚未执行本地提交、`v0.1.0` 标签、推送或 GitHub Release，后续由维护者按指令执行；实际发布状态以 GitHub Release 为准，不发布 npm。

## 基线、兼容与发布契约

- 基线为 `v0.1.0-beta.6` 之后的未提交工作，不是 `HEAD`（`d306b384826c8fb355a6c569f27b454b08e97dd1`）；私有基线副本在 `%LOCALAPPDATA%\Temp\dsh-fortisloop-baseline-20261228-025009`，只作比较，不入库/发布包。
- DSH 开发依赖固定 `0.3.0-rc.5`；兼容声明 `^0.3.0-alpha.1 || >=0.4.0-alpha.1`，Node.js `^24.22.3 || >=26.13.1`；`0.2.x` 不支持，未来版本区间是准入而非逐版 API 保证。
- 正式发布只由 `v*` 标签触发 GitHub Release：顶层 `contents: read`、仅 publish job 写权限，内置 token，串行不取消在途运行；不发布 npm，不覆盖冲突/残缺 Release，已发布 beta 标签、资产、日志与 fixture 哈希不改写。
- 双语 CHANGELOG `[0.1.0] - 2026-12-28` 为已固定的简洁终稿（2 条新增、3 条变更，`Unreleased` 为空），不列 API/工具清单或内部审查措辞；最终 fixture `v0.1.0-release-notes.md` SHA-256 为 `d28a03035d40c7e5734bfdab4d6401c1adac5ba0760ccba7de29bba3965fed81`。发布计划：`v0.1.0`、`prerelease=false`、资产 `dsh-fortisloop-0.1.0.tgz` 与 `.sha256`。
- 历史 prerelease 审计：beta.1–beta.6 标签 workflow 都未硬编码 `--prerelease`，发布库按 `semver.prerelease(version) !== null` 条件追加；稳定版创建参数不带标记、rc 夹具仍带。远端只读预检当时无 `v0.1.0` 标签/Release；本机无 `gh`，`push --dry-run` 因远端已同步不能证明写权限，真正推送时仍须以认证结果为准。本轮未执行 Git/远端写入。
- 发布前隐私审查：`T-0008/TASK.md`、`T-0009/PROGRESS.md`、`T-0010/IMPLEMENTATION-010.md` 中本机路径已先备份至 `%TEMP%\dsh-fortisloop-private-backup-20261228T0310`（5 文件 SHA-256 与原文件一致）后脱敏为 `<repo-root>`、`%TEMP%`、`%USERPROFILE%` 等，技术事实未改；既有未提交源码/文档/测试未检出真实本机路径或认证签名。任务记录与备份不入发布包。

## 最终验证证据

- **最终完整 `pnpm verify`（维护者执行，exit 0）：** 日志 `%TEMP%\fortisloop-verify-25cd8b01-63e3-4f49-87ba-e575d0223b68.txt`。Node.js `24.22.3`、pnpm `11.28.5`；业务/集成/发布 **1,040** 项、docs **25** 项、Host **23** 项，共 **1,088 项全过**；V8 语句 **97.37%**、分支 **92.49%**、行 **99.03%**、函数 **98.5%**，门槛未改；lint exit 0，**144 warnings / 5 infos**、无 error；8 图渲染通过，pack **42 文件**，`release:verify` 稳定版 `prerelease: false`，11 个离线样本 0/0 通过。
- **独立审查通过：** 首轮四项与后续 R1/R2 全部通过；独立临时副本 **6/6**、相关官方 unit **505/505**、Host **9/9**、`typecheck`/`build` 通过，详见 [REVIEW-001.md](REVIEW-001.md)。无阻塞/待修复审查项。
- **最终源码隔离 `.tgz` 安装复核（2026-12-28）：** 全新 `%TEMP%\dsh-fortisloop-final-tgz-install-20261228T0421` 副本从最终源码离线安装锁文件依赖、构建并打包；源码捕获期间一致、副本无工作区依赖/构建/忽略产物。`dsh-fortisloop-0.1.0.tgz` 为 **306,677 bytes / 42 文件 / SHA-256 `d409126da364d374d267a5c54b1be6539baf1cfc0caae9850f6850ce4f1ae1e2`**；`verify-pack` 退出 0，含 `dist/core/coordinator.js`、`dist/core/evidence-unified.js`、`dist/core/isolation.js`，无源码/测试/任务材料。临时 `desktop` profile 由打包运行时公开 `app-boot` 与官方 bundle 模板按 Desktop 初始化逻辑建立；官方 CLI `dsh plugin --profile desktop add --offline --ignore-scripts --save-exact <tgz>` 退出 0，复用缓存、`downloaded 0`，列表显示 `dsh-fortisloop@0.1.0`。安装条目为普通目录而非 junction/符号链接，42 个安装文件与 tar 条目逐个 SHA-256 一致。
- **已安装副本真实宿主运行：** 真实打包 `dsh-desktop-host` Node 模式（Desktop/DSH `0.4.0-rc.1`）加载成功；Standard 与 PTC 各 2 主请求 / 2 verifier / 0 辅助请求后结算，首轮工具声明含 `verify_task`、不含旧 `fortisloop_action_review`，实际主动调用与随后停止时验收均为 `reviewing→passed`（主动 `trigger: action`），PTC 直接入口仅 `run_code`、SDK 声明含 `verify_task`。探针使用本机回环模型 stub，固定返回五字段 `PASS`，不代表真实模型质量、token、缓存或费用。未打开完整 GUI 插件页、未测试 GUI 交互或联网 registry；安装过程未向工作区 `dist` 写入或回拷临时产物、未改用户真实 profile/Desktop 安装。
- **最终基准与隔离：** [BENCHMARK-001.md](BENCHMARK-001.md) 终稿使用真实打包 Desktop `0.4.0-rc.1` Host + 本地回环模型 stub；基线 3 次重复 17 场景/51 请求，候选 3 次 57 请求（33 主 + 24 verifier，0 辅助），各场景组按预期落定。Standard 被动总请求 114,018→76,605 字节（−32.81%），verifier 61,406→25,974（−57.70%）；PTC 被动 161,556→115,071（−28.77%），verifier 85,000→40,433（−52.43%）。这是本地模型输入字节，不是真实 token、费用、供应商缓存命中或真实模型质量；固定 verifier 说明 11,785→5,332 字符、根约束 2,389→1,178 字符。真实宿主探针确认 verifier 不再收到项目指导/skills/time-context/父 user 消息；CUA 调用被 guard 拒绝 `isError` 后可继续完成 PASS；`cua_run_code` 声明仍可能可见，该限制已披露。`eval/offline` 三份快照从终稿源树重生成。

## 审查反馈与处置

- **首轮四项与 R1/R2 全部通过（已关闭）：** 隔离口径/已知工具边界（保留原宿主权限与只读检查/查询工具、必需上下文；仅隐藏已知写入/发送/管理规划/创建子 Agent/定时修改/媒体类工具，`timeline_tree/tasks` 因追加计划状态仍隐藏，CUA 仅执行 guard 拒绝而非隐藏声明）、等待绕过、引号路径测试识别、长需求输出约束漏标均已修复并独立复验通过。
- **二次审查的证据检测问题已收尾并复核通过：** Python 测试命令漏判、Node 脚本参数误判、`gh api` 隐式 POST、若干标准发布动作漏判由 evidence/检测规则修复，已随 R1/R2 与最终全量 verify 确认，无待修复项；隔离 CUA 声明可见性作为残余限制保留。

## 待执行的发布步骤

- 等待维护者明确指令后，在已通过验证与审查的最终源码上执行本地提交、`v0.1.0` 标签、推送和 GitHub Release；构建最终发布资产并核对 GitHub 实际 Release、资产与 SHA-256，只有实际发布后才记为已发布。不发布 npm，不改 beta.1–beta.6 标签/资产/历史。
- 若最终发布资产与隔离验证临时 tar 的内容或哈希不同，重新核对实际 tar 并记录；实际状态始终以 GitHub Release 为准。
