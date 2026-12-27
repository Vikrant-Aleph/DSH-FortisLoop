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
  /(?:only|at most) one (?:review|verification)|仅一次验收|最多一次验收/i,
]

const STALE_BUDGET_FILES = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']

/**
 * UI wording from superseded single-node designs. The current surface has up
 * to eight chronological per-attempt Chat slot nodes; only the closing last
 * attempt slot is hidden, and the turnTail entry renders just that last
 * attempt's outcome. The Chinese UI says 修复 rather than 补救. CHANGELOG files
 * are release-owned and are intentionally not scanned here.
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
 * now starts an independent verifier subagent with inherited tools.
 */
export const STALE_VERIFIER_PATTERNS = [
  /ctx\.llm\.stream/i,
  /inject = \['llm'\]/,
  /without tools|tool[- ]less/i,
  /不调用工具|无工具(?:的)?(?:直接)?(?:模型)?请求|直接模型请求/,
  /不启动子 ?Agent|不创建子 ?Agent|Start no subagent/,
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
 * Retired pre-release wording from before the first GitHub prerelease. Published
 * prereleases and their historical requirements are part of the docs; npm
 * publication is still not part of the process. Patterns stay specific so
 * legitimate phrases such as "not on npm" are allowed.
 */
export const STALE_RELEASE_PATTERNS = [
  /has not been released to npm or as a GitHub Release/i,
  /尚未发布到 npm 或 GitHub Release/,
  /there is no registry or hosted-release install source yet/i,
  /没有 npm 仓库或托管 Release/,
  /DSH-FortisLoop v0\.1\.0(?!-)/,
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
  'Before the main Agent finishes a turn, FortisLoop independently checks your request against the available evidence. If you asked for regression tests and the Agent changed code after running them, the earlier results no longer count.'
export const ZH_INTRO =
  '主 Agent 准备结束一轮任务时，FortisLoop 会独立核对你的要求和执行记录。比如，你要求运行回归测试，Agent 跑完测试后又改了代码。此时，之前的通过记录不能证明最后一次修改也通过了测试。'
export const EN_TAGLINE = 'An independent completion check for DeepSeek Harness.'
export const ZH_TAGLINE = '在 DeepSeek Harness 结束任务前，独立检查交付结果。'
export const EN_DESCRIPTION =
  'Independent, evidence-based completion checks for DeepSeek Harness, with five business verdicts, gap feedback, clarification, and bounded rechecks.'
export const ZH_DESCRIPTION =
  '在 DeepSeek Harness 结束一轮任务前独立核对完成证据，给出五种证据驱动的业务结论，并在有限预算内反馈缺口、请求澄清与复验。'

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
    statusQuestion: 'Where is the FortisLoop status shown?',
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
      '配置',
      '关闭方式',
      '费用与隐私',
      '常见问题',
      '文档导航',
    ],
    alt: 'DSH-FortisLoop 图标',
    switchLink: '[English](README.en.md)',
    statusQuestion: '在哪里看到 FortisLoop 状态？',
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
      '仍有遗漏 · 需要修复',
      '未验证 · 证据不足',
      '需要澄清 · 等待你的回答',
      '受阻 · 需要你提供条件或权限',
      '独立验收未完成',
      '反馈缺口 · 主 Agent 修复',
      '预算内发反馈并复验',
      '失败或无法完成',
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

/** Return obsolete budget claims still present in a text. */
export function findStaleBudgetPhrases(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n')
  return STALE_BUDGET_PATTERNS.filter((pattern) => pattern.test(normalized)).map((pattern) => String(pattern))
}

/** Scan current guides and locale metadata for superseded budget prose. */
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

/** Return retired verifier wiring or timeout claims still present in a text. */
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

const OFFICIAL_REPOSITORY_URL = 'https://github.com/Vikrant-Aleph/DSH-FortisLoop'
const CURRENT_VERSION = '0.1.0-beta.6'
const CURRENT_TAG = `v${CURRENT_VERSION}`
const CURRENT_TARBALL = `dsh-fortisloop-${CURRENT_VERSION}.tgz`
const OFFICIAL_RELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/${CURRENT_TAG}`
const PREVIOUS_RELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/v0.1.0-beta.5`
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
    if (second.split('#FFF5E3').length - 1 !== 1)
      issue(issues, `${file}: amber #FFF5E3 must mark only the single remediation loop`)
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
    '0.3.0-rc.5',
    '0.4.0-alpha.1',
    '^24.22.3 || >=26.13.1',
    '0.1.0-beta.1',
    'v0.1.0-beta.1',
    'v0.1.0-beta.2',
    'v0.1.0-beta.3',
    'v0.1.0-beta.4',
    'v0.1.0-beta.5',
    CURRENT_TAG,
    CURRENT_TARBALL,
    OFFICIAL_REPOSITORY_URL,
    OFFICIAL_RELEASE_URL,
    'git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git',
    'cd DSH-FortisLoop',
    'pnpm install --frozen-lockfile',
    'pnpm build',
    'pnpm pack',
    `dsh plugin --profile web add .\\${CURRENT_TARBALL}`,
    `npx @deepseek-ai/dsh plugin --profile web add .\\${CURRENT_TARBALL}`,
    '`enabled`',
    '`true`',
    '`timeoutMs`',
    '`llm`',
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
  if (file === 'README.en.md' && !text.includes('earlier build')) {
    issue(issues, `${file}: expected the earlier-build caveat for v0.1.0-beta.1`)
  }
  if (file === 'README.md' && !text.includes('较早的构建')) {
    issue(issues, `${file}: expected the earlier-build caveat for v0.1.0-beta.1`)
  }
  for (const token of [
    'multi-Agent',
    'root Agent',
    'idle resident',
    'action-review prompt',
    'not tool interception',
  ]) {
    if (file === 'README.en.md' && !text.includes(token)) {
      issue(
        issues,
        `${file}: the beta.6 multi-Agent passive gate / action-review fact ${JSON.stringify(token)} is missing`,
      )
    }
  }
  for (const token of ['多 Agent', '根 Agent', '空闲驻留', '操作送审提示', '不拦截工具调用']) {
    if (file === 'README.md' && !text.includes(token)) {
      issue(
        issues,
        `${file}: the beta.6 multi-Agent passive gate / action-review fact ${JSON.stringify(token)} is missing`,
      )
    }
  }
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
    const enText = readText(root, english)
    const zhText = readText(root, chinese)
    const enTarget = path.relative(path.dirname(english), chinese).split(path.sep).join('/')
    const zhTarget = path.relative(path.dirname(chinese), english).split(path.sep).join('/')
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
    `DSH-FortisLoop ${CURRENT_TAG}`,
    CURRENT_TAG,
    CURRENT_TARBALL,
    `${CURRENT_TARBALL}.sha256`,
    '2026-12-27',
    'v0.1.0-beta.1',
    '2026-12-26',
    'v0.1.0-beta.4',
    'v0.1.0-beta.5',
    PREVIOUS_RELEASE_URL,
    OFFICIAL_RELEASE_URL,
    'GitHub prerelease',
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
    'data-fortisloop-slot',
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
    'invalid-json',
    'steer-failed',
    'FortisLoop review metrics',
    'FortisLoop main flow usage',
    'fortisloop-review',
    '14/14',
    'fortisloop-subagent-gate.test.ts',
  ]) {
    if (!enContributing.includes(token))
      issue(issues, `CONTRIBUTING.en.md is missing ${JSON.stringify(token)}`)
    if (!zhContributing.includes(token)) issue(issues, `CONTRIBUTING.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of ['## 简体中文', '五字段', '需要澄清', '独立验收未完成']) {
    if (!zhContributing.includes(token)) issue(issues, `CONTRIBUTING.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of ['当前宿主套件共 14 项测试', '14 项测试', '2 个文件'])
    if (!zhContributing.includes(token)) issue(issues, `CONTRIBUTING.md is missing ${JSON.stringify(token)}`)
  for (const token of ['current host suite has 14 tests', '14 tests', '2 files'])
    if (!enContributing.includes(token))
      issue(issues, `CONTRIBUTING.en.md is missing ${JSON.stringify(token)}`)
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
    CURRENT_VERSION,
    CURRENT_TAG,
    '2026-12-27',
    `DSH-FortisLoop ${CURRENT_VERSION}`,
    CURRENT_TARBALL,
    `${CURRENT_TARBALL}.sha256`,
    `dsh plugin --profile web add .\\${CURRENT_TARBALL}`,
    '0.1.0-beta.1',
    'v0.1.0-beta.1',
    PREVIOUS_RELEASE_URL,
    '2026-12-26',
    OFFICIAL_REPOSITORY_URL,
    OFFICIAL_RELEASE_URL,
    '^0.3.0-alpha.1 || 0.4.0-alpha.1',
    '0.3.0-alpha.1',
    '0.3.0-rc.1',
    '0.3.0-rc.5',
    '0.4.0-alpha.1',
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
    'FortisLoop review metrics',
    'FortisLoop main flow usage',
    'invalid-json',
    'invalid-verdict',
    'steer-failed',
    'testOutcome',
    'priorClarifications',
    'FortisLoop',
    '14/14',
    'subagent-settled',
    'agent-message',
    'running',
  ]) {
    if (!enUsage.includes(token)) issue(issues, `docs/usage.en.md is missing ${JSON.stringify(token)}`)
    if (!zhUsage.includes(token)) issue(issues, `docs/usage.md is missing ${JSON.stringify(token)}`)
  }
  if (!enUsage.includes('GitHub prerelease')) issue(issues, 'docs/usage.en.md is missing "GitHub prerelease"')
  if (!zhUsage.includes('GitHub 预发布版')) issue(issues, 'docs/usage.md is missing "GitHub 预发布版"')
  for (const token of ['暂缓', '过期结果', '空闲驻留', '不消耗', '结算通知', '中间处理轮次'])
    if (!zhUsage.includes(token))
      issue(issues, `docs/usage.md is missing the beta.6 passive-gate fact ${JSON.stringify(token)}`)
  for (const token of [
    'defers',
    'stale result',
    'Idle resident',
    'consumes no',
    'settlement',
    'intermediate handling turns',
  ])
    if (!enUsage.includes(token))
      issue(issues, `docs/usage.en.md is missing the beta.6 passive-gate fact ${JSON.stringify(token)}`)
  const enArchitecture = readText(root, 'docs/architecture.en.md')
  const zhArchitecture = readText(root, 'docs/architecture.md')
  for (const token of [
    'MAX_REVIEWS_PER_TASK = 8',
    'MAX_STEERS_PER_TASK = 7',
    'VERIFIER_SYSTEM_PROMPT',
    'buildVerifierUserMessage',
    'startActivation',
    'subagent/catalog',
    'temperature',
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
    '32,000',
    '600',
    '500',
    '200',
    'priorClarifications',
    'requirements',
    'context',
    'objectiveEvidence',
    'deliverable',
    'testOutcome',
    'ask_user_question',
    'user-question-reply',
    'sessionProjections',
    'userQuestions',
    'inject = []',
    'subagents',
    'spawn',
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
    'listDescendants',
    'rootOf',
    'subagent/start',
    'subagent/end',
    'subagent-settled',
    'agent-message',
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
    '14/14',
    'fortisloop-subagent-gate.test.ts',
    'taskTurns',
  ]) {
    if (!enArchitecture.includes(token))
      issue(issues, `docs/architecture.en.md is missing ${JSON.stringify(token)}`)
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of [
    'data-boundaries',
    'needs-clarification',
    'error',
    'invalid-verdict',
    'truncated-output',
  ]) {
    if (!enArchitecture.includes(token))
      issue(issues, `docs/architecture.en.md is missing ${JSON.stringify(token)}`)
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of [
    'does not claim perfect semantic requirement rewriting',
    'FortisLoop review metrics',
    'FortisLoop main flow usage',
  ]) {
    if (!enArchitecture.includes(token))
      issue(issues, `docs/architecture.en.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of [
    '不声称做到了完美的语义需求改写',
    'FortisLoop review metrics',
    'FortisLoop main flow usage',
  ]) {
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing ${JSON.stringify(token)}`)
  }
  for (const token of [
    '多 Agent 协作下的被动验收触发',
    '根 Agent',
    '空闲驻留',
    '回退既有停止验收行为',
    '等待用户回答的本地子 Agent',
    '仅含 `subagent-settled`/`agent-message` 通知',
    '连续 `taskTurns`',
    '中间即使只有结算通知、没有 requirement entry 的根 Agent 处理轮次',
    '只容忍本次验收预留 verifier `childId` 的 `subagent/catalog` 新增',
    '验收返回后会重跑门控查询',
    '验收返回后的 `isCurrent()` 复核都适用这一回退',
    '门控不可用时不会阻止本次验收结果继续裁决',
    '普通路径下，选中条目涉及的轮次加上当前轮构成工具证据和交付文本的查找范围',
    '仅含子 Agent 结算/消息（`subagent-settled`/`agent-message`）的续跑快照则取所选 requirement chain 最早锚点轮次到当前轮的连续区间（`taskTurns`）',
    '以纳入中间结算处理轮次的根工具、修改与测试证据，但不引入更早任务',
  ])
    if (!zhArchitecture.includes(token))
      issue(issues, `docs/architecture.md is missing the beta.6 passive-gate fact ${JSON.stringify(token)}`)
  for (const token of [
    'Passive verification gating in multi-Agent collaboration',
    'root Agent',
    'idle resident',
    'falls back to the existing stop-time verification behavior',
    'local subagent waiting for a user answer',
    'A settlement-continuation turn containing only `subagent-settled`/`agent-message` notices and no human input',
    'contiguous `taskTurns`',
    'an intermediate root handling turn with only settlement notices and no requirement entry still contributes its root tool, change, and test records',
    "`isCurrent()` is async, re-runs the gate query after verification returns, and tolerates only the `subagent/catalog` addition for this review's reserved verifier `childId`",
    'to the `isCurrent()` recheck after verification returns',
    'when the gate is unavailable during the recheck, it does not block the verdict from being ruled on',
    'On the ordinary path, the turns represented by the selected entries plus the current turn define where to look for tools and deliverable text',
    "the lookup uses the contiguous range (`taskTurns`) from the selected requirement chain's earliest anchored turn through the current turn",
    'root tool, change, and test evidence from intermediate settlement-handling turns is included without bringing in earlier tasks',
  ])
    if (!enArchitecture.includes(token))
      issue(
        issues,
        `docs/architecture.en.md is missing the beta.6 passive-gate fact ${JSON.stringify(token)}`,
      )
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
    if (pkg.version !== CURRENT_VERSION)
      issue(issues, `package.json version should be the published prerelease ${CURRENT_VERSION}`)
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
      'icon.svg',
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
