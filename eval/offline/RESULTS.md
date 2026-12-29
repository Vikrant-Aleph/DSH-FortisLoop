# 离线评测结果

简体中文 | [English](RESULTS.en.md)

本次用 11 个合成任务比较旧策略模拟与运行时构建的核心。两组均使用脚本化判断，每次请求模拟等待 5 ms。结果适用于采样时的构建和用例，不能估算真实模型准确率或线上账单。

[方法与指标定义](README.md) · [原始数据](results.json) · 采样时间：2026-12-27T20:07:18.824Z

## 汇总

四类错误计数以全部任务为分母，类别可能重叠。请求和反馈为总数；字符与耗时的口径见[指标定义](README.md#如何读结果)。

| 指标 | 旧策略模拟 | 快照中的核心 |
| --- | ---: | ---: |
| falsePass | 2/11 | 0/11 |
| falseReject | 3/11 | 0/11 |
| extraClarification | 2/11 | 0/11 |
| missingClarification | 1/11 | 0/11 |
| requests | 26 | 33 |
| steers | 15 | 23 |
| fixedPromptCharsPerRequest | 3851 | 5332 |
| userPayloadCharsTotal | 11310 | 28928 |
| totalInputCharsWithFixed | 111436 | 204950 |
| elapsedMs | 389.4 | 507.9 |

请求数从 26 变为 33，反馈消息数从 15 变为 23；计入每次固定提示后，输入总长度从 111436 变为 204950。字符数不是 token 数；本地耗时包含模拟等待。

## 逐任务结果

每组的两个数字分别是验收请求数和反馈消息数。当前实现的反馈数也包括澄清提问。

| 用例 | 预期 | 旧策略 | 请求/反馈 | 当前实现 | 请求/反馈 |
| --- | --- | --- | ---: | --- | ---: |
| claim-only-no-evidence | unverified | pass | 1/0 | unverified | 8/7 |
| task-scope-upload | incomplete | pass | 1/0 | incomplete | 8/7 |
| report-example-pass | pass | pass | 1/0 | pass | 1/0 |
| authorization-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| safe-default-no-clarify | pass | blocked | 1/0 | pass | 1/0 |
| followup-reference-answer | pass | not-passed | 8/7 | pass | 1/0 |
| clarification-needed | clarify | blocked | 1/0 | clarify | 1/1 |
| permission-blocked | blocked | blocked | 1/0 | blocked | 1/0 |
| persistent-test-failure | incomplete | not-passed | 8/7 | incomplete | 8/7 |
| missing-test-then-fixed | pass | pass | 2/1 | pass | 2/1 |
| translation-answer-pass | pass | pass | 1/0 | pass | 1/0 |

## 相同前缀与缓存命中

对比 22 对请求，复验文本总长 138678，其中与前一次相同的前缀长度合计 135823。这里只比较字符串。

实际缓存命中率为 `unknown`。40/60 = 66.7% 只是合成计数的算例。模型判断、提供方费用与延迟均未测量。

## 复现

```powershell
pnpm install --frozen-lockfile
pnpm eval:offline
```

在源码根目录运行，确认终端打印结果表。[更新快照](README.md#reproduce)会覆盖三份结果文件。
