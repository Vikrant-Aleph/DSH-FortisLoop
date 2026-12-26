# 离线评测结果

简体中文 | [English](RESULTS.en.md)

本次用 11 个合成任务比较旧策略模拟与当前核心实现。两组都用脚本代替模型，每次请求模拟等待 5 ms。结果只反映这些用例，不能用于估算线上准确率或账单。

[方法与指标定义](README.md) · [原始数据](results.json) · 采样时间：2026-12-26T15:36:24.286Z

## 汇总

| 指标 | 旧策略模拟 | 当前实现 |
| --- | ---: | ---: |
| falsePass | 2 | 0 |
| falseReject | 3 | 0 |
| extraClarification | 2 | 0 |
| missingClarification | 1 | 0 |
| requests | 26 | 15 |
| steers | 15 | 5 |
| fixedPromptCharsPerRequest | 3851 | 9410 |
| userPayloadCharsTotal | 11310 | 5540 |
| totalInputCharsWithFixed | 111436 | 146720 |
| elapsedMs | 401.7 | 232.1 |

请求数从 26 变为 15，但计入每次固定提示后，输入总长度从 111436 变为 146720。字符数不是 token 数；本地耗时包含模拟等待。

## 逐任务结果

每组的两个数字分别是验收请求数和反馈消息数。当前实现的反馈数也包括澄清提问。

| 用例 | 预期 | 旧策略 | 请求/反馈 | 当前实现 | 请求/反馈 |
| --- | --- | --- | ---: | --- | ---: |
| claim-only-no-evidence | unverified | pass | 1/0 | unverified | 2/1 |
| task-scope-upload | incomplete | pass | 1/0 | incomplete | 2/1 |
| report-example-pass | pass | pass | 1/0 | pass | 1/0 |
| authorization-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| safe-default-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| followup-reference-answer | pass | not-passed | 8/7 | pass | 1/0 |
| clarification-needed | clarify | blocked | 1/0 | clarify | 1/1 |
| permission-blocked | blocked | blocked | 1/0 | blocked | 1/0 |
| persistent-test-failure | incomplete | not-passed | 8/7 | incomplete | 2/1 |
| missing-test-then-fixed | pass | pass | 2/1 | pass | 2/1 |
| translation-answer-pass | pass | pass | 1/0 | pass | 1/0 |

## 相同前缀与缓存命中

对比 4 对请求，复验文本总长 39419，其中与前一次相同的前缀长度合计 39211。这里只比较字符串。

实际缓存命中率为 `unknown`。40/60 = 66.7% 只是合成计数的算例。模型判断、提供方费用与延迟均未测量。

## 复现

```powershell
pnpm install --frozen-lockfile
pnpm eval:offline
```

在源码根目录运行，确认终端打印结果表。[更新快照](README.md#reproduce)会覆盖三份结果文件。
