# T-0017 · 实施记录 001

## 实际完成

- 优化 14 份现有双语文档：根 README、CONTRIBUTING、`docs/usage`、`docs/architecture`、`docs/DETAIL` 与 `eval/offline` 下的 README 和 RESULTS。README 前置用途、读者路径及费用和隐私等限制，用短文字保留主流程，四幅既有图放入有说明的折叠区；用法、详情、架构与贡献指南按任务和维护路径调整层次。
- 新增中英文 `docs/documentation-playbook.md` / `docs/documentation-playbook.en.md`，记录可复用的证据、版本、导航、图表、安全渲染和交付方法。两份 CONTRIBUTING 使用同语 GitHub `blob/main` 绝对入口，手册互链并链接回相应贡献指南。手册按现有包清单不随包分发。
- `eval/offline-evaluate.mjs` 只调整两种 Markdown 报告渲染函数的说明、表头和错误计数展示；`eval/offline/results.json` 与评估逻辑未改。评估说明限定合成样本、脚本化判断及不可推断线上准确率和成本的边界。
- 新增本任务索引和记录。保留已有文档契约、历史及已发布变更日志；未修改测试、校验器、产品行为或发布配置。文档仍将工作区 0.1.2 候选与现有 0.1.1 安装说明区分；有关版本的公开状态未在本轮联网核实。

## 验证证据

- 使用内置 Node `24.22.3`：`node scripts/validate-docs.mjs` 通过，覆盖其枚举的 16 份双语文档、相对链接和锚点、元数据及资源；`node node_modules/vitest/vitest.mjs run tests/docs` 为 2 个文件、30 项通过。上述最终文档检查后仅修改英文手册语言切换标签，该手册不在现有枚举内，随后单独重查。
- 两份新增手册逐篇阅读并对照；用现有 `validateRelativeLinks` 显式指定两份手册检查相对链接与锚点，检查英文全文无汉字，两份 CONTRIBUTING 的同语 GitHub 路径所对应的本地文件存在，均通过。此检查不验证远程访问；指向 `main` 的手册链接需变更将来合入后才能引用该内容。
- 双语 README 共八幅 Mermaid 图由本机缓存的官方 Mermaid CLI `11.17.1` 与 Edge 在隔离临时目录实际渲染，未传 `--no-sandbox`；独立视觉复核报告八图无截断。另由视觉复核者用本地 Markdown 近似页面、拦截网络的 headless Edge 在 390 / 900 CSS 像素检查折叠和展开：无整页横溢，但复杂图在窄屏缩小后文字偏小，图外保留文字主路径。检查后有少量文字微调，未重新执行该模拟；不代表真实 GitHub、npm、移动设备或深色主题实测。
- TypeScript 构建输出到新建临时目录，`tsc -p tsconfig.json --noEmit` 通过；隔离 staging 使用独立编译产物生成包，`verify-pack.mjs --tarball` 通过，43 个文件。14 份随包文档、评估生成器和 JSON 与当时工作区逐字节一致；同语贡献指南使用绝对手册链接，手册不在包内。之后手册内容及其语言标签修改不影响该包内容；远程手册链接仍需未来合入。
- Biome 对 `eval/offline-evaluate.mjs` 的 format 检查通过；lint 退出成功并报告 4 条既有未使用符号警告，相关旧代码不在本次改动中。用现有 JSON 在内存调用 `renderMarkdown` / `renderMarkdownEn`，与保存的双语 RESULTS 逐字一致；未运行会覆盖结果数据的报告生成命令。
- `git diff --check` 通过；Git 提示两份离线 README 的 CRLF 在下次 Git 处理时将转为 LF。初始工作区干净，基线 `dba2b91`；本次未提交、打标签、推送或发布。

## 差异与限制

现有校验器对 README 固定标题、措辞、四图节点和结构有较强约束，因此保留契约并优化分层，而非删改测试或校验器。新增手册不在既有校验器页面枚举中，已按上述方法单独检查；其目标宿主和外网链接未实测。DSH 插件详情页面的实际 GUI 表现、本次全部产品行为、真实模型成本和各平台完整兼容性均未重新验证。

本记录是实施与自检证据。独立试读和视觉复核不等于覆盖完整候选的正式独立审查；最终验收、集成与发布均未发生。
