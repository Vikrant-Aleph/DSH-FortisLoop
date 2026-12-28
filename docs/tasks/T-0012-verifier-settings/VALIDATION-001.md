# VALIDATION-001 · FortisLoop 设置页与验收模型/推理强度隔离实测

> 独立验证结论：在 Windows x64 的真实安装 **DSH / Desktop 0.4.0-rc.1** 上，使用临时 `DSH_HOME` / `desktop` profile、离线编译的插件副本、仅回环的模型 stub 与临时 profile 的无头 Edge，最终候选的 39 项检查全部通过。真实设置页可发现、模型与推理强度可分别选择/保存/清除并持久化；两种验收入口都按设置使用请求路由，未覆盖字段跟随当前会话；普通主请求不受验收覆盖影响。旧冻结基线同一探针显示没有 FortisLoop 设置页/namespace，默认验收请求跟随会话。未操作真实用户 GUI/profile，未调用付费或远程模型，未提交或发布。
>
> 验证范围仅为设置与验收选择；工作区当时并行的 `icon.svg` → `icon.webp`、相关 `desktop-host-harness.mjs` 等调整为他人改动，未由本验证修改或验收。本次新增的仓库文件仅 [验证探针](../../../scripts/desktop-settings-probe.mjs) 与本报告；生成物均在系统临时目录。

## 1. 被测身份与隔离环境

| 项 | 实测值 |
|---|---|
| 运行时 | `@deepseek-ai/dsh` **0.4.0-rc.1**、`@deepseek-ai/dsh-desktop` **0.4.0-rc.1** |
| 宿主形态 | 安装包内 `resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js` 的 Node-mode 进程（Electron 作 Node）；不是另起的替代 GUI server |
| 浏览器 | 本地 Microsoft Edge **159.0.4402.78**，`--headless=new`，每次使用独立的临时 `--user-data-dir`；仅访问回环宿主 |
| OS / 节点 / 时区 | `Windows_NT 10.0.26300 (x64)`；探针 Node `v24.18.0`；`Asia/Singapore` |
| 最终候选 | 源树 `src/` SHA-256 `0c24278de4b4a45d69b4e1de668639d3cea6d5ddde3eac46fa731f7c208a5504`；临时编译 `dist/` 树 SHA-256 `d4209f750566b1c1f1d61fe0356ccd204af4195d57d4402da3e580f9b42ed553`；`client/client.js` SHA-256 `8a748f3aaf9966d773fe5dc6a37be3f2a1e59bc4525894e51acaecc4f6b3a839`。settings-ui 确认该 client hash 为最终定稿；实测结束后重新计算的当前文件 hash 一致 |
| 旧冻结基线 | 源树 `d0f3c7d599f74d489419c85d506b6b86cdf506734df4f2a02ebd427a0be42e36`；临时编译 `dist/` 树 `2772dc071e004b8165d11105d5a829dfe3027a6d96f66ba65ea26bcd240da8c7`；来自提交 `cbec7a69ce392fc1667bf4fc1332fbb17cc44d83` 捕获的原始工作区插件快照 |
| 临时 profile | 每个 run 唯一 `%TEMP%\dsh-fortisloop-bench-settings-*`；`DSH_HOME` 指向该临时目录，profile 是其中的 `desktop`；只链接临时编译插件。真实 `C:\Users\...\.dsh` 未读取或写入 |
| 模型端点 | 仅 `127.0.0.1:<随机端口>` 的确定性 OpenAI-compatible stub；两个 provider（`bench-primary`/`bench-alt`）、五个模型与三套推理等级能力。没有远程/付费请求，没有真实 API key |
| 隔离工具 | 复用 [desktop-host-harness.mjs](../../../scripts/desktop-host-harness.mjs) 的真实宿主进程、临时 profile、RPC 与 `preparePluginPackage`；复用 [desktop-model-stub.mjs](../../../scripts/desktop-model-stub.mjs) 的 wire 捕获与合成 PASS 回复。探针仅新增场景编排与 Edge CDP 自动化 |

wire 中推理强度是 `reasoning_effort`。stub 为 `off` 配置的 wire 拼写是 `none`，所以本报告表中的 `none` 表示显式 `off`；`medium`/`low`/`high`/`max` 是显式值或相应 provider 默认强度。表中的 `passed`/`error` 来自真实 `/api/fortisloop.status`。

## 2. 最终证据位置

以下均为系统临时目录，已在仓库外保留，不是发布材料：

- 最终候选摘要：`%TEMP%\fortisloop-settings-probe-final.json`
- 最终候选 run：`%TEMP%\dsh-fortisloop-bench-settings-candidate-final-DNapDl`（含临时 `home\profiles\desktop\cordis.patch.yml`、`wire-requests\`、`host-stderr.txt`、Edge profile）
- 最终截图：`%TEMP%\fortisloop-settings-screenshots-final\`，7 张：`01-ui-default-follow.png`、`02-ui-saved-overrides.png`、`01-ui-persisted-after-restart.png`、`02-ui-model-cleared.png`、`03-ui-all-cleared.png`、`01-ui-cleared-persisted.png`、`01-ui-english-default.png`
- 冻结基线摘要：`%TEMP%\fortisloop-settings-probe-baseline-frozen.json`
- 冻结基线 run：`%TEMP%\dsh-fortisloop-bench-settings-baseline-frozen-wkRyy3`
- 冻结基线截图：`%TEMP%\fortisloop-settings-screenshots-baseline-frozen\01-baseline-settings.png`

## 3. 探针与检查可信度

`node scripts/desktop-settings-probe.mjs` 复用已有真实宿主/回环 stub；默认从当前工作区冻结到临时目录后离线编译，不写仓库 `dist`。Edge 路径优先取 `EDGE_PATH`，否则从 `ProgramFiles(x86)`/`ProgramFiles` 和常见 Unix 路径推导；无用户名、用户 profile、凭据或固定本机路径硬编码。脚本通过 `node --check` 与 `biome check scripts/desktop-settings-probe.mjs`。

探针早期版本在 T16 有一次误报：stub 用 `tag.includes('_CACHE_')` 判断屏障，而 tag 名结尾是 `...CACHE`，导致最终主回复没有等待 gate，第二次验收在改设置前就已经发生；这是探针时序 bug，不是产品缺陷。修正为按 `gates.has(tag)` 等待后，T16 明确断言了“释放前 stub 确实阻塞、主请求为 2、验收请求仅为 1”，再提交设置并释放；最终通过。该断言数据保存在最终摘要 `cacheIdentityBarrier`（`stubWaitingBeforeResolve=true`、`mainRequestsBeforeResolve=2`、`verifierRequestsBeforeResolve=1`）。

## 4. 冻结基线对照

同一探针、同一回环模型/stub 与 UI：

- `settings/describe` 没有 `fortisloop` namespace（`settings.initial=null`）；
- 真实设置对话框导航只有 `通用设置 / 模型 / Agent 预设 / 远程连接`，没有 FortisLoop 入口；
- 默认一次被动验收：主请求 `main-model/medium`，验收请求 `main-model/medium`，状态 `reviewing → passed`；
- 3/3 项检查通过，探针状态为 `baseline-missing-feature`（基线按预期尚无该功能）。

## 5. 最终候选：设置 namespace 与持久化

真实 `settings/describe` 初始已有 `ns=fortisloop`、`applies=live`、`writable=true`、`autoGenerate=true`；初始 `value={}`、`user={}`、`base={}`，schema 含 `acceptanceModel` 与 `acceptanceReasoningEffort`，证明两字段 `.volatile()` 且默认均未设置。`models/catalog` 返回两个测试 provider、各自模型及每模型的 `reasoning.efforts`/`defaultEffort`，与 stub 配置一致。

所有写入均由真实 `settings/mutate`（与配置页使用的官方 config form 同一 Host 路径）产生；例如 `set acceptanceModel`、`set/unset acceptanceReasoningEffort`、`unset` 两字段分别返回新 revision 与新的 `user`。最终写入设置两个字段后，临时 profile `cordis.patch.yml` 的 SHA-256 为 `e5929fc062f96945aa0b30406b4ddadc44a8d07039140aeb5c7f5b779ddffad9`，包含 `acceptanceModel`、`acceptanceReasoningEffort`、`review-beta` 与 `high`；Host 重启（同一临时 profile、无网络安装）后 `user` 两字段仍为 `{provider: bench-alt, model: review-beta}` / `high`，随后下一会话验收请求确实使用 `review-beta/high`。清空两字段并再次重启后 `user={}`，设置页恢复跟随。

## 6. 真实请求矩阵（主/验收）

每行是一次独立真实轮次；`main` 是主 Agent 请求，`verifier` 是 FortisLoop 验收子 Agent 请求。所有普通主请求最终均保持会话选择（除明确执行同会话切换的行），不受验收覆盖影响。

| 场景 | 设置（相对本次会话） | 主请求 wire | 验收请求 wire | FortisLoop/结论 |
|---|---|---|---|---|
| T01 默认 | 都未设（跟随） | `main-model/medium` | `main-model/medium` | passed |
| T02 仅模型 | `acceptanceModel=bench-alt/review-beta`，effort 未设 | `main-model/medium` | `review-beta/medium` | passed |
| T03 仅强度 | model 未设，`acceptanceReasoningEffort=high` | `main-model/medium` | `main-model/high` | passed |
| T04 两者 | `review-beta` + `max` | `main-model/medium` | `review-beta/max` | passed |
| T05 同会话切换，有覆盖 | S01 切到 `review-beta/high`；设置仍为 `review-beta/max` | `review-beta/high` | `review-beta/max` | passed |
| T06 清除两字段 | 都未设；S01 仍为 `review-beta/high` | `review-beta/high` | `review-beta/high` | passed |
| T07 同会话切换，跟随 | 都未设；S01 切回 `main-model/low` | `main-model/low` | `main-model/low` | passed |
| T08 模型覆盖，父 `off`，目标不支持 | `acceptanceModel=bench-primary/review-alpha`；S01=`main-model/off` | `main-model/none` | `review-alpha/medium`（仅 effort 回落目标默认，模型不被替换） | passed |
| T09 模型覆盖，父 `off`，目标支持 | `acceptanceModel=bench-alt/review-beta`；S01=`main-model/off` | `main-model/none` | `review-beta/none` | passed |
| T10 模型覆盖，父 `high`，目标仅 low/medium | `acceptanceModel=bench-alt/review-limited`；S01=`main-model/high` | `main-model/high` | `review-limited/low`（仅 effort 回落） | passed |
| T11 模型覆盖，父 `high`，目标支持 | `acceptanceModel=bench-alt/review-beta`；S01=`main-model/high` | `main-model/high` | `review-beta/high` | passed |
| T12 仅强度 `off` | model 未设，effort=`off`；S01=`main-model/high` | `main-model/high` | `main-model/none` | passed |
| T13 显式不支持 effort | `review-limited`（仅 low/medium）+ `max`；S01=high | 仅 1 次 `main-model/high` | **0 次** | `error`；无回落、无替代请求 |
| T14 已失效模型/提供方 | `missing-provider/missing-model`，effort 未设 | 仅 1 次 `main-model/high` | **0 次** | `error`；无回落、无替代请求 |
| T15 新普通会话 | 两字段=`review-beta/max`；新 S02 默认 | `main-model/medium`（新会话自身选择） | `review-beta/max` | passed |
| T16 主动入口 + 运行中改设置 + 停止时入口 | 主动前两字段未设；主动 PASS 后设 `acceptanceReasoningEffort=high` | 2 次均 `main-model/medium` | 2 次：active=`main-model/medium`，stop-time=`main-model/high` | passed；status `reviewing(action)→passed(action)→reviewing→passed`；旧 PASS 未跨 verifier 身份复用 |
| T17 主动入口 + 两字段覆盖 | `review-beta/max`；主会话=`main-model/medium` | 2 次均 `main-model/medium` | 2 次均 `review-beta/max` | passed |
| T18 Host 重启后 | 重启前设置 `review-beta/high`，持久化后新 S03 | `main-model/medium` | `review-beta/high` | passed |
| T19 真实设置页保存后 | 页面选 `Bench Review Beta` + `High` 并保存；新会话 | `main-model/medium` | `review-beta/high` | passed |
| T20 页面仅清除模型后 | `user` 仅剩 `acceptanceReasoningEffort=high`；新会话 | `main-model/medium` | `main-model/high` | passed |
| T21 页面清除两字段后 | `user={}`；新会话 | `main-model/medium` | `main-model/medium` | passed |

要点：T13/T14 的 `status=error` 说明 Host 在启动子 Agent 前拒绝；没有 verifier 网络请求，主对话仍是自己的模型/强度、没有被切走。T16 的改设置发生在最终主回复仍被 stub 阻塞时，屏障确认后设置写入、等待 1s 再放行；随后停止时验收实际发出新强度请求并仍 PASS，状态与预算记录保留。

## 7. 无头 Edge 真实页面结果

无头 Edge 访问的是同一隔离 Host 的真实 Web 客户端，cookie 由探针通过 CDP 注入该临时宿主的私有会话；未触碰真实 Electron 窗口。真实页面操作结果：

- **可发现**：设置对话框导航为 `通用设置 / 模型 / Agent 预设 / FortisLoop / 远程连接`；点击 FortisLoop 后根节点 `data-fortisloop-settings="ready"`，两个原生 `<select>`（`data-fortisloop-settings-model` / `data-fortisloop-settings-reasoning`）出现并加载模型与强度选项。
- **默认**：两个 select 均选中 `跟随当前会话`，包括部署没有提供默认值时的状态；保存按钮禁用，字段清除按钮不显示（截图中的“全部清除”呈不可用样式）。
- **真实 UI 保存**：在页面选择 `Bench Review Beta` 与 `High`，点击保存；Host `settings/describe` 的 `user` 写入 `acceptanceModel={provider:"bench-alt",model:"review-beta"}` 与 `acceptanceReasoningEffort="high"`，页面状态节点出现 `saved`，可见文案 `已保存。`；下一轮 T19 使用该路由。
- **重启展示**：关闭并重启 Host（同一临时 profile），新 Edge 页面仍显示 `Bench Review Beta` / `High`；T18 已独立验证请求。
- **仅清除模型**：点击 `data-fortisloop-settings-clear-model` 后再保存；`user` 只剩 effort `high`，页面模型回到 `跟随当前会话`、强度仍为 `High`，显示 `已保存。`；T20 请求为 `main-model/high`。
- **清除剩余字段**：在模型已清除后点击 `data-fortisloop-settings-clear-reasoning` 再保存；`user={}`，页面两项均回到 `跟随当前会话`；T21 请求为 `main-model/medium`。未单独点击“全部清除”按钮，该快捷按钮本身未作 E2E 验证。
- **清除也能持久化**：再次重启 Host 后 `settings/describe` 的 `user={}`，新 Edge 页面两项仍是 `跟随当前会话`。
- **英文界面**：以 `--lang=en-US` 重开页面，导航/字段为 `Acceptance model`、`Reasoning effort`、`Follow current session`，两项默认均跟随。

页面视觉检查（7 张最终截图）：在 1440×1000 下 FortisLoop 作为一张与原生设置一致样式的卡片显示，字段、辅助说明、已覆盖标记、清除和保存按钮无重叠或截断；中英文内容都正常。此处只做了截图级 UI/UX 目视检查，不是完整无障碍或跨主题审计。

## 8. 未验证、边界与剩余风险

- **不是真实 Electron 窗口验证**：验证对象是打包的 `dsh-desktop-host` Node-mode 进程 + 无头 Edge 的 Web 客户端，不是用户正在使用的桌面壳或真实用户 profile。没有操作真实 GUI、没有修改真实配置。桌面壳本身的标题栏/窗口生命周期未测。
- **未由真实 Host 触发的前端异常态**：`unavailable`、`readonly`、`catalog-loading`、`catalog-error`、`catalog-empty`、`catalog-partial`、`invalid`、`save-failed`、`conflict` 没有在本次真实隔离环境中逐一制造；它们由实现方单元测试覆盖，不能把本报告读成这些状态的独立端到端验收。设置保存/清除/重启与以下真实失败路径已测：过期模型（T14）和显式不支持强度（T13）导致 Host `verifier error`。
- **部署 base 继承值**：最终 UI 对 `snapshot.base` 有值、`user` 未覆盖的情形有处理，但本次临时 profile 的 `base={}`，没有构造非空 base 做独立 E2E；只验证了普通用户层未设置时跟随会话。
- **未单独比对运行中插件的 fiber uid/内部热重载次数**：证据证明同一 Host 进程与同一 Session 在多次 `settings/mutate` 后继续可用、下一次验收采用新值，且有 Host 重启后的持久化；不额外声称已证明内部没有发生任何 Cordis 重组。
- 未做暗色主题、完整无障碍树、键盘全流程、触屏/移动宽度、其他 DSH 版本、其他 OS 或真实付费模型的质量/成本/时延验证。没有联网安装或发布。
- 工作区并行的图标/打包/文档改动（`icon.svg` → `icon.webp`、部分 `desktop-*`/校验脚本等）不属于本次设置验收；本次只验证设置范围内的功能，未回退或覆盖这些改动。

## 9. 复现入口

在当前仓库的 DSH 会话（具有 `DSH_NODE_EXECUTABLE`/`DSH_INSTALL_DIR`）中：

```powershell
# 最终候选（从当前工作区冻结到临时目录并离线编译；输出在系统临时目录）
node scripts/desktop-settings-probe.mjs --label candidate-final `
  --out "$env:TEMP\fortisloop-settings-probe-final.json" `
  --screenshots "$env:TEMP\fortisloop-settings-screenshots-final"

# 旧冻结基线（提交 cbec7a69 的临时副本；用 git archive 导出到临时目录后）
node scripts/desktop-settings-probe.mjs --source "$env:TEMP\fortisloop-settings-baseline" `
  --label baseline-frozen `
  --out "$env:TEMP\fortisloop-settings-probe-baseline-frozen.json" `
  --screenshots "$env:TEMP\fortisloop-settings-screenshots-baseline-frozen"

# 只做宿主/RPC/真实请求矩阵、不需要浏览器时
node scripts/desktop-settings-probe.mjs --no-ui --label candidate-no-ui
```

可用 `EDGE_PATH` 指向本地 Edge；`--source` 可指向任意已捕获快照。探针不会删除其临时 run 目录，以便核对 `wire-requests`、临时 profile patch 与 `host-stderr.txt`；这些文件可能含临时绝对路径/合成模型内容，但没有真实凭据或真实用户 profile 数据，不能作为对外发布材料。

## 10. 交付结论

在本次独立、隔离、真实宿主 + 真实页面 + 回环模型的范围内，最终候选的必需行为全部通过（39/39）：设置页可发现；模型与推理强度独立；未设字段跟随当前会话；模型覆盖时父会话有效 effort 在目标支持时保留、不支持时只省略 effort；显式无效设置无子请求、无自动替代；主动与停止时两种入口都使用实际覆盖；同会话切换正确；页面保存/按字段清除/清除全部和两次 Host 重启持久化均真实生效；主请求与普通新会话保持自身选择。旧冻结基线没有此设置页，默认验收继承会话。未发现需要回退或修改产品代码的问题；仅本验证范围的未验证项/限制见第 8 节。
