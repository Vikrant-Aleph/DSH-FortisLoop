# T-0011 实施报告 · 0.1.0

> 状态：**最终实施交付稿（2026-12-28，独立审查通过，待提交与正式发布）**。用户已以“完成以后发布正式版0.1.0”明确授权正式发布 `0.1.0`。最终源码已通过完整 `pnpm verify` 与独立审查；截至本记录尚未执行本地提交、打标签、推送或 GitHub Release，实际发布状态以 GitHub 实际 Release 为准。测量与原始口径见 [BENCHMARK-001.md](BENCHMARK-001.md)，审查结论见 [REVIEW-001.md](REVIEW-001.md)，执行状态见 [PROGRESS.md](PROGRESS.md)。

## 交付概要

本次交付把停止时验收与主动验收统一到同一 FortisLoop 服务，以唯一无参 `verify_task` 替换未发布的三参数 `fortisloop_action_review`，并精简 verifier 的上下文、工具边界、证据与结果。已发布 `v0.1.0-beta.6` 及更早的标签、资产与历史日志不改写。

| 范围 | 变更 |
| --- | --- |
| Host 与工具 | `src/index.ts`：唯一静态无参工具、主 root Agent 守卫、Native/PTC 调用、门控、任务工作区观测、状态路由与日志、隔离生命周期。旧有参工具不再注册，旧名仅用于防御性过滤。 |
| 统一验收 | `src/core/controller.ts` + 新增 `coordinator.ts`：共享预算、状态/历史、日志/metrics、合流、可靠 `PASS` 复用、阶段、复验、取消与失效。`src/core/verdict.ts` 未改，延续五字段校验与本地测试门槛。 |
| 证据与提示 | 新增 `src/core/evidence-unified.ts`；更新 `src/core/{evidence,feedback,prompt,types,activity}.ts`：任务范围、阶段、指纹、精简序列化与短结果。 |
| 隔离 | 新增 `src/core/isolation.ts`：仅作用 verifier 子作用的说明、消息过滤、已知工具清单、执行 guard；不是沙箱。 |
| 客户端 | `client/client.js`：Native 与 PTC 调用位置显示同一 `FortisLoop` 状态与已知活动；停止时槽位不占、不被主动项污染。 |
| 发布与文档 | 双语 README/CONTRIBUTING/usage/architecture/DETAIL、日志/校验器与契约同步；版本 `0.1.0`；更新 CHANGELOG、`v0.1.0` release-notes fixture 与 `tests/release`。 |

## 原机制与问题

- `v0.1.0-beta.6` 只有停止时自动验收；操作前送审依靠提示词让主 Agent 自调普通子 Agent，没有插件的主动工具、共享服务或主动状态。
- 起点未提交基线（非 `HEAD`/已发布 beta.6）已有有参 `fortisloop_action_review`，基准显示其 PTC 嵌套调用在真实 `0.4.0-rc.1` 失败。主动/被动实现分散，难以统一预算、合流、缓存、阶段与复验。
- 基线 verifier 继承标准 coding-agent 上下文、项目指令、skills、时间与运行上下文，固定提示放在 user 消息；证据与工具声明冗余。源码字面比较：固定 verifier 说明 **11,785 → 5,332 字符**，根 Agent 约束 **2,389 → 1,178 字符**；只是字符数，不是 token、价格或准确率。工作区全仓指纹方案已放弃。

## 实际实现与设计选择

### `verify_task` 与权限

- 静态空对象 schema，接受 `{}` 或省略参数，任何字段报错。只有主 root Agent 可见可调用，支持 Native 与主 Agent PTC 程序内调用；普通子 Agent、侧聊与 verifier 通过 registry restrict、guard、execute 拒绝。范围与阶段由当前任务和执行证据决定，不接受候选、范围、模型或提示词参数。
- 结果直接为五字段 `verdict/summary/evidence/issues/clarifications`，无外层 outcome 或执行元数据；Standard 与 PTC 返回同一 JSON 结构。仅成功且 `PASS` 覆盖核查范围，仍受用户原授权限制，不是任务完成。
- 未启动的调用返回 `isError`、不发状态、不耗预算；预算耗尽的新请求即使有缓存也不返回 `PASS`。启动后的错误、取消、失效发布 `error` 终态并返回工具错误，绝不报告 `PASS`。主动调用从不自动 steer，不消耗 7 条自动反馈；7 条仅在停止时入口实际投递时计数。
- `enabled: false` 不注册工具/提示、不查询门控、不启动 verifier、无主动状态；`tools` 服务缺失时只给安全暂停提示。主动行按 `trigger: action` 与 Native/PTC 调用标识显示；`tool/result` 或 PTC dispatch 结算，早期空历史继续轮询。

### 统一服务、预算与复用

- `handleTurnStopping` 与 `handleVerifyTask` 走同一 `requestReview`；入口只决定结果交付与诊断 `trigger`。共享每轮最多 8 次真实验收、7 条自动修复反馈、同一 verifier、证据/阶段规则、本地门槛、状态/历史、日志与 metrics；仅停止时可自动反馈。
- 同任务同范围在途请求合流；主动加入停止时验收时抑制重复 steer，停止时等待主动在途验收。**预算耗尽后不会新起验收，但已启动的第 8 次在途验收仍允许同范围请求合流**；已启动后的取消/失效不退次数，合流/复用不增加 `attempt`。不同范围受会话单飞限制。
- 可靠 `PASS` 仅在同一需求、范围、工作区指纹、相关执行证据、外部操作状态和缓存条件不变且通过当前性复核时复用。无可靠工作区指纹时禁止跨执行边界复用，仅允许同窗口合流。状态与缓存只在内存中按会话/任务/项目根目录隔离；重启、卸载或新任务不继承。
- 阶段 `completion/pre-action/post-action` 由真实需求与成功执行记录推断；操作前不把未执行动作算缺失，操作后做完整需求内的增量复验并优先上轮未解决项。`previousFindings` 不是需求；错误、取消、失效、隐藏从不转成 `PASS`。状态历史每会话最多 32 轮。

### 隔离、证据与结果

- 专属说明、`agent/pre-step` 与 `system-prompt/assemble` 过滤安装在 verifier 子 Agent 自身作用域，**首次请求即生效**，避免启动时的 `time-context` 绕过；已在 `0.3.0-rc.5` 与 `0.4.0-rc.1` 验证。主 Agent 与普通子 Agent 保持正常上下文、工具和权限。无法拥有所需 section、限制、guard 或过滤，或遇到不受支持的 `complete: true` section 时失败关闭为 `request-failed`，不发布 `PASS`。
- 隔离只过滤已知无关项目指令、skills 目录、开发预设、时间/进度与重复提示，未知及安全承载内容保留。verifier 保留宿主原权限、只读检查/查询工具及其他允许工具；仅隐藏已知写入/配置、发送、管理/规划控制、创建子 Agent、定时修改和媒体生成工具。宿主必需上下文（如 `subagent:identity`、`timeline:state`）原样保留；`timeline_tree/tasks` 会追加计划状态，仍按写入类隐藏。
- **已知限制**：`cua_run_code` 注册在 Agent 自有作用域，公开 `tools.restrict` 不能从请求中移除其声明；插件在 verifier 作用域增加 `tools.guard` 拒绝其执行。不能宣称媒体工具已从请求完全消失。隔离不是只读、文件、项目或权限沙箱；保留的 shell、按需 skill、未知工具与 PTC `run_code` 仍可能改变环境，实际能力取决于宿主权限。
- 证据只取当前任务、阶段所需的真实需求/澄清、不可逆操作状态、执行与测试证据、工作区变化、文件与交付内容，按固定顺序序列化，不带会话/轮次/尝试/时间戳/预算/指纹或缓存元数据。固定 verifier 说明在 system 注入，首条 user 消息只含纯数据材料。
- 工作区指纹 `readTaskWorkspaceState` 仅读当前任务显式文件工具路径（含 PTC 子调用；最多 64 路径、总 8 MiB、3 秒），不读全仓或 `.git`。shell、glob/grep、搜索、MCP、未知工具、目录、越界/符号链接、权限/大小/时间超限或读取中变化均使指纹不可靠且不追加 I/O；只有纯文本且无执行工具的回答任务允许可靠空集。短结果不附缓存/执行元数据；`PASS` 仍是最短合法五字段，本地门槛未变，模型误判与提示词软约束不由结构校验消除。

### 包、兼容与文档

- `package.json` 为 `0.1.0`，保留 `engines.dsh = ^0.3.0-alpha.1 || >=0.4.0-alpha.1`、Node `^24.22.3 || >=26.13.1` 及既有 `files/exports/dsh/依赖`。0.2.x 不支持；未来版本区间是准入，不是逐版 API 保证。
- `CHANGELOG` `[0.1.0] - 2026-12-28` 为 2 条新增、3 条变更的简洁终稿；`Unreleased` 空，beta.1–beta.6 历史逐字保留。发布只走 `v*` 标签的 GitHub Release、稳定版不带 `--prerelease`、不发 npm；资产为 `dsh-fortisloop-0.1.0.tgz` 与 `.sha256`。未发布有参工具无迁移兼容注册，`0.1.0` 只提供 `verify_task`。

## 验证证据

| 验证 | 结果与边界 |
| --- | --- |
| 最终完整 `pnpm verify` | 维护者以最终源码执行，**exit 0**；日志 `%TEMP%\fortisloop-verify-25cd8b01-63e3-4f49-87ba-e575d0223b68.txt`。Node.js `24.22.3` / pnpm `11.28.5`；业务/集成/发布 **1,040**、docs **25**、Host **23**，共 **1,088 项全过**；V8 语句 **97.37%**、分支 **92.49%**、行 **99.03%**、函数 **98.5%**，门槛未改；lint exit 0、**144 warnings / 5 infos**且无 error；8 图渲染通过，pack **42 文件**，`release:verify` 稳定版 `prerelease: false`，11 个离线样本 0/0 通过。 |
| 最终独立审查 | **原四项与 R1/R2 全部通过**；独立临时副本复验 **6/6**，相关官方 unit **505/505**、host **9/9**，`typecheck`/`build` 通过。结论见 [REVIEW-001.md](REVIEW-001.md)。 |
| 最终源码隔离 tgz 安装 | 全新临时副本从最终源码离线构建的 `dsh-fortisloop-0.1.0.tgz`：**306,677 bytes / 42 文件 / SHA-256 `d409126da364d374d267a5c54b1be6539baf1cfc0caae9850f6850ce4f1ae1e2`**；`verify-pack` 退出 0。官方 CLI 在隔离 `DSH_HOME` 安装成功、复用缓存且 `downloaded 0`，解包目录非 junction，42 个文件与 tar 逐个哈希一致。真实 Desktop `0.4.0-rc.1` Node 模式加载；Standard/PTC 本地 stub 各 2 主 / 2 verifier / 0 辅助请求后结算，实际 `verify_task` 主动与随后停止时验收均 `reviewing→passed`。stub 是回环固定响应，不是真实模型或供应商数据。 |
| 最终基准 | [BENCHMARK-001.md](BENCHMARK-001.md) 终稿：真实打包 Desktop `0.4.0-rc.1` Host + 本地回环模型 stub；基线 3 次重复 17 场景/51 请求，候选 3 次 57 请求（33 主 + 24 verifier，0 辅助），所有场景组预期结算。Standard 被动总请求 114,018→76,605 字节（−32.81%），verifier 61,406→25,974（−57.70%）；PTC 被动总请求 161,556→115,071（−28.77%），verifier 85,000→40,433（−52.43%）。请求字节缩减不等同真实 token、费用、缓存命中或模型准确率。 |

最终发布说明由冻结的简洁终稿生成，`v0.1.0-release-notes.md` SHA-256 为 `d28a03035d40c7e5734bfdab4d6401c1adac5ba0760ccba7de29bba3965fed81`，历史 beta fixture 哈希未改。最终源码隔离安装验证在 `%TEMP%\dsh-fortisloop-final-tgz-install-20261228T0421` 完成；其中临时 tar 与最终 GitHub 资产同名，最终资产及其校验值以 GitHub Release 为准。尚未执行提交、标签、推送或发布。

最终完整验证、候选终稿基准、独立审查与最终源码安装复核均已完成。用户已授权正式发布 `0.1.0`；待维护者随后执行本地提交、`v0.1.0` 标签、推送与 GitHub Release。截至本稿没有发布动作，是否已发布以 GitHub Release 为准。

## 独立审查反馈与处置

独立审查最终**通过**：首轮四项（隔离口径与已知工具清单、等待绕过、引号路径测试识别、长需求输出约束漏标）及后续 R1/R2 均已确认通过。二次审查提出的 Python 测试命令漏判、Node 脚本参数误判、`gh api` 隐式 POST、若干标准发布动作漏判已由 evidence/检测规则收尾并随最终复核通过，无待修复项。独立复验结果为临时副本 6/6、相关官方 unit 505/505、host 9/9、`typecheck`/`build` 通过；完整验证见 [REVIEW-001.md](REVIEW-001.md) 与本报告。

## 剩余限制与风险

- 工具隔离是已知清单而非只读沙箱；保留的 shell/skill/未知第三方/PTC 工具及 CUA 执行面需依赖宿主权限与提示约束；新增工具或宿主更名需重新核对。上下文过滤也只针对已知来源，DSH 变更相关语义时须复测。
- 任务范围指纹是保守的缓存条件而非仓库完整性证明；交互、未知工具或截断可能导致不可可靠、不能跨边界复用 `PASS`，但不误用缓存。缓存只在内存，卸载/重启失效，不承诺供应商缓存、延迟或成本。
- 插件提示与 `PASS` 范围是软约束，模型可能不调用、误判或绕过；插件不拦截实际工具调用或不可逆操作。模型路由、真实权限与用户授权仍决定实际能力，结果质量不由协议校验保证。
- 验证以 `0.3.0-rc.5` 历史完整 Host 套件、`0.4.0-rc.1` 真实 Desktop Node 宿主与本地 stub 为主；未覆盖完整 Windows GUI 交互、跨平台、未来 DSH 逐版 API、真实提供方费用/缓存或完整 `0.4.0-rc.1` 自动化套件。
- 用户已以“完成以后发布正式版0.1.0”明确授权正式发布；最终验证与独立审查均已完成，尚未提交、打 `v0.1.0` 标签、推送或发布 GitHub Release。是否实际发布以 GitHub Release 为准；npm 不发布，旧 beta 标签/资产不改。
