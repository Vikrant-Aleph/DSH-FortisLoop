#!/usr/bin/env node
/**
 * Documentation contract checks for DSH-FortisLoop.
 *
 * `node scripts/validate-docs.mjs` validates the README pair (including its
 * absolute npm-safe links), the bilingual documentation pairs, metadata,
 * bundled assets, Mermaid blocks, and relative links/anchors. Tests import
 * validateDocs(root) and the smaller helpers.
 * This script is structural; scripts/render-diagrams.mjs is the render proof.
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DIAGRAMS_PER_README, extractMermaidBlocks } from './render-diagrams.mjs'
import { validateSvg, validateWebp } from './verify-pack.mjs'

const CURRENT_GUIDES = [
  ['README.en.md', 'README.md'],
  ['docs/architecture.en.md', 'docs/architecture.md'],
  ['docs/usage.en.md', 'docs/usage.md'],
  ['CONTRIBUTING.en.md', 'CONTRIBUTING.md'],
  ['docs/DETAIL.en.md', 'docs/DETAIL.md'],
]

// Only current guides are subject to retired terminology checks. Changelogs
// and comparisons deliberately quote historical states and budgets.
export const DOC_FILES = CURRENT_GUIDES.flat()
export const BILINGUAL_PAIRS = [
  ...CURRENT_GUIDES,
  ['CHANGELOG.en.md', 'CHANGELOG.md'],
  ['eval/offline/README.en.md', 'eval/offline/README.md'],
  ['eval/offline/RESULTS.en.md', 'eval/offline/RESULTS.md'],
]
const ALL_DOC_FILES = BILINGUAL_PAIRS.flat()
export const ENGLISH_DOC_FILES = BILINGUAL_PAIRS.map(([english]) => english)

/**
 * Reject retired two-review/one-feedback budgets in current user guides.
 * Historical release notes and the offline comparison must still be able to
 * describe the old limits.
 */
export const STALE_BUDGET_PATTERNS = [
  /up to two\b/i,
  /two (?:verifier |verification )?(?:runs?|reviews?|rounds?|attempts?|checks?)/i,
  /最多\s*(?:两|2)\s*次(?:验收|核对)?/,
  /(?:两|2)\s*次(?:验收|核对)/,
  /(?:only|at most) one (?:automatic )?(?:remediation|feedback) (?:message|feedback)/i,
  /one automatic remediation message/i,
  /最多一条自动修复反馈|一条自动修复反馈/,
  /MAX_REVIEWS_PER_TASK = 2/,
  /MAX_STEERS_PER_TASK = 1/,
  /reviewCount < 2\b/,
  /steerCount < 1\b/,
  /(?:on|after|for) the first review/i,
  /首次验收(?:会|才|只|反馈|要求)/,
  /复验后(?:即使|仍|还)/,
  /after the recheck/i,
  /initial (?:review|check) plus one recheck/i,
  /(?:only|at most) one (?:review|verification) (?:is |was )?(?:allowed|permitted|available)|仅一次验收|最多一次验收/i,
]

const STALE_BUDGET_FILES = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']

/**
 * UI wording from superseded single-node designs. The current surface has up
 * to eight chronological per-attempt Chat slot nodes plus one verify_task row;
 * only the closing last stop-time slot is hidden. The Chinese UI says 修复
 * rather than 补救. CHANGELOG files are release-owned and not scanned here.
 */
export const STALE_STATUS_PATTERNS = [
  /conversation\.composer\.dock/i,
  /\bstatus strip\b/i,
  /状态条/,
  /every 2 seconds/i,
  /每 2 秒/,
  /正在补救/,
  /补救/,
  /Remediating · gaps sent to the agent/i,
  /正在修复 · 已请求补充证据/,
  /including the live `reviewing` and `remediating` rows/i,
  /包括实时的 `reviewing` 与 `remediating` 行/,
  /not-passed/i,
  /Not passed · intervention stopped/i,
  /未通过 · 已停止干预/,
  /remediating/i,
  /revised/i,
  /Check failed · repair requested/i,
  /验收未通过 · 已请求修复/,
  /Unverified · original flow continues/i,
  /未验证 · 已放行原流程/,
  /Check passed · latest tests passed/i,
  /验收通过 · 最新测试通过/i,
  /Check passed · evidence supports completion/i,
  /验收通过 · 证据充分/i,
  /已停止干预/,
  /Why is there no status strip\?/i,
  /为什么没有看到状态条？/,
  /anchorSeq = lastSeq \+ 0\.06/i,
  /anchored after the latest turn event/i,
  /位于最新轮次事件之后/,
  /Conversation event definition of kind `fortisloop-status`/i,
  /节点类型为 `fortisloop-status`/,
  /same retained(?: top-level)? history/i,
  /尾部条目以关闭模式渲染同一组件/,
  /保留完整历史与最终结果/,
  /实时自定义 FortisLoop Chat 节点/,
]

const STALE_STATUS_FILES = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']

/**
 * Retired direct, tool-less request wiring and old timeout claims. The Host
 * starts an independent verifier subagent with inherited tools.
 */
export const STALE_VERIFIER_PATTERNS = [
  /ctx\.llm\.stream/i,
  /inject = \['llm'\]/,
  /without tools|tool[- ]less/i,
  /不调用工具|无工具(?:的)?(?:直接)?(?:模型)?请求|直接模型请求/,
  /(?:Start|start) no independent (?:verifier )?subagent/,
  /(?:the )?(?:reviewer|verifier) has no tools/i,
  /验收器(?:保持)?只读、?不调用工具|验收器不调用工具/,
  /(?:the )?(?:reviewer|verifier) never runs tests? itself/i,
  /验收本身不会运行测试|验收器不会运行测试/,
  /no tool access|工具权限交给验收模型/,
  /必需的?共享\s*`llm`\s*服务|required shared\s*`llm`\s*service/i,
  /v?0\.1\.0-beta\.3`?[^\n]{0,140}(?:修正了排障文档|按需 Mermaid CLI|fixed the troubleshooting docs|on-demand Mermaid CLI)/i,
  /timeoutMs[^\n]{0,20}15000|15000[^\n]{0,20}timeoutMs/i,
  /(?:默认|default)[^\n]{0,40}(?:超时|timeout)[^\n]{0,30}(?:15\s*秒|15 seconds|15,?000|15000)/i,
  /验收运行到完成或失败.*(?:或被取消|不被取消)/,
  /\b(?:5|6)\s*\/\s*(?:5|6)\b/,
  /宿主集成测试[（(]\s*5\s*\/\s*5\s*[）)]|Host integration suite\s*\(5\/5\)/,
  /五项宿主|5\s*项宿主|五项.*宿主.*测试|five[- ]test Host integration|five host integration/i,
]

/**
 * Retired "no verifier activity" and synthetic input-read claims. The current
 * subagent verifier reports its real thinking and tool activities.
 */
export const STALE_ACTIVITY_PATTERNS = [
  /活动提取|activity extraction/,
  /fl-act-\*/,
  /当前 Host 不采集验收活动|当前宿主不采集验收活动/,
  /collects no verification activities/i,
  /verification-input summary/i,
  /streamed reasoning excerpts?/i,
  /验收器读取的验收输入摘要|验收器实际读取的验收输入摘要|验收输入摘要/,
]

/**
 * Retired pre-release, unreleased-build, and npm-distribution wording. The
 * current guides document the current stable release and its assets;
 * historical prereleases are still described by name, but must not be
 * presented as the current build. The package is published to npm, so claims
 * that it is absent from npm or distributed only through GitHub Releases are
 * retired as well.
 */
export const STALE_RELEASE_PATTERNS = [
  /has not been released to npm or as a GitHub Release/i,
  /尚未发布到 npm 或 GitHub Release/,
  /there is no registry or hosted-release install source yet/i,
  /没有 npm 仓库或托管 Release/,
  /First-release steps \(v0\.1\.0\)/i,
  /首次发布步骤（v0\.1\.0）/,
  /no Git remote/i,
  /尚未创建 Git 远端/,
  /no remote Actions run/i,
  /不声称已经运行过远端 Actions/,
  /repository is prepared for v0\.1\.0/i,
  /仓库已为 v0\.1\.0 准备好/,
  /v0\.1\.0 is unreleased/i,
  /v0\.1\.0 未发布/,
  /v0\.1\.0 尚未发布/,
  /unreleased 0\.1\.0/i,
  /do not invent a GitHub repository URL/i,
  /不要虚构 GitHub 仓库 URL/,
  /no invented GitHub\/npm URLs/i,
  /没有虚构的 GitHub\/npm URL/,
  /(?:README|CONTRIBUTING|CHANGELOG)\.zh-CN\.md|docs\/(?:usage|architecture|DETAIL)\.zh-CN\.md/,
  /FortisLoop emblem:/,
  /FortisLoop 标志：/,
  /current GitHub prerelease/i,
  /当前 GitHub 预发布版/,
  /当前开发源码/,
  /current development (?:source|build)/i,
  /未发布（Unreleased）|未发布开发版|未发布开发源码|Unreleased development (?:build|source)/i,
  /主动验收（未发布）|proactive review is unreleased/i,
  /not published to npm/i,
  /is not published on npm/i,
  /不发布(?:到)?\s*npm/,
  /distributed only through GitHub Releases?/i,
  /只通过 GitHub Release(?:s)? 分发/,
  /publishes? to GitHub, not npm/i,
  /发布到 GitHub，不发布到 npm/,
]

/**
 * Retired unreleased three-argument action-review tool and its claims. The
 * single parameterless verify_task tool replaced it before any public
 * release, so current guides must not document the old interface, old
 * system-prompt constants, or the old "not hosted / no row / no budget"
 * wording. Internal legacy test file names are not matched here.
 */
export const STALE_VERIFY_TASK_PATTERNS = [
  /fortisloop_action_review/i,
  /pendingAction/,
  /ACTION_REVIEW_SYSTEM_PROMPT|ACTION_REVIEW_UNAVAILABLE_SYSTEM_PROMPT/,
  /registerActionReviewTool|registerActionReviewPrompt|buildActionReviewSnapshot/,
  /handleActionReview\b/,
  /三个必填字符串|三个非空字符串|三必填/,
  /action, target, (?:and )?candidate/i,
  /`action`\s*[、,，]\s*`target`\s*[、,，]\s*(?:and\s*)?`candidate`/i,
  /submits? the exact (?:pending )?action/i,
  /提交精确的 (?:action|待执行操作)/,
  /主动送审(?:并)?不是插件托管(?:的)?验收/,
  /不是插件托管的验收/,
  /主动送审(?:会)?不显示/,
  /不显示\s*`?FortisLoop`?\s*行/,
  /不产生\s*FortisLoop\s*行/,
  /为什么主动送审没有 FortisLoop 状态行？/,
  /Proactive review is not plugin-hosted verification/i,
  /No FortisLoop row/i,
  /shows no `?FortisLoop`? (?:status )?row/i,
  /uses none of the (?:per-turn )?(?:budget of )?8/i,
  /no automatic steer or published verdict/i,
  /does not go through (?:FortisLoop|the plugin's stop hook|the plugin's controller)/i,
  /no manual (?:review or manual )?recheck API or tool/i,
  /没有泛用的手动复验 API/,
  /没有手动复验的 API 或工具/,
  /没有手动送审或手动复验/,
  /不经过\s*`?(?:FortisLoopController|verifyWithHost)`?/,
  /不经过插件的停止钩子、控制器/,
  /不计入每轮 8 次验收/,
  /不计入 8\/7/,
  /不消耗每轮 8 次验收/,
  /不写\s*`?FortisLoop`?\s*(?:状态)?日志/,
  /不由插件托管或记录/,
  /主动送审(?:由主 Agent 提示后)?调用普通独立(?:验收)?子 Agent/,
  /普通独立验收子 Agent 核对/,
  /A `FortisLoop` row at the end of a reply only means/i,
  /回复末尾出现 `FortisLoop` 行，只说明停止时/,
  /only plugin-hosted verification at the main Agent's stop/i,
  /Why doesn't a proactive review show a FortisLoop status row\?/i,
  /没有(?:主动|主动验收)状态或查询/,
  /没有工具、提示、主动状态(?:或查询)?/,
  /未发布（Unreleased）/,
]

/**
 * Retired "only enabled" and "always current-session model" claims. Current
 * guides document the two optional acceptance overrides and inheritance only
 * when a field is unset. Historical changelogs are not scanned.
 */
export const STALE_SETTINGS_PATTERNS = [
  /唯一的配置项/,
  /唯一的设置是/,
  /\bthe only setting is\b/i,
  /目前只有\s*`?enabled`?/i,
  /\bcurrently only\s+`?enabled`?/i,
  /无需填写模型(?:或密钥)?/,
  /\bYou do not need to provide a model(?: or API key)?/i,
  /只接受布尔值/,
  /\bOnly a boolean is accepted\b/i,
  /每次验收[^\n]{0,40}都使用当前会话的提供方和模型/,
  /\bEach review \(stop-time or `verify_task`\) uses the current session's provider and model\b/i,
  /请求使用当前会话的提供方和模型/,
  /\bRequests use the current session's provider and model\b/i,
  /使用继承自当前会话的提供方和模型/,
  /\busing the provider and model route inherited from the current session\b/i,
  /不能指定候选、范围、模型或提示词/,
  /\bcannot choose a candidate, scope, model, or prompt\b/i,
  /不能指定模型、范围、候选/,
  /\bcannot choose a model, scope, or candidate\b/i,
]

export const EN_INTRO =
  'Before the main Agent finishes a turn, FortisLoop independently checks your request against the available evidence. If you asked for regression tests and the Agent changed code after running them, the earlier results no longer count.'
export const ZH_INTRO =
  '主 Agent 准备结束一轮任务时，FortisLoop 会独立核对你的要求和执行记录。比如，你要求运行回归测试，Agent 跑完测试后又改了代码。此时，之前的通过记录不能证明最后一次修改也通过了测试。'
export const EN_TAGLINE = 'An independent completion check for DeepSeek Harness.'
export const ZH_TAGLINE = '在 DeepSeek Harness 结束任务前，独立检查交付结果。'
export const EN_DESCRIPTION =
  'Independent, evidence-based completion checks for DeepSeek Harness, with five business verdicts, gap feedback, clarification, and bounded rechecks.'
export const ZH_DESCRIPTION =
  '在 DeepSeek Harness 结束一轮任务前独立核对完成证据，给出五种证据驱动的业务结论，并在有限预算内反馈缺口、请求澄清与复验。'

export const OFFICIAL_REPOSITORY_URL = 'https://github.com/Vikrant-Aleph/DSH-FortisLoop'
export const NPM_PACKAGE_URL = 'https://www.npmjs.com/package/dsh-fortisloop'
export const README_BLOB_BASE_URL = `${OFFICIAL_REPOSITORY_URL}/blob/main/`
export const README_RAW_BASE_URL = 'https://raw.githubusercontent.com/Vikrant-Aleph/DSH-FortisLoop/main/'
export const README_LOGO_URL = `${README_RAW_BASE_URL}assets/fortisloop.svg`
const CURRENT_VERSION = '0.1.1'
const CURRENT_TAG = `v${CURRENT_VERSION}`
const CURRENT_TARBALL = `dsh-fortisloop-${CURRENT_VERSION}.tgz`
const DSH_RANGE = '^0.3.0-alpha.1 || >=0.4.0-alpha.1'
const NODE_RANGE = '^24.22.3 || >=26.13.1'
const OFFICIAL_RELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/${CURRENT_TAG}`
const PREVIOUS_VERSION = '0.1.0'
const PREVIOUS_TAG = `v${PREVIOUS_VERSION}`
const PREVIOUS_RELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/${PREVIOUS_TAG}`

const README_CONTRACT = {
  'README.en.md': {
    other: 'README.md',
    intro: EN_INTRO,
    tagline: EN_TAGLINE,
    foreignTagline: ZH_TAGLINE,
    headings: [
      'Overview',
      'Installation',
      'How the loop changes',
      'What the check looks like',
      'Two entry points, one verification service',
      'Configuration',
      'Turn it off',
      'Cost and privacy',
      'FAQ',
      'Documentation',
    ],
    alt: 'DSH-FortisLoop icon',
    switchLink: `[Chinese](${README_BLOB_BASE_URL}README.md)`,
    statusQuestion: 'Where is the FortisLoop status shown?',
    proactiveQuestion: 'Does `verify_task` show a FortisLoop status row?',
    statusRowTokens: [
      'Reviewing evidence…',
      'Check passed',
      'Incomplete · gaps remain',
      'Unverified · evidence is insufficient',
      'Needs clarification · waiting for your answer',
      'Blocked · needs your input or permission',
      'Independent verification did not complete',
    ],
  },
  'README.md': {
    other: 'README.en.md',
    intro: ZH_INTRO,
    tagline: ZH_TAGLINE,
    foreignTagline: EN_TAGLINE,
    headings: [
      '简介',
      '安装方式',
      '安装前后发生了什么',
      '一次验收的样子',
      '两种验收，共享验收服务',
      '配置',
      '关闭方式',
      '费用与隐私',
      '常见问题',
      '文档导航',
    ],
    alt: 'DSH-FortisLoop 图标',
    switchLink: `[English](${README_BLOB_BASE_URL}README.en.md)`,
    statusQuestion: '在哪里看到 FortisLoop 状态？',
    proactiveQuestion: '`verify_task` 会显示 FortisLoop 状态行吗？',
    statusRowTokens: [
      '正在验收…',
      '验收通过',
      '仍有遗漏 · 需要修复',
      '未验证 · 证据不足',
      '需要澄清 · 等待你的回答',
      '受阻 · 需要你提供条件或权限',
      '独立验收未完成',
    ],
  },
}

const FIGURE_LABELS = {
  'README.en.md': {
    first: [
      'User task',
      'Main Agent decides',
      'Calls a tool?',
      'Run the tool and return its result',
      'Ready to finish',
      'Turn ends',
    ],
    second: [
      'Enabled and eligible?',
      'Not eligible · original flow ends unchanged',
      'Independent check',
      'Check passed',
      'Incomplete · gaps remain',
      'Unverified · evidence is insufficient',
      'Needs clarification · waiting for your answer',
      'Blocked · needs your input or permission',
      'Independent verification did not complete',
      'Feedback gap · main Agent repairs',
      'Feedback and recheck within budget',
      'Failed or could not finish',
      'Meets the request',
    ],
    third: [
      'Hard-to-reverse action',
      'Main Agent calls verify_task directly',
      'no arguments',
      'the pending action is not counted as a gap or missing deliverable',
      'FortisLoop-hosted verification: same verification service and independent verifier subagent',
      'a FortisLoop status row is shown at the tool call',
      'Returns verdict:PASS successfully',
      'still within the original user authorization',
      'Execute the authorized action',
      'Pause · do not act',
      'call verify_task again',
      'Does a later check request changes?',
      'Pause automatic rework',
      'User explicitly consents?',
      'Fix only the described issues',
      'Another publish, deployment, or send needed?',
      'Call verify_task again for incremental recheck after the action',
      'stop-time verification still covers all effective requirements',
      'Separate explicit authorization',
      'never bump the version or republish on your own',
      'Shared 8 reviews and 7 automatic fixes per turn',
      'same-scope coalescing · reliable PASS reuse costs no budget',
      'no automatic steer · main Agent only · prompt does not intercept actual tools',
      'Report the outcome in ordinary conversation',
    ],
    fourth: [
      'Root Agent is ready to finish the current user-task turn',
      'Is the stopping Agent the root Agent?',
      'a subagent or nested subagent finishes on its own',
      'No overall verification',
      'Are related subagents or descendants still working?',
      'running, starting, settling, or external runs',
      'idle resident, completed, failed, or canceled do not block',
      'Defer · no verifier model call',
      'consumes no review or feedback budget',
      'Does the root inbox still hold unprocessed',
      'subagent-settled or agent-message notices',
      'Start one overall verification',
      'based on the root answer, root session, and workspace, not tool or test evidence from the subagents themselves',
      'Wait for DSH settlement notices',
      'Root Agent receives and handles the results',
      'Do new results from related subagents change the evidence during verification?',
      'Discard the stale result',
      'used attempts are not refunded',
      'recheck after the root Agent handles the new results',
      'Overall verification passed',
      'FortisLoop row shown',
      'Apply existing feedback, recheck, and budget rules',
    ],
  },
  'README.md': {
    first: ['用户任务', '主 Agent 决策', '调用工具？', '执行工具并返回结果', '准备结束', '本轮结束'],
    second: [
      '启用且满足验收条件？',
      '不进入验收 · 原流程照常结束',
      '独立验收',
      '验收通过',
      '仍有遗漏 · 需要修复',
      '未验证 · 证据不足',
      '需要澄清 · 等待你的回答',
      '受阻 · 需要你提供条件或权限',
      '独立验收未完成',
      '反馈缺口 · 主 Agent 修复',
      '预算内发反馈并复验',
      '失败或无法完成',
    ],
    third: [
      '难以撤回的操作',
      '主 Agent 直接调用 verify_task',
      '无参数',
      '待执行操作不算遗漏或缺失交付',
      'FortisLoop 托管验收：同一验收服务与独立 verifier 子 Agent',
      '调用工具处显示 FortisLoop 状态行',
      '成功返回 verdict:PASS',
      '且仍在原用户授权内？',
      '执行已授权的操作',
      '暂停 · 不执行操作',
      '再次 verify_task',
      '操作后复查要求修改？',
      '暂停自动返工',
      '用户明确同意？',
      '只修复已说明的问题',
      '需要再次发布、部署或发送？',
      '操作后需要增量复验时再次调用 verify_task',
      '停止时验收仍会覆盖全部有效要求',
      '另行明确授权',
      '不自行升版或重发',
      '共享每轮 8 次验收与 7 条自动修复预算',
      '同范围合流 · 可靠 PASS 复用不计预算',
      '不自动 steer · 仅主 Agent 可用 · 提示词不拦截实际工具',
      '在普通对话中说明结果',
    ],
    fourth: [
      '根 Agent 准备结束当前用户任务轮次',
      '停止的是根 Agent？',
      '子 Agent 或嵌套子 Agent 自己结束',
      '不触发整体验收',
      '相关子 Agent 或后代仍在工作？',
      '空闲驻留、已完成、失败、已取消不阻塞',
      '暂缓 · 不调用验收模型',
      '不消耗验收或反馈次数',
      '根 inbox 仍有未处理的',
      '启动一次整体验收',
      '依据根答复、根会话与工作区，不聚合子 Agent 自己的证据',
      '等待 DSH 结算通知',
      '根 Agent 接收并处理结果',
      '验收期间相关子 Agent 的新结果使依据变化？',
      '丢弃过期结果',
      '已用次数不退',
      '等根 Agent 处理新结果后重新验收',
      '整体验收通过 · 显示 FortisLoop 行',
      '按现有反馈、复验与预算规则处理',
    ],
    foreign: [
      'User task',
      'Main Agent decides',
      'Calls a tool?',
      'Hard-to-reverse action',
      'Main Agent calls',
      'FortisLoop-hosted verification',
      'Is the stopping Agent the root Agent?',
      'Overall verification passed',
    ],
  },
}

function issue(issues, message) {
  issues.push(message)
}

function readText(root, rel) {
  return fs
    .readFileSync(path.join(root, rel), 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
}

function exists(root, rel) {
  return fs.existsSync(path.join(root, rel))
}

/** Lines outside backtick/tilde code fences. */
export function linesOutsideFences(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const result = []
  let fence = null
  for (const line of lines) {
    if (fence === null) {
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(line)
      if (open !== null) {
        fence = { char: open[1][0], length: open[1].length }
        continue
      }
      result.push(line)
      continue
    }
    const close = new RegExp(`^ {0,3}\\${fence.char}{${fence.length},}[ \\t]*$`)
    if (close.test(line)) fence = null
  }
  return result
}

/** Fenced code blocks with their info string and body. */
export function extractFencedBlocks(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let fence = null
  let buffer = []
  for (const line of lines) {
    if (fence === null) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (open === null) continue
      fence = { char: open[1][0], length: open[1].length }
      buffer = []
      blocks.push({ info: open[2].trim(), body: buffer })
      continue
    }
    const close = new RegExp(`^ {0,3}\\${fence.char}{${fence.length},}[ \\t]*$`)
    if (close.test(line)) {
      fence = null
      continue
    }
    buffer.push(line)
  }
  return blocks.map((block) => ({ info: block.info, body: block.body.join('\n').trim() }))
}

/** ATX headings at one level, with inline HTML removed. */
export function headings(markdown, level = 2) {
  const result = []
  for (const line of linesOutsideFences(markdown)) {
    const match = new RegExp(`^ {0,3}#{${level}}(?:[ \\t]+|$)(.*)$`).exec(line)
    if (match === null) continue
    const text = match[1]
      .replace(/#+[ \t]*$/, '')
      .replace(/<[^>]+>/g, '')
      .trim()
    result.push(text)
  }
  return result
}

export function githubSlug(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
}

/** Explicit `<a id>` anchors plus GitHub-style heading slugs. */
export function collectAnchors(markdown) {
  const source = linesOutsideFences(markdown).join('\n')
  const anchors = new Set()
  for (const match of source.matchAll(/<a\s+[^>]*?\bid\s*=\s*["']([^"']+)["'][^>]*>/gi)) anchors.add(match[1])
  for (let level = 1; level <= 6; level += 1) {
    for (const heading of headings(markdown, level)) anchors.add(githubSlug(heading))
  }
  return anchors
}

function stripInlineCode(markdown) {
  return markdown.replace(/`+[^`\n]*`+/g, '')
}

/**
 * Collect Markdown and inline-HTML link/image destinations. Emphasis, badges
 * (a linked image), tables and ordinary links all reduce to `](...)` or HTML
 * src/href attributes.
 */
export function extractLinkDestinations(markdown) {
  const source = stripInlineCode(linesOutsideFences(markdown).join('\n'))
  const destinations = []
  const markdownLink = /\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
  for (const match of source.matchAll(markdownLink)) {
    const destination = (match[1] ?? match[2] ?? '').trim()
    if (destination.length > 0) destinations.push({ kind: 'markdown', destination })
  }
  const htmlLink = /<(?:img|a|source|area)\b[^>]*?\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi
  for (const match of source.matchAll(htmlLink)) {
    const destination = (match[1] ?? match[2] ?? '').trim()
    if (destination.length > 0) destinations.push({ kind: 'html', destination })
  }
  return destinations
}

/** All http(s) URLs outside fenced and inline code, for the no-invented-remote audit. */
export function remoteUrls(markdown) {
  const source = stripInlineCode(linesOutsideFences(markdown).join('\n'))
  return [...new Set(source.match(/https?:\/\/[^\s<>"')]+/g) ?? [])]
}

/** Return obsolete budget claims still present in a text. */
export function findStaleBudgetPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_BUDGET_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) => String(pattern))
}

export function validateStaleBudgetWording(root, files = STALE_BUDGET_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleBudgetPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains superseded budget wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return the superseded below-composer UI phrases still present in a text. */
export function findStaleStatusPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_STATUS_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) => String(pattern))
}

export function validateStaleStatusWording(root, files = STALE_STATUS_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleStatusPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains superseded status-UI wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return retired verifier wiring or timeout claims still present in a text. */
export function findStaleVerifierPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_VERIFIER_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

export function validateStaleVerifierWording(root, files = STALE_STATUS_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleVerifierPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains superseded verifier wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return retired flat-summary activity/privacy phrases still present in a text. */
export function findStaleActivityPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_ACTIVITY_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

export function validateStaleActivityWording(root, files = STALE_STATUS_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleActivityPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains retired activity-disclosure wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return retired pre-release/unreleased-build phrases still present in a text. */
export function findStaleReleasePhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_RELEASE_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

export function validateStaleReleaseWording(root, files = STALE_STATUS_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleReleasePhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains retired pre-release wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return retired action-review tool phrases still present in a text. */
export function findStaleVerifyTaskPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_VERIFY_TASK_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

export function validateStaleVerifyTaskWording(root, files = STALE_STATUS_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleVerifyTaskPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains superseded action-review wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return superseded "only enabled" or unconditional current-session model claims. */
export function findStaleSettingsPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_SETTINGS_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

export function validateStaleSettingsWording(root, files = STALE_STATUS_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleSettingsPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains superseded verification-settings wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return every Han character (U+3400–U+9FFF) in a text. */
export function findHanCharacters(text) {
  return String(text).match(/[\u3400-\u9fff]/g) ?? []
}

/** English translation documents must contain no Han characters. */
export function validateEnglishDocsHaveNoHan(root, files = ENGLISH_DOC_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) {
      issue(issues, `English document is missing: ${file}`)
      continue
    }
    const han = findHanCharacters(readText(root, file))
    if (han.length > 0) {
      issue(issues, `${file} must contain no Han characters (U+3400–U+9FFF), found ${han.length}`)
    }
  }
  return issues
}

/** Check every relative Markdown/HTML destination and fragment in the given files. */
export function validateRelativeLinks(root, files = ALL_DOC_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) {
      issue(issues, `${file} is missing`)
      continue
    }
    const fromDir = path.dirname(path.join(root, file))
    for (const { destination } of extractLinkDestinations(readText(root, file))) {
      if (/^(?:https?:|mailto:|data:|tel:)/i.test(destination) || destination.startsWith('//')) continue
      if (destination.startsWith('#')) {
        const anchor = decodeURIComponent(destination.slice(1))
        if (!collectAnchors(readText(root, file)).has(anchor)) {
          issue(issues, `${file}: in-page anchor #${anchor} does not exist`)
        }
        continue
      }
      const hashIndex = destination.indexOf('#')
      const rawTarget = (hashIndex === -1 ? destination : destination.slice(0, hashIndex)).split('?')[0]
      const rawAnchor = hashIndex === -1 ? null : destination.slice(hashIndex + 1)
      const target = path.resolve(fromDir, decodeURIComponent(rawTarget))
      const relativeTarget = path.relative(root, target)
      if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget)) {
        issue(issues, `${file}: link ${destination} escapes the repository`)
        continue
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        issue(issues, `${file}: link ${destination} does not resolve to a file inside the repository`)
        continue
      }
      if (rawAnchor !== null && fs.statSync(target).isFile()) {
        const anchor = decodeURIComponent(rawAnchor)
        if (!collectAnchors(fs.readFileSync(target, 'utf8')).has(anchor)) {
          issue(issues, `${file}: anchor #${anchor} does not exist in ${rawTarget}`)
        }
      }
    }
  }
  return issues
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Allowlist for README remote URLs. The README pair uses absolute links so
 * the npm package page can load its logo, language switch, badges, and
 * documentation. Repo-root and blob/main links, release pages, the raw logo,
 * static shields badges, and the npm package page are allowed; unrelated
 * origins are rejected.
 */
export function isAllowedReadmeRemoteUrl(url) {
  if (typeof url !== 'string') return false
  if (url.startsWith('https://img.shields.io/badge/')) return true
  if (url === README_LOGO_URL || url === NPM_PACKAGE_URL) return true
  if (url === OFFICIAL_REPOSITORY_URL || url === `${OFFICIAL_REPOSITORY_URL}/`) return true
  if (
    url === `${OFFICIAL_REPOSITORY_URL}/releases` ||
    url.startsWith(`${OFFICIAL_REPOSITORY_URL}/releases/`)
  ) {
    return true
  }
  if (url.startsWith(README_BLOB_BASE_URL)) return true
  return false
}

/**
 * README links and images must stay absolute. Blob/main links must resolve to
 * files in this repository, and fragments must name real anchors on the target
 * so the npm package page and GitHub render the same navigation.
 */
export function validateReadmeAbsoluteLinks(root, file) {
  const issues = []
  const text = readText(root, file)
  for (const { kind, destination } of extractLinkDestinations(text)) {
    if (/^mailto:/i.test(destination)) continue
    if (!/^https?:\/\//i.test(destination)) {
      issue(issues, `${file}: ${kind} link must be an absolute http(s) URL (or mailto): ${destination}`)
      continue
    }
    const hashIndex = destination.indexOf('#')
    const rawAnchor = hashIndex === -1 ? null : destination.slice(hashIndex + 1)
    const withoutAnchor = hashIndex === -1 ? destination : destination.slice(0, hashIndex)
    const rawTarget = withoutAnchor.split('?')[0]
    if (rawTarget === README_LOGO_URL) {
      if (!exists(root, 'assets/fortisloop.svg')) {
        issue(issues, `${file}: logo ${README_LOGO_URL} does not resolve to the bundled asset`)
      }
      continue
    }
    if (!rawTarget.startsWith(README_BLOB_BASE_URL)) continue
    const encodedTarget = rawTarget.slice(README_BLOB_BASE_URL.length)
    let targetPath
    try {
      targetPath = decodeURIComponent(encodedTarget)
    } catch {
      issue(issues, `${file}: link ${destination} has invalid path encoding`)
      continue
    }
    const parts = targetPath.split('/')
    if (
      targetPath.length === 0 ||
      path.isAbsolute(targetPath) ||
      targetPath.includes('\\') ||
      parts.some((part) => part === '' || part === '.' || part === '..')
    ) {
      issue(issues, `${file}: link ${destination} must name a file inside the repository`)
      continue
    }
    const target = path.resolve(root, targetPath)
    const relativeTarget = path.relative(root, target)
    if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget)) {
      issue(issues, `${file}: link ${destination} escapes the repository`)
      continue
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      issue(issues, `${file}: link ${destination} does not resolve to a file inside the repository`)
      continue
    }
    if (rawAnchor !== null) {
      let anchor
      try {
        anchor = decodeURIComponent(rawAnchor)
      } catch {
        issue(issues, `${file}: link ${destination} has invalid anchor encoding`)
        continue
      }
      if (!collectAnchors(fs.readFileSync(target, 'utf8')).has(anchor)) {
        issue(issues, `${file}: anchor #${anchor} does not exist in ${targetPath}`)
      }
    }
  }
  return issues
}

/** Truthful local facts for both READMEs. */
const README_FACT_TOKENS = [
  CURRENT_VERSION,
  CURRENT_TAG,
  CURRENT_TARBALL,
  `${CURRENT_TARBALL}.sha256`,
  OFFICIAL_REPOSITORY_URL,
  NPM_PACKAGE_URL,
  README_BLOB_BASE_URL,
  README_LOGO_URL,
  OFFICIAL_RELEASE_URL,
  PREVIOUS_RELEASE_URL,
  'dsh-fortisloop',
  `dsh-fortisloop@${CURRENT_VERSION}`,
  'v0.1.0-beta.6',
  'v0.1.0-beta.1',
  DSH_RANGE,
  NODE_RANGE,
  '0.3.0-alpha.1',
  '0.3.0-rc.5',
  '0.4.0-alpha.1',
  '0.4.0-rc.1',
  '0.2.x',
  'git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git',
  'cd DSH-FortisLoop',
  'pnpm install --frozen-lockfile',
  'pnpm build',
  'pnpm pack',
  `dsh plugin --profile web add .\\${CURRENT_TARBALL}`,
  `npx @deepseek-ai/dsh plugin --profile web add .\\${CURRENT_TARBALL}`,
  'dsh plugin --profile web add dsh-fortisloop',
  'npx @deepseek-ai/dsh plugin --profile web add dsh-fortisloop',
  'npm registry',
  '`enabled`',
  '`true`',
  '`timeoutMs`',
  '`acceptanceModel`',
  '`acceptanceReasoningEffort`',
  '`off`',
  'assets/fortisloop.svg',
  'docs/DETAIL',
  'docs/usage',
  'docs/architecture',
  'CONTRIBUTING',
  'CHANGELOG',
  'verify_task',
  '`pre-action`',
  '`post-action`',
  '`completion`',
  '`PASS`',
  '`INCOMPLETE`',
  '`UNVERIFIED`',
  '`NEEDS_CLARIFICATION`',
  '`BLOCKED`',
  '`ERROR`',
  '`isError`',
  'PTC',
]

/** README facts required by language, beyond README_FACT_TOKENS. */
const README_LANGUAGE_FACTS = {
  'README.md': [
    '无参数工具 `verify_task`',
    '共享验收服务',
    '与入口无关',
    '不是任务完成',
    '不自动 steer',
    '共享每轮 8 次验收',
    '7 条自动修复反馈',
    '同范围合流',
    '可靠 `PASS` 复用',
    '外部操作状态指纹',
    '仅主 Agent 可用',
    'read/search/shell',
    'run_code',
    '未知第三方工具',
    '`tools` 服务',
    '不拦截工具调用或不可逆操作',
    '明确 `PASS`',
    '原授权',
    '另行明确授权',
    '不得自行升版重发',
    '沉默不是同意',
    '过期结果',
    'subagent-settled',
    'agent-message',
    '不聚合',
    '结算通知',
    '稳定的结束边界触发**一次**整体验收',
    '不会由每个子 Agent 各自触发，也不会重复验收',
    '等待用户回答的本地子 Agent',
    '不会锁住界面，也不构成死锁',
    '`FortisLoop` 状态行',
    '工具结果',
    'goal、schedule、timeline 等只读查询入口',
    '插件 → 添加插件',
    '添加插件',
    '立即启用',
    'npm 镜像',
    '设置 → FortisLoop',
    '跟随当前会话',
    '验收模型',
    '推理强度',
    '按次',
    '验收模型与推理强度',
    '设置页',
  ],
  'README.en.md': [
    'no-argument `verify_task` tool',
    'one verification service',
    'regardless of entry point',
    'not task completion',
    'no automatic steer',
    '8-review limit is shared',
    '7 automatic repair messages',
    'coalesced',
    'Reliable `PASS` reuse',
    'external action state',
    'main Agent only',
    '`tools` service',
    'does not intercept tool calls or hard-to-reverse actions',
    'explicit `PASS`',
    'original authorization',
    'separate explicit authorization',
    'must not bump the version and republish on its own',
    'Silence is not approval',
    'stale result',
    'subagent-settled',
    'agent-message',
    'does not aggregate',
    'Settlement notices are not new user requirements',
    '**one** overall verification',
    'it does not trigger once per subagent and verification is not duplicated',
    'reported as `running` by DSH',
    'does not lock the UI or create a deadlock',
    '`FortisLoop` status row',
    'tool result',
    'read/search/shell',
    'run_code',
    'unknown third-party tools',
    'goal, schedule, and timeline query entry points',
    'Plugins → Add plugin',
    'Add plugin',
    'Enable now',
    'npm mirror',
    'Settings → FortisLoop',
    'follows the current session',
    'acceptance model',
    'reasoning effort',
    'per call',
    'settings page',
  ],
}

function requireTokens(issues, label, text, tokens) {
  for (const token of tokens) {
    if (!text.includes(token)) issue(issues, `${label} is missing ${JSON.stringify(token)}`)
  }
}

/** Structural and content checks for one README (language-dependent). */
export function validateReadme(root, file) {
  const issues = []
  const contract = README_CONTRACT[file]
  if (contract === undefined) return [`${file}: no README contract is defined`]
  const text = readText(root, file)
  const h1 = headings(text, 1)
  if (h1.length !== 1 || h1[0] !== 'DSH-FortisLoop') {
    issue(issues, `${file}: expected exactly one H1 "DSH-FortisLoop", found ${JSON.stringify(h1)}`)
  }
  const h2 = headings(text, 2)
  if (JSON.stringify(h2) !== JSON.stringify(contract.headings)) {
    issue(
      issues,
      `${file}: H2 sequence must be ${JSON.stringify(contract.headings)}, found ${JSON.stringify(h2)}`,
    )
  }

  const overviewIndex = text.indexOf(`## ${contract.headings[0]}`)
  const installationIndex = text.indexOf(`## ${contract.headings[1]}`)
  const loopIndex = text.indexOf(`## ${contract.headings[2]}`)
  const titleArea = overviewIndex === -1 ? '' : text.slice(0, overviewIndex)
  const introIndex = text.indexOf(contract.intro)
  if (introIndex === -1) issue(issues, `${file}: the fixed overview paragraph is missing or edited`)
  const logoIndex = titleArea.indexOf(`src="${README_LOGO_URL}"`)
  const h1Index = titleArea.indexOf('# DSH-FortisLoop')
  const taglineIndex = titleArea.indexOf(contract.tagline)
  const switchIndex = titleArea.indexOf(contract.switchLink)
  const badgeIndex = titleArea.indexOf('https://img.shields.io/badge/')
  if (logoIndex === -1)
    issue(issues, `${file}: the title area must reference the absolute raw logo ${README_LOGO_URL}`)
  if (h1Index === -1) issue(issues, `${file}: H1 is missing from the title area`)
  if (taglineIndex === -1)
    issue(issues, `${file}: the language's main tagline is missing from the title area`)
  if (titleArea.includes(contract.foreignTagline))
    issue(issues, `${file}: title area includes the other language's tagline`)
  if (switchIndex === -1) issue(issues, `${file}: language switch link is missing from the title area`)
  if (badgeIndex === -1) issue(issues, `${file}: truthful badges are missing from the title area`)
  const order = [
    logoIndex,
    h1Index,
    taglineIndex,
    switchIndex,
    badgeIndex,
    overviewIndex,
    introIndex,
    installationIndex,
    loopIndex,
  ]
  for (let i = 1; i < order.length; i += 1) {
    if (order[i - 1] === -1 || order[i] === -1 || order[i - 1] >= order[i]) {
      issue(
        issues,
        `${file}: opening order must be logo, H1, tagline, language switch, badges, Overview, fixed intro, Installation, How the loop changes`,
      )
      break
    }
  }
  if (file === 'README.md') {
    for (const forbidden of [
      'English overview',
      '**English overview**',
      EN_INTRO,
      EN_TAGLINE,
      'Check failed · repair requested',
      '验收未通过 · 已请求修复',
      '未通过 · 已停止干预',
      '未验证 · 已放行原流程',
      'Check passed · latest tests passed',
      'Remediating',
    ]) {
      if (text.includes(forbidden)) {
        issue(
          issues,
          `${file}: the default Chinese README must use Chinese prose without the English block or label ${JSON.stringify(forbidden)}`,
        )
      }
    }
  }
  const logoTag =
    new RegExp(`<img\\b[^>]*\\bsrc="${escapeRegExp(README_LOGO_URL)}"[^>]*>`, 'i').exec(titleArea)?.[0] ?? ''
  if (!new RegExp(`\\balt="${contract.alt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(logoTag)) {
    issue(issues, `${file}: logo alt text must be localized and start with ${JSON.stringify(contract.alt)}`)
  }

  const blocks = extractMermaidBlocks(text)
  if (blocks.length !== DIAGRAMS_PER_README)
    issue(issues, `${file}: expected exactly ${DIAGRAMS_PER_README} mermaid blocks, found ${blocks.length}`)
  if (blocks.length === DIAGRAMS_PER_README) {
    const labels = FIGURE_LABELS[file]
    const figureLabels = [labels.first, labels.second, labels.third, labels.fourth]
    const [first, second, third, fourth] = blocks
    for (const [index, block] of blocks.entries()) {
      if (/\bflowchart\s+TD\b/.test(block) === false)
        issue(issues, `${file}: figure ${index + 1} must be a top-down flowchart`)
      for (const label of figureLabels[index])
        if (!block.includes(label))
          issue(issues, `${file}: figure ${index + 1} is missing node label ${JSON.stringify(label)}`)
      if (file === 'README.en.md' && findHanCharacters(block).length > 0) {
        issue(issues, `${file}: figure ${index + 1} labels must use this page's language only`)
      }
      if (file === 'README.md') {
        for (const token of labels.foreign) {
          if (block.includes(token)) {
            issue(
              issues,
              `${file}: figure ${index + 1} labels must use this page's language only (${JSON.stringify(token)})`,
            )
          }
        }
      }
    }
    for (const token of [
      'classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63',
      'classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447',
    ]) {
      for (const [index, block] of blocks.entries()) {
        if (!block.includes(token))
          issue(issues, `${file}: figure ${index + 1} is missing ${JSON.stringify(token)}`)
      }
    }
    if (!first.includes('class A,B,C,D,E base')) {
      issue(issues, `${file}: figure 1 is missing "class A,B,C,D,E base"`)
    }
    if (!second.includes('class A,B,C,D,E,Q base')) {
      issue(issues, `${file}: figure 2 is missing "class A,B,C,D,E,Q base"`)
    }
    for (const token of [
      'classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46',
      'classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C',
      'class V,F review',
      'class R retry',
      'class I,U,K,L,X,Z endNode',
      'R --> B',
    ]) {
      if (!second.includes(token)) issue(issues, `${file}: figure 2 is missing ${JSON.stringify(token)}`)
    }
    if (
      first.includes('#E2F9F1') ||
      first.includes('#FFF5E3') ||
      first.includes('classDef review') ||
      first.includes('classDef retry')
    ) {
      issue(issues, `${file}: figure 1 must not contain review/remediation styling`)
    }
    for (const [index, block] of [
      [2, second],
      [3, third],
      [4, fourth],
    ]) {
      for (const token of [
        'classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46',
        'classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C',
      ]) {
        if (!block.includes(token))
          issue(issues, `${file}: figure ${index} is missing ${JSON.stringify(token)}`)
      }
    }
    if (second.split('#FFF5E3').length - 1 !== 1)
      issue(issues, `${file}: amber #FFF5E3 must mark only the single remediation loop`)
    for (const token of [
      'class A,B,D,E,F,I,K base',
      'class C review',
      'class H,J,N retry',
      'class G,P,Q,L,M endNode',
      'B --> C[',
      'C --> D{',
      'C -.-> M[',
      'D -->|',
      'E --> F{',
      'F -->',
      'H --> I{',
      'I -->|',
      'J --> K{',
      'K -->|',
      '| Q([',
      '| L([',
      '| P([',
      '| G([',
    ]) {
      if (!third.includes(token)) issue(issues, `${file}: figure 3 is missing ${JSON.stringify(token)}`)
    }
    if (third.split('#FFF5E3').length - 1 !== 1)
      issue(issues, `${file}: figure 3 amber #FFF5E3 must appear only in its retry class definition`)
    for (const token of [
      'class A,B,C,D,G,S,I,K base',
      'class V,P review',
      'class J,R retry',
      'class Z,W endNode',
      'B -->|',
      'C -->|',
      'D -->|',
      'W --> G[',
      'G --> S[',
      'S --> A',
      'V --> I{',
      'I -->|',
      'J --> S',
      'K -->|',
      'R --> A',
      '| Z([',
      '| P([',
    ]) {
      if (!fourth.includes(token)) issue(issues, `${file}: figure 4 is missing ${JSON.stringify(token)}`)
    }
    if (fourth.split('#FFF5E3').length - 1 !== 1)
      issue(issues, `${file}: figure 4 amber #FFF5E3 must appear only in its retry class definition`)
  }

  const remote = remoteUrls(text)
  const badges = remote.filter((url) => url.startsWith('https://img.shields.io/badge/'))
  if (badges.length !== 3)
    issue(issues, `${file}: expected exactly 3 remote badge images, found ${badges.length}`)
  for (const url of remote) {
    if (url.startsWith('https://img.shields.io/badge/')) {
      if (/actions|workflow|CI-/i.test(url))
        issue(issues, `${file}: CI or workflow badges are not allowed: ${url}`)
    } else if (!isAllowedReadmeRemoteUrl(url)) {
      issue(issues, `${file}: unexpected remote URL ${url}`)
    }
  }
  for (const marker of [
    'License-MIT-2366A0',
    'DSH-%5E0.3.0--alpha.1%20%7C%7C%20%3E%3D0.4.0--alpha.1-0A9782',
    'Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0',
  ]) {
    if (!badges.some((url) => url.includes(marker)))
      issue(issues, `${file}: truthful badge ${marker} is missing`)
  }

  requireTokens(issues, file, text, README_FACT_TOKENS)
  requireTokens(issues, file, text, README_LANGUAGE_FACTS[file] ?? [])
  if (!collectAnchors(text).has('disable')) issue(issues, `${file}: the #disable anchor is missing`)
  if (!text.includes(contract.statusQuestion)) {
    issue(issues, `${file}: FAQ must include the question ${JSON.stringify(contract.statusQuestion)}`)
  }
  if (!text.includes(contract.proactiveQuestion)) {
    issue(issues, `${file}: FAQ must include the question ${JSON.stringify(contract.proactiveQuestion)}`)
  }
  for (const token of contract.statusRowTokens) {
    if (!text.includes(token))
      issue(issues, `${file}: the in-reply status-row answer is missing ${JSON.stringify(token)}`)
  }
  if (/\bnpm\s+install\b/.test(text)) {
    issue(issues, `${file}: must not include a bare npm install command; DSH manages the package`)
  }
  issues.push(...validateReadmeAbsoluteLinks(root, file))
  return issues
}

function pairHeadings(root, english, chinese, issues, { compareText = false } = {}) {
  const en = readText(root, english)
  const zh = readText(root, chinese)
  for (const level of [1, 2, 3, 4]) {
    const enHeadings = headings(en, level)
    const zhHeadings = headings(zh, level)
    if (enHeadings.length !== zhHeadings.length) {
      issue(
        issues,
        `${english} / ${chinese}: H${level} heading count differs (${enHeadings.length} vs ${zhHeadings.length})`,
      )
    } else if (compareText && enHeadings.some((heading, index) => heading !== zhHeadings[index])) {
      issue(issues, `${english} / ${chinese}: H${level} heading text must match for this pair`)
    }
  }
}

/** Common code/fact tokens required in both members of a documentation pair. */
const CONTRIBUTING_COMMON = [
  'pnpm verify',
  'pnpm release:verify',
  'pnpm release:preview',
  'pnpm release:publish',
  'pnpm test:docs',
  'pnpm docs:render',
  'pnpm test:host',
  'pnpm test:coverage',
  'pnpm pack:check',
  'pnpm test:release',
  'PUPPETEER_EXECUTABLE_PATH',
  '--require-tag',
  '--out-dir',
  '--verify-tag',
  '--prerelease',
  CURRENT_TAG,
  CURRENT_TARBALL,
  `${CURRENT_TARBALL}.sha256`,
  OFFICIAL_RELEASE_URL,
  PREVIOUS_RELEASE_URL,
  '2026-12-28',
  '2026-12-27',
  '2026-12-26',
  'v0.1.0-beta.1',
  'v0.1.0-beta.6',
  'dist/release',
  '.tmp/release-preview',
  'CHANGELOG.en.md',
  '## [Unreleased]',
  '## [X.Y.Z]',
  '## English',
  'dist/index.js',
  'dist/core/**',
  'conversation.chat.turnTail',
  'conversation.chat.node',
  'visibility',
  'hidden',
  'fortisloop-status-1',
  'fortisloop-status-8',
  'MAX_REVIEW_SLOTS = 8',
  'step/end',
  'boundaries',
  "groupTree: 'turn'",
  'data-fortisloop-status',
  'data-fortisloop-row',
  'data-fortisloop-slot',
  'data-fortisloop-action',
  'tailView',
  'startActivation',
  'timeoutMs',
  'PASS',
  'INCOMPLETE',
  'UNVERIFIED',
  'NEEDS_CLARIFICATION',
  'BLOCKED',
  'inject = []',
  'subagents',
  'spawn',
  'verify_task',
  'ToolDefinition',
  'systemPrompt.section',
  'createVerifierIsolation',
  'deployment:persona-prefix',
  'agent-message',
  'VERIFIER_BLOCKED_TOOL_NAMES',
  'VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS',
  'VERIFIER_BLOCKED_SECTION_NAMES',
  'VERIFIER_BLOCKED_CONTEXT_NAMES',
  'evidence-unified.ts',
  'buildVerificationSnapshot',
  'computeEvidenceFingerprint',
  'canReusePass',
  'detectIrreversibleRequirement',
  'fitRequirementText',
  'selectVerificationTaskTurns',
  'selectVerificationTaskEvents',
  'summarizeVerificationScope',
  'evidence-unified.test.ts',
  'coordinator.test.ts',
  'readTaskWorkspaceState',
  'read/search/shell',
  'run_code',
  'previousFindings',
  'truncated',
  'complete: true',
  'cua_run_code',
  'timeline_pull',
  'timeline_read',
  'team_task_get',
  'list_agents',
  'wait_agent',
  'timeline_tree',
  'timeline_tasks',
  'isError',
  'tool/result',
  'toolCallId',
  'settled',
  'VERIFY_TASK_SYSTEM_PROMPT',
  'VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT',
  'VERIFY_TASK_TOOL_DESCRIPTION',
  'fortisloop-action-status',
  'tool/ptc-dispatch-start',
  'tool/ptc-dispatch',
  'subCallId',
  'ptcDispatchOrder',
  'fortisloop-action-review.test.ts',
  'isolation.test.ts',
  'fortisloop-subagent-gate.test.ts',
  'invalid-json',
  'steer-failed',
  'FortisLoop review metrics',
  'FortisLoop main flow usage',
  'fortisloop-review',
  'pre-action',
  'post-action',
  'completion',
  'EvidenceFingerprint',
  'EvidencePassBaseline',
  'ReviewCoordinator',
  'ReviewFlight',
  'scopeKey',
  'not-started',
  'evaluatePassiveGate',
  'rootOf',
  'listDescendants',
  'subagent/start',
  'subagent/end',
  'subagent-settled',
  'subagent/catalog',
  'isCurrent',
  'invalidateInFlight',
  'childId',
  'taskTurns',
  'Status:',
  'Attempt: n/8',
  '12,000',
  'acceptanceModel',
  'acceptanceReasoningEffort',
  '.volatile()',
  'tests/unit/acceptance-settings.test.ts',
  'tests/unit/client-settings.test.ts',
  'settings.section',
  'configForms',
  'modelDirectories',
  'settings.mutate',
  'whileServed',
  'verifier-selection.ts',
  'verifierKey',
  'verifier-changed',
  'prepareVerifierSelection',
  'agentOptions',
  'reasoningEffort: undefined',
  "ctx.configForms.get('fortisloop')",
]

const CONTRIBUTING_LANGUAGE = {
  'CONTRIBUTING.md': [
    '当前宿主套件共 4 个文件',
    '四张本地化 Mermaid 图',
    '八张 PNG',
    '五字段',
    '可靠 `PASS` 复用',
    '不自动 steer',
    '仅主 Agent 可用',
    '阶段与入口无关',
    '同范围合流',
    '共享验收服务与预算',
    'goal/schedule/timeline 只读查询入口',
    '验收模型/推理强度与设置页',
  ],
  'CONTRIBUTING.en.md': [
    'current host suite has 4 files',
    'four localized Mermaid diagrams',
    'eight PNGs',
    'five fields',
    'reliable `PASS` reuse',
    'no automatic steer',
    'main-Agent-only',
    'stage independent of entry',
    'same-scope coalescing',
    'shared verification service and budget',
    'goal/schedule/timeline read-only query entry points',
    'acceptance model/reasoning-effort and the settings page',
  ],
}

const USAGE_COMMON = [
  CURRENT_VERSION,
  CURRENT_TAG,
  CURRENT_TARBALL,
  `${CURRENT_TARBALL}.sha256`,
  OFFICIAL_REPOSITORY_URL,
  NPM_PACKAGE_URL,
  'dsh-fortisloop',
  `dsh-fortisloop@${CURRENT_VERSION}`,
  OFFICIAL_RELEASE_URL,
  PREVIOUS_RELEASE_URL,
  '2026-12-28',
  '2026-12-27',
  '2026-12-26',
  'v0.1.0-beta.1',
  'v0.1.0-beta.2',
  'v0.1.0-beta.3',
  'v0.1.0-beta.4',
  'v0.1.0-beta.5',
  'v0.1.0-beta.6',
  DSH_RANGE,
  NODE_RANGE,
  '0.3.0-alpha.1',
  '0.3.0-rc.1',
  '0.3.0-rc.5',
  '0.4.0-alpha.1',
  '0.4.0-rc.1',
  '0.2.x',
  `dsh plugin --profile web add .\\${CURRENT_TARBALL}`,
  'dsh plugin --profile web add dsh-fortisloop',
  'npx @deepseek-ai/dsh plugin --profile web add dsh-fortisloop',
  'npm registry',
  'enabled',
  'timeoutMs',
  '`acceptanceModel`',
  '`acceptanceReasoningEffort`',
  '`off`',
  'reviewing',
  'passed',
  'incomplete',
  'unverified',
  'needs-clarification',
  'blocked',
  'error',
  'detail',
  'code',
  'activities',
  'inject = []',
  'subagents',
  'spawn',
  'verify_task',
  'pre-action',
  'post-action',
  'completion',
  'incremental',
  'full',
  'PTC',
  'scope',
  'irreversible',
  'objectiveEvidence',
  'workspaceChanges',
  'artifacts',
  'deliverable',
  'priorClarifications',
  'previousFindings',
  'truncated',
  'read/search/shell',
  'run_code',
  'PASS',
  'INCOMPLETE',
  'UNVERIFIED',
  'NEEDS_CLARIFICATION',
  'BLOCKED',
  'isError',
  'trigger',
  'callId',
  'subCallId',
  `trigger: 'action'`,
  'FortisLoop',
  'FortisLoop review metrics',
  'FortisLoop review cache summary',
  'FortisLoop main flow usage',
  'invalid-json',
  'invalid-verdict',
  'steer-failed',
  'request-failed',
  'truncated-output',
  'exitCode',
  'subagent-settled',
  'agent-message',
  'running',
  'isCurrent()',
  'GitHub Release',
  'python -m pytest',
  'gh api',
]

const USAGE_LANGUAGE = {
  'docs/usage.md': [
    'GitHub 预发布版',
    '最多 8 次验收',
    '7 条自动修复反馈',
    '没有插件设置的超时或截止时间',
    '暂缓',
    '过期结果',
    '空闲驻留',
    '不消耗',
    '结算通知',
    '中间处理轮次',
    '共享每轮 8 次验收',
    '可靠 `PASS` 复用',
    '同范围合流',
    '指纹',
    '不自动 steer',
    '`steerCount`',
    '`tools` 服务',
    '不带 `code`',
    '固定 `detail`',
    '多 Agent 门控',
    '稳定的结束边界触发**一次**整体验收',
    '不会由每个子 Agent 各自触发，也不会重复验收',
    '也不构成死锁',
    '跨项目运行时隔离尚未实测',
    '不是项目或文件访问沙箱',
    '按需 skill',
    '未知第三方工具',
    '截断本身不会自动导致验收失败',
    '插件 → 添加插件',
    '添加插件',
    '立即启用',
    'npm 镜像',
    '验收模型',
    '推理强度',
    '设置 → FortisLoop',
    '跟随当前会话',
    '全部清除',
    '按次',
  ],
  'docs/usage.en.md': [
    'GitHub prerelease',
    'up to 8 reviews',
    '7 automatic repair messages',
    'no plugin-imposed timeout or deadline',
    'deferred',
    'stale result',
    'Idle resident',
    'consumes no',
    'settlement',
    'intermediate root handling turns',
    'shares the 8-review limit per turn',
    'reliable `PASS` reuse',
    'same-scope coalescing',
    'fingerprint',
    'does not steer automatically',
    '`steerCount`',
    '`tools` service',
    'without `code`',
    'fixed `detail`',
    'multi-Agent gate',
    'only at the stable finish boundary',
    'it does not trigger once per subagent and is not duplicated',
    'or create a deadlock',
    'cross-project runtime isolation has not been tested',
    'not a project or file-access sandbox',
    'What does `verify_task` do?',
    'read/search/shell',
    'run_code',
    'unknown third-party tools',
    'on-demand skills',
    'Truncation does not itself fail a review',
    'goal, schedule, and timeline query entry points',
    'Plugins → Add plugin',
    'Add plugin',
    'Enable now',
    'npm mirror',
    'Acceptance model',
    'Reasoning effort',
    'Settings → FortisLoop',
    'Follow current session',
    'Clear both',
    'Saved but currently unavailable',
    'per call',
  ],
}

const ARCHITECTURE_COMMON = [
  'MAX_REVIEWS_PER_TASK = 8',
  'MAX_STEERS_PER_TASK = 7',
  'VERIFIER_SYSTEM_PROMPT',
  'REVIEW_SYSTEM_PROMPT',
  'buildVerifierUserMessage',
  'buildVerifierPrompt',
  'buildEvidenceMessage',
  'startActivation',
  'subagent/catalog',
  'temperature',
  'maxTokens',
  'fortisloop-review',
  'timeoutMs',
  'PASS',
  'INCOMPLETE',
  'UNVERIFIED',
  'NEEDS_CLARIFICATION',
  'BLOCKED',
  'ERROR',
  'summary',
  'evidence',
  'issues',
  'clarifications',
  'missing',
  'incorrect',
  'unverified',
  'blocked',
  'requirement',
  'finding',
  'suggestion',
  'question',
  'reason',
  'options',
  'recommendation',
  'MAX_VERIFICATION_EVIDENCE_RECORDS = 96',
  'MAX_VERIFICATION_EVIDENCE_CHARS = 48_000',
  'MAX_VERIFICATION_WORKSPACE_CHANGES = 32',
  '600',
  '500',
  '200',
  'priorClarifications',
  'previousFindings',
  'truncated',
  'EvidenceTruncation',
  'unresolvedFindings',
  'requirements',
  'context',
  'objectiveEvidence',
  'workspaceChanges',
  'artifacts',
  'deliverable',
  'testOutcome',
  'exitCode',
  'testCounts',
  'errors',
  'changes',
  'ask_user_question',
  'user-question-reply',
  'sessionProjections',
  'userQuestions',
  'inject = []',
  'subagents',
  'spawn',
  'verify_task',
  'ToolDefinition',
  'systemPrompt.section',
  'VERIFY_TASK_TOOL_NAME',
  'VERIFY_TASK_TOOL_DESCRIPTION',
  'VERIFY_TASK_OUTPUT_SCHEMA',
  'validateVerifyTaskArgs',
  'turnForVerifyTaskCall',
  'registerVerifyTaskTool',
  'registerVerifyTaskPrompt',
  'VERIFY_TASK_SYSTEM_PROMPT',
  'VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT',
  'fortisloop-verify-task',
  'deployment:persona-prefix',
  'agent-message',
  'runtime-context',
  'VERIFIER_BLOCKED_TOOL_NAMES',
  'VERIFIER_BLOCKED_SECTION_NAMES',
  'VERIFIER_BLOCKED_CONTEXT_NAMES',
  'VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS',
  'agent-instructions',
  'skill-catalog',
  'time-context',
  'goal',
  'todo-reminder',
  'timeline-priority',
  'plan-mode',
  'harness:identity',
  'deployment:persona-suffix',
  'behavior:progress-updates',
  'team:policy',
  'timeline:planning',
  'harness:source',
  'app:web-surface',
  'mcp-resource-servers',
  'tool:write',
  'timeline:state',
  'timeline:maintenance',
  'subagent:identity',
  'tool:subagent:depth',
  'tool:subagent_fork:depth',
  'fortisloop-*',
  'createVerifierIsolation',
  'isError',
  'fortisloop-action-status',
  'tool/call',
  'tool/result',
  'tool/ptc-dispatch-start',
  'tool/ptc-dispatch',
  'toolCallId',
  'subCallId',
  'ptcDispatchOrder',
  'settled',
  'trigger',
  'callId',
  'FortisLoop review metrics',
  'FortisLoop main flow usage',
  'requests=unknown',
  'latencyMs=unknown',
  'cacheReadTokens',
  'cacheWriteTokens',
  'uncachedInputTokens',
  'outputTokens',
  'attempt',
  'unknown',
  'conversation.chat.node',
  'conversation.chat.turnTail',
  'uiConversation',
  'MAX_RETAINED_STATUSES_PER_SESSION = 32',
  'MAX_STATUS_ACTIVITIES = 64',
  'api/fortisloop.status?sessionId=<id>&turn=<n>',
  '@deepseek-ai/dsh-client-ui-chat',
  'dsh.client.inject',
  'dsh.client.external',
  '@deepseek-ai/dsh-client-ui-primitives/client',
  'IconThinkOutlineRegular',
  'IconApiOutlineRegular',
  '800 ms',
  'hidden',
  'visibility',
  'activities',
  "groupTree: 'turn'",
  'data-fortisloop-status',
  'fortisloop-status-1',
  'fortisloop-status-8',
  'MAX_REVIEW_SLOTS = 8',
  'step/end',
  'boundaries',
  'data-fortisloop-slot',
  'tailView',
  'data-fortisloop-action',
  'completionHistory',
  'listDescendants',
  'rootOf',
  'subagent/start',
  'subagent/end',
  'subagent-settled',
  'isCurrent',
  'invalidateInFlight',
  'childId',
  'randomUUID',
  'starting',
  'settling',
  'idle',
  'nextStep',
  'nextTurn',
  'local: false',
  'taskTurns',
  'ReviewCoordinator',
  'ReviewFlight',
  'scopeKey',
  'attachActiveWaiter',
  'seal()',
  'confirm(true)',
  'initiator',
  'ReviewResolution',
  'canReusePass',
  'not-started',
  'requestReview',
  'handleVerifyTask',
  'handleTurnStopping',
  'evaluatePassiveGate',
  'verifyWithHost',
  'VerificationStage',
  'VerificationMode',
  'ReviewScope',
  'taskKey',
  'requirementIds',
  'boundarySeq',
  'sinceSeq',
  'focus',
  'EvidenceFingerprint',
  'requirementRevision',
  'evidenceRevision',
  'cacheable',
  'blockers',
  'EvidencePassBaseline',
  'RecentPassEntry',
  'WorkspaceState',
  'IrreversibleState',
  'VerificationSnapshotInput',
  'EvidenceFileChange',
  'RequirementRecord',
  'collectRequirementHistory',
  'buildEvidenceSnapshot',
  'pre-action',
  'post-action',
  'completion',
  'incremental',
  'full',
  'buildVerificationSnapshot',
  'computeEvidenceFingerprint',
  'detectIrreversibleRequirement',
  'fitRequirementText',
  'selectVerificationTaskTurns',
  'selectVerificationTaskEvents',
  'summarizeVerificationScope',
  'evidence-unified.ts',
  'allowSameWindow',
  'readTaskWorkspaceState',
  'MAX_TASK_WORKSPACE_PATHS = 64',
  'MAX_TASK_WORKSPACE_BYTES = 8 MiB',
  'MAX_TASK_WORKSPACE_READ_MS = 3_000',
  'workspace-coverage-unknown',
  'workspace-coverage-incomplete',
  'read/search/shell',
  'run_code',
  'complete: true',
  'get_goal',
  'schedule_list',
  'schedule_view',
  'timeline_pull',
  'timeline_read',
  'team_task_list',
  'team_task_get',
  'list_agents',
  'list_subagent_models',
  'wait_agent',
  'timeline_tree',
  'timeline_tasks',
  'cua_run_code',
  'classifyStrict',
  'python -m pytest',
  'gh api',
  'goal/schedule/timeline',
  'acceptanceModel',
  'acceptanceReasoningEffort',
  '.volatile()',
  'parseVerifierSettings',
  'resolveConfig',
  'verifier-selection.ts',
  'prepareVerifierSelection',
  'prepareVerifier',
  'agentOptions',
  'reasoningEffort',
  'reasoningEffort: undefined',
  'verifierKey',
  'verifier-changed',
  'configForms',
  'settings.section',
  'settings.mutate',
  'whileServed',
  'acceptance-settings',
  "ctx.configForms.get('fortisloop')",
  'DSH ConfigEditor',
]

const ARCHITECTURE_LANGUAGE = {
  'docs/architecture.md': [
    '不声称完美语义改写',
    '只实证于开发依赖固定的 DSH `0.3.0-rc.5`',
    '不合并子 Agent 自己的工具与测试记录',
    '中间即使只有结算通知、没有 requirement entry 的根 Agent 处理轮次',
    '门控不可用时不会阻止本次验收结果继续裁决',
    '不设置验收超时或截止时间',
    '请只处理上述未解决的需求',
    '先验证现有实现',
    '请用用户的语言一次问清尚未回答的关键问题',
    '连续 `taskTurns`',
    '验收返回后会重跑门控查询',
    '截断本身不自动导致失败',
    '不主动读取项目指导',
    '绝不发布 `PASS`',
    '验收模型与推理强度设置',
    '显式设置的强度不再有继承回退',
    '不换用会话模型',
  ],
  'docs/architecture.en.md': [
    'does not claim perfect semantic rewriting',
    'Empirically verified only on DSH `0.3.0-rc.5`',
    "does not merge the subagents' own tool or test records",
    'an intermediate root handling turn with only settlement notices and no requirement entry still contributes its root tool, change, and test records',
    'an unavailable gate does not block ruling on the returned verdict',
    'the plugin imposes no verification timeout or deadline',
    'Address only the unresolved requirements above',
    'Verify the existing implementation first',
    'Ask the user the unanswered key questions once',
    'contiguous `taskTurns`',
    'after verification returns, the gate query runs again',
    'Truncation does not itself fail a review',
    'does not proactively read project guidance',
    'never publishing `PASS`',
    'Acceptance model and reasoning effort settings',
    'An explicitly set effort has no inheritance fallback',
    'does not switch to the session model',
  ],
}

const DETAIL_COMMON = [
  DSH_RANGE,
  NODE_RANGE,
  '^0.3.0-alpha.1 || 0.4.0-alpha.1',
  '0.3.0-alpha.1',
  '0.3.0-rc.1',
  '0.3.0-rc.5',
  '0.4.0-alpha.1',
  '0.4.0-rc.1',
  'v0.1.0-beta.6',
  'verify_task',
  'pre-action',
  'post-action',
  'completion',
  'PASS',
  'INCOMPLETE',
  'UNVERIFIED',
  'BLOCKED',
  'FortisLoop',
  'subagents',
  'spawn',
  'tools',
  'enabled: false',
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.cursorrules',
  'read/search/shell',
  'run_code',
  'acceptanceModel',
  'acceptanceReasoningEffort',
  '`off`',
]

const DETAIL_LANGUAGE = {
  'docs/DETAIL.md': [
    '不是文件、只读或项目沙箱',
    '跨项目运行时隔离未实测',
    '不自动 steer',
    '`FortisLoop` 状态行',
    '不是任务完成',
    '五字段',
    '可靠 `PASS` 可以复用',
    '同任务同范围',
    '合流',
    '验收服务',
    '子 Agent 的结算结果',
    '按需 skill',
    '未知第三方工具',
    'goal/schedule/timeline 只读查询入口',
    '设置 → FortisLoop',
    '验收模型',
    '推理强度',
  ],
  'docs/DETAIL.en.md': [
    'not a file, read-only, or project sandbox',
    'cross-project runtime isolation has not been tested',
    'does not steer automatically',
    '`FortisLoop` status row',
    'not task completion',
    'five-field',
    'reliable `PASS` can be reused',
    'coalesce',
    'one verification service',
    'subagent settlement results',
    'on-demand skills',
    'unknown third-party tools',
    'goal/schedule/timeline read-only query entry points',
    'Settings → FortisLoop',
    'acceptance model',
    'reasoning effort',
  ],
}

/** Heading counts, top language switch, and synchronized facts for the doc pairs. */
export function validateBilingualPairs(root, pairs = BILINGUAL_PAIRS) {
  const issues = []
  for (const [english, chinese] of pairs) {
    if (!exists(root, english) || !exists(root, chinese)) {
      issue(issues, `missing bilingual pair member: ${english} / ${chinese}`)
      continue
    }
    pairHeadings(root, english, chinese, issues)
    const enText = readText(root, english)
    const zhText = readText(root, chinese)
    let enTarget = path.relative(path.dirname(english), chinese).split(path.sep).join('/')
    let zhTarget = path.relative(path.dirname(chinese), english).split(path.sep).join('/')
    if (english === 'README.en.md' && chinese === 'README.md') {
      enTarget = `${README_BLOB_BASE_URL}README.md`
      zhTarget = `${README_BLOB_BASE_URL}README.en.md`
    }
    const enSwitch = `English | [Chinese](${enTarget})`
    const zhSwitch = `简体中文 | [English](${zhTarget})`
    if (!enText.slice(0, 900).includes(enSwitch))
      issue(issues, `${english}: top language switch must be ${JSON.stringify(enSwitch)}`)
    if (!zhText.slice(0, 900).includes(zhSwitch))
      issue(issues, `${chinese}: top language switch must be ${JSON.stringify(zhSwitch)}`)
    const commands = (text) =>
      extractFencedBlocks(text).filter((block) => ['powershell', 'sh', 'yaml'].includes(block.info))
    if (JSON.stringify(commands(enText)) !== JSON.stringify(commands(zhText))) {
      issue(issues, `${english} / ${chinese}: command and config blocks must match in both languages`)
    }
  }

  const enContributing = readText(root, 'CONTRIBUTING.en.md')
  const zhContributing = readText(root, 'CONTRIBUTING.md')
  requireTokens(issues, 'CONTRIBUTING.en.md', enContributing, CONTRIBUTING_COMMON)
  requireTokens(issues, 'CONTRIBUTING.md', zhContributing, CONTRIBUTING_COMMON)
  requireTokens(issues, 'CONTRIBUTING.en.md', enContributing, CONTRIBUTING_LANGUAGE['CONTRIBUTING.en.md'])
  requireTokens(issues, 'CONTRIBUTING.md', zhContributing, CONTRIBUTING_LANGUAGE['CONTRIBUTING.md'])
  for (const stale of ['`files` includes `dist`', '`files` 包含 `dist`']) {
    if (enContributing.includes(stale) || zhContributing.includes(stale)) {
      issue(issues, `CONTRIBUTING pair still says the whole dist directory is shipped: ${stale}`)
    }
  }

  const enUsage = readText(root, 'docs/usage.en.md')
  const zhUsage = readText(root, 'docs/usage.md')
  requireTokens(issues, 'docs/usage.en.md', enUsage, USAGE_COMMON)
  requireTokens(issues, 'docs/usage.md', zhUsage, USAGE_COMMON)
  requireTokens(issues, 'docs/usage.en.md', enUsage, USAGE_LANGUAGE['docs/usage.en.md'])
  requireTokens(issues, 'docs/usage.md', zhUsage, USAGE_LANGUAGE['docs/usage.md'])
  const enArchitecture = readText(root, 'docs/architecture.en.md')
  const zhArchitecture = readText(root, 'docs/architecture.md')
  requireTokens(issues, 'docs/architecture.en.md', enArchitecture, ARCHITECTURE_COMMON)
  requireTokens(issues, 'docs/architecture.md', zhArchitecture, ARCHITECTURE_COMMON)
  requireTokens(
    issues,
    'docs/architecture.en.md',
    enArchitecture,
    ARCHITECTURE_LANGUAGE['docs/architecture.en.md'],
  )
  requireTokens(issues, 'docs/architecture.md', zhArchitecture, ARCHITECTURE_LANGUAGE['docs/architecture.md'])

  const enDetail = readText(root, 'docs/DETAIL.en.md')
  const zhDetail = readText(root, 'docs/DETAIL.md')
  requireTokens(issues, 'docs/DETAIL.en.md', enDetail, DETAIL_COMMON)
  requireTokens(issues, 'docs/DETAIL.md', zhDetail, DETAIL_COMMON)
  requireTokens(issues, 'docs/DETAIL.en.md', enDetail, DETAIL_LANGUAGE['docs/DETAIL.en.md'])
  requireTokens(issues, 'docs/DETAIL.md', zhDetail, DETAIL_LANGUAGE['docs/DETAIL.md'])
  return issues
}

/** SVG brand asset, WebP icon, locale metadata, and manifest checks for the delivered package. */
export function validateMetadataAndAssets(root) {
  const issues = []
  const svg = 'assets/fortisloop.svg'
  if (!exists(root, svg)) {
    issue(issues, `${svg} is missing`)
  } else {
    const bytes = fs.statSync(path.join(root, svg)).size
    const text = fs.readFileSync(path.join(root, svg), 'utf8')
    try {
      validateSvg(text, svg)
    } catch (error) {
      issue(issues, `${svg}: ${error.message}`)
    }
    if (bytes > 256 * 1024) issue(issues, `${svg} exceeds the 256 KiB asset limit (${bytes} bytes)`)
    for (const color of ['#2366A0', '#0A9782'])
      if (!text.includes(color)) issue(issues, `${svg} is missing brand color ${color}`)
    if (!/viewBox="25 31 560 560"/.test(text) || !/width="560"/.test(text) || !/height="560"/.test(text)) {
      issue(issues, `${svg} must use the 560x560 DSH-FortisLoop canvas at viewBox 25 31 560 560`)
    }
    if (!/<title id="name">DSH-FortisLoop<\/title>/.test(text))
      issue(issues, `${svg} must carry the DSH-FortisLoop title (id name)`)
    if (!/\brole="img"/.test(text) || !/\baria-labelledby="name"/.test(text))
      issue(issues, `${svg} must expose role img and aria-labelledby name`)
    for (const id of ['body', 'fin', 'ribbon-tail'])
      if (!text.includes(`id="${id}"`)) issue(issues, `${svg} is missing the ${id} path`)
    if (/<(?:text|script|style|image|foreignObject)\b/i.test(text)) {
      issue(issues, `${svg} must not embed text, scripts, styles, or images`)
    }
    if (/\b(?:href|src)\s*=\s*["'](?:https?:|data:|\/\/)/i.test(text) || /url\(\s*["']?https?:/i.test(text)) {
      issue(issues, `${svg} must not reference remote resources`)
    }
  }

  const icon = 'icon.webp'
  if (!exists(root, icon)) {
    issue(issues, `${icon} is missing`)
  } else {
    const bytes = fs.statSync(path.join(root, icon)).size
    if (bytes > 256 * 1024) issue(issues, `${icon} exceeds the 256 KiB icon limit (${bytes} bytes)`)
    try {
      const info = validateWebp(fs.readFileSync(path.join(root, icon)), icon)
      if (!info.hasAlpha) issue(issues, `${icon} must preserve its transparent alpha channel`)
      if (info.width !== 1254 || info.height !== 1254) {
        issue(issues, `${icon} must be 1254x1254; found ${info.width}x${info.height}`)
      }
    } catch (error) {
      issue(issues, `${icon}: ${error.message}`)
    }
  }
  for (const lang of ['en', 'zh']) {
    if (!exists(root, `locale/${lang}.json`)) {
      issue(issues, `locale/${lang}.json is missing`)
      continue
    }
    let parsed
    try {
      parsed = JSON.parse(readText(root, `locale/${lang}.json`))
    } catch (error) {
      issue(issues, `locale/${lang}.json is not valid JSON: ${error.message}`)
      continue
    }
    const meta = parsed?.meta
    if (meta?.title !== 'DSH-FortisLoop')
      issue(issues, `locale/${lang}.json meta.title must be DSH-FortisLoop`)
    const description = lang === 'en' ? EN_DESCRIPTION : ZH_DESCRIPTION
    if (meta?.description !== description)
      issue(issues, `locale/${lang}.json meta.description must be the fixed task-book copy`)
    const detail = lang === 'en' ? 'docs/DETAIL.en.md' : 'docs/DETAIL.md'
    if (meta?.detail !== detail) issue(issues, `locale/${lang}.json meta.detail must be ${detail}`)
    if (!exists(root, detail)) issue(issues, `${detail} named by locale/${lang}.json is missing`)
    if (
      meta?.detail !== undefined &&
      (!fs.statSync(path.join(root, detail)).isFile() ||
        fs.statSync(path.join(root, detail)).size > 1024 * 1024)
    ) {
      issue(issues, `${detail} must be a regular file under 1 MiB`)
    }
  }
  for (const detail of ['docs/DETAIL.en.md', 'docs/DETAIL.md']) {
    if (!exists(root, detail)) continue
    const text = readText(root, detail)
    if (text.length < 200 || text.length > 10_000)
      issue(issues, `${detail} must stay a concise plugin detail page`)
    if (/!\[|<img\b/.test(text)) issue(issues, `${detail} must be text-only (no feature image is packaged)`)
    if (!text.includes(DSH_RANGE) || !text.includes('0.3.0-alpha.1')) {
      issue(issues, `${detail} must state the forward-compatible DSH range and minimum 0.3.0-alpha.1`)
    }
  }
  if (exists(root, 'package.json')) {
    const pkg = JSON.parse(readText(root, 'package.json'))
    if (pkg.name !== 'dsh-fortisloop') issue(issues, 'package.json name must be dsh-fortisloop')
    if (pkg.version !== CURRENT_VERSION)
      issue(issues, `package.json version must be the current release ${CURRENT_VERSION}`)
    if (pkg.engines?.node !== NODE_RANGE) issue(issues, `package.json engines.node must be ${NODE_RANGE}`)
    if (pkg.engines?.dsh !== DSH_RANGE) issue(issues, `package.json engines.dsh must be ${DSH_RANGE}`)
    if (pkg.packageManager !== 'pnpm@11.28.5')
      issue(issues, 'package.json packageManager must be pnpm@11.28.5')
    if (pkg.license !== 'MIT') issue(issues, 'package.json license must be MIT')
    if (pkg.exports?.['./icon'] !== './icon.webp')
      issue(issues, 'package.json ./icon export must point to ./icon.webp')
    if (pkg.exports?.['./locale/*.json'] !== './locale/*.json')
      issue(issues, 'package.json locale export is missing')
    if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml')
      issue(issues, 'package.json dsh.bundle.patch must be ./cordis.patch.yml')
    if (JSON.stringify(pkg.dsh?.client?.inject) !== JSON.stringify(['@deepseek-ai/dsh-client-ui-chat'])) {
      issue(issues, 'package.json dsh.client.inject must be ["@deepseek-ai/dsh-client-ui-chat"]')
    }
    if (
      JSON.stringify(pkg.dsh?.client?.external) !==
      JSON.stringify(['@deepseek-ai/dsh-client-ui-primitives/client'])
    ) {
      issue(
        issues,
        'package.json dsh.client.external must be ["@deepseek-ai/dsh-client-ui-primitives/client"]',
      )
    }
    for (const required of [
      'dist/index.js',
      'dist/core/**',
      'client/client.js',
      'cordis.patch.yml',
      'locale/*.json',
      ...ALL_DOC_FILES,
      'eval/offline/results.json',
      'eval/offline-evaluate.mjs',
      'assets/fortisloop.svg',
      'icon.webp',
      'LICENSE',
    ]) {
      if (!Array.isArray(pkg.files) || !pkg.files.includes(required))
        issue(issues, `package.json files is missing ${required}`)
    }
    if (Array.isArray(pkg.files) && pkg.files.includes('dist')) {
      issue(issues, 'package.json files must not ship the whole dist directory')
    }
  } else {
    issue(issues, 'package.json is missing')
  }
  for (const changelog of ['CHANGELOG.en.md', 'CHANGELOG.md']) {
    if (!exists(root, changelog)) issue(issues, `${changelog} is missing`)
  }
  return issues
}

/** Run every documentation check. Returns an array of human-readable issues. */
export function validateDocs(root) {
  const issues = []
  for (const file of DOC_FILES) if (!exists(root, file)) issue(issues, `${file} is missing`)
  for (const file of ['assets/fortisloop.svg', 'icon.webp', 'locale/en.json', 'locale/zh.json']) {
    if (!exists(root, file)) issue(issues, `${file} is missing`)
  }
  for (const readme of ['README.en.md', 'README.md']) {
    if (exists(root, readme)) issues.push(...validateReadme(root, readme))
  }
  issues.push(...validateBilingualPairs(root))
  issues.push(...validateRelativeLinks(root))
  issues.push(...validateMetadataAndAssets(root))
  issues.push(...validateStaleBudgetWording(root))
  issues.push(...validateStaleStatusWording(root))
  issues.push(...validateStaleVerifierWording(root))
  issues.push(...validateStaleActivityWording(root))
  issues.push(...validateStaleReleaseWording(root))
  issues.push(...validateStaleVerifyTaskWording(root))
  issues.push(...validateStaleSettingsWording(root))
  issues.push(...validateEnglishDocsHaveNoHan(root))
  return issues
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: node scripts/validate-docs.mjs',
      '',
      'Checks the README contract, bilingual pairs, relative links and anchors, locale metadata,',
      'package manifest facts, the SVG brand asset, and the WebP icon. It does not render Mermaid; run',
      'node scripts/render-diagrams.mjs (pnpm docs:render) for that.',
      '',
    ].join('\n'),
  )
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printHelp()
    return
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const issues = validateDocs(root)
  if (issues.length > 0) {
    for (const problem of issues) process.stderr.write(`docs: ${problem}\n`)
    process.stderr.write(`docs: FAILED with ${issues.length} issue(s)\n`)
    process.exitCode = 1
    return
  }
  process.stdout.write(
    `docs: OK — ${ALL_DOC_FILES.length} bilingual documents, relative links and anchors, metadata, and brand assets validated\n`,
  )
}

const invokedAsScript =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (invokedAsScript) {
  await main().catch((error) => {
    process.stderr.write(`docs: ${error.message}\n`)
    process.exitCode = 1
  })
}
