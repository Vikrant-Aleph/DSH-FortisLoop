import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

import { resolveConfig } from '../../src/core/config.js'

import {
  DOC_FILES,
  ENGLISH_DOC_FILES,
  EN_DESCRIPTION,
  EN_INTRO,
  EN_TAGLINE,
  NPM_PACKAGE_URL,
  OFFICIAL_REPOSITORY_URL,
  README_BLOB_BASE_URL,
  README_LOGO_URL,
  ZH_DESCRIPTION,
  ZH_INTRO,
  ZH_TAGLINE,
  extractLinkDestinations,
  extractFencedBlocks,
  findStaleActivityPhrases,
  findStaleBudgetPhrases,
  findStaleReleasePhrases,
  findStaleSettingsPhrases,
  findStaleStatusPhrases,
  findStaleVerifierPhrases,
  findStaleVerifyTaskPhrases,
  findHanCharacters,
  headings,
  isAllowedReadmeRemoteUrl,
  remoteUrls,
  validateBilingualPairs,
  validateDocs,
  validateEnglishDocsHaveNoHan,
  validateMetadataAndAssets,
  validateReadme,
  validateReadmeAbsoluteLinks,
  validateRelativeLinks,
  validateStaleActivityWording,
  validateStaleBudgetWording,
  validateStaleReleaseWording,
  validateStaleSettingsWording,
  validateStaleStatusWording,
  validateStaleVerifierWording,
  validateStaleVerifyTaskWording,
} from '../../scripts/validate-docs.mjs'
import { DIAGRAMS_PER_README, extractMermaidBlocks } from '../../scripts/render-diagrams.mjs'
import { validateWebp } from '../../scripts/verify-pack.mjs'
import { PACKAGE_VERSION, renderDocVersion, validateDocVersionFiles } from '../../scripts/doc-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n?/g, '\n')
const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')) as Record<string, unknown>

const READMES = ['README.en.md', 'README.md']
const DSH_RANGE = '^0.3.0-alpha.1 || >=0.4.0-alpha.1'
const PUBLISHED_DSH_RANGE = '^0.3.0-alpha.1 || 0.4.0-alpha.1'
const NODE_RANGE = '^24.22.3 || >=26.13.1'
const CURRENT_VERSION = PACKAGE_VERSION
const CURRENT_TAG = `v${CURRENT_VERSION}`
const CURRENT_TARBALL = `dsh-fortisloop-${CURRENT_VERSION}.tgz`
const PREVIOUS_VERSION = '0.1.0'
const PREVIOUS_TAG = `v${PREVIOUS_VERSION}`
const LAST_PRERELEASE_VERSION = '0.1.0-beta.6'
const LAST_PRERELEASE_TAG = `v${LAST_PRERELEASE_VERSION}`
const CURRENT_RELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/${CURRENT_TAG}`
const PREVIOUS_RELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/${PREVIOUS_TAG}`
const LAST_PRERELEASE_URL = `${OFFICIAL_REPOSITORY_URL}/releases/tag/${LAST_PRERELEASE_TAG}`
const VERIFIED_DSH_VERSIONS = ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-rc.1']
const DOC_WITH_META = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']
const HOST_TEST_FILES = [
  'fortisloop-host.test.ts',
  'fortisloop-subagent-gate.test.ts',
  'fortisloop-action-review.test.ts',
  'isolation.test.ts',
]

/**
 * Count executed host cases from source: literal `it('...')` declarations plus
 * the entries of each same-file data table referenced by `it.each(NAME)`.
 * Entries are the 4-space-indented object starts of the table literal.
 */
function countExecutedHostCases(source: string): number {
  let total = (source.match(/^\s+it\('/gm) ?? []).length
  for (const match of source.matchAll(/^\s+it\.each\(([A-Za-z_]\w*)\)\(/gm)) {
    const tableName = match[1] as string
    const declaration = source.indexOf(`const ${tableName}`)
    const entriesStart = declaration === -1 ? -1 : source.indexOf('= [', declaration)
    const entriesEnd = entriesStart === -1 ? -1 : source.indexOf('\n  ]', entriesStart)
    if (declaration === -1 || entriesStart === -1 || entriesEnd === -1) {
      throw new Error(`cannot find it.each table ${tableName}`)
    }
    total += (source.slice(entriesStart, entriesEnd).match(/^    \{$/gm) ?? []).length
  }
  return total
}

/** Copy the documentation contract inputs to an isolated directory for mutation tests. */
function copyDocs(target: string): void {
  fs.mkdirSync(path.join(target, 'docs'), { recursive: true })
  fs.mkdirSync(path.join(target, 'locale'), { recursive: true })
  fs.cpSync(path.join(root, 'docs', 'templates'), path.join(target, 'docs', 'templates'), {
    recursive: true,
  })
  fs.cpSync(path.join(root, 'eval', 'offline'), path.join(target, 'eval', 'offline'), { recursive: true })
  for (const name of fs.readdirSync(path.join(root, 'docs'))) {
    if (name.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', name), path.join(target, 'docs', name))
  }
  for (const name of fs.readdirSync(path.join(root, 'locale'))) {
    fs.copyFileSync(path.join(root, 'locale', name), path.join(target, 'locale', name))
  }
  for (const name of [
    'README.en.md',
    'README.md',
    'CONTRIBUTING.en.md',
    'CONTRIBUTING.md',
    'CHANGELOG.en.md',
    'CHANGELOG.md',
    'package.json',
    'icon.webp',
    'LICENSE',
  ]) {
    fs.copyFileSync(path.join(root, name), path.join(target, name))
  }
}

describe('documentation contract', () => {
  it('counts parameterized host cases from table entries rather than fixed totals', () => {
    const source = [
      '  const cases = [',
      '    {',
      "      name: 'first',",
      '    },',
      '    {',
      "      name: 'second',",
      '    },',
      '  ]',
      "  it('ordinary', () => {})",
      "  it.each(cases)('$name', () => {})",
    ].join('\n')
    expect(countExecutedHostCases(source)).toBe(3)
    expect(countExecutedHostCases(source.replace("    {\n      name: 'second',\n    },\n", ''))).toBe(2)
  })
  it('passes every structural, bilingual, link, metadata, and asset check', () => {
    expect(validateDocs(root)).toEqual([])
    expect(validateDocs(root)).toHaveLength(0)
  })

  it('documents optional pending actions and the Chat-mode boundary in both languages', () => {
    for (const file of [
      'README.md',
      'README.en.md',
      'docs/usage.md',
      'docs/usage.en.md',
      'docs/DETAIL.md',
      'docs/DETAIL.en.md',
    ]) {
      const text = read(file)
      expect(text, file).toContain('`pending_action`')
      expect(text, file).toContain('Chat')
    }
    expect(read('docs/architecture.md')).toContain('内部纠正')
    expect(read('docs/architecture.en.md')).toContain('internal correction')
  })

  it('documents bounded consequential history and independent completion checks in both languages', () => {
    for (const file of [
      'docs/usage.md',
      'docs/usage.en.md',
      'docs/architecture.md',
      'docs/architecture.en.md',
    ]) {
      const text = read(file)
      expect(text, file).toContain('operationHistoryIncomplete')
      expect(text, file).toContain('48,000')
      expect(text, file).toContain('96')
      expect(text, file).toContain('24')
      expect(text, file).toContain('pre-action')
      expect(text, file).toContain('completion')
    }
    expect(read('docs/usage.md')).toContain('单条观察的输出被裁剪')
    expect(read('docs/usage.en.md')).toContain('Clipping one observation')
    expect(read('docs/architecture.md')).toContain('不同范围的操作前验收与停止')
    expect(read('docs/architecture.en.md')).toContain('Distinct-scope pre-action and stop checks')
  })

  it('keeps the fixed opening order, Chinese-only default prose, and English-only overview', () => {
    for (const readme of READMES) {
      expect(validateReadme(root, readme)).toEqual([])
      expect(headings(read(readme), 1)).toEqual(['DSH-FortisLoop'])
    }
    expect(headings(read('README.en.md'), 2).slice(0, 3)).toEqual([
      'Overview',
      'Installation',
      'How the loop changes',
    ])
    expect(headings(read('README.md'), 2).slice(0, 3)).toEqual(['简介', '安装方式', '安装前后发生了什么'])
    expect(read('README.en.md')).toContain(EN_INTRO)
    expect(read('README.md')).toContain(ZH_INTRO)
    expect(read('README.en.md')).toContain(EN_TAGLINE)
    expect(read('README.md')).toContain(ZH_TAGLINE)
    const enTitle = read('README.en.md').split('## Overview')[0] ?? ''
    const zhTitle = read('README.md').split('## 简介')[0] ?? ''
    expect(enTitle).toMatch(/Agent Loop/i)
    expect(zhTitle).toContain('Agent Loop')
    const enOverview = read('README.en.md').split('## Overview')[1]?.split('## Installation')[0] ?? ''
    const zhOverview = read('README.md').split('## 简介')[1]?.split('## 安装方式')[0] ?? ''
    expect(enOverview).toMatch(/gaps back to the \*\*same main Agent\*\*.*(?:verify or fix).*checked again/i)
    expect(zhOverview).toMatch(/缺口反馈给\*\*同一个主 Agent\*\*.*补测或修复.*再检查结果/)
    expect(read('README.en.md')).not.toContain(ZH_TAGLINE)
    expect(read('README.md')).not.toContain(EN_TAGLINE)
    for (const forbidden of [
      'English overview',
      '**English overview**',
      EN_INTRO,
      'Check failed · repair requested',
      'Remediating',
      '验收未通过 · 已请求修复',
      '未通过 · 已停止干预',
    ]) {
      expect(read('README.md'), forbidden).not.toContain(forbidden)
    }
    expect(read('README.en.md').indexOf('**English overview**')).toBe(-1)
    for (const file of DOC_FILES) {
      const text = read(file)
      expect(text, file).not.toContain('This page is for')
      expect(text, file).not.toContain('本页面向')
      expect(text, file).not.toContain('| Audience |')
      expect(text, file).not.toContain('适合谁')
    }
  })

  it('keeps exactly four independent Mermaid flowcharts with current protocol labels', () => {
    const en = extractMermaidBlocks(read('README.en.md'))
    const zh = extractMermaidBlocks(read('README.md'))
    expect(en).toHaveLength(DIAGRAMS_PER_README)
    expect(zh).toHaveLength(DIAGRAMS_PER_README)
    for (const blocks of [en, zh]) {
      const [first = '', second = '', third = '', fourth = ''] = blocks
      for (const block of blocks) {
        expect(block).toContain('flowchart TD')
        expect(block).toContain('classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63')
        expect(block).toContain('classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447')
      }
      expect(first).not.toContain('#E2F9F1')
      expect(first).not.toContain('#FFF5E3')
      expect(second).toContain('classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46')
      expect(second).toContain('classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C')
      expect(second.split('#FFF5E3')).toHaveLength(2)
      expect(second).toContain('R --> B')
      expect(second).toContain('class V,F review')
      expect(second).toContain('class R retry')
      expect(third).toContain('classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46')
      expect(third).toContain('classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C')
      expect(third.split('#FFF5E3')).toHaveLength(2)
      expect(third).toContain('class A,B,D,E,F,I,K base')
      expect(third).toContain('class C review')
      expect(third).toContain('class H,J,N retry')
      expect(third).toContain('class G,P,Q,L,M endNode')
      expect(third).toContain('C -.-> M[')
      expect(third).toContain('H --> I{')
      expect(third).toContain('J --> K{')
      expect(fourth).toContain('classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46')
      expect(fourth).toContain('classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C')
      expect(fourth.split('#FFF5E3')).toHaveLength(2)
      expect(fourth).toContain('class A,B,C,D,G,S,I,K base')
      expect(fourth).toContain('class V,P review')
      expect(fourth).toContain('class J,R retry')
      expect(fourth).toContain('class Z,W endNode')
      expect(fourth).toContain('W --> G[')
      expect(fourth).toContain('G --> S[')
      expect(fourth).toContain('S --> A')
      expect(fourth).toContain('J --> S')
      expect(fourth).toContain('R --> A')
    }
    for (const label of ['User task', 'Calls a tool?', 'Turn ends']) expect(en[0]).toContain(label)
    for (const label of ['用户任务', '调用工具？', '本轮结束']) expect(zh[0]).toContain(label)
    for (const label of [
      'Enabled and eligible?',
      'Not eligible · original flow ends unchanged',
      'Check passed',
      'Incomplete · gaps remain',
      'Unverified · evidence is insufficient',
      'Needs clarification · waiting for your answer',
      'Blocked · needs your input or permission',
      'Independent verification did not complete',
      'Feedback gap · main Agent repairs',
      'Feedback and recheck within budget',
      'Failed or could not finish',
    ]) {
      expect(en[1], label).toContain(label)
    }
    for (const label of [
      '启用且满足验收条件？',
      '不进入验收 · 原流程照常结束',
      '验收通过',
      '仍有遗漏 · 需要修复',
      '未验证 · 证据不足',
      '需要澄清 · 等待你的回答',
      '受阻 · 需要你提供条件或权限',
      '独立验收未完成',
      '反馈缺口 · 主 Agent 修复',
      '预算内发反馈并复验',
      '失败或无法完成',
    ]) {
      expect(zh[1], label).toContain(label)
    }
    for (const label of [
      'Hard-to-reverse action',
      'Main Agent calls verify_task directly',
      'optional pending_action',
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
    ]) {
      expect(en[2], label).toContain(label)
    }
    for (const label of [
      '难以撤回的操作',
      '主 Agent 直接调用 verify_task',
      '可选 pending_action',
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
    ]) {
      expect(zh[2], label).toContain(label)
    }
    for (const label of [
      'Is the stopping Agent the root Agent?',
      'No overall verification',
      'Are related subagents or descendants still working?',
      'Defer · no verifier model call',
      'consumes no review or feedback budget',
      'Start one overall verification',
      'Discard the stale result',
      'used attempts are not refunded',
      'Overall verification passed · FortisLoop row shown',
      'Apply existing feedback, recheck, and budget rules',
    ]) {
      expect(en[3], label).toContain(label)
    }
    for (const label of [
      '停止的是根 Agent？',
      '不触发整体验收',
      '相关子 Agent 或后代仍在工作？',
      '暂缓 · 不调用验收模型',
      '不消耗验收或反馈次数',
      '启动一次整体验收',
      '丢弃过期结果',
      '已用次数不退',
      '整体验收通过 · 显示 FortisLoop 行',
      '按现有反馈、复验与预算规则处理',
    ]) {
      expect(zh[3], label).toContain(label)
    }
    for (const stale of [
      'fortisloop_action_review',
      'Unreleased development build',
      'submits the exact action, target, and candidate',
      'pendingAction',
      '未发布开发版',
      '提交精确的 action、target、candidate',
    ]) {
      expect([...en, ...zh].join('\n'), stale).not.toContain(stale)
    }
    for (const block of en) expect(findHanCharacters(block)).toEqual([])
  })

  it('documents one verification service with verify_task, stage rules, coalescing, and reliable PASS reuse', () => {
    const en = read('README.en.md')
    const zh = read('README.md')
    expect(headings(en, 2)).toEqual([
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
    ])
    expect(headings(zh, 2)).toEqual([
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
    ])
    expect(headings(en, 3)).toEqual(
      expect.arrayContaining([
        'How do I get an irreversible action reviewed?',
        'How is verification handled when several Agents run in parallel?',
      ]),
    )
    expect(headings(zh, 3)).toEqual(
      expect.arrayContaining(['遇到不可逆操作怎么验收？', '多个 Agent 并行怎么验收？']),
    )
    for (const token of [
      '`pending_action`',
      'one verification service',
      'ordinary stop',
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
    ]) {
      expect(en, token).toContain(token)
    }
    for (const token of [
      '`pending_action`',
      '共享验收服务',
      '普通停止时',
      '不是任务完成',
      '不自动 steer',
      '共享每轮 8 次验收',
      '7 条自动修复反馈',
      '同范围合流',
      '可靠 `PASS` 复用',
      '外部操作状态指纹',
      '仅主 Agent 可用',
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
      'read/search/shell',
      'run_code',
      '未知第三方工具',
      'goal、schedule、timeline 等只读查询入口',
    ]) {
      expect(zh, token).toContain(token)
    }
    for (const misleading of [
      'No FortisLoop row',
      'shows no `FortisLoop` row',
      'uses none of the 8/7 budget',
      'Proactive review is not plugin-hosted verification',
      'no general-purpose manual recheck API',
      '没有泛用的手动复验 API',
      '不显示 `FortisLoop` 行',
      '不计入 8/7 预算',
      'fortisloop_action_review',
      'pendingAction',
    ]) {
      expect(`${en}\n${zh}`).not.toContain(misleading)
    }
    expect(findStaleVerifyTaskPhrases(`${en}\n${zh}`)).toEqual([])
  })

  it('references the absolute raw GitHub logo in both README title areas with localized alternative text', () => {
    const en = read('README.en.md')
    const zh = read('README.md')
    const enLogo = /<img\b[^>]*\bsrc="[^"]+"[^>]*>/.exec(en)?.[0] ?? ''
    const zhLogo = /<img\b[^>]*\bsrc="[^"]+"[^>]*>/.exec(zh)?.[0] ?? ''
    expect(enLogo).toContain(`src="${README_LOGO_URL}"`)
    expect(zhLogo).toContain(`src="${README_LOGO_URL}"`)
    expect(enLogo).toMatch(/\balt="DSH-FortisLoop icon: /)
    expect(zhLogo).toMatch(/\balt="DSH-FortisLoop 图标：/)
    for (const readme of [en, zh]) {
      expect(readme.indexOf(README_LOGO_URL)).toBeLessThan(readme.indexOf('# DSH-FortisLoop'))
      expect(readme).not.toContain('src="assets/')
    }
  })

  it('uses only truthful static badges, absolute repository or npm links, and the real release links', () => {
    for (const readme of READMES) {
      const urls = remoteUrls(read(readme))
      const badges = urls.filter((url) => url.startsWith('https://img.shields.io/badge/'))
      expect(badges).toHaveLength(3)
      for (const url of badges) {
        expect(url).not.toMatch(/actions|workflow|CI-/i)
        expect(url).not.toContain('github.com')
      }
      for (const url of urls) {
        if (url.startsWith('https://img.shields.io/badge/')) continue
        expect(isAllowedReadmeRemoteUrl(url), `${readme}: unexpected remote URL ${url}`).toBe(true)
      }
      expect(urls).toContain(CURRENT_RELEASE_URL)
      expect(urls).toContain(PREVIOUS_RELEASE_URL)
      expect(urls).toContain(README_LOGO_URL)
      expect(urls).toContain(NPM_PACKAGE_URL)
      expect(urls).toContain(`${README_BLOB_BASE_URL}LICENSE`)
      const joined = urls.join('\n')
      expect(joined).toContain('License-MIT-2366A0')
      expect(joined).toContain('DSH-%5E0.3.0--alpha.1%20%7C%7C%20%3E%3D0.4.0--alpha.1-0A9782')
      expect(joined).toContain('Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0')
    }
    expect(remoteUrls(read('README.en.md'))).toContain(`${README_BLOB_BASE_URL}README.md`)
    expect(remoteUrls(read('README.md'))).toContain(`${README_BLOB_BASE_URL}README.en.md`)
    expect(remoteUrls(read('README.en.md'))).toContain(
      `${README_BLOB_BASE_URL}docs/usage.en.md#compatibility`,
    )
    expect(remoteUrls(read('README.md'))).toContain(`${README_BLOB_BASE_URL}docs/usage.md#compatibility`)
    expect(isAllowedReadmeRemoteUrl('https://evil.example/README.md')).toBe(false)
    expect(isAllowedReadmeRemoteUrl('https://github.com/Vikrant-Aleph/Other/blob/main/README.md')).toBe(false)
    for (const readme of READMES) expect(read(readme)).not.toMatch(/\bnpm\s+install\b/)
  })

  it('recommends online npm installation in the plugin page before the GitHub alternative', () => {
    const facts = {
      'README.en.md': {
        current: `available from the [GitHub v${CURRENT_VERSION} Release]`,
        ui: ['Plugins → Add plugin', 'Add plugin', 'Enable now', 'npm registry', 'npm mirror'],
        recommended: /^### .*Recommended.*npm.*Plugins page/im,
        alternative: /^### .*Alternative.*GitHub.*(?:package|tarball)/im,
      },
      'README.md': {
        current: `已发布为 [GitHub v${CURRENT_VERSION} Release]`,
        ui: ['插件 → 添加插件', '添加插件', '立即启用', 'npm registry', 'npm 镜像'],
        recommended: /^### .*推荐.*插件页面.*npm.*安装/m,
        alternative: /^### .*备选.*GitHub.*(?:包|压缩包)/m,
      },
    }
    for (const [readme, expected] of Object.entries(facts)) {
      const text = read(readme)
      expect(text, readme).toContain(expected.current)
      const recommended = text.search(expected.recommended)
      const alternative = text.search(expected.alternative)
      expect(recommended, readme).toBeGreaterThan(-1)
      expect(alternative, readme).toBeGreaterThan(recommended)
      const recommendedSection = text.slice(recommended, text.indexOf('\n### ', recommended + 1))
      expect(recommendedSection, readme).toContain(expected.ui[0])
      expect(recommendedSection, readme).toContain('dsh-fortisloop')
      expect(recommendedSection, readme).toContain(expected.ui[2])
      expect(recommendedSection, readme).toContain('npm registry')
      for (const token of expected.ui) expect(text, `${readme}: ${token}`).toContain(token)
      expect(text, readme).toContain('dsh plugin --profile web add dsh-fortisloop')
      expect(text, readme).toContain('npx @deepseek-ai/dsh plugin --profile web add dsh-fortisloop')
      expect(text, readme).toContain(`dsh plugin --profile web add .\\${CURRENT_TARBALL}`)
      expect(text, readme).toContain(`${CURRENT_TARBALL}.sha256`)
      expect(findStaleReleasePhrases(text), readme).toEqual([])
      expect(text).not.toMatch(/\bnpm\s+install\b/)
    }
    expect(read('README.en.md')).toContain('npm package page')
    expect(read('README.md')).toContain('npm 包页')
    expect(read('README.en.md')).not.toContain(`Version ${CURRENT_VERSION} is published to npm`)
    expect(read('README.md')).not.toContain(`${CURRENT_VERSION} 正式版已发布到 npm`)
  })

  it('documents the forward-compatible DSH range and keeps published-release history', () => {
    expect(DSH_RANGE).toBe('^0.3.0-alpha.1 || >=0.4.0-alpha.1')
    expect(PUBLISHED_DSH_RANGE).toBe('^0.3.0-alpha.1 || 0.4.0-alpha.1')
    for (const file of READMES) {
      const text = read(file)
      expect(text, file).toContain(DSH_RANGE)
      expect(text, file).toContain(NODE_RANGE)
      expect(text, file).toContain('0.4.0-rc.1')
      expect(text, file).toContain('0.2.x')
      expect(text, file).toContain(PREVIOUS_TAG)
      expect(text, file).toContain(LAST_PRERELEASE_TAG)
      expect(text, file).toContain('v0.1.0-beta.1')
    }
    for (const file of [
      'docs/usage.en.md',
      'docs/usage.md',
      'CONTRIBUTING.en.md',
      'CONTRIBUTING.md',
      'docs/DETAIL.en.md',
      'docs/DETAIL.md',
      'docs/architecture.en.md',
      'docs/architecture.md',
    ]) {
      const text = read(file)
      expect(text, file).toContain(DSH_RANGE)
      expect(text, file).toContain(PUBLISHED_DSH_RANGE)
      expect(text, file).toContain('0.4.0-rc.1')
      for (const version of VERIFIED_DSH_VERSIONS) expect(text, `${file}: ${version}`).toContain(version)
      expect(text, file).not.toContain('Only `0.4.0-alpha.1` is included from the 0.4 series')
      expect(text, file).not.toContain('0.4 系列只纳入 `0.4.0-alpha.1`')
      expect(text, file).not.toContain('other 0.4 alphas')
      expect(text, file).not.toContain('其他 0.4 alpha')
    }
    const zhUsage = read('docs/usage.md')
    const enUsage = read('docs/usage.en.md')
    for (const token of [
      'v0.1.0-beta.6 GitHub 预发布版',
      'v0.1.0-beta.5 GitHub 预发布版',
      'v0.1.0-beta.4 GitHub 预发布版',
      'v0.1.0-beta.3 GitHub 预发布版',
      'v0.1.0-beta.2 GitHub 预发布版',
      'v0.1.0-beta.1 GitHub 预发布版',
      '修正了 `0.1.0-beta.4` 的版本归因文档',
      '排障修正',
      '按需 Mermaid CLI',
      '旧排障说明',
      '完整 Mermaid CLI 开发依赖',
      '官方 CLI 离线安装',
      '非 junction 解包',
    ]) {
      expect(zhUsage, token).toContain(token)
    }
    for (const token of [
      'v0.1.0-beta.6 GitHub prerelease',
      'v0.1.0-beta.5 GitHub prerelease',
      'v0.1.0-beta.4 GitHub prerelease',
      'v0.1.0-beta.3 GitHub prerelease',
      'v0.1.0-beta.2 GitHub prerelease',
      'v0.1.0-beta.1 GitHub prerelease',
      'corrected the version attribution in the `0.1.0-beta.4` documentation',
      'troubleshooting fix',
      'on-demand Mermaid CLI',
      'old troubleshooting docs',
      'full Mermaid CLI dev dependencies',
      'official CLI',
      'non-junction extraction',
    ]) {
      expect(enUsage, token).toContain(token)
    }
    for (const file of ['docs/architecture.en.md', 'docs/architecture.md']) {
      const text = read(file)
      expect(text, file).toMatch(/beta\.5/)
      expect(text, file).toMatch(/version attribution|版本归因/)
      expect(text, file).toContain('v0.1.0-beta.1')
    }
    for (const file of [
      'docs/usage.en.md',
      'docs/usage.md',
      'docs/architecture.en.md',
      'docs/architecture.md',
    ]) {
      const text = read(file)
      if (file.includes('usage')) expect(text, file).toContain(CURRENT_RELEASE_URL)
      expect(text, file).toMatch(/官方 CLI|official CLI/)
      expect(text, file).toMatch(/非 junction|non-junction/)
    }
  })

  it('states the shared eight-review/seven-feedback budget, subagent verifier, and no-timeout contract', () => {
    for (const file of DOC_WITH_META) {
      const text = read(file)
      expect(findStaleBudgetPhrases(text), file).toEqual([])
      expect(findStaleVerifierPhrases(text), file).toEqual([])
      expect(findStaleStatusPhrases(text), file).toEqual([])
      expect(findStaleActivityPhrases(text), file).toEqual([])
      expect(findStaleReleasePhrases(text), file).toEqual([])
      expect(findStaleVerifyTaskPhrases(text), file).toEqual([])
      expect(findStaleSettingsPhrases(text), file).toEqual([])
    }
    expect(validateStaleBudgetWording(root)).toEqual([])
    expect(validateStaleVerifierWording(root)).toEqual([])
    expect(validateStaleStatusWording(root)).toEqual([])
    expect(validateStaleActivityWording(root)).toEqual([])
    expect(validateStaleReleaseWording(root)).toEqual([])
    expect(validateStaleVerifyTaskWording(root)).toEqual([])
    expect(validateStaleSettingsWording(root)).toEqual([])

    expect(findStaleBudgetPhrases('up to eight verification reviews and seven steering messages')).toEqual([])
    expect(findStaleBudgetPhrases('最多八次验收和七条引导')).toEqual([])
    expect(findStaleBudgetPhrases('the turn may need only one review')).toEqual([])
    expect(
      findStaleBudgetPhrases(
        'at most two reviews, an initial review plus one recheck, and one automatic remediation message',
      ),
    ).not.toEqual([])
    expect(findStaleBudgetPhrases('默认每任务最多两次验收和一条自动修复反馈')).not.toEqual([])
    expect(findStaleBudgetPhrases('at most one review is allowed per task')).not.toEqual([])
    expect(findStaleBudgetPhrases('reviewCount < 2 and steerCount < 1')).not.toEqual([])
    expect(findStaleVerifierPhrases('verifier subagent through subagents spawn startActivation')).toEqual([])
    expect(findStaleVerifierPhrases('不创建子 Agent 或调用其它模型；不主动读取项目指导')).toEqual([])
    expect(
      findStaleVerifierPhrases('ctx.llm.stream temperature 0 maxTokens 4096 timeoutMs 15000'),
    ).not.toEqual([])
    expect(findStaleVerifierPhrases('The verifier never runs tests itself.')).not.toEqual([])
    expect(
      findStaleStatusPhrases('not-passed remediating revised Check failed · repair requested'),
    ).not.toEqual([])
    expect(
      findStaleStatusPhrases('reviewing passed incomplete unverified needs-clarification blocked error'),
    ).toEqual([])
    expect(
      findStaleActivityPhrases(
        'The current Host collects no verification activities; legacy activity rendering is for old data only.',
      ),
    ).not.toEqual([])
    expect(
      findStaleActivityPhrases('verifier-child activities are captured; expandable Thinking rows'),
    ).toEqual([])
    expect(
      findStaleReleasePhrases(
        'v0.1.0 is unreleased; no Git remote; First-release steps (v0.1.0); Unreleased development build',
      ),
    ).not.toEqual([])
    expect(findStaleReleasePhrases('v0.1.0 formal GitHub Release; dsh-fortisloop-0.1.0.tgz')).toEqual([])
    expect(
      findStaleReleasePhrases(
        'DSH-FortisLoop is distributed only through GitHub Releases and is not published to npm',
      ),
    ).not.toEqual([])
    expect(findStaleReleasePhrases('DSH-FortisLoop 只通过 GitHub Release 分发，不发布到 npm')).not.toEqual([])
    expect(findStaleReleasePhrases('the workflow publishes to GitHub, not npm')).not.toEqual([])
    expect(
      findStaleVerifyTaskPhrases(
        'No FortisLoop row; uses none of the 8/7 budget; fortisloop_action_review takes action, target, and candidate; pendingAction',
      ),
    ).not.toEqual([])
    expect(findStaleVerifyTaskPhrases('未发布（Unreleased）；没有泛用的手动复验 API')).not.toEqual([])
    expect(
      findStaleVerifyTaskPhrases(
        'verify_task is parameterless; it hides known workflow tools and keeps read/search/shell, on-demand skills, unknown third-party tools, and PTC run_code.',
      ),
    ).toEqual([])
    expect(
      findStaleSettingsPhrases(
        "The only setting is the boolean enabled. You do not need to provide a model or API key; each review uses the current session's provider and model.",
      ),
    ).not.toEqual([])
    expect(
      findStaleSettingsPhrases(
        '唯一的配置项是布尔值 enabled；无需填写模型或密钥，每次验收都使用当前会话的提供方和模型，不能指定候选、范围、模型或提示词。',
      ),
    ).not.toEqual([])
    expect(
      findStaleSettingsPhrases(
        'The settings page can override acceptanceModel and acceptanceReasoningEffort; unset fields follow the current session and explicit off is valid.',
      ),
    ).toEqual([])
    expect(
      findStaleSettingsPhrases(
        '验收模型与推理强度可在设置页分别选择，未设置时跟随当前会话，显式 off 有效；调用本身不能按次指定模型。',
      ),
    ).toEqual([])

    const caps: Record<string, string[]> = {
      'README.en.md': [
        'up to 8 reviews',
        '7 automatic repair messages',
        'no plugin-imposed timeout or deadline',
      ],
      'README.md': ['最多 8 次验收', '7 条自动修复反馈', '没有插件设置的超时或截止时间'],
      'docs/architecture.en.md': [
        'MAX_REVIEWS_PER_TASK = 8',
        'MAX_STEERS_PER_TASK = 7',
        'no verification timeout or deadline',
      ],
      'docs/architecture.md': [
        'MAX_REVIEWS_PER_TASK = 8',
        'MAX_STEERS_PER_TASK = 7',
        '不设置验收超时或截止时间',
      ],
      'docs/usage.en.md': [
        'up to 8 reviews',
        '7 automatic repair messages',
        'no plugin-imposed timeout or deadline',
      ],
      'docs/usage.md': ['最多 8 次验收', '7 条自动修复反馈', '没有插件设置的超时或截止时间'],
      'docs/DETAIL.en.md': [
        'up to 8 reviews',
        '7 automatic repair messages',
        'no plugin-imposed timeout or deadline',
      ],
      'docs/DETAIL.md': ['最多 8 次验收', '7 条自动修复反馈', '没有插件设置的超时或截止时间'],
      'CONTRIBUTING.en.md': ['timeoutMs', 'no plugin-side timeout or deadline'],
      'CONTRIBUTING.md': ['timeoutMs', '验收不设插件侧超时或截止时间'],
    }
    for (const [file, tokens] of Object.entries(caps)) {
      for (const token of tokens) expect(read(file), `${file} should contain ${token}`).toContain(token)
    }
    for (const [file, verdicts] of Object.entries({
      'docs/DETAIL.en.md': ['Check passed', 'Incomplete', 'Unverified', 'Needs clarification', 'Blocked'],
      'docs/DETAIL.md': ['验收通过', '仍有遗漏', '未验证', '需要澄清', '受阻'],
    })) {
      for (const verdict of verdicts) expect(read(file), `${file}: ${verdict}`).toContain(verdict)
    }
  })

  it('renders current documentation versions from package.json and detects template drift', () => {
    expect(renderDocVersion('v{{VERSION}}')).toBe(`v${PACKAGE_VERSION}`)
    expect(() => renderDocVersion('{{UNKNOWN}}')).toThrow(/Unknown documentation template token/)
    expect(validateDocVersionFiles(root)).toEqual([])
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-doc-version-'))
    try {
      copyDocs(temp)
      const readme = path.join(temp, 'README.md')
      fs.writeFileSync(readme, fs.readFileSync(readme, 'utf8').replace(PACKAGE_VERSION, '9.9.9'), 'utf8')
      expect(validateDocVersionFiles(temp)).toContain(
        'README.md is out of sync with docs/templates/README.md.tmpl; run pnpm docs:version',
      )
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('fixes brand names, taglines, version pins, config defaults, and release asset naming', () => {
    const pkg = readJson('package.json')
    expect(pkg.description).toBe(`${ZH_TAGLINE} | ${EN_TAGLINE}`)
    expect(pkg.name).toBe('dsh-fortisloop')
    expect(pkg.version).toBe(PACKAGE_VERSION)
    expect(pkg.engines).toEqual({ node: NODE_RANGE, dsh: DSH_RANGE })
    expect(pkg.packageManager).toBe('pnpm@11.28.5')
    expect(read('README.md').startsWith('<p align="left">')).toBe(true)
    for (const readme of READMES) {
      const text = read(readme)
      expect(text).toContain('DSH-FortisLoop')
      expect(text).toContain(CURRENT_VERSION)
      expect(text).toContain(CURRENT_TAG)
      expect(text).toContain(CURRENT_TARBALL)
      expect(text).toContain(`${CURRENT_TARBALL}.sha256`)
      expect(text).toContain(CURRENT_RELEASE_URL)
      expect(text).toContain(PREVIOUS_RELEASE_URL)
      expect(text).toContain(LAST_PRERELEASE_URL)
      expect(text).toContain(PREVIOUS_VERSION)
      expect(text).toContain(LAST_PRERELEASE_VERSION)
      expect(text).toContain('git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git')
      expect(text).toContain('cd DSH-FortisLoop')
      expect(text).toContain('pnpm install --frozen-lockfile')
      expect(text).toContain('pnpm build')
      expect(text).toContain('pnpm pack')
      expect(text).toContain(`dsh plugin --profile web add .\\${CURRENT_TARBALL}`)
      expect(text).toContain(`npx @deepseek-ai/dsh plugin --profile web add .\\${CURRENT_TARBALL}`)
      expect(text).toContain('dsh-fortisloop')
      expect(text).toContain(DSH_RANGE)
      expect(text).toContain(NODE_RANGE)
      for (const version of ['0.3.0-alpha.1', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-rc.1']) {
        expect(text).toContain(version)
      }
      expect(text).toContain('0.2.x')
      expect(text).toMatch(/`enabled`[^\n]*`true`|`enabled` \| boolean \| `true`/)
      expect(text).toContain('`timeoutMs`')
      expect(text).toMatch(/没有插件设置的超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text).not.toMatch(
        /npm is not published|npm 也未发布|npm 尚未发布|不发布到 npm|not published to npm|distributed only through GitHub Releases|只通过 GitHub Release 分发/i,
      )
      expect(findStaleVerifyTaskPhrases(text)).toEqual([])
    }
    expect(read('README.en.md')).toContain('GitHub prereleases')
    expect(read('README.md')).toContain('GitHub 预发布版')
    expect(read('README.en.md')).toMatch(/^### .*Recommended.*npm.*Plugins page/im)
    expect(read('README.en.md')).toContain(
      `Alternative: install the ${CURRENT_VERSION} tarball from the command line`,
    )
    expect(read('README.en.md')).toMatch(/^### .*Alternative.*GitHub.*(?:package|tarball)/im)
    expect(read('README.en.md')).toContain('Build from source')
    expect(read('README.md')).toMatch(/^### .*推荐.*插件页面.*npm.*安装/m)
    expect(read('README.md')).toContain(`备选：通过命令行安装 ${CURRENT_VERSION} 压缩包`)
    expect(read('README.md')).toMatch(/^### .*备选.*GitHub.*(?:包|压缩包)/m)
    expect(read('README.md')).toContain('从源码构建')
    for (const readme of READMES) {
      const text = read(readme)
      expect(text, readme).not.toContain('old 36×36 icon')
      expect(text, readme).not.toContain('旧的 36×36 图标')
      expect(text, readme).not.toContain('.zh-CN.md')
    }
    for (const contributing of ['CONTRIBUTING.en.md', 'CONTRIBUTING.md']) {
      const text = read(contributing)
      expect(text).toContain(DSH_RANGE)
      expect(text).toContain(PUBLISHED_DSH_RANGE)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text).toContain(version)
      expect(text).toContain(CURRENT_TAG)
      expect(text).toContain(CURRENT_TARBALL)
      expect(text).toContain(`${CURRENT_TARBALL}.sha256`)
      expect(text).toContain(OFFICIAL_REPOSITORY_URL)
      expect(text).toContain(CURRENT_RELEASE_URL)
      expect(text).toContain(PREVIOUS_TAG)
      expect(text).toContain(LAST_PRERELEASE_TAG)
      expect(text).toContain('2026-12-28')
      expect(text).toContain('2026-12-27')
      expect(text).toContain('2026-12-26')
      expect(text).toContain('pnpm verify')
      expect(text).toContain('--require-tag')
      expect(text).toContain('--prerelease')
      expect(text).toContain('--out-dir')
      expect(text).toContain('dist/index.js')
      expect(text).toContain('dist/core/**')
      expect(text).toContain('subagents')
      expect(text).toContain('startActivation')
      expect(text).toContain('spawn')
      expect(text).toContain('timeoutMs')
      expect(text).toMatch(/验收不设插件侧超时或截止时间|no plugin-side timeout or deadline/)
      expect(text).not.toContain('`files` includes `dist`')
      expect(text).not.toContain('`files` 包含 `dist`')
      if (contributing.endsWith('.en.md')) expect(text).toContain('4 files')
      else expect(text).toContain('4 个文件')
    }
    expect(read('README.en.md')).toContain(`English | [Chinese](${README_BLOB_BASE_URL}README.md)`)
    expect(read('README.md')).toContain(`简体中文 | [English](${README_BLOB_BASE_URL}README.en.md)`)
    expect(validateEnglishDocsHaveNoHan(root)).toEqual([])
    for (const file of ENGLISH_DOC_FILES) expect(findHanCharacters(read(file)), file).toEqual([])
    expect(findHanCharacters('English only, with a stray 汉 character')).toEqual(['汉'])
  })

  it('documents the independent subagent verifier, blocklist isolation, stages, and concise protocol', () => {
    const userDocs = [
      'README.en.md',
      'README.md',
      'docs/usage.en.md',
      'docs/usage.md',
      'docs/DETAIL.en.md',
      'docs/DETAIL.md',
    ]
    const internalTokens = [
      'fortisloop-status-1',
      'fortisloop-status-8',
      'MAX_REVIEW_SLOTS = 8',
      'step/end',
      "groupTree: 'turn'",
      'data-fortisloop-status',
      'data-fortisloop-row',
      'data-fortisloop-slot',
      'tailView',
      'conversation.chat.node',
      'conversation.chat.turnTail',
      'aria-expanded',
      '800 ms',
      'uiConversation',
      'api/fortisloop.status',
      'createActivityCollector',
      'fl-act-*',
    ]
    for (const file of userDocs) {
      const text = read(file)
      for (const token of internalTokens) {
        expect(text, `${file} should keep internal detail out of user docs: ${token}`).not.toContain(token)
      }
    }
    for (const file of ['docs/usage.en.md', 'docs/usage.md']) {
      const text = read(file)
      for (const token of [
        'subagents',
        'spawn',
        'inject = []',
        'timeoutMs',
        'timeoutMet',
        'FortisLoop review metrics',
        'FortisLoop review cache summary',
        'FortisLoop main flow usage',
        'cacheHitRate',
        'example-session',
        'verify_task',
        'pre-action',
        'post-action',
        'completion',
        'incremental',
        'previousFindings',
        'truncated',
        'read/search/shell',
        'run_code',
        'trigger',
        'callId',
        'subCallId',
        'isError',
        'python -m pytest',
        'gh api',
        'tool/ptc',
      ]) {
        if (token === 'timeoutMet' || token === 'tool/ptc') continue
        expect(text, file).toContain(token)
      }
      expect(text).toMatch(
        /可展开.*(?:思考|工具|验收器活动)|expandable.*(?:Thinking|tool|verifier activities)/i,
      )
      expect(text).not.toContain('cart-session')
    }

    for (const file of ['docs/architecture.en.md', 'docs/architecture.md']) {
      const text = read(file)
      for (const token of [
        'MAX_REVIEWS_PER_TASK = 8',
        'MAX_STEERS_PER_TASK = 7',
        'VERIFIER_SYSTEM_PROMPT',
        'buildVerifierUserMessage',
        'buildVerifierPrompt',
        'startActivation',
        'subagent/catalog',
        'spawn',
        'maxTokens',
        'fortisloop-review',
        'timeoutMs',
        'PASS',
        'INCOMPLETE',
        'UNVERIFIED',
        'NEEDS_CLARIFICATION',
        'BLOCKED',
        'priorClarifications',
        'requirements',
        'objectiveEvidence',
        'workspaceChanges',
        'artifacts',
        'deliverable',
        'previousFindings',
        'truncated',
        'EvidenceTruncation',
        'testOutcome',
        'exitCode',
        'testCounts',
        'ask_user_question',
        'user-question-reply',
        'FortisLoop review metrics',
        'FortisLoop review cache summary',
        'FortisLoop main flow usage',
        'requests=unknown',
        'latencyMs=unknown',
        'cacheReadTokens',
        'cacheWriteTokens',
        'uncachedInputTokens',
        'outputTokens',
        'Status: INCOMPLETE',
        'Attempt: 1/8',
        '1. Requirement:',
        'Finding:',
        'Suggested action:',
        'Missing evidence:',
        '1. Question:',
        'Reason:',
        'Options:',
        'Recommendation:',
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
        'data-fortisloop-status',
        'fortisloop-status-1',
        'fortisloop-status-8',
        'MAX_REVIEW_SLOTS = 8',
        'step/end',
        'boundaries',
        'data-fortisloop-slot',
        'tailView',
        'data-fortisloop-action',
        'FortisLoop independent verification',
        'buildVerificationSnapshot',
        'computeEvidenceFingerprint',
        'canReusePass',
        'detectIrreversibleRequirement',
        'fitRequirementText',
        'selectVerificationTaskTurns',
        'selectVerificationTaskEvents',
        'summarizeVerificationScope',
        'evidence-unified.ts',
        'readTaskWorkspaceState',
        'MAX_TASK_WORKSPACE_PATHS = 64',
        'MAX_TASK_WORKSPACE_BYTES = 8 MiB',
        'MAX_TASK_WORKSPACE_READ_MS = 3_000',
        'workspace-coverage-unknown',
        'workspace-coverage-incomplete',
        'MAX_VERIFICATION_EVIDENCE_RECORDS = 96',
        'MAX_VERIFICATION_EVIDENCE_CHARS = 48_000',
        'MAX_VERIFICATION_WORKSPACE_CHANGES = 32',
        'VERIFIER_BLOCKED_TOOL_NAMES',
        'VERIFIER_BLOCKED_SECTION_NAMES',
        'VERIFIER_BLOCKED_CONTEXT_NAMES',
        'VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS',
        'deployment:persona-prefix',
        'agent-message',
        'runtime-context',
        'complete: true',
        'harness:identity',
        'app:web-surface',
        'mcp-resource-servers',
        'skill-catalog',
        'fortisloop-*',
        'read/search/shell',
        'run_code',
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
        'previousFindings',
        'unresolvedFindings',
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
        'never publishing `PASS`',
      ]) {
        if (token === 'never publishing `PASS`' || token === 'FortisLoop review cache summary') continue
        expect(text, `${file}: ${token}`).toContain(token)
      }
      expect(text, file).toMatch(
        /可展开.*(?:读取|思考|验收器活动)|expandable.*(?:Read|Thinking|verifier activities)/i,
      )
      expect(text, file).toContain('FortisLoop independent verification')
    }
    for (const token of [
      '不声称完美语义改写',
      '不合并子 Agent 自己的工具与测试记录',
      '中间即使只有结算通知、没有 requirement entry 的根 Agent 处理轮次',
      '不设置验收超时或截止时间',
      '请只处理上述未解决的需求',
      '先验证现有实现',
      '请用用户的语言一次问清尚未回答的关键问题',
      '截断本身不自动导致失败',
      '不主动读取项目指导',
      '绝不发布 `PASS`',
    ]) {
      expect(read('docs/architecture.md'), token).toContain(token)
    }
    for (const token of [
      'does not claim perfect semantic rewriting',
      "does not merge the subagents' own tool or test records",
      'an intermediate root handling turn with only settlement notices and no requirement entry still contributes its root tool, change, and test records',
      'the plugin imposes no verification timeout or deadline',
      'Address only the unresolved requirements above',
      'Verify the existing implementation first',
      'Ask the user the unanswered key questions once',
      'Truncation does not itself fail a review',
      'does not proactively read project guidance',
      'never publishing `PASS`',
    ]) {
      expect(read('docs/architecture.en.md'), token).toContain(token)
    }
    expect(read('docs/usage.en.md')).toContain('What you will see')
    expect(read('docs/usage.en.md')).toContain('Reviewing evidence…')
    expect(read('docs/usage.md')).toContain('你会看到什么')
    expect(read('docs/usage.md')).toContain('正在验收…')
  })

  it('documents a truthful, measured verification scope and the plugin detail pages', () => {
    const hostExecutedCounts = HOST_TEST_FILES.map((file) =>
      countExecutedHostCases(read(`tests/host/${file}`)),
    )
    const hostTestCount = hostExecutedCounts.reduce((total, count) => total + count, 0)
    expect(hostTestCount).toBeGreaterThan(0)
    expect(read('CONTRIBUTING.md')).toContain('当前宿主套件共 4 个文件')
    expect(read('CONTRIBUTING.md')).toContain(
      `4 个文件、${hostTestCount} 项全部通过（${hostTestCount}/${hostTestCount}，DSH \`0.3.0-rc.5\`）`,
    )
    expect(read('CONTRIBUTING.md')).toContain(
      `当前工作区最近一次本地记录为 4 个文件 ${hostTestCount} 项全部通过（${hostTestCount}/${hostTestCount}）`,
    )
    expect(read('CONTRIBUTING.en.md')).toContain('current host suite has 4 files')
    expect(read('CONTRIBUTING.en.md')).toContain(
      `4 files and ${hostTestCount} tests, all passing (${hostTestCount}/${hostTestCount} on DSH \`0.3.0-rc.5\`)`,
    )
    expect(read('CONTRIBUTING.en.md')).toContain(
      `4 files, ${hostTestCount} tests, all passing (${hostTestCount}/${hostTestCount})`,
    )
    for (const file of DOC_FILES) {
      const text = read(file)
      expect(text, file).not.toContain('20/20')
      expect(text, file).not.toContain('20 项测试')
      expect(text, file).not.toContain('20 tests')
      expect(text, file).not.toContain('29/29')
      expect(text, file).not.toContain('29 项')
      expect(text, file).not.toContain('29 tests')
      expect(text, file).not.toMatch(/3\s*个文件|3 files/)
    }
    expect(read('docs/architecture.md')).toContain('0.4.0-rc.1')
    expect(read('docs/architecture.en.md')).toContain('0.4.0-rc.1')
    for (const file of [
      'docs/usage.en.md',
      'docs/usage.md',
      'docs/architecture.en.md',
      'docs/architecture.md',
    ]) {
      const text = read(file)
      expect(text, file).toMatch(/官方 CLI|official CLI/)
      expect(text, file).toMatch(/完整宿主套件|full host suite/)
      expect(text, file).toMatch(/Windows GUI/)
    }
    expect(read('docs/architecture.en.md')).toContain(
      'complete Windows GUI interaction and actual cost remain untested',
    )
    expect(read('docs/architecture.en.md')).not.toMatch(/\b5\/5\b|\b20\/20\b/)

    expect(read('docs/DETAIL.en.md')).toContain('What it does')
    expect(read('docs/DETAIL.en.md')).toContain('What you will see')
    expect(read('docs/DETAIL.md')).toContain('它会做什么')
    expect(read('docs/DETAIL.md')).toContain('你会看到什么')
    for (const file of ['docs/DETAIL.en.md', 'docs/DETAIL.md']) {
      const text = read(file)
      expect(text, file).toMatch(/不是文件、只读或项目沙箱|not a file, read-only, or project sandbox/)
      expect(text, file).toMatch(/reliable `PASS` can be reused|可靠 `PASS` 可以复用/)
      expect(text, file).toMatch(/official CLI|官方 CLI/)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text, `${file}: ${version}`).toContain(version)
      expect(text, file).toMatch(/没有插件设置的超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text, file).toContain('enabled: false')
      expect(text, file).not.toContain('FortisLoop independent verification')
      expect(text, file).toContain('AGENTS.md')
      expect(text, file).toContain('read/search/shell')
      expect(text, file).toContain('run_code')
      expect(text, file).toMatch(/goal\/schedule\/timeline|goal、schedule、timeline/)
    }
  })

  it('keeps the bilingual pairs in sync and identical command/config examples', () => {
    expect(validateBilingualPairs(root)).toEqual([])
    for (const info of ['powershell', 'yaml']) {
      const english = extractFencedBlocks(read('README.en.md')).filter((block) => block.info === info)
      const chinese = extractFencedBlocks(read('README.md')).filter((block) => block.info === info)
      expect(english.length).toBeGreaterThan(0)
      expect(chinese).toEqual(english)
    }
    expect(read('README.en.md')).not.toContain('## 简介')
    expect(read('README.md')).not.toContain('## Overview')
    expect(headings(read('README.en.md'), 2)).toHaveLength(headings(read('README.md'), 2).length)
    expect(headings(read('docs/architecture.en.md'), 3)).toHaveLength(
      headings(read('docs/architecture.md'), 3).length,
    )
    expect(read('docs/usage.en.md')).toContain('enabled')
    expect(read('docs/usage.md')).toContain('enabled')
    const linkTargets = (file: string): string[] =>
      [...read(file).matchAll(/\]\(([^)\s]+)\)/g)]
        .map((match) => match[1] ?? '')
        .map((target) =>
          target.startsWith(README_BLOB_BASE_URL) ? target.slice(README_BLOB_BASE_URL.length) : target,
        )
        .filter((target) => !target.startsWith('http') && !target.startsWith('#'))
    for (const [english, chinese] of [
      ['README.en.md', 'README.md'],
      ['CONTRIBUTING.en.md', 'CONTRIBUTING.md'],
      ['docs/usage.en.md', 'docs/usage.md'],
      ['docs/architecture.en.md', 'docs/architecture.md'],
      ['docs/DETAIL.en.md', 'docs/DETAIL.md'],
    ] as const) {
      const chineseSwitchTarget = path.posix.basename(english)
      const englishSwitchTarget = path.posix.basename(chinese)
      for (const target of linkTargets(english)) {
        if (target === 'LICENSE' || target === englishSwitchTarget) continue
        expect(target, `${english} -> ${target}`).toMatch(/\.en\.md(?:#.*)?$/)
      }
      for (const target of linkTargets(chinese)) {
        if (target === 'LICENSE' || target === chineseSwitchTarget) continue
        expect(target, `${chinese} -> ${target}`).not.toContain('.en.md')
        expect(target, `${chinese} -> ${target}`).toMatch(/\.md(?:#.*)?$/)
      }
    }
  })

  it('documents a working profile override for the actual bundle row', () => {
    const [row] = parse(read('cordis.patch.yml'))[0].insert
    expect(resolveConfig(row.config)).toEqual({ enabled: true })
    for (const file of [...READMES, 'docs/usage.md', 'docs/usage.en.md']) {
      const patches = extractFencedBlocks(read(file))
        .filter(({ info }) => info === 'yaml')
        .flatMap(({ body }) => parse(body))
      const override = patches.find((patch) => patch.id === row.id && patch.config?.enabled === false)
      expect(override, file).toBeDefined()
      expect(resolveConfig(override.config), file).toEqual({ enabled: false })
    }
  })

  it('resolves all relative links and anchors and rejects a missing relative target', () => {
    expect(validateRelativeLinks(root)).toEqual([])
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-link-test-'))
    try {
      fs.writeFileSync(
        path.join(temp, 'README.md'),
        '[Broken](docs/missing.md) and [anchor](#nowhere)\n',
        'utf8',
      )
      const issues = validateRelativeLinks(temp, ['README.md'])
      expect(issues.some((problem) => problem.includes('does not resolve'))).toBe(true)
      expect(issues.some((problem) => problem.includes('anchor #nowhere'))).toBe(true)
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('keeps README links and images absolute and rejects relative or broken README links', () => {
    expect(validateReadmeAbsoluteLinks(root, 'README.en.md')).toEqual([])
    expect(validateReadmeAbsoluteLinks(root, 'README.md')).toEqual([])
    for (const readme of READMES) {
      const text = read(readme)
      const destinations = extractLinkDestinations(text)
      expect(destinations.length, readme).toBeGreaterThan(0)
      for (const { destination } of destinations) {
        expect(destination, `${readme}: ${destination}`).toMatch(/^https?:\/\//)
      }
      expect(text, readme).not.toContain('src="assets/')
    }

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-readme-link-test-'))
    try {
      copyDocs(temp)
      const original = read('README.en.md')
      const relative = `${original}\n\n[Relative docs](docs/usage.en.md)\n<img src="assets/logo.svg" alt="Relative logo">\n`
      fs.writeFileSync(path.join(temp, 'README.en.md'), relative, 'utf8')
      let issues = validateReadme(temp, 'README.en.md')
      expect(
        issues.some(
          (problem) =>
            problem.includes('README.en.md') && problem.includes('must be an absolute http(s) URL'),
        ),
      ).toBe(true)
      expect(
        validateDocs(temp).some(
          (problem) =>
            problem.includes('README.en.md') && problem.includes('must be an absolute http(s) URL'),
        ),
      ).toBe(true)

      const missingTarget = `${README_BLOB_BASE_URL}docs/missing.en.md`
      const brokenTarget = original.replace(`(${README_BLOB_BASE_URL}docs/usage.en.md)`, `(${missingTarget})`)
      expect(brokenTarget).not.toBe(original)
      fs.writeFileSync(path.join(temp, 'README.en.md'), brokenTarget, 'utf8')
      issues = validateReadme(temp, 'README.en.md')
      expect(
        issues.some((problem) => problem.includes(missingTarget) && problem.includes('does not resolve')),
      ).toBe(true)

      const brokenAnchor = original.replace(
        `${README_BLOB_BASE_URL}README.en.md#installation`,
        `${README_BLOB_BASE_URL}README.en.md#missing-anchor`,
      )
      expect(brokenAnchor).not.toBe(original)
      fs.writeFileSync(path.join(temp, 'README.en.md'), brokenAnchor, 'utf8')
      issues = validateReadme(temp, 'README.en.md')
      expect(issues.some((problem) => problem.includes('anchor #missing-anchor'))).toBe(true)

      const unexpected = `${original}\n\n[Unexpected](https://evil.example/README.md)\n`
      fs.writeFileSync(path.join(temp, 'README.en.md'), unexpected, 'utf8')
      issues = validateReadme(temp, 'README.en.md')
      expect(
        issues.some(
          (problem) =>
            problem.includes('unexpected remote URL') && problem.includes('https://evil.example/README.md'),
        ),
      ).toBe(true)
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('keeps locale metadata, plugin details, package files, and the WebP icon valid', () => {
    expect(validateMetadataAndAssets(root)).toEqual([])
    const en = readJson('locale/en.json') as { meta: Record<string, string> }
    const zh = readJson('locale/zh.json') as { meta: Record<string, string> }
    expect(en.meta.title).toBe('DSH-FortisLoop')
    expect(en.meta.description).toBe(EN_DESCRIPTION)
    expect(en.meta.detail).toBe('docs/DETAIL.en.md')
    expect(zh.meta.title).toBe('DSH-FortisLoop')
    expect(zh.meta.description).toBe(ZH_DESCRIPTION)
    expect(zh.meta.detail).toBe('docs/DETAIL.md')
    expect(read('docs/DETAIL.en.md')).toContain(EN_TAGLINE)
    expect(read('docs/DETAIL.md')).toContain(ZH_TAGLINE)
    for (const detail of ['docs/DETAIL.en.md', 'docs/DETAIL.md']) {
      const text = read(detail)
      expect(text.length).toBeGreaterThanOrEqual(200)
      expect(text.length).toBeLessThanOrEqual(10_000)
    }
    const icon = fs.readFileSync(path.join(root, 'icon.webp'))
    expect(icon.length).toBeLessThanOrEqual(256 * 1024)
    expect(createHash('sha256').update(icon).digest('hex')).toBe(
      'a99076cca9bc6a9495c3a643c5ec36c9751fc33db015cbc3ed90fa4ad7cd3c2d',
    )
    expect(validateWebp(icon, 'icon.webp')).toEqual({ width: 1254, height: 1254, hasAlpha: true })
    const pkg = readJson('package.json')
    expect((pkg.exports as Record<string, string>)['./icon']).toBe('./icon.webp')
    expect(pkg.files).toContain('icon.webp')
    expect(pkg.files).not.toContain('icon.svg')
    expect(pkg.files).not.toContain('assets/fortisloop.svg')
    expect(fs.existsSync(path.join(root, 'icon.svg'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'assets/fortisloop.svg'))).toBe(false)
    expect(pkg.license).toBe('MIT')
  })

  it('fails closed when a README loses a Mermaid diagram or its overview, or reintroduces retired wording', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-docs-test-'))
    try {
      copyDocs(temp)
      expect(validateDocs(temp)).toEqual([])
      let readme = read('README.en.md')
      readme = readme
        .replace('```mermaid', '```text')
        .replace(EN_INTRO, EN_INTRO.replace('independently checks your request', 'checks some evidence'))
        .replace('## FAQ', '## FAQ\n\nnot-passed React? verifier subagent')
      fs.writeFileSync(path.join(temp, 'README.en.md'), readme, 'utf8')
      const issues = validateDocs(temp)
      expect(
        issues.some(
          (problem) => problem.includes('README.en.md') && problem.includes('exactly 4 mermaid blocks'),
        ),
      ).toBe(true)
      expect(
        issues.some(
          (problem) => problem.includes('README.en.md') && problem.includes('fixed overview paragraph'),
        ),
      ).toBe(true)
      expect(
        issues.some((problem) => problem.includes('README.en.md') && /superseded|retired/.test(problem)),
      ).toBe(true)
      expect(issues).not.toEqual([])
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('fails closed when verify_task, evidence, or isolation facts disappear or retired claims return', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-active-docs-test-'))
    try {
      copyDocs(temp)
      expect(validateDocs(temp)).toEqual([])
      const originalEnReadme = read('README.en.md')
      const originalZhReadme = read('README.md')
      const originalEnArchitecture = read('docs/architecture.en.md')

      let mutated = originalEnReadme
        .split('verify_task')
        .join('review_task')
        .replace(
          '## FAQ',
          '## FAQ\n\nNo FortisLoop row; the old flow used fortisloop_action_review with pendingAction.',
        )
      fs.writeFileSync(path.join(temp, 'README.en.md'), mutated, 'utf8')
      let issues = validateDocs(temp)
      expect(
        issues.some((problem) => problem.includes('README.en.md') && problem.includes('verify_task')),
      ).toBe(true)
      expect(
        issues.some(
          (problem) =>
            problem.includes('README.en.md') && problem.includes('superseded action-review wording'),
        ),
      ).toBe(true)

      mutated = originalEnReadme.split('read/search/shell').join('some inspection tools')
      fs.writeFileSync(path.join(temp, 'README.en.md'), mutated, 'utf8')
      issues = validateDocs(temp)
      expect(
        issues.some((problem) => problem.includes('README.en.md') && problem.includes('read/search/shell')),
      ).toBe(true)

      fs.writeFileSync(path.join(temp, 'README.en.md'), originalEnReadme, 'utf8')
      const architecture = originalEnArchitecture
        .split('VERIFIER_BLOCKED_TOOL_NAMES')
        .join('BLOCKED_TOOLS')
        .split('readTaskWorkspaceState')
        .join('readWorkspaceState')
        .split('previousFindings')
        .join('priorItems')
      fs.writeFileSync(path.join(temp, 'docs', 'architecture.en.md'), architecture, 'utf8')
      issues = validateDocs(temp)
      for (const token of ['VERIFIER_BLOCKED_TOOL_NAMES', 'readTaskWorkspaceState', 'previousFindings']) {
        expect(
          issues.some(
            (problem) =>
              problem.includes('docs/architecture.en.md') &&
              problem.includes(`is missing ${JSON.stringify(token)}`),
          ),
        ).toBe(true)
      }
      fs.writeFileSync(path.join(temp, 'docs', 'architecture.en.md'), originalEnArchitecture, 'utf8')
      const zhReadme = originalZhReadme.split('不自动 steer').join('自动处理')
      fs.writeFileSync(path.join(temp, 'README.md'), zhReadme, 'utf8')
      issues = validateDocs(temp)
      expect(
        issues.some((problem) => problem.includes('README.md') && problem.includes('不自动 steer')),
      ).toBe(true)
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('documents FortisLoop acceptance model and reasoning effort settings and their failure semantics', () => {
    const checks: Record<string, string[]> = {
      'README.md': [
        '设置 → FortisLoop',
        '验收模型与推理强度',
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`off`',
        '跟随当前会话',
        '不会清空验收预算或状态',
        '需要保留时',
      ],
      'README.en.md': [
        'Settings → FortisLoop',
        'acceptance model and reasoning effort',
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`off`',
        'follows the current session',
        'do not clear the review budget or state',
        'include `acceptanceModel`',
      ],
      'docs/usage.md': [
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`off`',
        '`request-failed`',
        '设置 → FortisLoop',
        '跟随当前会话',
        '仅覆盖模型',
        '不会改用会话模型',
        '不批准操作',
        '只读',
        '重试',
        '全部清除',
      ],
      'docs/usage.en.md': [
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`off`',
        '`request-failed`',
        'Settings → FortisLoop',
        'Follow current session',
        'only the model',
        'does not switch to the session model',
        'approves nothing',
        'read-only',
        'Retry',
        'Clear both',
      ],
      'docs/architecture.md': [
        '验收模型与推理强度设置',
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`.volatile()`',
        '`parseVerifierSettings`',
        '`prepareVerifierSelection`',
        '`agentOptions`',
        'reasoningEffort: undefined',
        '`settings.mutate`',
        'whileServed',
        '`settings.section`',
        '`verifierKey`',
        '`verifier-changed`',
        '不换用会话模型',
        '不产生 verifier 模型流请求',
      ],
      'docs/architecture.en.md': [
        'Acceptance model and reasoning effort settings',
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`.volatile()`',
        '`parseVerifierSettings`',
        '`prepareVerifierSelection`',
        '`agentOptions`',
        'reasoningEffort: undefined',
        '`settings.mutate`',
        'whileServed',
        '`settings.section`',
        '`verifierKey`',
        '`verifier-changed`',
        'does not switch to the session model',
        'produces no verifier model stream request',
      ],
      'docs/DETAIL.md': [
        '设置 → FortisLoop',
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`off`',
        '旧 `PASS` 不再复用',
      ],
      'docs/DETAIL.en.md': [
        'Settings → FortisLoop',
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`off`',
        'invalidates old `PASS` reuse',
      ],
      'CONTRIBUTING.md': [
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`.volatile()`',
        '`settings.section`',
        '`configForms`',
        '`modelDirectories`',
        '`settings.mutate`',
        'whileServed',
        '`prepareVerifierSelection`',
        '`verifierKey`',
        '`verifier-changed`',
        'tests/unit/acceptance-settings.test.ts',
        'tests/unit/client-settings.test.ts',
      ],
      'CONTRIBUTING.en.md': [
        '`acceptanceModel`',
        '`acceptanceReasoningEffort`',
        '`.volatile()`',
        '`settings.section`',
        '`configForms`',
        '`modelDirectories`',
        '`settings.mutate`',
        'whileServed',
        '`prepareVerifierSelection`',
        '`verifierKey`',
        '`verifier-changed`',
        'tests/unit/acceptance-settings.test.ts',
        'tests/unit/client-settings.test.ts',
      ],
    }
    for (const [file, tokens] of Object.entries(checks)) {
      for (const token of tokens) expect(read(file), `${file}: ${token}`).toContain(token)
    }
  })

  it('fails closed when the FortisLoop settings docs disappear or retired settings wording returns', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-settings-docs-test-'))
    try {
      copyDocs(temp)
      expect(validateDocs(temp)).toEqual([])
      const original = read('README.md')
      const missing = original.split('设置 → FortisLoop').join('设置 → 其他')
      fs.writeFileSync(path.join(temp, 'README.md'), missing, 'utf8')
      let issues = validateDocs(temp)
      expect(
        issues.some((problem) => problem.includes('README.md') && problem.includes('设置 → FortisLoop')),
      ).toBe(true)

      const stale = `${original}\n\n唯一的配置项是布尔值 \`enabled\`，每次验收都使用当前会话的提供方和模型。\n`
      fs.writeFileSync(path.join(temp, 'README.md'), stale, 'utf8')
      issues = validateDocs(temp)
      expect(
        issues.some(
          (problem) =>
            problem.includes('README.md') && problem.includes('superseded verification-settings wording'),
        ),
      ).toBe(true)

      const originalArchitecture = read('docs/architecture.md')
      fs.writeFileSync(
        path.join(temp, 'docs', 'architecture.md'),
        originalArchitecture.split('`verifierKey`').join('`permissionKey`'),
        'utf8',
      )
      fs.writeFileSync(path.join(temp, 'README.md'), original, 'utf8')
      issues = validateDocs(temp)
      expect(
        issues.some(
          (problem) =>
            problem.includes('docs/architecture.md') && problem.includes('is missing "verifierKey"'),
        ),
      ).toBe(true)
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('exposes the validator as a passing CLI entry point', () => {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'validate-docs.mjs')], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('docs: OK')
    expect(result.stderr).toBe('')
  })
})
