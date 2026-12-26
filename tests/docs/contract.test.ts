import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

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
  findStaleBudgetPhrases,
  findHanCharacters,
  findStaleActivityPhrases,
  findStaleReleasePhrases,
  findStaleStatusPhrases,
  findStaleVerifierPhrases,
  headings,
  remoteUrls,
  validateBilingualPairs,
  validateDocs,
  validateEnglishDocsHaveNoHan,
  validateMetadataAndAssets,
  validateReadme,
  validateRelativeLinks,
  validateStaleBudgetWording,
  validateStaleActivityWording,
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
const VERIFIED_DSH_VERSIONS = ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.5', '0.4.0-alpha.1']

/** Copy the documentation contract inputs to an isolated directory for mutation tests. */
function copyDocs(target: string): void {
  fs.mkdirSync(path.join(target, 'docs'), { recursive: true })
  fs.mkdirSync(path.join(target, 'assets'), { recursive: true })
  fs.mkdirSync(path.join(target, 'locale'), { recursive: true })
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
    ]) {
      expect(read('README.md'), forbidden).not.toContain(forbidden)
    }
    expect(read('README.en.md').indexOf('**English overview**')).toBe(-1)
    expect(read('README.en.md').indexOf(EN_INTRO)).toBeLessThan(
      read('README.en.md').indexOf('## Installation'),
    )
  })

  it('keeps exactly two independent Mermaid flowcharts per README and shared structure', () => {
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
      expect(second).toContain('class N,K,U,Z endNode')
    }
    for (const label of ['User task', 'Calls a tool?', 'Turn ends']) expect(en[0]).toContain(label)
    for (const label of ['用户任务', '调用工具？', '本轮结束']) expect(zh[0]).toContain(label)
    expect(en[1]).not.toContain('用户任务')
    expect(zh[1]).not.toContain('User task')
    for (const label of [
      'Enabled and eligible?',
      'Not eligible · original flow ends unchanged',
      'Check passed',
      'Feedback gap · continue within budget',
      'Not passed · intervention stopped',
      'Blocked · explain and end',
      'Unverified · original flow continues - not a pass',
      'Actionable gap with budget remaining',
      'Eighth round still needs repair or steering budget exhausted',
    ]) {
      expect(en[1], label).toContain(label)
    }
    for (const label of [
      '启用且满足验收条件？',
      '不进入验收 · 原流程照常结束',
      '验收通过',
      '反馈缺口 · 预算内继续',
      '未通过 · 停止干预',
      '受阻 · 说明原因并结束',
      '未验证 · 原流程继续（不算通过）',
      '验收发现可补的缺口且预算尚余',
      '第八次仍需修复或引导预算耗尽',
    ]) {
      expect(zh[1], label).toContain(label)
    }
    for (const stale of [
      'First actionable gap',
      'Blocked or recheck not passed',
      'Check could not complete',
    ]) {
      expect(en[1]).not.toContain(stale)
    }
    for (const stale of ['首次发现可补缺口', '受阻或复验未过', '验收异常']) {
      expect(zh[1]).not.toContain(stale)
    }
    expect(read('README.en.md')).toContain('eight reviews and seven steering messages')
    expect(read('README.en.md')).toContain('this is not a pass')
    expect(read('README.en.md')).toContain('Not passed · intervention stopped')
    expect(read('README.en.md')).toContain('Blocked · explain and end')
    expect(read('README.en.md')).toContain('Unverified · original flow continues - not a pass')
    expect(read('README.md')).toContain('八次验收、七条引导')
    expect(read('README.md')).toContain('并不代表通过')
    expect(read('README.md')).toContain('未通过 · 已停止干预')
    expect(read('README.md')).toContain('受阻 · 说明原因并结束')
    expect(read('README.md')).toContain('未验证 · 原流程继续（不算通过）')
    for (const stale of ['not-passed', '`blocked`', '`unverified`', '`revise`', 'request-failed']) {
      expect(read('README.en.md'), stale).not.toContain(stale)
      expect(read('README.md'), stale).not.toContain(stale)
    }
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
        ['https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1'].sort(),
      )
      const joined = urls.join('\n')
      expect(joined).toContain('License-MIT-2366A0')
      expect(joined).toContain('DSH-%5E0.3.0--alpha.1%20%7C%7C%200.4.0--alpha.1-0A9782')
      expect(joined).toContain('Node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-2366A0')
    }
    for (const readme of READMES) expect(read(readme)).not.toMatch(/\bnpm\s+install\b/)
  })

  it('removes superseded single-remediation wording and states the eight-review/seven-steer cap', () => {
    const scanned = [...DOC_FILES, 'CHANGELOG.en.md', 'CHANGELOG.md', 'locale/en.json', 'locale/zh.json']
    for (const file of scanned) expect(findStaleBudgetPhrases(read(file)), file).toEqual([])
    expect(validateStaleBudgetWording(root)).toEqual([])
    const caps: Record<string, string[]> = {
      'README.en.md': ['eight reviews and seven steering messages', 'Not passed · intervention stopped'],
      'README.md': ['八次验收子 Agent 运行', '七条引导消息', '未通过 · 已停止干预'],
      'docs/architecture.en.md': [
        'at most 8 verifier subagent runs (verification rounds) and 7 steering messages per turn',
        'not-passed',
      ],
      'docs/architecture.md': ['最多 8 次验收子 Agent 运行（验收轮次）和 7 条引导消息', 'not-passed'],
      'docs/usage.en.md': ['at most eight verifier runs and seven steering messages', 'not-passed'],
      'docs/usage.md': ['每轮最多八次验收子 Agent 运行和七条引导消息', 'not-passed'],
      'docs/DETAIL.en.md': [
        'at most eight verification rounds and seven steering messages',
        'Not passed · intervention stopped',
      ],
      'docs/DETAIL.md': ['每轮最多八次验收和七条引导消息', '未通过 · 已停止干预'],
      'CONTRIBUTING.en.md': ['max 8 verifier runs (verification rounds) and 7 steers per turn'],
      'CONTRIBUTING.md': ['每轮最多 8 次验收子 Agent 运行（验收轮次）与 7 条引导'],
      'locale/en.json': ['eight verification rounds'],
      'locale/zh.json': ['最多八次验收'],
    }
    for (const [file, tokens] of Object.entries(caps)) {
      for (const token of tokens) expect(read(file), `${file} should contain ${token}`).toContain(token)
    }
    expect(read('README.en.md')).toMatch(/blocked.*unverified.*terminal|blocked.*unverified/i)
    expect(
      findStaleBudgetPhrases('old copy said one chance and at most two verification requests'),
    ).not.toEqual([])
    expect(findStaleBudgetPhrases('旧文案写仅一次、最多两次和一次补救机会')).not.toEqual([])
    expect(findStaleBudgetPhrases('eight verification requests and seven steering messages')).toEqual([])
  })

  it('fixes brand names, taglines, version pins, config defaults, and release asset naming', () => {
    const pkg = readJson('package.json')
    expect(pkg.name).toBe('dsh-fortisloop')
    expect(pkg.version).toBe('0.1.0-beta.1')
    expect(pkg.engines).toEqual({ node: '^24.22.3 || >=26.13.1', dsh: DSH_RANGE })
    expect(pkg.packageManager).toBe('pnpm@11.28.5')
    expect(read('README.md').startsWith('<p align="left">')).toBe(true)
    for (const readme of READMES) {
      const text = read(readme)
      expect(text).toContain('DSH-FortisLoop')
      expect(text).toContain('0.1.0-beta.1')
      expect(text).toContain('v0.1.0-beta.1')
      expect(text).toContain('dsh-fortisloop-0.1.0-beta.1.tgz')
      expect(text).toContain('https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1')
      expect(text).toContain('git clone https://github.com/Vikrant-Aleph/DSH-FortisLoop.git')
      expect(text).toContain('cd DSH-FortisLoop')
      expect(text).toContain('dsh plugin --profile web add .\\dsh-fortisloop-0.1.0-beta.1.tgz')
      expect(text).toContain(
        'npx @deepseek-ai/dsh plugin --profile web add .\\dsh-fortisloop-0.1.0-beta.1.tgz',
      )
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
      expect(text).toContain('`120000`')
      expect(text).toMatch(/1[–.]+600000/)
      expect(text).toMatch(/npm is not published|npm 也未发布|npm 尚未发布|没有 npm 发布|没有发布到 npm/)
      expect(text).not.toContain('dsh-fortisloop-0.1.0.tgz')
    }
    expect(read('README.en.md')).toContain('GitHub prerelease')
    expect(read('README.md')).toContain('GitHub 预发布版')
    expect(read('README.md')).not.toContain('GitHub prerelease')
    expect(read('README.en.md')).toContain('Build and install current main locally')
    expect(read('README.en.md')).toContain('earlier build')
    expect(read('README.md')).toContain('本地构建安装（当前 main，尚未发布）')
    expect(read('README.md')).toContain('较早的构建')
    for (const readme of READMES) {
      const text = read(readme)
      expect(text, readme).not.toContain('old 36×36 icon')
      expect(text, readme).not.toContain('旧的 36×36 图标')
      expect(text, readme).not.toContain('.zh-CN.md')
    }
    for (const file of DOC_FILES) {
      expect(read(file), file).not.toMatch(/0\.1\.0-beta\.2|v0\.1\.0-beta\.2/)
    }
    for (const contributing of ['CONTRIBUTING.en.md', 'CONTRIBUTING.md']) {
      const text = read(contributing)
      expect(text).toContain(DSH_RANGE)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text).toContain(version)
      expect(text).toContain('DSH-FortisLoop v0.1.0-beta.1')
      expect(text).toContain('v0.1.0-beta.1')
      expect(text).toContain('2026-12-26')
      expect(text).toContain('GitHub prerelease')
      expect(text).toContain('dsh-fortisloop-0.1.0-beta.1.tgz')
      expect(text).toContain('dsh-fortisloop-0.1.0-beta.1.tgz.sha256')
      expect(text).toContain('https://github.com/Vikrant-Aleph/DSH-FortisLoop')
      expect(text).toContain('https://github.com/Vikrant-Aleph/DSH-FortisLoop/releases/tag/v0.1.0-beta.1')
      expect(text).toContain('pnpm verify')
      expect(text).toContain('--require-tag')
      expect(text).toContain('--prerelease')
      expect(text).toContain('--out-dir')
      expect(text).toContain('dist/index.js')
      expect(text).toContain('dist/core/**')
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

  it('documents the verifier subagent, hybrid status history, route, retention, activities, and 修复 UI wording', () => {
    const scanned = [...DOC_FILES, 'locale/en.json', 'locale/zh.json']
    for (const file of scanned) {
      expect(findStaleActivityPhrases(read(file)), file).toEqual([])
      expect(findStaleReleasePhrases(read(file)), file).toEqual([])
      expect(findStaleStatusPhrases(read(file)), file).toEqual([])
      expect(findStaleVerifierPhrases(read(file)), file).toEqual([])
    }
    expect(validateStaleActivityWording(root)).toEqual([])
    expect(validateStaleReleaseWording(root)).toEqual([])
    expect(validateStaleStatusWording(root)).toEqual([])
    expect(validateStaleVerifierWording(root)).toEqual([])
    expect(
      findStaleStatusPhrases(
        'no turnTail; terminal-only; fetched once when that reply renders; below the composer; 正在补救; 状态条; polled every 2 seconds',
      ),
    ).not.toEqual([])
    expect(
      findStaleStatusPhrases(
        'fortisloop-status-1 through fortisloop-status-8 anchor at step/end; revised shows the failed attempt; groupTree: turn',
      ),
    ).toEqual([])
    expect(
      findStaleStatusPhrases(
        'anchorSeq = lastSeq + 0.06; anchored after the latest turn event; the live custom FortisLoop Chat node; while the turn node is open; the same retained history; the tail entry renders the same component in closed mode; every published history row for the turn',
      ),
    ).not.toEqual([])
    expect(
      findStaleStatusPhrases(
        'Remediating · gaps sent to the agent; 正在修复 · 已请求补充证据; including the live `reviewing` and `remediating` rows; 包括实时的 `reviewing` 与 `remediating` 行',
      ),
    ).not.toEqual([])
    expect(
      findStaleVerifierPhrases('ctx.llm.stream with temperature 0 and maxTokens 1024; 15 seconds; 15000'),
    ).not.toEqual([])
    expect(
      findStaleVerifierPhrases(
        'subagents spawn startActivation VERIFIER_AGENT_PROMPT; timeoutMs 120000; 120 seconds',
      ),
    ).toEqual([])
    expect(
      findStaleActivityPhrases(
        'Compact, redacted, single-line excerpts of at most 180 characters; no full tool output; raw tool output, prompts, and final assistant prose are not rows; activities and history are not in the log line',
      ),
    ).not.toEqual([])
    expect(
      findStaleActivityPhrases(
        '活动文本经过脱敏、单行，最多 180 字符；不含完整工具输出；原始工具输出、提示词与最终助手正文都不是活动行；活动与历史不在日志行中',
      ),
    ).not.toEqual([])
    expect(
      findStaleActivityPhrases(
        'Summaries are at most 240 characters; redacted excerpts up to 8,000 and 4,000 characters; raw full tool output is never sent as a whole',
      ),
    ).toEqual([])
    expect(
      findStaleActivityPhrases(
        'Only `reviewing` and `remediating` history entries may carry `activities`; main-Agent repair activities; repair group; repair children; repairCollectors; 修复活动采集器; 修复组',
      ),
    ).not.toEqual([])
    expect(
      findStaleActivityPhrases(
        'Only `reviewing` entries carry `activities`; `remediating` entries carry `detail` only; main-Agent remediation stays in the native process summary',
      ),
    ).toEqual([])
    expect(
      findStaleReleasePhrases(
        '0.1.0 has not been released to npm or as a GitHub Release; v0.1.0 is unreleased; dsh-fortisloop-0.1.0.tgz; no Git remote; no remote Actions run; First-release steps (v0.1.0)',
      ),
    ).not.toEqual([])
    expect(
      findStaleReleasePhrases(
        '0.1.0-beta.1 is a GitHub prerelease, not on npm; v0.1.0-beta.1 (2026-12-26); dsh-fortisloop-0.1.0-beta.1.tgz; stable 0.1.0 version examples remain distinct',
      ),
    ).toEqual([])

    const enReadme = read('README.en.md')
    const zhReadme = read('README.md')
    expect(enReadme).toContain('Where is the FortisLoop status shown?')
    expect(zhReadme).toContain('在哪里看到 FortisLoop 状态？')
    for (const token of ['FortisLoop independent verification', 'timeoutMs', 'enabled']) {
      expect(enReadme, token).toContain(token)
      expect(zhReadme, token).toContain(token)
    }
    for (const token of [
      'Check failed · repair requested',
      'Check passed · latest tests passed',
      'Check passed · evidence supports completion',
      'Not passed · intervention stopped',
      'Unverified · original flow continues',
    ]) {
      expect(enReadme, token).toContain(token)
    }
    for (const token of [
      '验收未通过 · 已请求修复',
      '验收通过 · 最新测试通过',
      '验收通过 · 证据充分',
      '未通过 · 已停止干预',
      '未验证 · 已放行原流程',
    ]) {
      expect(zhReadme, token).toContain(token)
    }
    expect(zhReadme).not.toContain('Check failed · repair requested')
    expect(zhReadme).not.toContain('Reviewing evidence…')
    expect(zhReadme).not.toContain('Remediating')
    expect(enReadme).not.toContain('Why is there no status strip?')
    expect(zhReadme).not.toContain('为什么没有看到状态条？')
    expect(enReadme).toContain('This page is for DeepSeek Harness users and operators')
    expect(zhReadme).toContain('本页面向使用 DeepSeek Harness 的用户与运维人员')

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

    expect(read('docs/usage.en.md')).toContain('This guide is for people who use or operate DSH-FortisLoop')
    expect(read('docs/usage.md')).toContain('本页面向使用或运维 DSH-FortisLoop 的用户')
    for (const file of ['docs/usage.en.md', 'docs/usage.md']) {
      const text = read(file)
      expect(text, file).toContain('FortisLoop independent verification')
      expect(text, file).toContain('example-session')
      expect(text, file).not.toContain('cart-session')
    }
    expect(read('docs/usage.en.md')).toContain('What you will see')
    expect(read('docs/usage.en.md')).toContain('Reviewing evidence…')
    expect(read('docs/usage.en.md')).toContain('Logs and diagnostics')
    expect(read('docs/usage.md')).toContain('你会看到什么')
    expect(read('docs/usage.md')).toContain('正在验收…')
    expect(read('docs/usage.md')).toContain('正在修复')
    expect(read('docs/usage.md')).toContain('日志与诊断')

    expect(read('docs/DETAIL.en.md')).toContain('What it does')
    expect(read('docs/DETAIL.en.md')).toContain('What you will see')
    expect(read('docs/DETAIL.md')).toContain('它会做什么')
    expect(read('docs/DETAIL.md')).toContain('你会看到什么')
    for (const file of ['docs/DETAIL.en.md', 'docs/DETAIL.md']) {
      const text = read(file)
      expect(text, file).toContain(DSH_RANGE)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text, file).toContain(version)
      expect(text, file).toContain('FortisLoop independent verification')
      expect(text, file).toContain('enabled: false')
    }

    for (const file of ['docs/architecture.en.md', 'docs/architecture.md']) {
      const text = read(file)
      expect(text, file).toContain('subagents')
      expect(text, file).toContain('spawn')
      expect(text, file).toContain('startActivation')
      expect(text, file).toContain('120000')
      expect(text, file).toContain('800 ms')
      expect(text, file).toContain('conversation.chat.node')
      expect(text, file).toContain('conversation.chat.turnTail')
      expect(text, file).toContain('MAX_RETAINED_STATUSES_PER_SESSION = 32')
      expect(text, file).toContain('MAX_STATUS_ACTIVITIES = 64')
      expect(text, file).toContain('api/fortisloop.status?sessionId=<id>&turn=<n>')
      expect(text, file).toContain('activities')
      expect(text, file).toContain('hidden')
      expect(text, file).toContain('visibility')
      expect(text, file).toContain('240')
      expect(text, file).toContain('8,000')
      expect(text, file).toContain('4,000')
      expect(text, file).toContain('createActivityCollector')
      expect(text, file).toContain(DSH_RANGE)
      for (const version of VERIFIED_DSH_VERSIONS) expect(text, file).toContain(version)
      expect(text, file).toContain('tool:<callId>')
      expect(text, file).toContain("state: 'error'")
      expect(text, file).toContain('fl-act-*')
      expect(text, file).toContain("groupTree: 'turn'")
      expect(text, file).toContain('FortisLoop independent verification')
      expect(text, file).toContain('data-fortisloop-status')
      expect(text, file).toContain('reviewing')
      for (const token of [
        'fortisloop-status-1',
        'fortisloop-status-8',
        'MAX_REVIEW_SLOTS = 8',
        'step/end',
        'boundaries',
        'revised',
        'data-fortisloop-slot',
        'tailView',
      ]) {
        expect(text, file).toContain(token)
      }
      expect(text, file).not.toContain('正在补救')
    }
    expect(read('docs/architecture.en.md')).toContain('This document is for maintainers and contributors')
    expect(read('docs/architecture.en.md')).toContain('## Quick summary')
    expect(read('docs/architecture.md')).toContain('本文面向维护者与贡献者')
    expect(read('docs/architecture.md')).toContain('## 快速摘要')
    for (const file of ['docs/architecture.en.md', 'docs/architecture.md']) {
      const text = read(file)
      expect(text, file).toContain('VERIFIER_AGENT_PROMPT')
      expect(text, file).toContain('@deepseek-ai/dsh-client-ui-chat')
      expect(text, file).toContain('dsh.client.inject')
      expect(text, file).toContain('fortisloop-status')
      expect(text, file).toContain('session/event')
      expect(text, file).toContain('snapshotEvents()')
      expect(text, file).toContain("getProvider('spawn')")
    }
    expect(read('docs/architecture.en.md')).toContain('only verification-agent work')
    expect(read('docs/architecture.en.md')).toContain('Turn-level')
    expect(read('docs/architecture.en.md')).toContain('Internal only (not rendered)')
    expect(read('docs/architecture.en.md')).toContain('Input')
    expect(read('docs/architecture.en.md')).toContain('Output')
    expect(read('docs/architecture.en.md')).toContain('Check failed · repair requested')
    expect(read('docs/architecture.md')).toContain('只显示验收子 Agent')
    expect(read('docs/architecture.md')).toContain('轮次级')
    expect(read('docs/architecture.md')).toContain('仅内部（不渲染）')
    expect(read('docs/architecture.md')).toContain('输入')
    expect(read('docs/architecture.md')).toContain('输出')
    expect(read('docs/architecture.md')).toContain('验收未通过 · 已请求修复')
    expect(read('docs/architecture.en.md')).toContain('highest turn')
    expect(read('docs/architecture.en.md')).toContain('native process summary')
    expect(read('docs/architecture.md')).toContain('正在分析请求')

    expect(read('CONTRIBUTING.en.md')).toContain('This guide is for contributors.')
    expect(read('CONTRIBUTING.en.md')).toContain('## Quick start')
    expect(read('CONTRIBUTING.md')).toContain('本指南面向贡献者。')
    expect(read('CONTRIBUTING.md')).toContain('## 快速开始')
    for (const file of ['CONTRIBUTING.en.md', 'CONTRIBUTING.md']) {
      const text = read(file)
      expect(text, file).toContain('conversation.chat.node')
      expect(text, file).toContain('conversation.chat.turnTail')
      expect(text, file).toContain('@deepseek-ai/dsh-client-ui-chat')
      expect(text, file).toContain('fortisloop-status')
      expect(text, file).toContain('visibility')
      expect(text, file).toContain('hidden')
      expect(text, file).toContain('120000')
      expect(text, file).toContain('subagents')
      expect(text, file).toContain('spawn')
      expect(text, file).toContain('snapshotEvents()')
      expect(text, file).toContain('240')
      expect(text, file).toContain('8,000')
      expect(text, file).toContain('4,000')
      expect(text, file).toContain('Input')
      expect(text, file).toContain('Output')
      expect(text, file).toContain('fl-act-*')
      expect(text, file).toContain('tool:<callId>')
      expect(text, file).toContain("state: 'error'")
      expect(text, file).toContain("groupTree: 'turn'")
      expect(text, file).toContain('FortisLoop independent verification')
      expect(text, file).toContain('reviewing')
      expect(text, file).toContain('remediating')
      for (const token of [
        'fortisloop-status-1',
        'fortisloop-status-8',
        'MAX_REVIEW_SLOTS = 8',
        'step/end',
        'boundaries',
        'revised',
        'Check failed · repair requested',
        'data-fortisloop-slot',
        'tailView',
      ]) {
        expect(text, file).toContain(token)
      }
    }
    expect(read('CONTRIBUTING.en.md')).toContain('native TurnProcess disclosure')
    expect(read('CONTRIBUTING.md')).toContain('正在分析请求')
    expect(read('CONTRIBUTING.md')).toContain('验收未通过 · 已请求修复')
    for (const file of ['docs/usage.md', 'docs/architecture.md', 'docs/DETAIL.md', 'CONTRIBUTING.md']) {
      expect(read(file), file).toContain('修复')
    }
    const pkg = readJson('package.json') as {
      dsh?: { client?: { inject?: string[] } }
    }
    expect(pkg.dsh?.client?.inject).toEqual(['@deepseek-ai/dsh-client-ui-chat'])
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

  it('fails closed when a README loses a Mermaid diagram or its fixed overview paragraph', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-docs-test-'))
    try {
      copyDocs(temp)
      let readme = read('README.en.md')
      readme = readme
        .replace('```mermaid', '```text')
        .replace(EN_INTRO, EN_INTRO.replace('checks the evidence', 'checks some evidence'))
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
