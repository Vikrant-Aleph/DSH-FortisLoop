# T-0018 · 双语 README 在线安装入口

状态：本轮实施及集成自检完成；尚未进行正式独立审查、最终验收、提交或发布。采用单份轻量任务记录。

## 目标与范围

在根目录中英文 README 推荐通过 DSH 的“插件 → 添加插件”在线安装 npm 包，并在简介中增加改善 Agent Loop 的表述。按实际宿主界面及安装行为核实措辞，保留权限、费用、来源和版本等必要限制。README 由 npm-readme 负责；contract 负责核对硬编码文档契约，只在必要时同步更新等强度检查；hostcheck 负责核实界面。记录与最终集成验证由 qa 负责。

不改产品行为，不安装、发布、提交、推送或调用 `verify_task`。不擅自改写已发布变更日志或 T-0017 历史记录；不以削弱断言换取通过。

## 工作区基线

- 分支 `main`，HEAD `dba2b91`。本任务开始前工作区已有 T-0017 未提交候选，包括两份 README、其他双语文档、评估报告展示模板、任务索引，以及未跟踪的双语手册和 T-0017 记录；它们不是本任务新产生的改动。T-0017 实施记录只适用于其当时候选，新修改后涉及的旧验证须按影响重新核实。
- 本任务开始时重叠文件 Git blob 哈希：`README.md` 为 `add9f48ddff360ba822923f2c5a5e7145b68a72c`，`README.en.md` 为 `bad55ed02f501be6b558dfc846e273840abb781c`；`scripts/validate-docs.mjs` 为 `e0308d10ad07aa658aea2a23d77a60bbd06ac32b`，`tests/docs/contract.test.ts` 为 `ff66f1f12db6d6ce6b4b108e53eac50cb70c2cd6`，后两者开始时无未提交差异。哈希用于识别基线，不表示文件已提交。
- 当前候选和任务记录只存在于本工作区，未提交内容不自动共享至其他 worktree。最终检查应区分本任务变化与原有工作区差异，核对双语安装步骤、版本与 UI 证据、文档契约及适用链接；实际结果和未验证事项待完成后补记。

## 实际修改与验证

- 对照与上述起始哈希一致的隔离基线，双语 README 均新增 Agent Loop 复验简介，将插件页面输入 `dsh-fortisloop` 的在线安装列为首选，说明安装源、启用、联网和实际版本；GitHub 0.1.1 包、命令行和源码构建保留为备选，继续区分本地 0.1.2 候选与 npm 实际版本。
- `tests/docs/contract.test.ts` 将旧的 GitHub 首选断言改为检查双语 npm 首选标题位于 GitHub 备选之前，并检查首选区的界面入口、包名、启用和 npm registry；新增 Agent Loop 与补测/修复后复验的双语断言。既有版本、资产、链接及其他文档契约仍在；`scripts/validate-docs.mjs` 无改动。本轮未改产品行为。
- 安装版 `@deepseek-ai/dsh` 包清单标明版本 `0.4.0-rc.1`；其 `@deepseek-ai/dsh-client-ui-plugin-manager/README.zh.md` 的 60–75 行说明添加插件、包名和安装源、安装后立即启用及直接关闭保持停用；`@deepseek-ai/dsh-plugin-manager/README.md` 的 28–40 行说明 Web 插件管理入口。这里只核对安装版文档，未实际操作界面或安装插件，也未查询线上 npm 当前版本。
- 内置 Node `24.22.3` 运行 `node scripts/validate-docs.mjs` 通过；`node node_modules/vitest/vitest.mjs run tests/docs` 为 2 文件、30 项通过。Biome 对 `tests/docs/contract.test.ts` 的格式检查通过，`git diff --check` 通过；Git 对已有两份离线 README 报告 CRLF 转 LF 提示。
- 除双语 README、上述契约测试和本任务记录/索引外，工作区仍保留任务开始前的 T-0017 未提交修改。该任务的历史实施记录未被改写，其旧证据不自动证明本次候选；本轮未运行无关产品测试、打包或重新渲染未变图表。

## 定位句澄清补充

- 按用户澄清，将两份 README 标题下原先的两段合为一条加粗定位句，说明插件为 DeepSeek Harness 加入独立验收，形成更强大、更可靠的 Agent Loop；安装说明及正文机制未改。
- 同步更新文档校验器的双语 tagline 常量，将原先限定首屏的原 Agent 修复和复验断言转移到既有简介正文，其他契约保留。
- 本次本地验证：`node scripts/validate-docs.mjs` 通过；`node node_modules/vitest/vitest.mjs run tests/docs` 通过 2 个文件、30 项测试；`git diff --check` 通过，已有两份离线 README 的 CRLF 提示不影响检查。未安装、提交或发布；独立审查与最终验收尚未进行。
