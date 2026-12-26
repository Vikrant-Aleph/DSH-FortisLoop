# T-0005 · 修正版本归因文档并发布 0.1.0-beta.5

依据：`v0.1.0-beta.4` 的独立验收指出双语文档把 beta.4 的修复错误归给 beta.3：README、usage、architecture、CONTRIBUTING 声称 beta.3 已修正排障说明、移除/按需获取 Mermaid CLI 或优化开发依赖；实际 beta.3 的 `package.json` 仍含 `@mermaid-js/mermaid-cli`，其 usage 仍要求共享 `llm`，两项修正均记于 beta.4 的 CHANGELOG。验收要求修正后重跑契约/校验；若发布包内文档也须准确，则按既有流程以新的预发布版本交付，不移动已有标签。

范围：修正上述双语文档的版本归因并增加防回归断言；将版本、CHANGELOG、发布说明 fixture、校验器与发布契约更新到 `0.1.0-beta.5`；完整验证后提交、推送并发布 `v0.1.0-beta.5`。保留 beta.4 及更早发布、标签与资产不变；不发布 npm。

验收标准：文档明确 beta.3 使用相同子 Agent 机制但仍有旧排障说明和完整 Mermaid CLI 开发依赖；排障修正、Mermaid CLI 按需化与 `node_modules` 优化属于 beta.4；beta.5 发布说明记录该归因修正；文档校验/契约测试及完整 `pnpm verify` 通过；新提交、标签、工作流与资产校验均有实证。
