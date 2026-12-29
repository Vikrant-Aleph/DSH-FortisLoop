# REVIEW-002 · R1/R2 修复候选独立复核

## 结论和复审范围

结论：对冻结工作树的独立复核未发现 R1、R2（含等待重试的澄清门槛）仍开放的高风险或阻断性问题，也未发现修复引入的阻断性回归；R1、R2 可从源码与回归层面关闭。另有一项低严重级别、非阻断的贡献指南文档不一致，见下文。本报告是独立工程复核，不是最终验收、集成、发布授权或对全部候选改动的逐行重审。

复审依据与范围：

- 已阅读 `AGENTS.md`、`SPEC-001.md`、`PLAN-001.md`、`IMPLEMENTATION-001.md`、`IMPLEMENTATION-002.md`、`REVIEW-001.md`、`FIXES.md`、`TASK.md`、`PROGRESS.md`，以及实际 `git status` / `git diff`。复审期间 ds-docs 将 `IMPLEMENTATION-002.md` 从草稿补全为当前适用实施报告，并把 `TASK.md`/`PROGRESS.md`/`FIXES.md` 同步为“自检完成、独立复审进行中”；补全后复核关键源码与测试哈希未变，本报告结论适用于补全后的同一冻结源码/测试候选。
- 重点核对 `src/core/evidence-unified.ts`、`src/core/controller.ts`、`src/core/prompt.ts`、`src/core/types.ts`、`src/core/post-action.ts`、`src/core/verdict.ts`、`src/index.ts` 与本次修复相关的路径，以及 `tests/unit/phase-evidence.test.ts`、`tests/integration/phase-regressions.test.ts`、`tests/unit/action-review-host.test.ts` 等测试和作者验证日志。
- README、使用指南、详情、架构及未发布日志中与 R1/R2 相关的边界已核对；Chat 模式、既有阶段纠正与文档生成等非本次修复中心的改动未逐行重审。
- 冻结时间以负责人通知为准（2026-12-30 03:03 左右，本机时区）。记录的关键文件 SHA-256 前缀：`src/core/controller.ts` `F583E0A1A14F2567`、`src/core/evidence-unified.ts` `EAEA9EF8D447B98D`、`tests/integration/phase-regressions.test.ts` `3832581961C5BF4B`；独立测试后复算不变。

## 发现

### R1（原高）· 未再开放

有界历史与保留规则已落地：`src/core/evidence-unified.ts:2113-2154` 将已知只读工具与潜在重要操作分开，未知工具归入潜在操作；`:2675-2727` 对缺少可归属调用 ID、PTC 子调用信息缺失或潜在重要调用未结算设置 `operationHistoryIncomplete`；`:3069-3151` 保留至多 96 条重要操作观察与最近 24 条只读观察，共用 48,000 字符预算，超过上限、关键身份/参数无法完整表示，或压缩后仍无法容纳全部重要观察时均设置该标记。该标记进入证据修订值、指纹键与复用阻断项（`:3181-3200`、`:3391`、`:3412`、`:3429`、`:3482-3485`）。

控制器对操作前复核的未验证转换与缓存也已核对：`src/core/controller.ts:841-881` 将 incomplete history 下的 `PASS` 或阶段矛盾结果替换为确定性 `UNVERIFIED`，并按证据键存入 `incompleteHistoryResults`；`:563-578` 在相同证据下直接复用该结论，不再启动 verifier；`:933-960` 还拒绝 `pendingActionTruncated`、`priorOperationsOverflow` 或未覆盖全部所提供观察的 readiness `PASS`。相同证据重复请求不增加 verifier 调用，已由 `tests/integration/phase-regressions.test.ts:474-548` 覆盖；25 条通用操作保持完整并允许有依据的 readiness `PASS`，见同文件 `:551-613`；96 条上限、只读裁剪、冗长输出压缩、身份/参数不完整与未结算调用见 `tests/unit/phase-evidence.test.ts:94-177`。

可验证触发：构造 97 条带结果的通用 `fixture_send`/`ordinary_tool` 操作，再以改写的相同目标提交 `pending_action`，快照带 `operationHistoryIncomplete`、指纹阻断 `incomplete-pass-scope`；脚本 verifier 即使返回 `PASS`，控制器也返回 `UNVERIFIED`，第二次相同请求的 `verifyCalls` 保持 1（上述回归实际通过）。因此原发现所述的“被裁剪后通用操作不可见，从而误批重复”在代码路径上已关闭，而非仅依赖作者报告。

保留边界：历史不完整时即使实际未执行也可能返回 `UNVERIFIED`，这是 `IMPLEMENTATION-002.md` 明示的保守取舍；该标记仍不证明操作发生或未发生，也不构成强制拦截器。本次复核未把这种预期误报当作缺陷。

### R2（原高）· 未再开放（含最新澄清门槛修复）

停止时入口的同轮异范围等待已实现：`src/core/controller.ts:613-628` 仅对 `completion` 被动入口，遇到同轮 `|pending-pre` 或 `|provisional-post:` 的在途 flight 时等待 `released`，随后重新调用 `fresh`、核对任务身份并 `continue`；循环顶部会重新计算任务状态、预算、证据与 scope，而不是复用 pre-action 的 readiness 结果。`:501-508` 已把澄清门槛移入循环顶部，每次等待后的重试都会检查 `ledger.pending && !ledger.userResponded && ledger.awaitingUser`。被等待的 active pre-action 返回 `NEEDS_CLARIFICATION` 时，`filterClarifications` 在 `processVerdict` 中、flight 完成前设置 pending/awaiting（`:1164-1194`、`:1280-1312`），等待方释放后重新进入循环即被门槛挡住；只有真实用户回复才会清除等待（`:1592-1615`）。

普通主动调用遇到其他范围的在途验收仍返回 `busy`，没有被扩大为等待或合并；不同范围的 completion flight 也仍按已声明边界返回 `busy`（`tests/integration/phase-regressions.test.ts:1089-1168` 锁定该行为）。回归还覆盖：延迟 pre-action 与 passive 的两种先后（`:615-705`）、等待后新鲜度失效（`:707-796`）、等待期间被取消（`:897-980`）、等待消耗最后一次共享预算（`:982-1087`），以及等待的 pre-action 返回澄清请求后不启动 completion、真实用户回复后才重新评估（`:798-895`）。

可验证触发：让 active `verify_task` 的 verifier 在 `pre-action` 中挂起；此时调用被动 `handleTurnStopping`，其不启动第二个 verifier。释放 active 且其返回 `NEEDS_CLARIFICATION` 时，passive 返回 `not-started('gate')`，`passiveCalls` 为 0，状态保持 action/needs-clarification；调用 `handleUserInput` 后再次 stop，才执行一次新的 `completion`。该回归已由 `tests/integration/phase-regressions.test.ts:798-895` 覆盖并实际通过。未发现该修复使旧的失效、取消、预算或普通主动 busy 规则放宽。

### 低（非阻断）· 贡献指南仍把 `verify_task` 描述为空参数并声称拒绝任何参数

`CONTRIBUTING.md:53,56,99`、`CONTRIBUTING.en.md:53,56,99` 及模板 `docs/templates/CONTRIBUTING.md.tmpl`、`docs/templates/CONTRIBUTING.en.md.tmpl` 的对应行仍写“静态空参数 schema `{ type: 'object', properties: {}, additionalProperties: false }`”“`validateVerifyTaskArgs` 拒绝任何参数”/“single empty-parameter tool”。实际实现 `src/index.ts:1630-1640` 的 schema 允许唯一可选字符串 `pending_action`，`src/index.ts:1653-1669` 接受该参数并拒绝其他字段或无效字符串。

可验证触发：贡献者按 `CONTRIBUTING*.md:99` 修改或测试工具 schema 时会针对一个不存在的“空参数/拒绝所有参数”契约；文档契约测试目前未拦截这些句子。运行时行为不受影响，用户面向的 README、使用指南、详情与架构已按 `pending_action` 更新正确。严重级别低、非阻断；建议在后续文档维护中同步两语言贡献指南和模板，不要求在本轮冻结候选上为它改代码。

## 实际检查证据

以下独立执行的检查来自本次复审（与作者报告分开）：

| 检查 | 实际结果 |
| --- | --- |
| `node_modules/.bin/vitest.cmd run tests/integration/phase-regressions.test.ts tests/unit/phase-evidence.test.ts tests/unit/action-review-host.test.ts tests/unit/action-review.test.ts --reporter=dot` | 4 个文件、113 项全部通过（2026-12-30 03:03:55 本机时区，约 11 秒）；包含 14 项 `phase-regressions`、8 项 `phase-evidence` 及 action-review 控制器/伪宿主回归。 |
| `node_modules/.bin/tsc.cmd -p tsconfig.json --noEmit` | 退出码 0。 |
| `git diff --check` | 退出码 0。 |
| 关键文件哈希在独立检查前后复算 | 与冻结记录一致；本次未修改 `src/`、`tests/` 或 profile。 |

仅核对、未由本次复审独立复跑的负责人证据（读取 `.tmp/t0022-verify/` 日志和最终 `IMPLEMENTATION-002.md`）：`test-unit-rerun.log` 39 个文件/1197 项通过；`test-docs.log` 2 个文件/33 项通过；`test-host.log` 4 个文件/50 项通过；`focused-final.log` 80 项通过；`pack-check.log` 44 个文件通过；`release-verify.log` 为只读校验通过；`format-check-final.log` 检查 98 个文件且无修改；`lint-final.log` 记录 208 个警告、5 个 info；`desktop-pending-probe.log` 记录 standard 与 PTC 脚本模型达到真实 verifier 并返回五字段 PASS、随后完成复核；`eval-offline-check.log` 为离线评估日志。最终实施报告另记录 `build` 退出码 0、定向宿主回归 8 项通过、已安装 DSH/Desktop 0.4.0-rc.1 隔离 loopback 脚本模型探针通过及源码树 SHA-256 `a62065ad215367eb3c517aefb565b9739906226a34ffddd4592441d7776033e6`。这些是作者/负责人证据，本次未复跑；未重跑 coverage 或 docs:render。

## 边界与限制

- 测试与探针使用脚本/伪 verifier、伪宿主和本地夹具；`phase-regressions.test.ts` 中的实际 Git 操作仅针对临时本地 bare 仓库，不是实际远端服务、真实外部发送/发布/部署，也不是真实模型判断质量。已安装宿主探针是脚本模型与本机 loopback，不代表生产提供方或 GUI 视觉检查。
- R2 等待与澄清门槛修复在控制器与伪宿主契约层验证。真实宿主在 active `verify_task` 运行期间触发 stop 的调度顺序本次未独立复现；已核对 Host 的 `isCurrent`/新鲜度路径会拒绝新工作证据、取消与卸载，但“真实宿主必然产生该交错”不属于本报告的已证事实。这是验证边界，不是新增开放发现。
- 未独立复跑完整 `test:unit`、`test:docs`、`test:host`、build、pack、release:verify、eval、coverage、docs:render 或已安装宿主探针；作者日志和负责人汇总的结果未当作本次独立验证结论。
- 候选与任务记录均为同一工作树未提交内容；本次只新增本 `REVIEW-002.md`，未提交、推送、发布或修改旧 `REVIEW-001.md`、`IMPLEMENTATION-001.md`。本复核不构成 FortisLoop 发布授权或最终验收。
