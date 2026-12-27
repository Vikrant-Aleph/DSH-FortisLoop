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
  ZH_DESCRIPTION,
  ZH_INTRO,
  ZH_TAGLINE,
  extractFencedBlocks,
  findStaleActivityPhrases,
  findStaleBudgetPhrases,
  findStaleReleasePhrases,
  findStaleStatusPhrases,
  findStaleVerifierPhrases,
  findHanCharacters,
  headings,
  remoteUrls,
  validateBilingualPairs,
  validateDocs,
  validateEnglishDocsHaveNoHan,
  validateMetadataAndAssets,
  validateReadme,
  validateRelativeLinks,
  validateStaleActivityWording,
  validateStaleBudgetWording,
  validateStaleReleaseWording,
  validateStaleStatusWording,
  validateStaleVerifierWording,
} from '../../scripts/validate-docs.mjs'
import { extractMermaidBlocks } from '../../scripts/render-diagrams.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n?/g, '\n')
const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')) as Record<string, unknown>

const READMES = ['README.en.md', 'README.md']
const DSH_RANGE = '^0.3.0-alpha.1 || 0.4.0-alpha.1'
const CURRENT_VERSION = '0.1.0-beta.6'
const CURRENT_TAG = `v${CURRENT_VERSION}`
const CURRENT_TARBALL = `dsh-fortisloop-${CURRENT_VERSION}.tgz`
const PREVIOUS_VERSION = '0.1.0-beta.5'
const PREVIOUS_TAG = `v${PREVIOUS_VERSION}`
const VERIFIED_DSH_VERSIONS = ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.5', '0.4.0-alpha.1']
const DOC_WITH_META = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']

/** Copy the documentation contract inputs to an isolated directory for mutation tests. */
function copyDocs(target: string): void {
  fs.mkdirSync(path.join(target, 'docs'), { recursive: true })
  fs.mkdirSync(path.join(target, 'assets'), { recursive: true })
  fs.mkdirSync(path.join(target, 'locale'), { recursive: true })
  fs.cpSync(path.join(root, 'eval', 'offline'), path.join(target, 'eval', 'offline'), { recursive: true })
  for (const name of fs.readdirSync(path.join(root, 'docs'))) {
    if (name.endsWith('.md')) fs.copyFileSync(path.join(root, 'docs', name), path.join(target, 'docs', name))
  }
  for (const name of fs.readdirSync(path.join(root, 'assets'))) {
    fs.copyFileSync(path.join(root, 'assets', name), path.join(target, 'assets', name))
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
    'icon.svg',
    'LICENSE',
  ]) {
    fs.copyFileSync(path.join(root, name), path.join(target, name))
  }
}

describe('documentation contract', () => {
  it('passes every structural, bilingual, link, metadata, and asset check', () => {
    expect(validateDocs(root)).toEqual([])
    expect(validateDocs(root)).toHaveLength(0)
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
    expect(read('README.en.md')).not.toContain(ZH_TAGLINE)
    expect(read('README.md')).not.toContain(EN_TAGLINE)
    for (const forbidden of [
      'English overview',
      '**English overview**',
      EN_INTRO,
      'Check failed · repair requested',
      'Reviewing evidence…',
      'Remediating',
      '验收未通过 · 已请求修复',
      '未通过 · 已停止干预',
    ]) {
      expect(read('README.md'), forbidden).not.toContain(forbidden)
    }
    expect(read('README.en.md').indexOf('**English overview**')).toBe(-1)
    expect(read('README.en.md').indexOf(EN_INTRO)).toBeLessThan(
      read('README.en.md').indexOf('## Installation'),
    )
    for (const file of DOC_FILES) {
      const text = read(file)
      expect(text, file).not.toContain('This page is for')
      expect(text, file).not.toContain('本页面向')
      expect(text, file).not.toContain('| Audience |')
      expect(text, file).not.toContain('适合谁')
    }
  })

  it('keeps exactly two independent Mermaid flowcharts with current protocol labels', () => {
    const en = extractMermaidBlocks(read('README.en.md'))
    const zh = extractMermaidBlocks(read('README.md'))
    expect(en).toHaveLength(2)
    expect(zh).toHaveLength(2)
    for (const blocks of [en, zh]) {
      const first = blocks[0] ?? ''
      const second = blocks[1] ?? ''
      expect(first).toContain('flowchart TD')
      expect(second).toContain('flowchart TD')
      expect(first).toContain('classDef base fill:#EFF6FF,stroke:#2366A0,color:#163F63')
      expect(first).toContain('classDef endNode fill:#F5F8FB,stroke:#718096,color:#243447')
      expect(first).not.toContain('#E2F9F1')
      expect(first).not.toContain('#FFF5E3')
      expect(second).toContain('classDef review fill:#E2F9F1,stroke:#0A9782,stroke-width:2px,color:#064F46')
      expect(second).toContain('classDef retry fill:#FFF5E3,stroke:#B46B13,color:#713B0C')
      expect(second.split('#FFF5E3')).toHaveLength(2)
      expect(second).toContain('R --> B')
      expect(second).toContain('E --> Q{')
      expect(second).toContain('Q -->|')
      expect(second).toContain('V -->|')
      expect(second).toContain('class A,B,C,D,E,Q base')
      expect(second).toContain('class V,F review')
      expect(second).toContain('class R retry')
      expect(second).toContain('class I,U,K,L,X,Z endNode')
    }
    for (const label of ['User task', 'Calls a tool?', 'Turn ends']) expect(en[0]).toContain(label)
    for (const label of ['用户任务', '调用工具？', '本轮结束']) expect(zh[0]).toContain(label)
    expect(en[1]).not.toContain('用户任务')
    expect(zh[1]).not.toContain('User task')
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
    for (const stale of [
      'Not passed · intervention stopped',
      'Unverified · original flow continues',
      'Blocked · explain and end',
      'Eighth round still needs repair',
      'Feedback gap · continue within budget',
    ]) {
      expect(en[1], stale).not.toContain(stale)
    }
    for (const stale of [
      '未通过 · 已停止干预',
      '未验证 · 已放行原流程',
      '受阻 · 说明原因并结束',
      '第八次仍需修复',
      '反馈缺口 · 预算内继续',
    ]) {
      expect(zh[1], stale).not.toContain(stale)
    }
    expect(read('README.en.md')).toContain('up to 8 reviews')
    expect(read('README.en.md')).toContain('this is not a pass')
    expect(read('README.md')).toContain('最多 8 次验收')
    expect(read('README.md')).toContain('不算通过')
  })

  it('references the local logo in both README title areas with localized alternative text', () => {
    const en = read('README.en.md')
    const zh = read('README.md')
    const enLogo = /<img\b[^>]*\bsrc="assets\/fortisloop\.svg"[^>]*>/.exec(en)?.[0] ?? ''
    const zhLogo = /<img\b[^>]*\bsrc="assets\/fortisloop\.svg"[^>]*>/.exec(zh)?.[0] ?? ''
    expect(enLogo).toMatch(/\balt="DSH-FortisLoop icon: /)
    expect(zhLogo).toMatch(/\balt="DSH-FortisLoop 图标：/)
    for (const readme of [en, zh]) {
      expect(readme.indexOf('assets/fortisloop.svg')).toBeLessThan(readme.indexOf('# DSH-FortisLoop'))
    }
  })

  it('uses only truthful static badges plus the real repository and release links', () => {
    for (const readme of READMES) {
      const urls = remoteUrls(read(readme))
      const badges = urls.filter((url) => url.startsWith('https://img.shields.io/badge/'))
      expect(badges).toHaveLength(3)
      for (const url of badges) {
        expect(url).not.toMatch(/actions|workflow|CI-/i)
        expect(url).not.toContain('github.com')
      }
      expect(urls.filter((url) => !url.startsWith('https://img.shields.io/badge/')).sort()).toEqual(
        [`https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/${CURRENT_TAG}`].sort(),
      )
      const joined = urls.join('\n')
      expect(joined).toContain('License-MIT-2366A0')
      expect(joined).toContain('DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782')
      expect(joined).toContain('Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0')
    }
    for (const readme of READMES) expect(read(readme)).not.toMatch(/\bnpm\s+install\b/)
  })

  it('states the eight-review/seven-feedback budget, subagent verifier and no-timeout contract', () => {
    for (const file of DOC_WITH_META) {
      const text = read(file)
      expect(findStaleBudgetPhrases(text), file).toEqual([])
      expect(findStaleVerifierPhrases(text), file).toEqual([])
      expect(findStaleStatusPhrases(text), file).toEqual([])
      expect(findStaleActivityPhrases(text), file).toEqual([])
      expect(findStaleReleasePhrases(text), file).toEqual([])
    }
    expect(validateStaleBudgetWording(root)).toEqual([])
    expect(validateStaleVerifierWording(root)).toEqual([])
    expect(validateStaleStatusWording(root)).toEqual([])
    expect(validateStaleActivityWording(root)).toEqual([])
    expect(validateStaleReleaseWording(root)).toEqual([])

    expect(findStaleBudgetPhrases('up to eight verification rounds and seven steering messages')).toEqual([])
    expect(findStaleBudgetPhrases('最多八次验收和七条引导')).toEqual([])
    expect(
      findStaleBudgetPhrases(
        'at most two reviews, an initial review plus one recheck, and one automatic remediation message',
      ),
    ).not.toEqual([])
    expect(findStaleBudgetPhrases('默认每任务最多两次验收和一条自动修复反馈')).not.toEqual([])
    expect(findStaleBudgetPhrases('reviewCount < 2 and steerCount < 1')).not.toEqual([])
    expect(
      findStaleBudgetPhrases('On the first review the Agent gets feedback after the recheck'),
    ).not.toEqual([])
    expect(
      findStaleVerifierPhrases(
        'verifier subagent through subagents spawn startActivation FortisLoop independent verification',
      ),
    ).toEqual([])
    expect(findStaleVerifierPhrases('插件不设置验收超时')).toEqual([])
    expect(
      findStaleVerifierPhrases('ctx.llm.stream temperature 0 maxTokens 4096 timeoutMs 15000'),
    ).not.toEqual([])
    expect(findStaleVerifierPhrases('The verifier never runs tests itself.')).not.toEqual([])
    expect(findStaleVerifierPhrases('验收本身不会运行测试。')).not.toEqual([])
    expect(
      findStaleStatusPhrases('not-passed remediating revised Check failed · repair requested'),
    ).not.toEqual([])
    expect(
      findStaleStatusPhrases('reviewing passed incomplete unverified needs-clarification blocked error'),
    ).toEqual([])
    expect(
      findStaleActivityPhrases('verifier-child activities are captured; activity extraction; fl-act-*'),
    ).not.toEqual([])
    expect(
      findStaleActivityPhrases('verifier-child activities are captured; expandable Thinking rows'),
    ).toEqual([])
    expect(
      findStaleActivityPhrases(
        'The current Host collects no verification activities; legacy activity rendering is for old data only.',
      ),
    ).not.toEqual([])
    expect(findStaleActivityPhrases('verification-input summary the verifier received')).not.toEqual([])
    expect(
      findStaleReleasePhrases(
        'v0.1.0 is unreleased; dsh-fortisloop-0.1.0.tgz; no Git remote; First-release steps (v0.1.0)',
      ),
    ).not.toEqual([])

    const caps: Record<string, string[]> = {
      'README.en.md': [
        'up to 8 reviews',
        '7 automatic remediation messages',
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
        '7 automatic remediation messages',
        'no plugin-imposed timeout or deadline',
      ],
      'docs/usage.md': ['最多 8 次验收', '7 条自动修复反馈', '没有插件设置的超时或截止时间'],
      'docs/DETAIL.en.md': [
        'up to 8 reviews',
        '7 automatic remediation messages',
        'no plugin-imposed timeout or deadline',
      ],
      'docs/DETAIL.md': ['最多 8 次验收', '7 条自动修复反馈', '没有插件设置的超时或截止时间'],
      'CONTRIBUTING.en.md': [
        'timeoutMs',
        'no plugin-imposed timeout or deadline',
        'up to 8 reviews',
        '7 feedback messages',
      ],
      'CONTRIBUTING.md': ['timeoutMs', '验收不设插件侧超时或截止时间', '最多 8 次验收', '7 条反馈'],
      'locale/en.json': ['five business verdicts', 'bounded rechecks'],
      'locale/zh.json': ['五种证据驱动的业务结论', '有限预算'],
    }
    for (const [file, tokens] of Object.entries(caps)) {
      for (const token of tokens) expect(read(file), `${file} should contain ${token}`).toContain(token)
    }
    for (const [file, bad] of [
      ['locale/en.json', 'eight'],
      ['locale/zh.json', '八次'],
      ['CHANGELOG.en.md', 'eight'],
    ] as const) {
      if (file.startsWith('CHANGELOG')) continue
      expect(read(file), file).not.toContain(bad)
    }
  })

  it('fixes brand names, taglines, version pins, config defaults, and release asset naming', () => {
    const pkg = readJson('package.json')
    expect(pkg.name).toBe('dsh-fortisloop')
    expect(pkg.version).toBe(CURRENT_VERSION)
    expect(pkg.engines).toEqual({ node: '^24.22.3 || >=26.13.1', dsh: DSH_RANGE })
    expect(pkg.packageManager).toBe('pnpm@11.28.5')
    expect(read('README.md').startsWith('<p align="left">')).toBe(true)
    for (const readme of READMES) {
      const text = read(readme)
      expect(text).toContain('DSH-FortisLoop')
      expect(text).toContain(CURRENT_VERSION)
      expect(text).toContain(CURRENT_TAG)
      expect(text).toContain(CURRENT_TARBALL)
      expect(text).toContain(`https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/${CURRENT_TAG}`)
      expect(text).toContain(PREVIOUS_VERSION)
      expect(text).toContain('git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git')
      expect(text).toContain('cd DSH-FortisLoop')
      expect(text).toContain(`dsh plugin --profile web add .\\${CURRENT_TARBALL}`)
      expect(text).toContain(`npx @deepseek-ai/dsh plugin --profile web add .\\${CURRENT_TARBALL}`)
      expect(text).toContain('pnpm pack')
      expect(text).toContain('dsh-fortisloop')
      expect(text).toContain(DSH_RANGE)
      for (const version of ['0.3.0-alpha.1', '0.3.0-rc.5', '0.4.0-alpha.1']) {
        expect(text).toContain(version)
      }
      expect(text).toContain('0.2.x')
      expect(text).toContain('^24.22.3 || >=26.13.1')
      expect(text).toMatch(/`enabled`[^\n]*`true`|`enabled` \| boolean \| `true`/)
      expect(text).toContain('`timeoutMs`')
      expect(text).toMatch(/没有插件设置的超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text).toContain('`llm`')
      expect(text).toMatch(/npm is not published|npm 也未发布|npm 尚未发布|没有 npm 发布|没有发布到 npm/)
      expect(text).not.toContain('dsh-fortisloop-0.1.0.tgz')
    }
    expect(read('README.en.md')).toContain('GitHub prerelease')
    expect(read('README.md')).toContain('GitHub 预发布版')
    expect(read('README.md')).not.toContain('GitHub prerelease')
    expect(read('README.en.md')).toContain('Install the GitHub prerelease')
    expect(read('README.en.md')).toContain('Build from source')
    expect(read('README.en.md')).toContain('earlier build')
    expect(read('README.md')).toContain('安装 GitHub 预发布版')
    expect(read('README.md')).toContain('从源码构建')
    expect(read('README.md')).toContain('较早的构建')
    for (const readme of READMES) {
      const text = read(readme)
      expect(text, readme).not.toContain('old 36×36 icon')
      expect(text, readme).not.toContain('旧的 36×36 图标')
      expect(text, readme).not.toContain('.zh-CN.md')
    }
    for (const contributing of ['CONTRIBUTING.en.md', 'CONTRIBUTING.md']) {
      const text = read(contributing)
      expect(text).toContain(DSH_RANGE)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text).toContain(version)
      expect(text).toContain(`DSH-FortisLoop ${CURRENT_TAG}`)
      expect(text).toContain(CURRENT_TAG)
      expect(text).toContain('2026-12-27')
      expect(text).toContain('GitHub prerelease')
      expect(text).toContain(CURRENT_TARBALL)
      expect(text).toContain(`${CURRENT_TARBALL}.sha256`)
      expect(text).toContain('https://github.com/Vikrant-Aleph/DSH-FortisLoop')
      expect(text).toContain(`https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/${CURRENT_TAG}`)
      expect(text).toContain(PREVIOUS_TAG)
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
      expect(text).toMatch(/验收不设插件侧超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text).not.toContain('`files` includes `dist`')
      expect(text).not.toContain('`files` 包含 `dist`')
      expect(text).not.toContain('dsh-fortisloop-0.1.0.tgz')
    }
    expect(read('README.en.md')).toContain('English | [Chinese](README.md)')
    expect(read('README.md')).toContain('简体中文 | [English](README.en.md)')
    expect(validateEnglishDocsHaveNoHan(root)).toEqual([])
    for (const file of ENGLISH_DOC_FILES) expect(findHanCharacters(read(file)), file).toEqual([])
    expect(findHanCharacters('English only, with a stray 汉 character')).toEqual(['汉'])
    expect(read('README.en.md')).not.toContain('简体中文')
    expect(read('CONTRIBUTING.en.md')).not.toContain('简体中文')
    expect(read('docs/usage.en.md')).not.toContain('简体中文')
    expect(read('docs/architecture.en.md')).not.toContain('简体中文')
    expect(read('docs/DETAIL.en.md')).not.toContain('简体中文')
  })

  it('records beta.6 passive gating and action-review facts while keeping version history accurate', () => {
    for (const file of [
      'README.en.md',
      'README.md',
      'docs/usage.en.md',
      'docs/usage.md',
      'docs/architecture.en.md',
      'docs/architecture.md',
      'docs/DETAIL.en.md',
      'docs/DETAIL.md',
      'CONTRIBUTING.en.md',
      'CONTRIBUTING.md',
    ]) {
      const text = read(file)
      expect(text, file).toContain(CURRENT_VERSION)
      expect(text, file).toContain(PREVIOUS_VERSION)
      expect(text, file).toContain('v0.1.0-beta.4')
    }

    // beta.5 corrected the beta.4 version attribution; it did not ship the
    // beta.6 action-review prompt or the multi-Agent passive gate.
    const zhReadme = read('README.md')
    const enReadme = read('README.en.md')
    const zhPrevious = /上一版 `v0\.1\.0-beta\.5`([^；]+)；/.exec(zhReadme)?.[1] ?? ''
    const enPrevious = /The previous `v0\.1\.0-beta\.5`([^;]+);/.exec(enReadme)?.[1] ?? ''
    expect(zhPrevious).toContain('修正了 `0.1.0-beta.4` 的版本归因文档')
    expect(zhPrevious).not.toContain('操作送审')
    expect(zhPrevious).not.toContain('被动验收')
    expect(enPrevious).toContain(
      'corrected the version attribution in the `0.1.0-beta.4` release documentation',
    )
    expect(enPrevious).not.toContain('action-review')
    expect(enPrevious).not.toContain('passive')

    for (const file of [
      'README.md',
      'docs/usage.md',
      'docs/architecture.md',
      'docs/DETAIL.md',
      'CONTRIBUTING.md',
    ]) {
      const text = read(file)
      expect(text, file).toContain('修正了 `0.1.0-beta.4` 的版本归因文档')
      expect(text, file).toContain('排障修正')
      expect(text, file).toContain('按需 Mermaid CLI')
      expect(text, file).toContain('`node_modules` 优化')
      expect(text, file).toContain('旧排障说明')
      expect(text, file).toContain('完整 Mermaid CLI 开发依赖')
    }
    for (const file of [
      'README.en.md',
      'docs/usage.en.md',
      'docs/architecture.en.md',
      'docs/DETAIL.en.md',
      'CONTRIBUTING.en.md',
    ]) {
      const text = read(file)
      expect(text, file).toMatch(/corrected (?:the )?version attribution/)
      expect(text, file).toContain('troubleshooting fix')
      expect(text, file).toContain('on-demand Mermaid CLI')
      expect(text, file).toContain('`node_modules` optimization')
      expect(text, file).toContain('old troubleshooting docs')
      expect(text, file).toContain('full Mermaid CLI dev dependencies')
    }
    const zhBeta5UsageRow = read('docs/usage.md')
      .split('\n')
      .find((line) => line.includes('v0.1.0-beta.5 GitHub 预发布版'))
    const enBeta5UsageRow = read('docs/usage.en.md')
      .split('\n')
      .find((line) => line.includes('v0.1.0-beta.5 GitHub prerelease'))
    expect(zhBeta5UsageRow).toContain('修正了 `0.1.0-beta.4` 的版本归因文档')
    expect(zhBeta5UsageRow).not.toContain('操作送审')
    expect(enBeta5UsageRow).toContain('corrected version attribution')
    expect(enBeta5UsageRow).not.toContain('action-review')

    for (const token of ['多 Agent', '根 Agent', '空闲驻留', '结算通知', '操作送审提示', '不拦截工具调用']) {
      expect(zhReadme, `README.md missing ${token}`).toContain(token)
    }
    for (const token of [
      'multi-Agent',
      'root Agent',
      'idle resident',
      'settlement notices',
      'action-review prompt',
      'not tool interception',
    ]) {
      expect(enReadme, `README.en.md missing ${token}`).toContain(token)
    }
    for (const token of [
      '暂缓',
      '恢复',
      '过期结果',
      '空闲驻留',
      '不消耗',
      '结算通知',
      '根 Agent',
      '作废',
      '中间处理轮次',
    ]) {
      expect(read('docs/usage.md'), `docs/usage.md missing ${token}`).toContain(token)
    }
    for (const token of [
      'defers',
      'stale result',
      'Idle resident',
      'consumes no',
      'settlement',
      'root Agent',
      'intermediate handling turns',
    ]) {
      expect(read('docs/usage.en.md'), `docs/usage.en.md missing ${token}`).toContain(token)
    }

    const zhArchitecture = read('docs/architecture.md')
    const enArchitecture = read('docs/architecture.en.md')
    for (const token of [
      '多 Agent 协作下的被动验收触发',
      '只挂在根 Agent 的 `agent/turn-stopping` 上',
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
      '空闲驻留',
      '不清空已经启动的子 Agent',
      '不合并子 Agent 自己的工具与测试记录',
      '等待用户回答的本地子 Agent',
      '回退既有停止验收行为',
      '只实证于开发依赖固定的 DSH `0.3.0-rc.5`',
      '每轮 8 次验收、7 条反馈的预算、`enabled` 配置、权限与操作送审提示都不变',
      '门控没有额外模型调用或定时轮询',
      '沿用该任务最近的真实用户需求链；结算通知不算需求',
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
    ]) {
      expect(zhArchitecture, `docs/architecture.md missing ${token}`).toContain(token)
    }
    for (const token of [
      'Passive verification gating in multi-Agent collaboration',
      "attached only to the root Agent's `agent/turn-stopping`",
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
      'idle resident',
      'does not clear subagents that have already started',
      "does not merge the subagents' own tool and test records",
      'local subagent waiting for a user answer',
      'falls back to the existing stop-time verification behavior',
      'Only empirically verified on DSH `0.3.0-rc.5`',
      'budget of 8 reviews and 7 feedbacks per turn, the `enabled` setting, permissions, and the action-review prompt are unchanged',
      'no model call or timed polling',
      "follows the task's most recent real-user requirement chain; settlement notices are not requirements",
      'A settlement-continuation turn containing only `subagent-settled`/`agent-message` notices and no human input',
      'contiguous `taskTurns`',
      'an intermediate root handling turn with only settlement notices and no requirement entry still contributes its root tool, change, and test records',
      "`isCurrent()` is async, re-runs the gate query after verification returns, and tolerates only the `subagent/catalog` addition for this review's reserved verifier `childId`",
      'to the `isCurrent()` recheck after verification returns',
      'when the gate is unavailable during the recheck, it does not block the verdict from being ruled on',
      'On the ordinary path, the turns represented by the selected entries plus the current turn define where to look for tools and deliverable text',
      "the lookup uses the contiguous range (`taskTurns`) from the selected requirement chain's earliest anchored turn through the current turn",
      'root tool, change, and test evidence from intermediate settlement-handling turns is included without bringing in earlier tasks',
    ]) {
      expect(enArchitecture, `docs/architecture.en.md missing ${token}`).toContain(token)
    }
  })

  it('documents the independent subagent verifier protocol, budgets, templates, states, and metrics', () => {
    const enReadme = read('README.en.md')
    const zhReadme = read('README.md')
    expect(enReadme).toContain('Where is the FortisLoop status shown?')
    expect(zhReadme).toContain('在哪里看到 FortisLoop 状态？')
    for (const token of [
      'Reviewing evidence…',
      'Check passed',
      'Incomplete · gaps remain',
      'Unverified · evidence is insufficient',
      'Needs clarification · waiting for your answer',
      'Blocked · needs your input or permission',
      'Independent verification did not complete',
    ]) {
      expect(enReadme, token).toContain(token)
    }
    for (const token of [
      '正在验收…',
      '验收通过',
      '仍有遗漏 · 需要修复',
      '未验证 · 证据不足',
      '需要澄清 · 等待你的回答',
      '受阻 · 需要你提供条件或权限',
      '独立验收未完成',
    ]) {
      expect(zhReadme, token).toContain(token)
    }
    expect(enReadme).not.toContain('Why is there no status strip?')
    expect(zhReadme).not.toContain('为什么没有看到状态条？')
    expect(enReadme).toContain('prompt-cache-friendly')
    expect(zhReadme).toContain('缓存友好')
    expect(read('docs/usage.md')).not.toContain('必需的共享 `llm` 服务')
    expect(read('docs/usage.en.md')).not.toContain('required shared `llm` service')
    expect(read('README.md')).not.toContain('v0.1.0-beta.3` 使用相同的独立子 Agent 机制并修正了排障文档')
    expect(read('README.en.md')).not.toContain(
      'v0.1.0-beta.3` uses the same independent subagent mechanism and fixed the troubleshooting docs',
    )
    expect(read('docs/usage.md')).not.toContain(
      'v0.1.0-beta.3 GitHub 预发布版](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3)（2026-12-27） | 同上 | 上一版；相同的独立子 Agent 机制，修正了排障文档',
    )
    expect(read('docs/usage.en.md')).not.toContain(
      'v0.1.0-beta.3 GitHub prerelease](https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.3) (2026-12-27) | Same | Previous build; same independent subagent mechanism and corrected troubleshooting docs',
    )
    expect(read('CONTRIBUTING.en.md')).not.toContain(
      'v0.1.0-beta.3) (2026-12-27) uses the same independent subagent mechanism and fixed the troubleshooting docs',
    )

    const implementationTokens = [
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
    for (const file of [
      'README.en.md',
      'README.md',
      'docs/usage.en.md',
      'docs/usage.md',
      'docs/DETAIL.en.md',
      'docs/DETAIL.md',
    ]) {
      const text = read(file)
      for (const token of implementationTokens) {
        expect(text, `${file} should keep internal detail out of user docs: ${token}`).not.toContain(token)
      }
    }

    for (const file of ['docs/usage.en.md', 'docs/usage.md']) {
      const text = read(file)
      expect(text, file).toContain('subagents')
      expect(text, file).toContain('spawn')
      expect(text, file).toContain('inject = []')
      expect(text, file).toContain('timeoutMs')
      expect(text, file).toMatch(/没有插件设置的超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text, file).toContain('FortisLoop review metrics')
      expect(text, file).toContain('FortisLoop review cache summary')
      expect(text, file).toContain('FortisLoop main flow usage')
      expect(text, file).toContain('cacheHitRate')
      expect(text, file).toContain('example-session')
      expect(text, file).toMatch(
        /可展开.*(?:思考|工具|验收器活动)|expandable.*(?:Thinking|tool|verifier activities)/i,
      )
      expect(text, file).not.toContain('cart-session')
    }
    expect(read('docs/usage.en.md')).toContain('What you will see')
    expect(read('docs/usage.en.md')).toContain('Reviewing evidence…')
    expect(read('docs/usage.en.md')).toContain('Logs and diagnostics')
    expect(read('docs/usage.md')).toContain('你会看到什么')
    expect(read('docs/usage.md')).toContain('正在验收…')
    expect(read('docs/usage.md')).toContain('日志与诊断')

    expect(read('docs/DETAIL.en.md')).toContain('What it does')
    expect(read('docs/DETAIL.en.md')).toContain('What you will see')
    expect(read('docs/DETAIL.md')).toContain('它会做什么')
    expect(read('docs/DETAIL.md')).toContain('你会看到什么')
    for (const file of ['docs/DETAIL.en.md', 'docs/DETAIL.md']) {
      const text = read(file)
      expect(text, file).toContain(DSH_RANGE)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text, file).toContain(version)
      expect(text, file).toMatch(/没有插件设置的超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text, file).toContain('enabled: false')
      expect(text, file).not.toContain('FortisLoop independent verification')
    }

    for (const file of ['docs/architecture.en.md', 'docs/architecture.md']) {
      const text = read(file)
      expect(text, file).toContain('MAX_REVIEWS_PER_TASK = 8')
      expect(text, file).toContain('MAX_STEERS_PER_TASK = 7')
      expect(text, file).toContain('VERIFIER_SYSTEM_PROMPT')
      expect(text, file).toContain('buildVerifierUserMessage')
      expect(text, file).toContain('startActivation')
      expect(text, file).toContain('subagent/catalog')
      expect(text, file).toContain('spawn')
      expect(text, file).toContain('maxTokens')
      expect(text, file).toContain('fortisloop-review')
      expect(text, file).toMatch(
        /可展开.*(?:读取|思考|验收器活动)|expandable.*(?:Read|Thinking|verifier activities)/i,
      )
      expect(text, file).toContain('timeoutMs')
      expect(text, file).toMatch(/不设置验收超时或截止时间|no verification timeout or deadline/)
      for (const token of [
        'PASS',
        'INCOMPLETE',
        'UNVERIFIED',
        'NEEDS_CLARIFICATION',
        'BLOCKED',
        'priorClarifications',
        'requirements',
        'context',
        'objectiveEvidence',
        'deliverable',
        'testOutcome',
        'ask_user_question',
        'user-question-reply',
        'FortisLoop review metrics',
        'FortisLoop review cache summary',
        'FortisLoop main flow usage',
        'cacheHitRate',
        'totalInputTokens',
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
        'fortisloop-status-1',
        'fortisloop-status-8',
        'MAX_REVIEW_SLOTS = 8',
        'step/end',
        'boundaries',
        'data-fortisloop-slot',
        'tailView',
      ]) {
        expect(text, file).toContain(token)
      }
      expect(text, file).toContain('FortisLoop independent verification')
    }
    expect(read('docs/architecture.en.md')).toContain('does not claim perfect semantic requirement rewriting')
    expect(read('docs/architecture.md')).toContain('不声称做到了完美的语义需求改写')
    expect(read('docs/architecture.en.md')).toContain(
      'Selected from the preceding main-Agent options: option 2 = JSON',
    )
    expect(read('docs/architecture.en.md')).toContain('export the report with Chinese headers and no upload')
    expect(read('docs/architecture.en.md')).toContain('export only this month')
    expect(read('docs/architecture.en.md')).toContain('switches the format back to CSV')
    expect(read('docs/architecture.md')).toContain(
      'Selected from the preceding main-Agent options: option 2 = JSON',
    )
    expect(read('docs/architecture.md')).toContain('导出报表、中文表头、不要上传')
    expect(read('docs/architecture.md')).toContain('只导出本月')
    expect(read('docs/architecture.md')).toContain('把格式改回 CSV')
    expect(read('docs/architecture.en.md')).toContain('Address only the unresolved requirements above')
    expect(read('docs/architecture.en.md')).toContain('Verify the existing implementation first')
    expect(read('docs/architecture.en.md')).toContain('Ask the user the unanswered key questions once')
    expect(read('docs/architecture.md')).toContain('请只处理上述未解决的需求')
    expect(read('docs/architecture.md')).toContain('先验证现有实现')
    expect(read('docs/architecture.md')).toContain('请用用户的语言一次问清尚未回答的关键问题')

    expect(read('CONTRIBUTING.en.md')).not.toContain('This guide is for contributors.')
    expect(read('CONTRIBUTING.en.md')).toContain('## Quick start')
    expect(read('CONTRIBUTING.md')).not.toContain('本指南面向贡献者。')
    expect(read('CONTRIBUTING.md')).toContain('## 快速开始')
    for (const file of ['CONTRIBUTING.en.md', 'CONTRIBUTING.md']) {
      const text = read(file)
      expect(text, file).toContain('conversation.chat.node')
      expect(text, file).toContain('conversation.chat.turnTail')
      expect(text, file).toContain('fortisloop-status-1')
      expect(text, file).toContain('fortisloop-status-8')
      expect(text, file).toContain('MAX_REVIEW_SLOTS = 8')
      expect(text, file).toContain('timeoutMs')
      expect(text, file).toMatch(/验收不设插件侧超时或截止时间|no plugin-imposed timeout or deadline/)
      expect(text, file).toContain('FortisLoop review metrics')
      expect(text, file).toContain('FortisLoop main flow usage')
      expect(text, file).toContain('fortisloop-review')
      expect(text, file).toContain('FortisLoop independent verification')
    }
    expect(read('CONTRIBUTING.en.md')).toContain('99.29%')
    expect(read('CONTRIBUTING.md')).toContain('93.61%')
    expect(read('CONTRIBUTING.en.md')).toContain('93.61%')
    expect(read('CONTRIBUTING.md')).toContain('99.29%')

    const hostSource = read('tests/host/fortisloop-host.test.ts')
    const gateHostSource = read('tests/host/fortisloop-subagent-gate.test.ts')
    const hostTestsIn = (source: string): number => (source.match(/^\s+it\('/gm) ?? []).length
    expect(hostTestsIn(hostSource)).toBe(8)
    expect(hostTestsIn(gateHostSource)).toBe(6)
    const hostTestCount = hostTestsIn(hostSource) + hostTestsIn(gateHostSource)
    expect(hostTestCount).toBe(14)
    expect(read('CONTRIBUTING.md')).toContain(`当前宿主套件共 ${hostTestCount} 项测试（2 个文件）`)
    expect(read('CONTRIBUTING.md')).toContain(`运行 ${hostTestCount} 项测试（2 个文件）`)
    expect(read('CONTRIBUTING.en.md')).toContain(
      `current host suite has ${hostTestCount} tests across 2 files`,
    )
    expect(read('CONTRIBUTING.en.md')).toContain(`${hostTestCount} tests through`)
    expect(read('CONTRIBUTING.md')).toContain('14 项宿主测试')
    expect(read('CONTRIBUTING.en.md')).toContain('14 host tests')
    expect(read('docs/architecture.md')).toContain('14/14')
    expect(read('docs/architecture.en.md')).toContain('14/14')
    expect(read('docs/architecture.md')).toContain('fortisloop-subagent-gate.test.ts')
    expect(read('docs/architecture.en.md')).toContain('fortisloop-subagent-gate.test.ts')
    expect(read('docs/architecture.md')).not.toMatch(/5\/5/)
    expect(read('docs/architecture.en.md')).not.toMatch(/5\/5/)
    for (const [file, fraction, phrase] of [
      ['docs/usage.md', '14/14', `14 项`],
      ['docs/usage.en.md', '14/14', `14 tests`],
      ['CHANGELOG.md', '7/7', `7 项`],
      ['CHANGELOG.en.md', '7/7', `7 tests`],
    ] as const) {
      const text = read(file)
      expect(text, file).toContain(fraction)
      expect(text, file).toContain(phrase)
      expect(text, file).not.toMatch(/(?:^|[^0-9])[56]\s*\/\s*[56](?:[^0-9]|$)/)
      expect(text, file).not.toMatch(/五项宿主|5\s*项宿主|five[- ]test Host|five host integration/i)
    }
    for (const file of ['CONTRIBUTING.md', 'CONTRIBUTING.en.md']) {
      const text = read(file)
      expect(text, file).toContain('14/14')
      expect(text, file).not.toMatch(/(?:^|[^0-9])[56]\s*\/\s*[56](?:[^0-9]|$)/)
      expect(text, file).not.toMatch(/五项宿主|5\s*项宿主|five[- ]test Host|five host integration/i)
    }

    for (const file of DOC_FILES) {
      const text = read(file)
      expect(text, file).not.toMatch(
        /ctx\.llm\.stream|inject = \['llm'\]|tool-less|without tools|不调用工具|最多两次验收|两次验收|two reviews|not-passed|remediating|`revised`|Check failed · repair requested|已停止干预|已放行原流程/,
      )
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
    expect(headings(read('docs/architecture.en.md'), 2)).toHaveLength(
      headings(read('docs/architecture.md'), 2).length,
    )
    expect(read('docs/usage.en.md')).toContain('enabled')
    expect(read('docs/usage.md')).toContain('enabled')
    const linkTargets = (file: string): string[] =>
      [...read(file).matchAll(/\]\(([^)\s]+)\)/g)]
        .map((match) => match[1] ?? '')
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

  it('keeps locale metadata, plugin detail files, package files, and the new DSH-FortisLoop SVGs valid', () => {
    expect(validateMetadataAndAssets(root)).toEqual([])
    const en = readJson('locale/en.json') as { meta: Record<string, string> }
    const zh = readJson('locale/zh.json') as { meta: Record<string, string> }
    expect(en.meta.title).toBe('DSH-FortisLoop')
    expect(en.meta.description).toBe(EN_DESCRIPTION)
    expect(en.meta.detail).toBe('docs/DETAIL.en.md')
    expect(zh.meta.title).toBe('DSH-FortisLoop')
    expect(zh.meta.description).toBe(ZH_DESCRIPTION)
    expect(zh.meta.detail).toBe('docs/DETAIL.md')
    expect(fs.existsSync(path.join(root, 'docs/DETAIL.en.md'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'docs/DETAIL.md'))).toBe(true)
    const canonicalSvg = fs.readFileSync(path.join(root, 'assets/fortisloop.svg'))
    for (const rel of ['assets/fortisloop.svg', 'icon.svg']) {
      expect(fs.statSync(path.join(root, rel)).size).toBeLessThanOrEqual(256 * 1024)
      expect(fs.readFileSync(path.join(root, rel))).toEqual(canonicalSvg)
      expect(
        createHash('sha256')
          .update(fs.readFileSync(path.join(root, rel)))
          .digest('hex'),
      ).toBe('6e703a5e2490158ab14f0dacadc6ec7422c69d5c0595d19ec2fc679468c36e6c')
      const svg = read(rel)
      expect(svg).toContain('#2366A0')
      expect(svg).toContain('#0A9782')
      expect(svg).toContain('width="560" height="560" viewBox="25 31 560 560"')
      expect(svg).toContain('<title id="name">DSH-FortisLoop</title>')
      expect(svg).toContain('role="img" aria-labelledby="name"')
      for (const id of ['body', 'fin', 'ribbon-tail']) expect(svg).toContain(`id="${id}"`)
      expect(svg).not.toMatch(/<(?:text|script|style|image|foreignObject)\b/i)
      expect(svg).not.toMatch(/(?:href|src)\s*=\s*["']https?:/i)
    }
    const pkg = readJson('package.json')
    expect((pkg.exports as Record<string, string>)['./icon']).toBe('./icon.svg')
    expect(pkg.license).toBe('MIT')
  })

  it('fails closed when a README loses a Mermaid diagram, its overview, or introduces retired wording', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-docs-test-'))
    try {
      copyDocs(temp)
      expect(validateDocs(temp)).toEqual([])
      let readme = read('README.en.md')
      readme = readme
        .replace('```mermaid', '```text')
        .replace(EN_INTRO, EN_INTRO.replace('independently checks your request', 'checks some evidence'))
        .replace('## FAQ', '## FAQ\n\nnot-passed verifier subagent')
      fs.writeFileSync(path.join(temp, 'README.en.md'), readme, 'utf8')
      const issues = validateDocs(temp)
      expect(
        issues.some(
          (problem) => problem.includes('README.en.md') && problem.includes('exactly 2 mermaid blocks'),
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
