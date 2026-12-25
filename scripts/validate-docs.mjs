#!/usr/bin/env node
/**
 * Documentation contract checks for DSH-FortisLoop.
 *
 * `node scripts/validate-docs.mjs` validates the README pair, the bilingual
 * documentation pairs, metadata, bundled assets, Mermaid blocks, and relative
 * links/anchors. Tests import validateDocs(root) and the smaller helpers.
 * This script is structural; scripts/render-diagrams.mjs is the render proof.
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { extractMermaidBlocks } from './render-diagrams.mjs'
import { validateSvg } from './verify-pack.mjs'

export const DOC_FILES = [
  'README.en.md',
  'README.md',
  'docs/architecture.en.md',
  'docs/architecture.md',
  'docs/usage.en.md',
  'docs/usage.md',
  'docs/DETAIL.en.md',
  'docs/DETAIL.md',
  'CONTRIBUTING.en.md',
  'CONTRIBUTING.md',
]

export const BILINGUAL_PAIRS = [
  ['README.en.md', 'README.md'],
  ['docs/architecture.en.md', 'docs/architecture.md'],
  ['docs/usage.en.md', 'docs/usage.md'],
  ['CONTRIBUTING.en.md', 'CONTRIBUTING.md'],
  ['docs/DETAIL.en.md', 'docs/DETAIL.md'],
]

export const ENGLISH_DOC_FILES = [
  'README.en.md',
  'CONTRIBUTING.en.md',
  'docs/usage.en.md',
  'docs/architecture.en.md',
  'docs/DETAIL.en.md',
  'CHANGELOG.en.md',
]

/**
 * Language from the superseded single-remediation design. The budget is now
 * eight verification requests and seven steer messages per turn; docs must not
 * keep describing the older cap. These are intentionally specific phrases so
 * legitimate prose such as "one steering message per round" is not flagged.
 */
export const STALE_BUDGET_PATTERNS = [
  /at most two verification requests/i,
  /max 2 verification/i,
  /max 2 reviews?/i,
  /at most two reviews/i,
  /one chance/i,
  /only once/i,
  /one remediation chance/i,
  /one steering opportunity/i,
  /at most one recheck/i,
  /two[- ]reviews?/i,
  /two verification requests/i,
  /仅一次/,
  /最多两次/,
  /一次补救机会/,
  /唯一一次/,
  /一次机会/,
  /两次验收/,
  /复验一次/,
  /只补救一次/,
]

const STALE_BUDGET_FILES = [
  ...DOC_FILES,
  'CHANGELOG.en.md',
  'CHANGELOG.md',
  'locale/en.json',
  'locale/zh.json',
]

/**
 * UI wording from superseded single-node designs. The current surface has up
 * to eight chronological per-attempt Chat slot nodes; only the closing last
 * attempt slot is hidden, and the turnTail entry renders just that last
 * attempt's outcome. The Chinese UI says 修复 rather than 补救. CHANGELOG files
 * are release-owned and are intentionally not scanned here.
 */
export const STALE_STATUS_PATTERNS = [
  /conversation\.composer\.dock/i,
  /\bcomposer\b/i,
  /\bstatus strip\b/i,
  /below[- ]the[- ]composer/i,
  /below[- ]composer/i,
  /输入区下方/,
  /状态条/,
  /every 2 seconds/i,
  /每 2 秒/,
  /正在补救/,
  /补救/,
  /no\s+`?turnTail`?/i,
  /不存在\s*`?turnTail`?/,
  /没有\s*`?turnTail`?/,
  /no (?:separate )?footer/i,
  /没有页脚/,
  /fetched once when that reply renders/i,
  /reads? once when (?:the|that) (?:row|reply) (?:mounts|renders)/i,
  /does not refresh repeatedly/i,
  /completed[- ]turn row/i,
  /not shown live/i,
  /no live (?:node|row|status|refresh)/i,
  /仅显示终态/,
  /不实时显示/,
  /只在.*回复渲染时获取一次/,
  /不持续刷新/,
  /不会持续刷新/,
  /只在轮次结束后/,
  /Why is there no status strip\?/i,
  /为什么没有看到状态条？/,
  /Remediating · gaps sent to the agent/i,
  /正在修复 · 已请求补充证据/,
  /including the live `reviewing` and `remediating` rows/i,
  /including `reviewing` and `remediating` entries/i,
  /including the transient reviewing and remediating rows/i,
  /包括实时的 `reviewing` 与 `remediating` 行/,
  /每个已发布行——包括瞬态的正在验收与正在修复行/,
  /anchorSeq = lastSeq \+ 0\.06/i,
  /anchored after the latest turn event/i,
  /位于最新轮次事件之后/,
  /Conversation event definition of kind `fortisloop-status`/i,
  /节点类型为 `fortisloop-status`/,
  /When the turn closes, `buildViewNode` keeps the same key, id, location, and anchor/i,
  /轮次关闭时 `buildViewNode` 保持相同 key、id、location、anchor/i,
  /same retained(?: top-level)? history/i,
  /renders the same retained/i,
  /renders the same retained history for that closed turn/i,
  /tail entry renders the same component in closed mode/i,
  /尾部条目以关闭模式渲染同一组件/,
  /keeps the full history/i,
  /保留完整历史与最终结果/,
  /same retained top-level history/i,
  /相同的顶层行与最终结果/,
  /same retained top-level verification history/i,
  /保留的顶层验收历史/,
  /a live custom FortisLoop Chat node/i,
  /实时自定义 FortisLoop Chat 节点/,
  /While the turn node is open/i,
  /只要实时轮次节点仍打开/,
  /Every published history row for the turn/i,
  /该轮所有已发布历史记录按从旧到新/,
]

const STALE_STATUS_FILES = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']

/**
 * Old verifier wiring: a direct tool-less LLM stream on the parent session.
 * The current Host path starts a fresh verifier subagent through the optional
 * `subagents` service (`spawn` provider) and has no hidden fallback.
 */
export const STALE_VERIFIER_PATTERNS = [
  /ctx\.llm\.stream/i,
  /\btemperature\s*[:=]?\s*0\b/i,
  /\bmaxTokens\b/,
  /\b(?:1,024|1024)\b/,
  /\b16,000\b/,
  /purpose\s*[:=]\s*['"]?fortisloop-review/i,
  /\bno tools\b/i,
  /tool-less (?:model )?(?:request|reviewer)/i,
  /\b15 seconds?\b/i,
  /15 秒/,
  /\b15000\b/,
  /20 seconds for each verification request/i,
]

/**
 * Retired flat-summary activity wording. Activity rows are now expandable
 * disclosures: the summary is capped at 240 characters and the authenticated
 * owner UI may reveal bounded, redacted reasoning or tool input/output
 * excerpts. Raw full tool output is still never sent as a whole, but saying
 * that no tool output is disclosed at all is now wrong.
 */
export const STALE_ACTIVITY_PATTERNS = [
  /at most 180 characters?/i,
  /180[- ]character/i,
  /180\s*(?:characters?|字符)/i,
  /最多\s*180\s*字符/,
  /compact, redacted, single-line excerpts/i,
  /redacted, single-line excerpts/i,
  /never include full tool output/i,
  /no full tool output/i,
  /不含完整工具输出/,
  /raw tool output, prompts, and final assistant prose are not rows/i,
  /原始工具输出、提示词与最终助手正文都不是活动行/,
  /activity text is redacted, one-line/i,
  /活动文本经过脱敏、单行/,
  /never (?:contain|include) activities,\s*raw prompts/i,
  /contains? no activities,\s*raw prompts/i,
  /they contain no activities,\s*raw prompts/i,
  /activities and history are not in the log line/i,
  /活动与历史不在日志行中/,
  /绝不含活动、原始提示/,
  /不含活动、原始提示/,
  /only `reviewing` and `remediating` history entries may carry/i,
  /activity rows exist only on `reviewing` and `remediating` history entries/i,
  /活动行只出现在 `reviewing` 与 `remediating` 历史记录/,
  /只有 `reviewing` 与 `remediating` 历史记录可能携带/,
  /reviewing or repair group/i,
  /repair group/i,
  /修复组/,
  /repair activities/i,
  /修复活动/,
  /repair children/i,
  /repairCollectors/i,
  /reportRepair/i,
  /repair collector/i,
  /修复活动采集器/,
  /both the verifier child's real session events and the main Agent's repair events use this collector/i,
  /main-Agent repair events use this collector/i,
  /主 Agent 的修复事件都使用这个采集器/,
  /after a steer, the Host captures the main Agent/i,
  /引导后，Host 采集主 Agent/,
  /native DSH process summaries may duplicate them/i,
  /原生 DSH 过程摘要也可能显示这些动作/,
]

/**
 * Retired pre-release wording from before the first GitHub prerelease. The
 * repository and the v0.1.0-beta.1 GitHub prerelease now exist; npm publication
 * is still not part of the process. Patterns stay specific so legitimate
 * phrases such as "not on npm" are allowed.
 */
export const STALE_RELEASE_PATTERNS = [
  /has not been released to npm or as a GitHub Release/i,
  /尚未发布到 npm 或 GitHub Release/,
  /there is no registry or hosted-release install source yet/i,
  /没有 npm 仓库或托管 Release/,
  /DSH-FortisLoop v0\.1\.0(?!-beta\.1)/,
  /dsh-fortisloop-0\.1\.0\.tgz/,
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
  /no Git remote, tag, GitHub Release, npm publication, or remote Actions run/i,
  /尚未创建 Git 远端、标签、GitHub Release、npm 发布或远端 Actions 运行/,
  /The plugin is not on npm and v0\.1\.0 is unreleased/i,
  /插件尚未发布到 npm，v0\.1\.0 未发布/,
  /do not invent a GitHub repository URL/i,
  /不要虚构 GitHub 仓库 URL/,
  /no invented GitHub\/npm URLs/i,
  /没有虚构的 GitHub\/npm URL/,
  /unreleased 0\.1\.0/i,
  /(?:README|CONTRIBUTING|CHANGELOG)\.zh-CN\.md|docs\/(?:usage|architecture|DETAIL)\.zh-CN\.md/,
  /FortisLoop emblem:/,
  /FortisLoop 标志：/,
]

export const EN_INTRO =
  "DSH-FortisLoop checks the evidence against your request before DeepSeek Harness ends a turn. It’s on by default. If you asked for a regression test and the agent only changed the code, FortisLoop flags the missing test result and returns the gap to the agent, rechecking after each remediation attempt until the turn's budget of eight verification rounds is spent."
export const ZH_INTRO =
  'DSH-FortisLoop 在 DeepSeek Harness 准备结束一轮任务时，独立核对你的要求和执行证据。安装后默认开启。比如你要求运行回归测试，主 Agent 却只改了代码，FortisLoop 会指出缺少的测试记录并把缺口交还给主 Agent；每轮最多八次验收，每次修复后都会在预算内复验。'
export const EN_TAGLINE = 'A stronger, more dependable Agent Loop.'
export const ZH_TAGLINE = '为 DeepSeek Harness 打造更强健、更可靠的 Agent 循环。'
export const EN_DESCRIPTION =
  'Independent completion checks for DeepSeek Harness, with gap feedback and rechecks within a per-turn budget of up to eight verification rounds.'
export const ZH_DESCRIPTION =
  '在 DeepSeek Harness 结束一轮任务前独立核对完成证据，在每轮最多八次验收的预算内反馈缺口并复验。'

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
      'Configuration',
      'Turn it off',
      'Cost and privacy',
      'FAQ',
      'Documentation',
    ],
    alt: 'DSH-FortisLoop icon',
    switchLink: '[Chinese](README.md)',
    costNote: 'Cost note:',
    disableLink: '[turn it off](#disable)',
    prompt: 'Fix the cart so shipping is not charged when the quantity is 0.',
    statusQuestion: 'Where is the FortisLoop status shown?',
    statusRowTokens: [
      'conversation.chat.turnTail',
      'completed-turn tail',
      'aria-expanded',
      '800 ms',
      'latest 32 turns',
      'Input',
      'Output',
      '240',
      '8,000',
      '4,000',
      "state: 'error'",
      "groupTree: 'turn'",
      'FortisLoop independent verification',
      'fortisloop-status-1',
      'fortisloop-status-8',
      'MAX_REVIEW_SLOTS = 8',
      'step/end',
      'boundaries',
      'revised',
      'Check failed · repair requested',
      'data-fortisloop-slot',
      'tailView',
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
      '配置',
      '关闭方式',
      '费用与隐私',
      '常见问题',
      '文档导航',
    ],
    alt: 'DSH-FortisLoop 图标',
    switchLink: '[English](README.en.md)',
    costNote: '费用提示',
    disableLink: '[关闭它](#disable)',
    prompt: '修复购物车中数量为 0 时仍计算运费的问题。',
    statusQuestion: '在哪里看到 FortisLoop 状态？',
    statusRowTokens: [
      'conversation.chat.turnTail',
      '已完成轮次尾部',
      'aria-expanded',
      '800 ms',
      '最近 32 个轮次',
      '输入',
      '输出',
      '240',
      '8,000',
      '4,000',
      "state: 'error'",
      "groupTree: 'turn'",
      '正在分析请求',
      'FortisLoop independent verification',
      'fortisloop-status-1',
      'fortisloop-status-8',
      'MAX_REVIEW_SLOTS = 8',
      'step/end',
      'boundaries',
      'revised',
      '验收未通过 · 已请求修复',
      'data-fortisloop-slot',
      'tailView',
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
      'Feedback gap · continue within budget',
      'Not passed · intervention stopped',
      'Blocked · explain and end',
      'Unverified · original flow continues - not a pass',
      'revise with budget remaining',
      'Eighth revise or steer budget exhausted',
      'Check failed or unavailable - timeout, request failed, invalid verdict',
    ],
    foreign: '用户任务',
  },
  'README.md': {
    first: ['用户任务', '主 Agent 决策', '调用工具？', '执行工具并返回结果', '准备结束', '本轮结束'],
    second: [
      '启用且满足验收条件？',
      '不进入验收 · 原流程照常结束',
      '独立验收',
      '验收通过',
      '反馈缺口 · 预算内继续',
      '未通过 · 停止干预',
      '受阻 · 说明原因并结束',
      '未验证 · 原流程继续（不算通过）',
      'revise 且预算尚余',
      '第八次 revise 或引导预算耗尽',
      '验收失败或异常（超时、request-failed、无效结论、验收不可用）',
    ],
    foreign: 'User task',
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

/** Return the stale single-remediation phrases still present in a text. */
export function findStaleBudgetPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_BUDGET_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) => String(pattern))
}

/** Scan docs, both changelogs, and locale metadata for superseded budget prose. */
export function validateStaleBudgetWording(root, files = STALE_BUDGET_FILES) {
  const issues = []
  for (const file of files) {
    if (!exists(root, file)) continue
    const hits = findStaleBudgetPhrases(readText(root, file))
    if (hits.length > 0) {
      issue(issues, `${file} still contains superseded single-remediation wording: ${hits.join(', ')}`)
    }
  }
  return issues
}

/** Return the superseded below-composer UI phrases still present in a text. */
export function findStaleStatusPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_STATUS_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) => String(pattern))
}

/** Scan user docs and locale metadata for old polling/composer/补救 UI wording. */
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

/** Return the superseded direct-LLM verifier phrases still present in a text. */
export function findStaleVerifierPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_VERIFIER_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

/** Scan user docs and locale metadata for old verifier or timeout wording. */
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

/** Scan user docs and locale metadata for retired activity-disclosure wording. */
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

/** Return the retired pre-release phrases still present in a text. */
export function findStaleReleasePhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_RELEASE_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) =>
    String(pattern),
  )
}

/** Scan user docs and locale metadata for retired pre-release wording. */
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
export function validateRelativeLinks(root, files = DOC_FILES) {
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

const OFFICIAL_REPOSITORY_URL = 'https://github.com/Vikrant-Aleph/DSH-FortisLoop'
const OFFICIAL_RELEASE_URL = 'https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1'
const ALLOWED_REPOSITORY_LINKS = new Set([OFFICIAL_REPOSITORY_URL, OFFICIAL_RELEASE_URL])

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
  const logoIndex = titleArea.indexOf('src="assets/fortisloop.svg"')
  const h1Index = titleArea.indexOf('# DSH-FortisLoop')
  const taglineIndex = titleArea.indexOf(contract.tagline)
  const switchIndex = titleArea.indexOf(contract.switchLink)
  const badgeIndex = titleArea.indexOf('https://img.shields.io/badge/')
  if (logoIndex === -1) issue(issues, `${file}: the title area must reference assets/fortisloop.svg`)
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
      'Reviewing evidence…',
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
  const logoTag = /<img\b[^>]*\bsrc="assets\/fortisloop\.svg"[^>]*>/i.exec(titleArea)?.[0] ?? ''
  if (!new RegExp(`\\balt="${contract.alt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(logoTag)) {
    issue(issues, `${file}: logo alt text must be localized and start with ${JSON.stringify(contract.alt)}`)
  }

  const blocks = extractMermaidBlocks(text)
  if (blocks.length !== 2) issue(issues, `${file}: expected exactly 2 mermaid blocks, found ${blocks.length}`)
  if (blocks.length === 2) {
    const labels = FIGURE_LABELS[file]
    const [first, second] = blocks
    if (/\bflowchart\s+TD\b/.test(first) === false)
      issue(issues, `${file}: figure 1 must be a top-down flowchart`)
    if (/\bflowchart\s+TD\b/.test(second) === false)
      issue(issues, `${file}: figure 2 must be a top-down flowchart`)
    for (const label of labels.first)
      if (!first.includes(label))
        issue(issues, `${file}: figure 1 is missing node label ${JSON.stringify(label)}`)
    for (const label of labels.second)
      if (!second.includes(label))
        issue(issues, `${file}: figure 2 is missing node label ${JSON.stringify(label)}`)
    if (first.includes(labels.foreign) || second.includes(labels.foreign)) {
      issue(issues, `${file}: diagram labels must use this page's language only`)
    }
    for (const token of [
      'classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63',
      'classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447',
    ]) {
      if (!first.includes(token)) issue(issues, `${file}: figure 1 is missing ${JSON.stringify(token)}`)
      if (!second.includes(token)) issue(issues, `${file}: figure 2 is missing ${JSON.stringify(token)}`)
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
      'class N,K,U,Z endNode',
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
    if (second.split('#FFF5E3').length - 1 !== 1)
      issue(issues, `${file}: amber #FFF5E3 must mark only the single remediation loop`)
    if (!text.includes(contract.prompt))
      issue(issues, `${file}: the labelled cart example is missing its prompt`)
  }

  const remote = remoteUrls(text)
  const badges = remote.filter((url) => url.startsWith('https://img.shields.io/badge/'))
  if (badges.length !== 3)
    issue(issues, `${file}: expected exactly 3 remote badge images, found ${badges.length}`)
  for (const url of remote) {
    if (url.startsWith('https://img.shields.io/badge/')) {
      if (/actions|workflow|CI-/i.test(url))
        issue(issues, `${file}: CI or workflow badges are not allowed: ${url}`)
    } else if (!ALLOWED_REPOSITORY_LINKS.has(url)) {
      issue(issues, `${file}: unexpected remote URL ${url}`)
    }
  }
  for (const marker of [
    'License-MIT-2366A0',
    'DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782',
    'Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0',
  ]) {
    if (!badges.some((url) => url.includes(marker)))
      issue(issues, `${file}: truthful badge ${marker} is missing`)
  }

  for (const phrase of [
    '^0.3.0-alpha.1 || 0.4.0-alpha.1',
    '0.3.0-alpha.1',
    '0.3.0-rc.1',
    '0.3.0-rc.5',
    '0.4.0-alpha.1',
    '^24.22.3 || >=26.13.1',
    '11.28.5',
    '0.1.0-beta.1',
    'v0.1.0-beta.1',
    '2026-12-26',
    'DSH-FortisLoop 0.1.0-beta.1',
    'dsh-fortisloop-0.1.0-beta.1.tgz',
    'dsh-fortisloop-0.1.0-beta.1.tgz.sha256',
    OFFICIAL_REPOSITORY_URL,
    OFFICIAL_RELEASE_URL,
    'pnpm install --frozen-lockfile',
    'pnpm build',
    'pnpm pack',
    'dsh plugin --profile web add .\\dsh-fortisloop-0.1.0-beta.1.tgz',
    '`enabled`',
    '`timeoutMs`',
    '`true`',
    '`120000`',
    '600000',
    'assets/fortisloop.svg',
    'docs/DETAIL',
    'docs/usage',
    'docs/architecture',
    'CONTRIBUTING',
    'CHANGELOG',
  ]) {
    if (!text.includes(phrase)) issue(issues, `${file}: expected fact ${JSON.stringify(phrase)} is missing`)
  }
  if (file === 'README.en.md' && !text.includes('GitHub prerelease')) {
    issue(issues, `${file}: expected fact "GitHub prerelease" is missing`)
  }
  if (file === 'README.md' && !text.includes('GitHub 预发布版')) {
    issue(issues, `${file}: expected fact "GitHub 预发布版" is missing`)
  }
  if (file === 'README.en.md' && !text.includes('unreleased post-beta.1 refresh')) {
    issue(issues, `${file}: expected the unreleased main-refresh caveat for the published beta.1 asset`)
  }
  if (file === 'README.md' && !text.includes('beta.1 之后尚未发布的刷新')) {
    issue(issues, `${file}: expected the unreleased main-refresh caveat for the published beta.1 asset`)
  }
  if (!text.includes(contract.costNote)) issue(issues, `${file}: the one-line cost note is missing`)
  if (!text.includes(contract.disableLink)) issue(issues, `${file}: the in-page disable link is missing`)
  if (!collectAnchors(text).has('disable')) issue(issues, `${file}: the #disable anchor is missing`)
  if (!text.includes(contract.statusQuestion)) {
    issue(issues, `${file}: FAQ must include the question ${JSON.stringify(contract.statusQuestion)}`)
  }
  for (const token of contract.statusRowTokens) {
    if (!text.includes(token))
      issue(issues, `${file}: the in-reply status-row answer is missing ${JSON.stringify(token)}`)
  }
  if (/\bnpm\s+install\b/.test(text)) issue(issues, `${file}: must not imply a published npm install`)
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

/** Heading counts, top language switch, and synchronized facts for the doc pairs. */
export function validateBilingualPairs(root, pairs = BILINGUAL_PAIRS) {
  const issues = []
  for (const [english, chinese] of pairs) {
    if (!exists(root, english) || !exists(root, chinese)) {
      issue(issues, `missing bilingual pair member: ${english} / ${chinese}`)
      continue
    }
    pairHeadings(root, english, chinese, issues)
    const enHead = readText(root, english).slice(0, 900)
    const zhHead = readText(root, chinese).slice(0, 900)
    const enTarget = path.relative(path.dirname(english), chinese).split(path.sep).join('/')
    const zhTarget = path.relative(path.dirname(chinese), english).split(path.sep).join('/')
    const enSwitch = `English | [Chinese](${enTarget})`
    const zhSwitch = `简体中文 | [English](${zhTarget})`
    if (!enHead.includes(enSwitch))
      issue(issues, `${english}: top language switch must be ${JSON.stringify(enSwitch)}`)
    if (!zhHead.includes(zhSwitch))
      issue(issues, `${chinese}: top language switch must be ${JSON.stringify(zhSwitch)}`)
  }
  const [readmeEn, readmeZh] = BILINGUAL_PAIRS[0]
  if (exists(root, readmeEn) && exists(root, readmeZh)) {
    const enText = readText(root, readmeEn)
    const zhText = readText(root, readmeZh)
    for (const info of ['powershell', 'yaml']) {
      const enBlocks = extractFencedBlocks(enText).filter((block) => block.info === info)
      const zhBlocks = extractFencedBlocks(zhText).filter((block) => block.info === info)
      if (JSON.stringify(enBlocks) !== JSON.stringify(zhBlocks)) {
        issue(issues, `README pair: ${info} code blocks must be identical in both languages`)
      }
    }
  }
  const enContributing = readText(root, 'CONTRIBUTING.en.md')
  const zhContributing = readText(root, 'CONTRIBUTING.md')
  for (const token of [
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
    'DSH-FortisLoop v0.1.0-beta.1',
    'v0.1.0-beta.1',
    'dsh-fortisloop-0.1.0-beta.1.tgz',
    'dsh-fortisloop-0.1.0-beta.1.tgz.sha256',
    '2026-12-26',
    'GitHub prerelease',
    OFFICIAL_REPOSITORY_URL,
    OFFICIAL_RELEASE_URL,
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
    'uiConversation',
    'visibility',
    'hidden',
    '120000',
    'subagents',
    'spawn',
    'startActivation',
    '@deepseek-ai/dsh-subagent',
    '@deepseek-ai/dsh-subagent-spawn-in-process',
    'subagent/catalog',
    'dispose()',
    'withoutSubagents',
    '240',
    '8,000',
    '4,000',
    'Input',
    'Output',
    'fl-act-*',
    'tool:<callId>',
    "state: 'error'",
    'detail',
    'input',
    'output',
    "groupTree: 'turn'",
    'FortisLoop independent verification',
    'reviewing',
    'remediating',
    'fortisloop-status-1',
    'fortisloop-status-8',
    'MAX_REVIEW_SLOTS = 8',
    'step/end',
    'boundaries',
    'revised',
    'Check failed · repair requested',
    'data-fortisloop-slot',
    'tailView',
    '@deepseek-ai/dsh-client-ui-chat',
    'fortisloop-status',
  ]) {
    if (!enContributing.includes(token))
      issue(issues, `CONTRIBUTING.en.md is missing ${JSON.stringify(token)}`)
    if (!zhContributing.includes(token)) issue(issues, `CONTRIBUTING.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of ['## 简体中文', '正在分析请求', '验收未通过 · 已请求修复']) {
    if (!zhContributing.includes(token)) issue(issues, `CONTRIBUTING.md is missing ${JSON.stringify(token)}`)
  }
  for (const stale of ['`files` includes `dist`', '`files` 包含 `dist`']) {
    if (enContributing.includes(stale) || zhContributing.includes(stale)) {
      issue(issues, `CONTRIBUTING pair still says the whole dist directory is shipped: ${stale}`)
    }
  }
  const enUsage = readText(root, 'docs/usage.en.md')
  const zhUsage = readText(root, 'docs/usage.md')
  for (const token of [
    'enabled',
    'timeoutMs',
    '0.1.0-beta.1',
    'v0.1.0-beta.1',
    '2026-12-26',
    'DSH-FortisLoop 0.1.0-beta.1',
    'dsh-fortisloop-0.1.0-beta.1.tgz',
    'dsh-fortisloop-0.1.0-beta.1.tgz.sha256',
    'dsh plugin --profile web add .\\dsh-fortisloop-0.1.0-beta.1.tgz',
    OFFICIAL_REPOSITORY_URL,
    OFFICIAL_RELEASE_URL,
    '120000',
    '600000',
    '^0.3.0-alpha.1 || 0.4.0-alpha.1',
    '0.3.0-alpha.1',
    '0.3.0-rc.1',
    '0.3.0-rc.5',
    '0.4.0-alpha.1',
    'api/fortisloop.status',
    'api/fortisloop.status?sessionId=<id>&turn=<n>',
    'conversation.chat.node',
    'conversation.chat.turnTail',
    'uiConversation',
    'MAX_RETAINED_STATUSES_PER_SESSION = 32',
    'MAX_STATUS_ACTIVITIES = 64',
    'activities',
    '800 ms',
    'session/event',
    'snapshotEvents()',
    "getProvider('spawn')",
    'startActivation',
    'subagents',
    'spawn',
    'thinking',
    'commands',
    'subagent/catalog',
    'dispose()',
    '240',
    '8,000',
    '4,000',
    'createActivityCollector',
    'tool:<callId>',
    "state: 'error'",
    'fl-act-*',
    "groupTree: 'turn'",
    'FortisLoop independent verification',
    'data-fortisloop-status',
    'reviewing',
    'fortisloop-status-1',
    'fortisloop-status-8',
    'MAX_REVIEW_SLOTS = 8',
    'step/end',
    'boundaries',
    'revised',
    'data-fortisloop-slot',
    'tailView',
    '200',
    'detail',
    'FortisLoop',
    'tests=verified',
    'code=',
    'remediating',
    'not-passed',
    'blocked',
    'unverified',
  ]) {
    if (!enUsage.includes(token)) issue(issues, `docs/usage.en.md is missing ${JSON.stringify(token)}`)
    if (!zhUsage.includes(token)) issue(issues, `docs/usage.md is missing ${JSON.stringify(token)}`)
  }
  const enArchitecture = readText(root, 'docs/architecture.en.md')
  const zhArchitecture = readText(root, 'docs/architecture.md')
  for (const token of [
    '31,488',
    '80',
    'fortisloop-review',
    'data-boundaries',
    'conversation.chat.node',
    'conversation.chat.turnTail',
    'uiConversation',
    'MAX_RETAINED_STATUSES_PER_SESSION = 32',
    'MAX_STATUS_ACTIVITIES = 64',
    'api/fortisloop.status?sessionId=<id>&turn=<n>',
    '@deepseek-ai/dsh-client-ui-chat',
    'dsh.client.inject',
    'VERIFIER_AGENT_PROMPT',
    'startActivation',
    'subagents',
    'spawn',
    'activities',
    'history',
    '800 ms',
    '120000',
    'snapshotEvents()',
    'session/event',
    'hidden',
    'visibility',
    'subagent/catalog',
    'dispose()',
    '240',
    '8,000',
    '4,000',
    'createActivityCollector',
    'tool:<callId>',
    "state: 'error'",
    'fl-act-*',
    "groupTree: 'turn'",
    'FortisLoop independent verification',
    'data-fortisloop-status',
    'reviewing',
    'fortisloop-status-1',
    'fortisloop-status-8',
    'MAX_REVIEW_SLOTS = 8',
    'step/end',
    'boundaries',
    'revised',
    'data-fortisloop-slot',
    'tailView',
  ]) {
    if (!enArchitecture.includes(token))
      issue(issues, `docs/architecture.en.md is missing ${JSON.stringify(token)}`)
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of ['200', 'detail', 'remediating', 'not-passed', 'blocked', 'data-boundaries']) {
    if (!enArchitecture.includes(token))
      issue(issues, `docs/architecture.en.md is missing ${JSON.stringify(token)}`)
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of [
    'only verification-agent work',
    'Internal only (not rendered)',
    "groupTree: 'turn'",
    'Turn-level',
    'native process summary',
    'Input',
    'Output',
    'Check failed · repair requested',
  ]) {
    if (!enUsage.includes(token)) issue(issues, `docs/usage.en.md is missing ${JSON.stringify(token)}`)
    if (!enArchitecture.includes(token))
      issue(issues, `docs/architecture.en.md is missing ${JSON.stringify(token)}`)
  }
  if (!enUsage.includes('GitHub prerelease')) {
    issue(issues, 'docs/usage.en.md is missing "GitHub prerelease"')
  }
  if (!zhUsage.includes('GitHub 预发布版')) {
    issue(issues, 'docs/usage.md is missing "GitHub 预发布版"')
  }
  for (const token of [
    '只显示验收子 Agent',
    "groupTree: 'turn'",
    '正在分析请求',
    '轮次级',
    '仅内部（不渲染）',
    '验收未通过 · 已请求修复',
    '输入',
    '输出',
  ]) {
    if (!zhUsage.includes(token)) issue(issues, `docs/usage.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of [
    '只显示验收子 Agent',
    "groupTree: 'turn'",
    '正在分析请求',
    '轮次级',
    '仅内部（不渲染）',
    '验收未通过 · 已请求修复',
    '输入',
    '输出',
  ]) {
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing ${JSON.stringify(token)}`)
  }
  return issues
}

/** SVG, locale metadata, and package manifest checks tied to the delivered brand/docs. */
export function validateMetadataAndAssets(root) {
  const issues = []
  const svgTexts = []
  for (const svg of ['assets/fortisloop.svg', 'icon.svg']) {
    if (!exists(root, svg)) {
      issue(issues, `${svg} is missing`)
      continue
    }
    const bytes = fs.statSync(path.join(root, svg)).size
    const text = fs.readFileSync(path.join(root, svg), 'utf8')
    try {
      validateSvg(text, svg)
    } catch (error) {
      issue(issues, `${svg}: ${error.message}`)
    }
    if (bytes > 256 * 1024) issue(issues, `${svg} exceeds the 256 KiB icon limit (${bytes} bytes)`)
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
    svgTexts.push(text)
  }
  if (svgTexts.length === 2 && svgTexts[0] !== svgTexts[1]) {
    issue(issues, 'assets/fortisloop.svg and icon.svg must contain the same DSH-FortisLoop SVG')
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
    if (!text.includes('^0.3.0-alpha.1 || 0.4.0-alpha.1') || !text.includes('0.3.0-alpha.1')) {
      issue(issues, `${detail} must state the supported DSH range and minimum 0.3.0-alpha.1`)
    }
  }
  if (exists(root, 'package.json')) {
    const pkg = JSON.parse(readText(root, 'package.json'))
    if (pkg.name !== 'dsh-fortisloop') issue(issues, 'package.json name must be dsh-fortisloop')
    if (pkg.version !== '0.1.0-beta.1')
      issue(issues, 'package.json version should be the published prerelease 0.1.0-beta.1')
    if (pkg.engines?.node !== '^24.22.3 || >=26.13.1')
      issue(issues, 'package.json engines.node must be ^24.22.3 || >=26.13.1')
    if (pkg.engines?.dsh !== '^0.3.0-alpha.1 || 0.4.0-alpha.1')
      issue(issues, 'package.json engines.dsh must be ^0.3.0-alpha.1 || 0.4.0-alpha.1')
    if (pkg.packageManager !== 'pnpm@11.28.5')
      issue(issues, 'package.json packageManager must be pnpm@11.28.5')
    if (pkg.license !== 'MIT') issue(issues, 'package.json license must be MIT')
    if (pkg.exports?.['./icon'] !== './icon.svg')
      issue(issues, 'package.json ./icon export must point to ./icon.svg')
    if (pkg.exports?.['./locale/*.json'] !== './locale/*.json')
      issue(issues, 'package.json locale export is missing')
    if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml')
      issue(issues, 'package.json dsh.bundle.patch must be ./cordis.patch.yml')
    if (JSON.stringify(pkg.dsh?.client?.inject) !== JSON.stringify(['@deepseek-ai/dsh-client-ui-chat'])) {
      issue(issues, 'package.json dsh.client.inject must be ["@deepseek-ai/dsh-client-ui-chat"]')
    }
    for (const required of [
      'dist/index.js',
      'dist/core/**',
      'client/client.js',
      'cordis.patch.yml',
      'locale/*.json',
      'docs/DETAIL.md',
      'docs/DETAIL.en.md',
      'docs/architecture.md',
      'docs/architecture.en.md',
      'docs/usage.md',
      'docs/usage.en.md',
      'CONTRIBUTING.md',
      'CONTRIBUTING.en.md',
      'assets/fortisloop.svg',
      'icon.svg',
      'README.md',
      'README.en.md',
      'CHANGELOG.md',
      'CHANGELOG.en.md',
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
  for (const file of ['assets/fortisloop.svg', 'icon.svg', 'locale/en.json', 'locale/zh.json']) {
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
  issues.push(...validateEnglishDocsHaveNoHan(root))
  return issues
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: node scripts/validate-docs.mjs',
      '',
      'Checks the README contract, bilingual pairs, relative links and anchors, locale metadata,',
      'package manifest facts, and the bundled SVGs. It does not render Mermaid; run',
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
    `docs: OK — ${DOC_FILES.length} bilingual documents, relative links and anchors, metadata, and brand assets validated\n`,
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
