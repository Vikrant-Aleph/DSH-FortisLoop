# T-0019 · 双语产品简介统一

状态：本地候选实施及集成自检完成；线上简介尚未更新，正式独立审查、最终验收、提交和发布均未完成。

## 目标与范围

将产品简介统一为中文“为 DeepSeek Harness 加入自适应的独立验收环节，打造更强大、更可靠的 Agent Loop。”及英文“FortisLoop adds adaptive, independent verification to DeepSeek Harness for a more powerful, more reliable Agent Loop.”，覆盖 GitHub、npm 等相关入口及其实际事实来源。README 与契约、元数据、只读渠道核实由其他负责人处理；qa 负责本任务记录及后续集成验证。渠道实际如何获取描述、是否需要外部配置以及何时生效，须以核实证据为准，不能把本地变更写成线上已更新。

不修改产品行为或已发布历史；不安装依赖、发布、提交、推送、远程写入或调用 `verify_task`。本阶段 qa 仅写本任务记录，不修改索引或其他文件。后续负责人通知后检查最终 diff、文档契约及相关测试，并用隔离临时构建和打包检查产物，不覆盖现有 `dist`；验证结果据实记录。

## 工作区基线

- 分支 `main`，HEAD `dba2b91`，包版本 `0.1.2`。工作区开始前已有 T-0017 文档候选与 T-0018 README/契约及定位句澄清等未提交修改；相关记录为 `docs/tasks/T-0017-docs-refresh/` 和 `docs/tasks/T-0018-readme-npm-install/`。保留它们的历史，不将先前候选误认成本任务新修改。
- 本阶段观察到的文件 Git blob 哈希：`README.md` `176b9843f4bd399cd4508611b7daebdaae7f68e0`；`README.en.md` `26bee13a5610fa0f78bb0d292a55436e4c26f897`；`package.json` `5ea7f58ee8eb3343388167564e9f841f066f2751`；`locale/zh.json` `4d598d85d09fcf891463eb513645df6477351f5d`；`locale/en.json` `27dd7d9338bd5b46e8c7db4169d3e3e5530197d2`；`scripts/validate-docs.mjs` `8b9903a9b40d99596d259f15514c97b48b9a2eaa`；`tests/docs/contract.test.ts` `6026a7082dc4254121dcc2ac3939c94f5fc7e532`。此为观察时刻快照，协作者可能并行修改；哈希本身不保存文件内容，也不表示已提交。
- 工作区另有既存未提交文档、评估展示模板、任务索引，以及未跟踪双语手册和 T-0017/T-0018 记录；其他 worktree 不会自动获得未提交内容。此前测试和包证据只适用于其当时状态，不自动证明本次候选。

## 实际修改与验证

- 根双语 README、`docs/DETAIL` 和 `locale` 的对应语言使用目标简介；`package.json` 的共享 `description` 用中文、` | `、英文拼接。README 说明工作区与同版本已发布包可能不同；DETAIL 将 0.1.1 限定为使用指南中的 GitHub 下载示例。既有安装、费用、安全及版本细节保留。
- 同步文档校验器和契约测试：校验包描述、双语元数据、详情页与 README 定位句；先前详情页仍检查五类结论及相关预算限制。自审工作区 diff 时区分此前 T-0017/T-0018 未提交改动；本次未更改产品代码或历史发布记录。
- 使用内置 Node `24.22.3` 运行 `node scripts/validate-docs.mjs` 通过；`node node_modules/vitest/vitest.mjs run tests/docs` 通过 2 个文件、30 项测试；Biome 对校验器和契约测试的格式检查通过；`git diff --check` 通过。已有两份离线 README 的 CRLF 转 LF 提示仍存在。
- 在新建临时 staging 中复制工作区跟踪文件，用 TypeScript 将构建输出写入 staging 的 `dist`，以 pnpm `11.28.5` 将包写入独立临时目录；`scripts/verify-pack.mjs --tarball` 通过，包内 43 个文件。读取实际包内容核对共享 description、两份 locale、README 和 DETAIL 的准确双语定位句，六份 locale/README/DETAIL 与工作区逐字节一致。pnpm 打包后的 `package.json` 与工作区不逐字节相同，解析后唯一不同的顶层字段为 `packageManager`；目标 description 一致。未覆盖工作区现有 `dist`、安装依赖或发布。
- 渠道只读核实由 channels/负责人提供：GitHub [最新 Release API](https://api.github.com/repos/Vikrant-Aleph/DSH-FortisLoop/releases/latest) 和 [npm latest](https://registry.npmjs.org/dsh-fortisloop/latest) 均显示 0.1.2；两渠道在线 description 仍为旧文案。此核实不是 qa 的独立网络查询。GitHub 无可用 `gh` 或获授权浏览器编辑途径，npm 包简介需新版本发布才能更新；未做远程写入或发布，本地包与已发布同版本内容不可视为相同。

## 限制

当前完成的是本地修改和自检，不代表 GitHub 仓库简介或 npm 包简介已生效；也未实测安装或重跑无关产品全套测试。需要更新线上渠道时须另行取得相应授权并处理版本及发布约束。
