# 离线评测：验收协议如何处理同一组任务

简体中文 | [English](README.en.md)

[逐项结果](RESULTS.md) · [原始数据](results.json) · [验收协议](../../docs/architecture.md#protocol) · [返回项目](../../README.md)

给定相同的对话和工具记录，旧策略模拟和评测时的核心实现分别会放行、要求补证，还是请用户做决定？评测使用 11 个合成任务和脚本化判断，不连接模型提供方，也不需要密钥。

### 阅读结果

[结果快照](RESULTS.md)列出采样时间、错误计数、请求与反馈总数，以及逐任务结论。错误计数以全部任务为分母，类别可以重叠；结合[指标说明](#如何读结果)和逐项结果阅读。结果取决于采样时的构建和用例，不能推断真实模型准确率、线上费用或延迟。

## <a id="reproduce"></a>运行与更新快照

在含 `eval/offline-evaluate.mjs` 的源码仓库根目录使用 Node.js 24.22.3 和 pnpm 11.28.5。首次运行：

```powershell
pnpm install --frozen-lockfile
pnpm eval:offline
```

| 目的 | 命令 | 结果 |
| --- | --- | --- |
| 查看本次结果 | `pnpm eval:offline` | 先构建，再输出中文 Markdown 表格和 `JSON_RESULT` 后的 JSON。不更新快照。 |
| 检查已有构建 | `pnpm eval:offline:check` | 直接读取 `dist/core/`。`--quiet` 只省略 JSON，仍打印 Markdown。源码变更后先运行 `pnpm build`。 |
| 更新仓库中的结果 | `pnpm eval:offline:report` | 构建并覆盖本目录的 `results.json`、`RESULTS.md` 和 `RESULTS.en.md`。提交前对照三份文件的差异。 |

**确认终端确实打印了表格。** 脚本入口用字符串比较文件 URL，在 POSIX 或路径需要 URL 编码时可能直接退出。若只有成功退出码而无表格，在 `pnpm build` 后显式调用评测和断言：

```sh
node --input-type=module -e "import { runOfflineEvaluation, assertOfflineEvaluation } from './eval/offline-evaluate.mjs'; const result = await runOfflineEvaluation(); assertOfflineEvaluation(result); console.log(result.corpusSize, result.after)"
```

这条命令只打印样本数与当前实现的汇总，不写快照。默认每次请求模拟等待 5 ms，环境变量 `FORTISLOOP_OFFLINE_LATENCY_MS` 可调整它。复跑时比较结论与计数，不要求 `generatedAt` 或 `elapsedMs` 相同。

## 两组实际运行了什么

| | `before`：旧策略模拟 | `after`：当前核心 |
| --- | --- | --- |
| 输入 | 需求只取当前轮 `source=user` 文本，工具等记录仍借用当前快照逻辑。 | `buildEvidenceSnapshot` 选取任务范围，`buildVerifierUserMessage` 构造模型可见文本。 |
| 判断 | `legacyJudge` 模拟 `pass`、`revise`、`blocked`，不区分澄清，也不单独处理用户授权选择。 | `newJudge` 读取序列化输入并返回脚本化响应。`runVerification` 解析五字段结果，再应用测试证据规则。 |
| 循环 | 脚本模拟最多 8 次验收、7 条反馈。 | `FortisLoopController` 在同一次轮次内最多进行 8 次验收、发送 7 条自动修复反馈，直到通过、其他终态或预算耗尽；澄清等待另按控制器规则处理。 |

这不是两版已发布插件的对跑。两组判断规则也不同，无法把差异单独归因于某条提示词。`after` 在当前核心中调用的是 `runVerification` 直接流协议路径，不是 Host 的独立子 Agent 启动路径；脚本不运行真实主 Agent，不实际执行样本中的命令，也没有提供宿主的文件读取器。测试子 Agent 工具/权限、打包入口与 DSH 的集成请运行[宿主测试](../../CONTRIBUTING.md#tests-and-checks)。

## 如何读结果

用例覆盖无证据的成功声明、最新测试失败、补测、翻译答案、跨轮导出报表（选项指代、本月范围、改回 CSV、禁止上传和无关旧任务）、授权选择、安全默认值、需要用户决定和缺少外部权限。

| 指标 | 计数规则 |
| --- | --- |
| `falsePass` / `falseReject` | 预期不通过却得到 `pass` / 预期 `pass` 却未通过。 |
| `extraClarification` | 当前实现不该追问却返回 `clarify`。旧策略只在预期既不是 `clarify` 也不是 `blocked` 时把 `blocked` 计作多余追问。 |
| `missingClarification` | 预期 `clarify`，实际没有进入该状态。旧策略的 `blocked` 不能代替澄清。 |
| `requests` / `steers` | 验收请求数 / 发给主 Agent 的消息数。当前实现的消息也包括澄清，不能全部当作修复。 |
| `fixedPromptCharsPerRequest` / `userPayloadCharsTotal` | 每次固定提示的长度 / 所有用户载荷的长度之和。旧提示长度使用固定值。 |
| `totalInputCharsWithFixed` | 每次都计入固定提示；当前组还算入连接提示与用户消息的两个换行。按 JavaScript 字符串长度计，不是字节数、token 数或费用。 |
| `elapsedMs` | 本机执行时间，包含模拟等待，不是线上模型延迟。 |

`prefixOnly` 比较复验与前一次请求从开头起相同的字符串长度。真实缓存命中率在离线环境中为 `unknown`。运行时，`FortisLoop review cache summary` 按缓存读取量除以缓存读取、写入和未缓存输入之和计算；分母为零或任一项缺失时为 `unknown`。详见[日志与诊断](../../docs/usage.md#logs-and-diagnostics)。

断言检查四类计数、当前组的请求和反馈数是否为正、复验前缀及部分未测量标记。它不逐行断言每种非通过状态都等于预期值。排查差异时请按用例 ID 对照 `rows` 中的 `groundTruth`、`state` 与 `outcome`，不要把汇总为零解读成真实模型准确率。
