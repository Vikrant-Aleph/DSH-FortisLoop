import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

import {
  ReleaseError,
  composeReleaseNotes,
  extractReleaseNotes,
  parseChangelog,
  parseReleaseTag,
} from '../../scripts/release-lib.mjs'
import {
  CHANGELOG_EN,
  CHANGELOG_ZH,
  CURRENT_RELEASE_DATE,
  CURRENT_VERSION,
  NOTES_SNAPSHOT,
  PREVIOUS_NOTES_SNAPSHOT,
  PREVIOUS_RELEASE_DATE,
  PREVIOUS_VERSION,
  changelogPair,
} from './helpers.js'

const lines = (...items: string[]): string => items.join('\n')

function pair(english: string, chinese: string, enFile = 'EN.md', zhFile = 'ZH.md') {
  return { version: '0.1.0', english, chinese, englishFile: enFile, chineseFile: zhFile }
}

describe('CHANGELOG parsing', () => {
  it('parses Unreleased, dated versions, and prerelease headings with verbatim bodies', () => {
    const text = lines(
      '# Changelog',
      '',
      'Intro text.',
      '',
      '## [Unreleased]',
      '',
      'No unreleased changes.',
      '',
      '## [0.1.0] - 2026-01-15',
      '',
      '### Added',
      '',
      '- First **item** with `code`.',
      '',
      '### Fixed',
      '',
      '- 中文内容。',
      '',
      '## [0.2.0-rc.1]',
      '',
      '- Prerelease.',
      '',
    )
    const entries = parseChangelog(text, 'fixture.md')
    expect(entries.map((entry) => entry.label)).toEqual(['Unreleased', '0.1.0', '0.2.0-rc.1'])
    expect(entries[0]).toMatchObject({ version: null, unreleased: true, date: null, line: 5 })
    expect(entries[0]?.body).toBe('No unreleased changes.')
    expect(entries[1]).toMatchObject({
      version: '0.1.0',
      unreleased: false,
      date: '2026-01-15',
      line: 9,
    })
    expect(entries[1]?.body).toBe('### Added\n\n- First **item** with `code`.\n\n### Fixed\n\n- 中文内容。')
    expect(entries[2]).toMatchObject({ version: '0.2.0-rc.1', date: null, unreleased: false })
    expect(entries[2]?.body).toBe('- Prerelease.')
  })

  it('ends a section at any next H2 but keeps H3 headings inside the body', () => {
    const text = lines(
      '## [0.1.0]',
      '',
      '- first',
      '### [0.1.0]',
      '- still first',
      '## Notes',
      '',
      '- not a release entry',
      '## [0.2.0]',
      '',
      '- second',
    )
    const entries = parseChangelog(text, 'fixture.md')
    expect(entries.map((entry) => entry.label)).toEqual(['0.1.0', '0.2.0'])
    expect(entries[0]?.body).toBe('- first\n### [0.1.0]\n- still first')
    expect(entries[1]?.body).toBe('- second')
  })

  it('normalizes CRLF and a leading BOM, and keeps Chinese characters intact', () => {
    const text = `\uFEFF## [0.1.0]\r\n\r\n- 修复了中文标题。\r\n- 英文 line\r\n`
    const withCrlf = parseChangelog(text, 'fixture.md')
    const withLf = parseChangelog('## [0.1.0]\n\n- 修复了中文标题。\n- 英文 line\n', 'fixture.md')
    expect(withCrlf).toEqual(withLf)
    expect(withCrlf[0]?.body).toBe('- 修复了中文标题。\n- 英文 line')
    expect(withCrlf[0]?.body).not.toContain('\r')
  })

  it('ignores pseudo release headings inside backtick and tilde code fences, including longer closing fences', () => {
    const text = lines(
      '## [Unreleased]',
      '',
      'None.',
      '## [0.1.0]',
      '',
      'Before.',
      '```md',
      '## [9.9.9]',
      '## [Unreleased]',
      '```js',
      'not a fence close because of the info string',
      '## [8.8.8]',
      '````',
      '',
      'Between.',
      '~~~text',
      '## [7.7.7]',
      '~~~',
      '',
      '````md',
      '```',
      '## [6.6.6]',
      '````',
      '',
      'After.',
      '## [0.2.0]',
      '',
      '- real second release',
    )
    const entries = parseChangelog(text, 'fixture.md')
    expect(entries.map((entry) => entry.label)).toEqual(['Unreleased', '0.1.0', '0.2.0'])
    const body = entries[1]?.body ?? ''
    expect(body).toContain('```md\n## [9.9.9]\n## [Unreleased]\n```js')
    expect(body).toContain('## [8.8.8]\n````\n')
    expect(body).toContain('~~~text\n## [7.7.7]\n~~~')
    expect(body).toContain('````md\n```\n## [6.6.6]\n````')
    expect(body.endsWith('After.')).toBe(true)
    expect(entries[2]?.body).toBe('- real second release')
  })

  it('does not treat a fenced pseudo heading as a real section for extraction', () => {
    const en = lines(
      '## [Unreleased]',
      '',
      'None.',
      '## [0.1.0]',
      '',
      '```md',
      '## [0.2.0]',
      '```',
      '',
      'Real.',
    )
    const zh = en.replace('None.', '无。').replace('Real.', '真实。')
    const result = extractReleaseNotes(pair(en, zh))
    expect(result.notes).toBe(
      '## English\n\n```md\n## [0.2.0]\n```\n\nReal.\n\n## 简体中文\n\n```md\n## [0.2.0]\n```\n\n真实。\n',
    )
    expect(() =>
      extractReleaseNotes(
        pair('## [Unreleased]\n\n```md\n## [0.1.0]\n```\n', '## [Unreleased]\n\n```md\n## [0.1.0]\n```\n'),
      ),
    ).toThrow(/missing from EN\.md and ZH\.md/)
  })

  it('strips trailing footer reference-link definitions but preserves body links and non-trailing definitions', () => {
    const text = lines(
      '## [0.1.0]',
      '',
      '- Last real change with [docs](https://example.test/docs).',
      '',
      '[Unreleased]: https://example.test/compare/v0.1.0...HEAD',
      '',
      '[0.1.0]: https://example.test/releases/tag/v0.1.0 "v0.1.0"',
      '[docs]: <https://example.test/docs>',
      '',
    )
    const entries = parseChangelog(text, 'fixture.md')
    expect(entries[0]?.body).toBe('- Last real change with [docs](https://example.test/docs).')

    const midBodyDefinition = lines(
      '## [0.1.0]',
      '',
      '- before',
      '[ref]: https://example.test/ref',
      '- after',
      '',
    )
    expect(parseChangelog(midBodyDefinition, 'fixture.md')[0]?.body).toBe(
      '- before\n[ref]: https://example.test/ref\n- after',
    )

    const footerOnly = lines('## [0.1.0]', '', '- change', '', '[0.1.0]: https://example.test/r')
    expect(parseChangelog(footerOnly, 'fixture.md')[0]?.body).toBe('- change')

    const trailingSpaces = lines('## [0.1.0]', '', '', '- line with hard break  ', '- second  ', '', '')
    expect(parseChangelog(trailingSpaces, 'fixture.md')[0]?.body).toBe('- line with hard break  \n- second  ')

    const fencedFooterLike = lines(
      '## [0.1.0]',
      '',
      'Example:',
      '',
      '```md',
      '[docs]: https://example.test/docs',
      '## [0.9.0] fake heading in code',
      '```',
    )
    expect(parseChangelog(fencedFooterLike, 'fixture.md')[0]?.body).toBe(
      'Example:\n\n```md\n[docs]: https://example.test/docs\n## [0.9.0] fake heading in code\n```',
    )

    const fencedThenFooter = lines(
      '## [0.1.0]',
      '',
      '```md',
      '[docs]: https://example.test/docs',
      '```',
      '',
      '[0.1.0]: https://example.test/releases/tag/v0.1.0',
    )
    expect(parseChangelog(fencedThenFooter, 'fixture.md')[0]?.body).toBe(
      '```md\n[docs]: https://example.test/docs\n```',
    )
  })

  it('supports the last version at EOF with footer definitions in both languages', () => {
    const make = (heading: string, body: string, footer: string) =>
      lines('# Log', '', '## [Unreleased]', '', 'None.', '', heading, '', body, '', footer, '')
    const en = make(
      '## [0.1.0] - 2026-01-15',
      '- Final English note.\n\n### Fixed\n\n- 修复内容保留。',
      '[Unreleased]: https://example.test/compare/v0.1.0...HEAD\n[0.1.0]: https://example.test/releases/tag/v0.1.0',
    )
    const zh = make(
      '## [0.1.0] - 2026-01-15',
      '- 最后的中文说明。',
      '[Unreleased]: https://example.test/compare\n[0.1.0]: https://example.test/release',
    )
    // Chinese body contains the same Markdown shape (an H3 + a Chinese bullet) so the structures match.
    const zhStructured = zh.replace('- 最后的中文说明。', '- 最后的中文说明。\n\n### 修复\n\n- 中文内容。')
    const result = extractReleaseNotes(pair(en, zhStructured))
    expect(result.english).toBe('- Final English note.\n\n### Fixed\n\n- 修复内容保留。')
    expect(result.chinese).toBe('- 最后的中文说明。\n\n### 修复\n\n- 中文内容。')
    expect(result.notes).toBe(
      '## English\n\n- Final English note.\n\n### Fixed\n\n- 修复内容保留。\n\n## 简体中文\n\n- 最后的中文说明。\n\n### 修复\n\n- 中文内容。\n',
    )
    expect(result.notes).not.toContain('example.test')
    expect(result.notes).not.toContain('compare/v0.1.0')
  })

  it.each([
    ['## [0.1.0] - 2026/01/01', /Malformed changelog release heading/],
    ['## [0.1.0] - 2026-13-01', /Invalid date "2026-13-01"/],
    ['## [0.1.0] - 2026-02-30', /Invalid date "2026-02-30"/],
    ['## [Unreleased] - 2026-01-01', /must not have a date/],
    ['## [v0.1.0]', /Invalid version heading \[v0\.1\.0\]/],
    ['## [0.1.00]', /Invalid version heading \[0\.1\.00\]/],
    ['## [001]', /Invalid version heading \[001\]/],
    ['## [0.1.0+build]', /Invalid version heading \[0\.1\.0\+build\]/],
    ['## [0.1.0', /Malformed changelog release heading/],
    ['## [0.1.0] trailing words', /Malformed changelog release heading/],
  ])('rejects malformed release heading %j', (heading, error) => {
    expect(() => parseChangelog(heading, 'fixture.md')).toThrow(ReleaseError)
    expect(() => parseChangelog(heading, 'fixture.md')).toThrow(error)
  })

  it('reports duplicate version headings and duplicate Unreleased headings with their first line', () => {
    const duplicate = lines('## [0.1.0]', '', '- one', '## [0.1.0]', '', '- two')
    expect(() => parseChangelog(duplicate, 'dup.md')).toThrow(
      /Duplicate changelog heading for \[0\.1\.0\] at dup\.md:4; the first occurrence is at line 1/,
    )
    const duplicateUnreleased = lines('## [Unreleased]', '', 'a', '## [Unreleased]', '', 'b')
    expect(() => parseChangelog(duplicateUnreleased, 'dup.md')).toThrow(
      /Duplicate changelog heading for \[Unreleased\]/,
    )
  })

  it('returns no release entries for an unrelated H2-only document', () => {
    expect(parseChangelog('# Title\n\n## Notes\n\n- text\n', 'notes.md')).toEqual([])
  })
})

describe('exact version matching', () => {
  const en = lines(
    '## [Unreleased]',
    '',
    'None.',
    '## [0.1.0]',
    '',
    '- stable notes',
    '## [0.1.0-rc.1]',
    '',
    '- Release candidate notes',
    '## [0.2.0-rc.1]',
    '',
    '- Next candidate',
  )
  const zh = lines(
    '## [Unreleased]',
    '',
    '无。',
    '## [0.1.0]',
    '',
    '- 正式版本说明',
    '## [0.1.0-rc.1]',
    '',
    '- 候选版本说明',
    '## [0.2.0-rc.1]',
    '',
    '- 下一个候选版本',
  )

  it('never matches 0.1.0 against 0.1.0-rc.1 or a similar prerelease', () => {
    const stable = extractReleaseNotes(pair(en, zh))
    expect(stable.version).toBe('0.1.0')
    expect(stable.prerelease).toBe(false)
    expect(stable.english).toBe('- stable notes')
    expect(stable.chinese).toBe('- 正式版本说明')
    expect(stable.notes).not.toContain('candidate')
    expect(stable.notes).not.toContain('候选')

    const rc = extractReleaseNotes({ ...pair(en, zh), version: '0.1.0-rc.1' })
    expect(rc.prerelease).toBe(true)
    expect(rc.english).toBe('- Release candidate notes')
    expect(rc.chinese).toBe('- 候选版本说明')

    const next = extractReleaseNotes({ ...pair(en, zh), version: '0.2.0-rc.1' })
    expect(next.prerelease).toBe(true)
    expect(next.english).toBe('- Next candidate')
  })

  it('treats invalid lookalike versions such as 0.1.00 as errors, never as 0.1.0', () => {
    const withLookalike = lines('## [0.1.0]', '', '- real', '## [0.1.00]', '', '- lookalike')
    expect(() => extractReleaseNotes(pair(withLookalike, withLookalike))).toThrow(
      /Invalid version heading \[0\.1\.00\]/,
    )
  })

  it('fails clearly when only a similar version exists', () => {
    const onlyRc = lines('## [Unreleased]', '', 'None.', '## [0.1.0-rc.1]', '', '- rc only')
    expect(() => extractReleaseNotes(pair(onlyRc, onlyRc))).toThrow(
      /Release notes for version 0\.1\.0 are missing from EN\.md and ZH\.md/,
    )
  })

  it('parses only full valid versions away from release tags', () => {
    expect(parseReleaseTag('v0.1.0-rc.1').version).toBe('0.1.0-rc.1')
  })
})

describe('bilingual extraction failures', () => {
  const basePair = changelogPair('0.1.0', '- Change.', '- 变更。')

  it('fails when the target is missing from either language, naming the missing file', () => {
    const enOnly = lines('## [Unreleased]', '', 'None.', '## [0.1.0]', '', '- Change.')
    const zhOnlyUnreleased = lines('## [Unreleased]', '', '无。')
    expect(() => extractReleaseNotes(pair(enOnly, zhOnlyUnreleased))).toThrow(
      /Release notes for version 0\.1\.0 are missing from ZH\.md/,
    )
    expect(() => extractReleaseNotes(pair(zhOnlyUnreleased, enOnly))).toThrow(
      /Release notes for version 0\.1\.0 are missing from EN\.md/,
    )
  })

  it('fails when heading sets are inconsistent across languages', () => {
    const enExtra = `${basePair.english}\n## [0.2.0]\n\n- Extra English only.\n`
    expect(() => extractReleaseNotes(pair(enExtra, basePair.chinese))).toThrow(
      /Changelog headings are inconsistent between EN\.md and ZH\.md.*only in EN\.md: 0\.2\.0/,
    )
    const zhExtra = `${basePair.chinese}\n## [0.2.0]\n\n- 仅中文。\n`
    expect(() => extractReleaseNotes(pair(basePair.english, zhExtra))).toThrow(/only in ZH\.md: 0\.2\.0/)
    const zhNoUnreleased = lines('## [0.1.0]', '', '- 变更。')
    expect(() => extractReleaseNotes(pair(basePair.english, zhNoUnreleased))).toThrow(
      /Changelog headings are inconsistent.*only in EN\.md: Unreleased/,
    )
  })

  it('fails on empty target sections and empty other release sections, but ignores an empty Unreleased', () => {
    const emptyEn = lines('## [Unreleased]', '', 'None.', '## [0.1.0]', '', '   ', '')
    const emptyZh = lines('## [Unreleased]', '', '无。', '## [0.1.0]', '', '')
    expect(() => extractReleaseNotes(pair(emptyEn, emptyZh))).toThrow(
      /Changelog section \[0\.1\.0\] is empty in EN\.md/,
    )

    const zhEmptyNonTarget = `${basePair.chinese}\n## [0.2.0]\n\n`
    const enWithEmptyOther = `${basePair.english}\n## [0.2.0]\n\n- real\n`
    expect(() => extractReleaseNotes(pair(enWithEmptyOther, zhEmptyNonTarget))).toThrow(
      /Changelog section \[0\.2\.0\] is empty in ZH\.md/,
    )

    const emptyUnreleased = {
      english: lines('## [Unreleased]', '', '## [0.1.0]', '', '- Change.'),
      chinese: lines('## [Unreleased]', '', '## [0.1.0]', '', '- 变更。'),
    }
    expect(extractReleaseNotes(pair(emptyUnreleased.english, emptyUnreleased.chinese)).notes).toBe(
      '## English\n\n- Change.\n\n## 简体中文\n\n- 变更。\n',
    )
  })

  it('fails on duplicate target headings instead of taking the first or last', () => {
    const duplicateEn = `${basePair.english}\n## [0.1.0]\n\n- Duplicate.\n`
    expect(() => extractReleaseNotes(pair(duplicateEn, basePair.chinese))).toThrow(
      /Duplicate changelog heading for \[0\.1\.0\] at EN\.md:\d+/,
    )
  })

  it('never returns half notes for an invalid target version', () => {
    expect(() =>
      extractReleaseNotes(pair(basePair.english, basePair.chinese, 'EN.md', 'ZH.md')),
    ).not.toThrow()
    expect(() =>
      extractReleaseNotes({ ...pair(basePair.english, basePair.chinese), version: '0.1.00' }),
    ).toThrow(/Release version "0\.1\.00" is invalid/)
  })
})

describe('composeReleaseNotes', () => {
  it('wraps both bodies under bilingual headings with exactly one trailing newline', () => {
    const notes = composeReleaseNotes('- Added **x**\n\n```ts\nconst x = 1\n```', '- 新增 **x**。')
    expect(notes).toBe(
      '## English\n\n- Added **x**\n\n```ts\nconst x = 1\n```\n\n## 简体中文\n\n- 新增 **x**。\n',
    )
    expect(notes.endsWith('\n')).toBe(true)
    expect(notes.endsWith('\n\n')).toBe(false)
    expect(notes.match(/## English/g)).toHaveLength(1)
    expect(notes.match(/## 简体中文/g)).toHaveLength(1)
    expect(notes.indexOf('## English')).toBe(0)
    expect(notes.indexOf('## 简体中文')).toBeGreaterThan(notes.indexOf('- Added'))
  })

  it('trims only outer blank lines and normalizes CRLF, preserving internal Markdown', () => {
    const notes = composeReleaseNotes(
      '\n\n- A\r\n- B with two spaces  \r\n\r\n### Fixed\r\n\r\n- C\r\n\r\n\n',
      '\n\r\n- 甲\r\n\r\n- 乙\r\n\r\n',
    )
    expect(notes).toBe(
      '## English\n\n- A\n- B with two spaces  \n\n### Fixed\n\n- C\n\n## 简体中文\n\n- 甲\n\n- 乙\n',
    )
    expect(notes).not.toContain('\r')
    expect(notes.endsWith('\n\n')).toBe(false)
  })

  it('throws on empty English or Chinese bodies and non-string input', () => {
    expect(() => composeReleaseNotes('', '- 甲')).toThrow(/English release notes are empty/)
    expect(() => composeReleaseNotes('   \n\n', '- 甲')).toThrow(/English release notes are empty/)
    expect(() => composeReleaseNotes('- A', '')).toThrow(/Chinese release notes are empty/)
    expect(() => composeReleaseNotes('- A', ' \n')).toThrow(/Chinese release notes are empty/)
    expect(() => composeReleaseNotes(undefined as unknown as string, '- 甲')).toThrow(
      /English release notes are empty/,
    )
    expect(() => composeReleaseNotes('- A', undefined as unknown as string)).toThrow(
      /Chinese release notes are empty/,
    )
  })
})

describe('checked-in release changelogs and release notes snapshot', () => {
  it('uses identical machine-readable H2 headings with the real release date', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const enEntries = parseChangelog(en, 'CHANGELOG.en.md')
    const zhEntries = parseChangelog(zh, 'CHANGELOG.md')
    expect(enEntries.map((entry) => entry.label)).toEqual(['Unreleased', CURRENT_VERSION, PREVIOUS_VERSION])
    expect(zhEntries.map((entry) => entry.label)).toEqual(['Unreleased', CURRENT_VERSION, PREVIOUS_VERSION])
    expect(enEntries[1]?.date).toBe(CURRENT_RELEASE_DATE)
    expect(zhEntries[1]?.date).toBe(CURRENT_RELEASE_DATE)
    expect(enEntries[2]?.date).toBe(PREVIOUS_RELEASE_DATE)
    expect(zhEntries[2]?.date).toBe(PREVIOUS_RELEASE_DATE)
    expect(en).toContain('## [Unreleased]\n')
    expect(en).toContain(`## [${CURRENT_VERSION}] - ${CURRENT_RELEASE_DATE}\n`)
    expect(zh).toContain('## [Unreleased]\n')
    expect(zh).toContain(`## [${CURRENT_VERSION}] - ${CURRENT_RELEASE_DATE}\n`)
    expect(en).toContain(`## [${PREVIOUS_VERSION}] - ${PREVIOUS_RELEASE_DATE}\n`)
    expect(zh).toContain(`## [${PREVIOUS_VERSION}] - ${PREVIOUS_RELEASE_DATE}\n`)
    expect(enEntries[1]?.version).toBe(CURRENT_VERSION)
    expect(zhEntries[1]?.version).toBe(CURRENT_VERSION)
    expect(enEntries[2]?.version).toBe(PREVIOUS_VERSION)
    expect(zhEntries[2]?.version).toBe(PREVIOUS_VERSION)
    expect(enEntries[0]?.body).toBe('No unreleased changes.')
    expect(zhEntries[0]?.body).toBe('暂无未发布变更。')
    expect(enEntries[1]?.body).toContain('### Changed')
    expect(zhEntries[1]?.body).toContain('### 变更')
    expect(enEntries[2]?.body).toContain('### Added')
    expect(zhEntries[2]?.body).toContain('### 新增')
    const bullets = (body: string | undefined) =>
      (body ?? '').split('\n').filter((line) => line.startsWith('- ')).length
    const subheadings = (body: string | undefined) =>
      (body ?? '').split('\n').filter((line) => line.startsWith('### ')).length
    expect(bullets(enEntries[0]?.body)).toBe(0)
    expect(bullets(zhEntries[0]?.body)).toBe(0)
    expect(bullets(enEntries[1]?.body)).toBe(7)
    expect(bullets(zhEntries[1]?.body)).toBe(7)
    expect(subheadings(enEntries[1]?.body)).toBe(subheadings(zhEntries[1]?.body))
    expect(bullets(enEntries[2]?.body)).toBe(13)
    expect(bullets(zhEntries[2]?.body)).toBe(13)
    expect(en).not.toMatch(/[\u3400-\u9fff]/)
    expect(en).not.toContain('\r')
    expect(zh).not.toContain('\r')
  })

  it('records the post-beta.1 changes as beta.2 in both languages without touching beta.1', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const enEntries = parseChangelog(en, 'CHANGELOG.en.md')
    const zhEntries = parseChangelog(zh, 'CHANGELOG.md')
    const enBeta2 = enEntries[1]
    const zhBeta2 = zhEntries[1]
    const enBeta1 = enEntries[2]
    const zhBeta1 = zhEntries[2]
    for (const fact of [
      '^0.3.0-alpha.1 || 0.4.0-alpha.1',
      '0.3.0-alpha.1',
      '0.3.0-rc.1',
      '0.3.0-rc.5',
      '0.4.0-alpha.1',
      '7/7',
      '^24.22.3 || >=26.13.1',
      '560×560',
      '.en.md',
    ]) {
      expect(enBeta2?.body).toContain(fact)
      expect(zhBeta2?.body).toContain(fact)
    }
    expect(enBeta2?.body).toContain('bilingual')
    expect(zhBeta2?.body).toContain('双语')
    expect(enBeta2?.body).toContain('does not include this compatibility refresh')
    expect(zhBeta2?.body).toContain('不包含此次兼容范围更新')
    expect(enBeta1?.body).not.toContain('^0.3.0-alpha.1 || 0.4.0-alpha.1')
    expect(zhBeta1?.body).not.toContain('^0.3.0-alpha.1 || 0.4.0-alpha.1')
    expect(enBeta2?.body).toContain('fixed system prompt')
    expect(enBeta2?.body).toContain('single tool-less direct model request')
    expect(enBeta2?.body).toContain("DSH's shared LLM service")
    expect(zhBeta2?.body).toContain('固定系统提示词')
    expect(zhBeta2?.body).toContain('一次无工具的直接模型请求')
    expect(zhBeta2?.body).toContain('共享 LLM 服务')
    for (const term of [
      'PASS',
      'INCOMPLETE',
      'UNVERIFIED',
      'NEEDS_CLARIFICATION',
      'BLOCKED',
      'summary',
      'evidence',
      'issues',
      'clarifications',
    ]) {
      expect(enBeta2?.body).toContain(term)
      expect(zhBeta2?.body).toContain(term)
    }
    expect(enBeta2?.body).toContain('Plugin-side `ERROR`')
    expect(zhBeta2?.body).toContain('插件侧的 `ERROR`')
    expect(enBeta2?.body).toContain('turns `PASS` into `UNVERIFIED`')
    expect(enBeta2?.body).toContain('into `INCOMPLETE`')
    expect(zhBeta2?.body).toContain('把 `PASS` 转为 `UNVERIFIED`')
    expect(zhBeta2?.body).toContain('把 `PASS` 转为 `INCOMPLETE`')
    expect(enBeta2?.body).toContain('<fortisloop-verification>')
    expect(zhBeta2?.body).toContain('<fortisloop-verification>')
    expect(enBeta2?.body).toContain('`Status` and `Attempt`')
    expect(zhBeta2?.body).toContain('`Status` 与 `Attempt`')
    expect(enBeta2?.body).toContain('Clarification asks once and waits for the user')
    expect(zhBeta2?.body).toContain('澄清只询问一次并等待用户')
    expect(enBeta2?.body).toContain('deduplication')
    expect(zhBeta2?.body).toContain('去重')
    expect(enBeta2?.body).toContain('host pending-question signal is respected')
    expect(zhBeta2?.body).toContain('Host 的待处理问题信号会被尊重')
    expect(enBeta2?.body).toContain('two reviews per task')
    expect(zhBeta2?.body).toContain('每个任务两次验收')
    expect(enBeta2?.body).toContain('one automatic remediation feedback')
    expect(zhBeta2?.body).toContain('一次自动修复反馈')
    expect(enBeta2?.body).toContain('`enabled: true`')
    expect(zhBeta2?.body).toContain('`enabled: true`')
    expect(enBeta2?.body).toContain('no plugin-imposed timeout or deadline')
    expect(zhBeta2?.body).toContain('没有插件设置的超时或截止时间')
    expect(enBeta1?.body).not.toContain('NEEDS_CLARIFICATION')
    expect(zhBeta1?.body).not.toContain('NEEDS_CLARIFICATION')
    expect(enBeta1?.body).not.toContain('fortisloop-verification')
    expect(zhBeta1?.body).not.toContain('fortisloop-verification')
  })

  it('extracts only the target release and keeps previous and unreleased sections separate', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const result = extractReleaseNotes({ version: CURRENT_VERSION, english: en, chinese: zh })
    expect(result.notes).not.toContain('[Unreleased]')
    expect(result.notes).not.toContain('No unreleased changes')
    expect(result.notes).not.toContain('暂无未发布变更')
    expect(result.notes).toContain('DSH compatibility range widened')
    expect(result.notes).toContain('DSH 兼容范围')
    expect(result.notes).toContain('fixed system prompt')
    expect(result.notes).toContain('固定系统提示词')
    expect(result.notes).toContain('fortisloop-verification')
    expect(result.notes).toContain('### Changed')
    expect(result.notes).toContain('### 变更')
    expect(result.notes).not.toContain('Repeated remediation while the verdict is `revise`')
    expect(result.notes).not.toContain('第八次验收仍为 `revise`')
    expect(result.notes).not.toContain('# Changelog')
    expect(result.notes).not.toContain('# 更新日志')
    const previous = extractReleaseNotes({ version: PREVIOUS_VERSION, english: en, chinese: zh })
    expect(previous.notes).toBe(await readFile(PREVIOUS_NOTES_SNAPSHOT, 'utf8'))
    expect(previous.notes).toContain('Repeated remediation while the verdict is `revise`')
    expect(previous.notes).toContain('第八次验收仍为 `revise`')
    expect(previous.notes).not.toContain('NEEDS_CLARIFICATION')
  })

  it('matches the checked-in final release body byte-for-byte', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const result = extractReleaseNotes({ version: CURRENT_VERSION, english: en, chinese: zh })
    const snapshot = await readFile(NOTES_SNAPSHOT, 'utf8')
    expect(result.notes).toBe(snapshot)
    expect(result.prerelease).toBe(true)
    expect(snapshot.startsWith('## English\n\n')).toBe(true)
    expect(snapshot).toContain('\n\n## 简体中文\n\n')
    expect(snapshot.endsWith('\n')).toBe(true)
    expect(snapshot.endsWith('\n\n')).toBe(false)
    expect(snapshot).not.toContain('\r')
    expect(snapshot).toMatch(/[\u4e00-\u9fff]/)
    expect(result.english).toBe(
      snapshot.slice('## English\n\n'.length, snapshot.indexOf('\n\n## 简体中文\n\n')),
    )
    expect(result.chinese).toBe(
      snapshot.slice(snapshot.indexOf('## 简体中文\n\n') + '## 简体中文\n\n'.length, -1),
    )
  })

  it('has matching English and Chinese bullet and subheading counts', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const result = extractReleaseNotes({ version: CURRENT_VERSION, english: en, chinese: zh })
    const bullets = (body: string) => body.split('\n').filter((line) => line.startsWith('- ')).length
    const subheadings = (body: string) => body.split('\n').filter((line) => line.startsWith('### ')).length
    expect(bullets(result.english)).toBe(7)
    expect(bullets(result.chinese)).toBe(bullets(result.english))
    expect(subheadings(result.chinese)).toBe(subheadings(result.english))
    expect(subheadings(result.english)).toBe(3)
    expect(result.english).toContain('### Changed')
    expect(result.chinese).toContain('### 变更')
    expect(result.english).toContain('### Review and feedback')
    expect(result.chinese).toContain('### 验收与反馈')
  })
})
