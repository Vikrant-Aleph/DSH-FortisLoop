# IMPLEMENTATION-002 · R1/R2 修复候选实施报告

状态：修复已实施，自检完成（最终冻结矩阵通过）；独立复核已完成。REVIEW-002 未发现 R1/R2（含等待重试澄清门槛）开放的高风险或阻断性问题，R1/R2 可从源码与回归层面关闭；其指出的唯一低级别、非阻断贡献指南/模板文档项已由 REVIEW-003 补充复核关闭，未发现新的阻断性问题，当前无开放阻断。上述是任务候选的独立复核结论，不代表最终验收、代码集成或发布通过。本报告记录当前冻结工作树中的 R1/R2 修复候选、实际实施与最终自检证据，供复核与后续验收参考；后续代码如有实质变化，须重新评估本报告与自检证据的适用性。动态状态见 [PROGRESS.md](PROGRESS.md) 与 [FIXES.md](FIXES.md)；原候选历史保留在 [IMPLEMENTATION-001.md](IMPLEMENTATION-001.md) 和 [REVIEW-001.md](REVIEW-001.md)，独立复核见 [REVIEW-002.md](REVIEW-002.md) 与 [REVIEW-003.md](REVIEW-003.md)。任务记录和候选代码均为同一工作树的未提交变更，其他工作树不会自动获得。

## 目标与原因

[REVIEW-001.md](REVIEW-001.md) 对原候选提出两项高风险问题：一是通用操作历史被裁剪后，操作前验收仍可能依据未完整展示的历史给出就绪 `PASS`；二是同轮不同范围的 `pre-action` 验收在途时，停止时的完成验收可能只得到 `busy` 而未被独立检查。两项修复都须保持原候选的可选 `pending_action`、五字段公开协议、共享预算、同范围合流和聊天模式边界，不扩大授权，也不把历史覆盖状态当成执行证明。

## 本轮实施

### R1 · 历史覆盖与操作前未验证结论

- `src/core/evidence-unified.ts` 将潜在产生实际影响的操作与严格已知的只读观察分开：保留至多 96 条重要操作观察，以及最近 24 条只读观察；两类观察共用 48,000 字符的共享预算。未知或无法明确归为只读的调用按潜在操作处理。
- 结果记录缺少可归属的调用 ID、PTC 派发缺少子调用 ID 或工具名、关键调用身份/工具/参数未被完整表示、潜在重要调用未结算，或重要操作超过 96 条上限时，设置 `operationHistoryIncomplete`。共享预算先通过压缩重要观察的输出摘要尝试容纳全部重要操作；如果压缩后仍无法保留全部重要观察，同样标记历史不完整，而不是静默遗漏。
- 仅输出内容被裁剪时，只在该条观察上标记 `truncated`，不单独设置 `operationHistoryIncomplete`。关键身份或参数信息被裁剪不等于普通输出裁剪，仍按历史不完整处理。
- `operationHistoryIncomplete` 进入证据指纹与复用阻断项，阻止可靠 `PASS` 复用。在操作前验收中，若 verifier 对不完整历史给出 `PASS` 或阶段矛盾/纠正结果，控制器将其确定为 `UNVERIFIED` 并说明无法排除对应先前操作；其它非通过结果保留。控制器按同一证据键缓存该未验证结论，相同证据的重复请求直接复用而不再次启动 verifier；证据变化后重新判断。该标记既不证明操作已经执行，也不证明其未发生，不是强制拦截器。

### R2 · 停止时完成验收等待不同范围的在途验收

- `src/core/controller.ts` 中，停止时入口的 `completion` 验收遇到同轮不同范围的 `pre-action` 在途验收，或等待新观察确认对应关系的暂定 `post-action` 在途验收时，等待该 flight 释放，再复核请求新鲜度、轮次/任务身份与共享预算，随后重新评估并独立启动完整的 `completion` 核对。它不合并不同范围的 flight，也不复用操作前的 readiness 结论。
- ds-verify 在自检中发现并修复了一个相邻边界：等待释放后的循环重试原本没有在每轮顶部重新检查澄清门槛，若被等待的验收返回 `NEEDS_CLARIFICATION` 并等待用户回答，passive completion 仍可能启动。修复将澄清门槛检查移到统一请求循环顶部，每次重试都重新检查；此时 passive completion 不启动、不发送无关反馈，只有真实用户回复解除等待后才重新评估。对应回归覆盖该顺序、取消、等待后共享预算耗尽以及无关 completion flight 保持 busy 等情形。
- `tests/integration/phase-regressions.test.ts` 本轮新增 4 项回归（该文件共 14 项），覆盖等待、澄清门槛、取消、共享预算和无关在途验收等边界。
- 等待只适用于停止时完成验收入口；普通主动调用遇到其他范围的已有验收仍按既有规则返回 `busy`，不等待也不合并。同范围合流和等待共享结果的规则保持不变。
- 等待期间请求失效、取消、任务状态变化或预算耗尽时，按既有规则结束，不启动新尝试，也不把旧的操作前结论当作完成验收。已启动的真实核对照常占用共享预算；迟到的失效结果仍被丢弃，取消/新鲜度保护不放宽。

### 文档与任务记录

- 双语使用指南及模板、双语架构说明补充并校准了修复边界：共享预算不足以保留全部重要观察也会标记历史不完整；只有停止时 `completion` 对上述不同范围在途验收等待并重新评估，普通主动调用仍返回 `busy`，等待后的每次重试重新检查待澄清状态。
- 更新任务 `FIXES.md`、`PROGRESS.md`、`TASK.md` 的当前状态并补全本报告，`TASK.md` 将当前冻结修复候选指向本报告。`src/` 与 `tests/` 由实现与验证负责人在同一工作树中修改，本报告记录这些实际变更和收到的最终证据，不把计划或未执行命令写为已完成。
- 自检期间特别核对：缓存夹具的写入结果已落定，测试意图仍是 verifier 设置变化使旧 `PASS` 不再复用；R1 的保留、守卫与缓存路径由 ds-verify 最终验证通过。

## 设计选择及与计划差异

- 对无法证明完整覆盖的通用操作历史采取保守处理，而不是继续依赖内置动作类别或关键字推断。代价是可能对实际未执行的操作返回 `UNVERIFIED`；这是为避免把不完整历史批准为就绪 `PASS` 的有意取舍。
- 不因单条冗长输出裁剪就阻塞全部操作前验收，但仍保留调用身份、工具与参数，使后续核对能够绑定操作与观察。
- 对历史不完整的 `PASS` 或阶段纠正结果改为确定性的未验证结论并缓存，避免重复消耗验收预算或重复反馈；证据变化后重新判断。
- R2 只改变停止时入口的等待行为，没有扩大主动调用的等待或合并范围；等待后的重试必须重新经过澄清门槛，`pre-action` 的 readiness 结论始终不能替代 `completion` 验收。
- 与原计划相比，本轮新增了针对 R1/R2 的回归测试路径和上述边界文档校准；自检中还发现并修复了等待重试绕过澄清门槛的相邻边界，并扩展了集成回归。公开工具参数与五字段结果协议未变化。

## 自检证据

### 本轮文档核对（已实际执行）

| 检查 | 实际结果与边界 |
| --- | --- |
| 文档契约与渲染辅助测试 | 本机直接调用已安装的 `node_modules/.bin/vitest.cmd run tests/docs --reporter=dot`：2 个文件、33 项通过。环境 PATH 中没有 `pnpm`，因此未使用 `pnpm test:docs`。只运行辅助函数与契约检查，未启动 Mermaid 实际渲染，也未联网。 |
| 模板版本同步 | `node scripts/doc-version.mjs --check` 在重新生成后通过；`docs/usage.md`、`docs/usage.en.md` 与各自模板一致。 |
| 文档差异格式检查 | `git diff --check` 对双语使用指南、架构、模板及本任务目录的已修改文件通过（退出码 0）。 |
| 文档契约测试格式 | `node_modules/.bin/biome format tests/docs/contract.test.ts` 通过；按 Biome 要求只调整了该文件中文档检查数组的换行，未格式化或修改其他 `tests/` 或 `src/` 文件。 |

### 最终自检（ds-verify，冻结工作树）

以下最终结果由 ds-verify 在冻结工作树上执行并转达；不是本报告作者重新运行的结果。环境为 bundled Node v24.22.3 / pnpm 11.28.5。

| 检查 | 结果与边界 |
| --- | --- |
| 类型检查 | `tsc -p tsconfig.json --noEmit` 退出码 0。 |
| 定向回归 | 3 个文件、80 项通过：`phase-evidence` 8 项、`action-review` 58 项、`phase-regressions` 14 项。 |
| `test:unit` | 39 个文件、1197 项通过。 |
| `test:docs` | 2 个文件、33 项通过。 |
| `test:host` | 4 个文件、50 项通过。 |
| 定向宿主回归 | `fortisloop-action-review` 8 项通过。 |
| 构建 | `build` 退出码 0。 |
| 格式与 lint | `format:check` 退出码 0（检查 98 个文件）；`lint` 退出码 0，保留已有的 208 warnings 与 5 infos，修改过的文件干净。 |
| 打包检查 | `verify-pack: OK — dsh-fortisloop-0.1.3.tgz (44 files)`；仅核对包内容，不是发布。 |
| 发布校验 | `release:verify` 为只读校验并通过：`v0.1.3`、package same、prerelease false；未执行发布。 |
| 离线评测与差异检查 | `eval:offline:check` 退出码 0；`git diff --check` 退出码 0。 |
| 已安装 DSH/Desktop 0.4.0-rc.1 探针 | 隔离本机 loopback、脚本模型：`desktop-pending-probe` 的 Standard 与 PTC 路径通过；`desktop-chat-probe` 全部通过；源码树 SHA-256 为 `a62065ad215367eb3c517aefb565b9739906226a34ffddd4592441d7776033e6`。这不代表真实模型判断质量、真实提供方、联网或外部操作。 |

证据日志位于本机工作树 `.tmp/t0022-verify/*.log`，供复审者查看。修复过程中的早期失败日志保留为过程记录；最终结果以冻结后的 `focused-final`、`phase-regressions-14-rerun`、`test-unit-rerun`、`test-docs`、`test-host`、`focused-host`、`typecheck-final2`、`build-final`、`format-check-final`、`lint-final`、`pack-check`、`release-verify`、`eval-offline-check`、`desktop-pending-probe` 与 `desktop-chat-probe` 日志为准。

## 未验证与剩余风险

- 独立复核结论：REVIEW-002 对冻结工作树的 R1/R2（含等待重试澄清门槛）源码、回归测试与作者自检日志进行复核，未再发现开放的高风险或阻断性问题，未发现修复引入的阻断性回归，R1/R2 可从源码与回归层面关闭。它同时指出一项低级别、非阻断的贡献指南及模板文档遗漏；该文档项已修正，并经 REVIEW-003 补充复核关闭，未发现新的阻断性问题。上述结论只覆盖任务候选的独立复核范围，不等于最终验收、代码集成或发布，也不授权发布。
- REVIEW-002 的实际独立检查：独立运行 `phase-regressions`、`phase-evidence`、`action-review-host`、`action-review` 四个定向文件共 113 项通过；`tsc -p tsconfig.json --noEmit` 退出 0；`git diff --check` 退出 0；复核关键文件哈希一致。其结论来自源码/回归核对和这些独立检查；对于其余作者证据，它只读取 `.tmp/t0022-verify/*.log` 与实施报告，未将其当作独立复跑；未独立复跑完整 `test:unit`、`test:docs`、`test:host`、build、pack、release:verify、eval、coverage、docs:render 或已安装宿主探针，也未逐行重审 Chat 模式等非本次修复中心的改动。
- REVIEW-003 的实际独立检查：只核对四个 CONTRIBUTING 文件/模板第 53、56、99 行与 `src/index.ts` 的实际 schema/校验，确认旧表述无残留且与实现一致；独立复跑 `node_modules/.bin/vitest.cmd run tests/docs --reporter=dot` 得 2 个文件/33 项通过，`node scripts/doc-version.mjs --check` 与 `git diff --check` 通过，并确认冻结源码、测试与评审哈希未变。REVIEW-003 不重新评估或扩展 REVIEW-002 的 R1/R2 结论，也未复跑完整宿主/构建/发布等检查或 Mermaid 实际渲染。
- 未重新运行 `docs:render`、`test:coverage` 或完整的 `pnpm verify` 包装命令，因此本报告不声明这些检查通过；未执行 Mermaid 实际渲染。
- 未执行真实模型、联网或外部操作。已安装宿主探针使用隔离本机 loopback 和脚本模型；并发的确定性测试模拟等待时序，不能证明真实宿主的调度交错或所有组合情形，也未进行实际 GUI 视觉检查。独立复核同样只核对源码、回归与定向检查，未证明真实模型判断质量、真实提供方效果、真实宿主调度或 GUI。
- R2 已实现控制器层面的等待、重新评估、取消与失效、澄清门槛复检和共享预算复检路径；真实宿主中的并发交错及所有组合情形仍是验证边界，REVIEW-002 已明确未将其作为新增开放发现。
- R1 的历史覆盖标记是保守判断，不证明任何先前操作发生或未发生；误报未验证是预期代价，不是用户授权拦截器。
- 未升版、未提交、未推送、未发布，也未修改用户档案；独立复核不构成最终验收、代码集成或发布授权。
