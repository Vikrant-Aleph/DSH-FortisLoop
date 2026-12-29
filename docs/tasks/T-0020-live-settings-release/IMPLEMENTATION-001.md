# T-0020 · 实施记录 001

## 实际完成

- `enabled` 改为动态读取的配置项，`src/core/controller.ts` 在启动新验收前重新检查开关；运行时关闭会阻止新验收与自动反馈，已启动的验收保留启动参数且不强制终止。关闭状态下的主动验收返回明确的禁用错误，不返回 `PASS`；重新启用无需重启，模型与推理强度设置保留。
- `client/client.js` 在 **设置 → FortisLoop** 增加默认开启的“独立验收 / Acceptance checks”开关，沿用 DSH 设置表单的草稿、冲突、保存、清除与错误提示逻辑。开关有可访问的标签、说明、焦点样式与主题颜色回退；模型和推理强度没有被清除。
- 设置页选择的验收模型与推理强度继续作为新的验收入口参数。现有已开启的会话无需重启即可在后续验收使用保存后的模型、推理强度或会话继承设置；已经启动的请求保持原路由，旧 `PASS` 不因错误路由复用。
- 统一 0.1.3 版本元数据、双语 README、使用指南、架构说明、插件详情、贡献指南与 CHANGELOG。保留此前的双语简介、npm 首选安装、文档优化成果与已发布历史。
- 修正宿主回归：即使配置以 `enabled: false` 启动，也保留注册工具并隐藏提示词，允许后续通过设置页重新开启；同步更新对应宿主测试与文档、发布说明。配置缺失时仍默认启用。

## 验证证据

- 使用项目内置 Node.js `24.22.3`：`tsc -p tsconfig.json --noEmit`、`tsc -p tsconfig.build.json` 通过。
- 完整单元、集成、发布与文档测试：33 个文件、1155 项通过。最终修改更改了 CHANGELOG 与发布 fixture，随后重新运行 `vitest run tests/docs tests/release`：8 个文件、216 项通过；`node scripts/validate-docs.mjs` 通过。
- 真实宿主集成测试 `vitest run --config vitest.host.config.ts`：4 个文件、50 项通过；覆盖禁用状态下不发起验收、不包含检查说明、宿主真实工具注册与重新启用路径。
- 隔离真实 Desktop 探针：`scripts/desktop-settings-probe.mjs --label final-candidate --out %TEMP%\fortisloop-live-settings-final.json --screenshots %TEMP%\fortisloop-settings-final-screenshots` 返回 `status: verified` 与 48/48 项通过。使用 DSH/Desktop `0.4.0-rc.1`、临时 `DSH_HOME`、本地 loopback 模型 stub、独立 Edge profile；未操作真实用户配置或外部模型。最终探针的 `clientSha256` 为 `b63947b786092b5adfe273b745b423d5fb4ecec78238768e29badc15e9efd909`，与当前文件一致；覆盖同一会话 UI 保存后切换模型、推理强度、关闭验收、重启宿主、重新开启及隔离主动验收。截图与 JSON 位于系统临时目录。
- `node scripts/release.mjs verify`：版本 `0.1.3`、正式版、双语发行说明与两个资产名一致。重新对最终内容执行隔离打包并运行 `verify-pack.mjs --tarball`：通过，43 个文件；本地临时包位于 `%TEMP%\fortisloop-t20-final-pack-8441b8a422704d9ca09241728273f9ee\dsh-fortisloop-0.1.3.tgz`，大小 614,174 字节，SHA-256 `59a1d976a7b9b838a4f34a2cfdf70e5f87fb92d8ff0b58d61d50659832e0f276`（仅本地产物，CI 可能生成不同压缩元数据）。
- Biome 格式检查通过；全仓 lint 退出 0，保留既有非空断言等警告。`git diff --check` 通过，仅提示离线评估 README 的 CRLF 将在 Git 处理后转 LF。

## 边界与待办

- 真实用户模型计费请求、真实 npm 发布与 npm 登录认证未验证；本轮发布路径为 GitHub 推送及标签触发的 `Release` 工作流，推送、打标签和 Release 前仍需独立 `verify_task` 明确 `PASS`。
- Mermaid 图内容未改，本轮未重新渲染；既有示意图验证记录见 T-0017。CI 在标签发布前仍会执行项目检查。
- 独立审查、最终验收、提交、推送、发布及远端结果核对以后续实际记录为准；本报告不将计划写成已完成。
