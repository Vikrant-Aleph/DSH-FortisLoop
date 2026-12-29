# REVIEW-001 · 独立源码审查

## 结论和范围

当前未提交候选有两项高风险问题，建议修复并重新审查；本结论不构成预操作验收、最终验收、集成或发布授权。审查依据本工作树的 `AGENTS.md`、`SPEC-001.md`、`IMPLEMENTATION-001.md`、Git 状态、相关源码和回归测试。候选及本文均未提交，不会自动出现在其他工作树。本文针对审查时的候选；后续修改需要重新评估。

## 发现

### R1 · 高 · 被裁剪的通用操作历史不能排除未经授权重复

`src/core/evidence-unified.ts:3002-3024` 的 `operationObservations` 仅保留最后 24 条；`:2930-2999` 中常规证据优先保留较新的记录，只有能被内置类别识别的关键操作获得相应保护。通用第三方操作例如 `fixture_send` 若在后续大量不同工具调用之前执行，既可能不在最后 24 条，也可能被常规证据上限挤掉；没有另一次执行后对应关系审查时，它也不在 `priorOperations`。`src/core/controller.ts:873-899` 对 pre-action PASS 只核对提供给模型的 observation 序号，并未针对被裁剪且可能包含相关操作的历史阻止 readiness；`src/core/prompt.ts:40-42,50-51` 允许模型在证据裁剪时依据其他证据判断，并只能检查实际提供的记录。因此模型可能看不到相同目标和候选的旧执行，错误给重复发送等操作 readiness PASS。这里的风险是错误公开验收结果；插件并非强制执行拦截器。

建议对不能证明历史覆盖完整的通用执行记录采取保守处理，或保留足够的原始操作身份信息供审查；避免仅依赖类别关键字。增加回归：先以未经单独 post-action 审查的通用工具成功执行操作，再产生超过证据窗口的大量不同结果，以相同候选和目标提出重复操作，验证没有新授权时不能得到 readiness PASS。该发现为源码路径分析，未独立运行此具体复现。

### R2 · 高 · 并发 pre-action 验收可吞掉最终停止验收

`src/core/controller.ts:599-609` 对不同 scope 的在途验收，仅在已有 flight 的 key 含 `|provisional-post:` 时让 passive stop 等待并重试；如果在途的是普通 pre-action flight，passive 返回 `busy`。`handleTurnStopping`（`:289-291`）丢弃该结果。如果停止发生在 pre-action verifier 运行期间，pre-action 随后 PASS，只证明待执行动作的就绪状态；该次停止没有独立 completion 检查，也没有因尚未执行而发送反馈。`tests/integration/phase-regressions.test.ts:352-471` 测试了 provisional post 与 completion 的先后顺序，但未覆盖 pre-action 与 stop 的交错。

建议对不同 scope 的 pre-action flight 也保证 passive completion 在释放后重新核对新鲜度、预算并独立验收，而不是合并其 readiness 结果；添加延迟 verifier 的两种先后及取消/失效回归。此结论基于控制器可调用并发路径；尚未独立证明真实宿主必然产生该交错，须在宿主边界进一步确认。

## 已检查与限制

- 核对可选参数、五字段公开协议、pre-action 与 completion 范围、一次有预算纠正的控制路径、候选/对应关系边界、Chat 主体及新鲜度路径；未逐行审完全部变更。
- `tests/integration/phase-regressions.test.ts:63-220` 使用隔离本地 bare Git 真实执行 push，随后以模拟事件和脚本 verifier 验证候选对应关系；不证明真实远端服务、真实模型语义判断或可视 GUI。
- 报告中的格式、测试、构建、覆盖率和宿主探针结果是实施方记录，不是本审查重新运行的结果。本审查只执行只读 Git 状态和源码/文档查看；未构建、未修改业务代码或配置、未提交/推送/发布。
- `IMPLEMENTATION-001.md` 后补覆盖率及 Mermaid 渲染说明；渲染联网状态不可确认，真实宿主 GUI 视觉检查仍未验证。
