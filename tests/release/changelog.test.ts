import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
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
  REPO_ROOT,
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
  const labels = [
    'Unreleased',
    CURRENT_VERSION,
    PREVIOUS_VERSION,
    '0.1.0-beta.4',
    '0.1.0-beta.3',
    '0.1.0-beta.2',
    '0.1.0-beta.1',
  ]
  const releaseVersions = [
    CURRENT_VERSION,
    PREVIOUS_VERSION,
    '0.1.0-beta.4',
    '0.1.0-beta.3',
    '0.1.0-beta.2',
    '0.1.0-beta.1',
  ]
  const historicalVersions = ['0.1.0-beta.5', '0.1.0-beta.4', '0.1.0-beta.3', '0.1.0-beta.2', '0.1.0-beta.1']
  // SHA-256 of the frozen release-notes fixtures. Every published historical
  // snapshot must stay byte-for-byte intact; beta.6 is the candidate snapshot
  // generated from the current CHANGELOG pair.
  const fixtureHashes: Record<string, string> = {
    '0.1.0-beta.1': '6a549a6d104fd5c519344bbaeb90ef7fb3d6504a50f918696c011ae5801773b0',
    '0.1.0-beta.2': 'bfd21f6d6501315f33ed3ad53404847d5225912e68fe164e841d3d1d650d66c7',
    '0.1.0-beta.3': '0d097eb8bcd77391d7342836aa39fe35a9611e1c8b08e29139bf952bf7813931',
    '0.1.0-beta.4': 'bc27b8336f36cbbf04774e2d9af522240391ae6980d529952b32f10c26a65baf',
    '0.1.0-beta.5': '3d2d32254ad56c6af641ccb814b09847f99b36f651120e234596b9fb0c2e2af5',
    '0.1.0-beta.6': '7c39dc1ceac23f5fbe582e362b07dd5e67d2ceb0f784b3eaad7c46998c53cf53',
  }
  const fixturePath = (version: string): string =>
    path.join(REPO_ROOT, 'tests/release/fixtures', `v${version}-release-notes.md`)
  const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
  const findEntry = (entries: ReturnType<typeof parseChangelog>, label: string) => {
    const entry = entries.find((candidate) => candidate.label === label)
    if (entry === undefined) throw new Error(`missing changelog entry ${label}`)
    return entry
  }
  const bulletCount = (body: string) => body.split('\n').filter((line) => line.startsWith('- ')).length
  const subheadingCount = (body: string) => body.split('\n').filter((line) => line.startsWith('### ')).length

  it('uses identical machine-readable H2 headings with the real release dates', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const enEntries = parseChangelog(en, 'CHANGELOG.en.md')
    const zhEntries = parseChangelog(zh, 'CHANGELOG.md')
    expect(enEntries.map((entry) => entry.label)).toEqual(labels)
    expect(zhEntries.map((entry) => entry.label)).toEqual(labels)
    const dates: Record<string, string> = {
      [CURRENT_VERSION]: CURRENT_RELEASE_DATE,
      [PREVIOUS_VERSION]: PREVIOUS_RELEASE_DATE,
      '0.1.0-beta.4': '2026-12-27',
      '0.1.0-beta.3': '2026-12-27',
      '0.1.0-beta.2': '2026-12-27',
      '0.1.0-beta.1': '2026-12-26',
    }
    for (const [version, date] of Object.entries(dates)) {
      expect(findEntry(enEntries, version).date, `EN ${version}`).toBe(date)
      expect(findEntry(zhEntries, version).date, `ZH ${version}`).toBe(date)
    }
    expect(en).toContain('## [Unreleased]\n')
    expect(zh).toContain('## [Unreleased]\n')
    expect(en).toContain(`## [${CURRENT_VERSION}] - ${CURRENT_RELEASE_DATE}\n`)
    expect(zh).toContain(`## [${CURRENT_VERSION}] - ${CURRENT_RELEASE_DATE}\n`)
    expect(en).toContain(`## [${PREVIOUS_VERSION}] - ${PREVIOUS_RELEASE_DATE}\n`)
    expect(zh).toContain(`## [${PREVIOUS_VERSION}] - ${PREVIOUS_RELEASE_DATE}\n`)

    // Unreleased is an empty placeholder again; beta.6 carries the two shipped entries.
    const enUnreleased = findEntry(enEntries, 'Unreleased')
    const zhUnreleased = findEntry(zhEntries, 'Unreleased')
    expect(enUnreleased.body).toBe('No unreleased changes.')
    expect(zhUnreleased.body).toBe('暂无未发布变更。')
    expect(bulletCount(enUnreleased.body)).toBe(0)
    expect(bulletCount(zhUnreleased.body)).toBe(0)
    expect(subheadingCount(enUnreleased.body)).toBe(0)
    expect(subheadingCount(zhUnreleased.body)).toBe(0)

    for (const version of releaseVersions) {
      expect(findEntry(enEntries, version).version).toBe(version)
      expect(findEntry(zhEntries, version).version).toBe(version)
    }
    const enLatest = findEntry(enEntries, CURRENT_VERSION)
    const zhLatest = findEntry(zhEntries, CURRENT_VERSION)
    const enPrevious = findEntry(enEntries, PREVIOUS_VERSION)
    const zhPrevious = findEntry(zhEntries, PREVIOUS_VERSION)

    expect(enLatest.body).toContain('### Added')
    expect(zhLatest.body).toContain('### 新增')
    expect(enLatest.body).toContain('### Changed')
    expect(zhLatest.body).toContain('### 变更')
    for (const fact of [
      'publishing a release, deploying, or sending externally',
      'proceeds under the original authorization only after that content passes',
      'triggers a release must be reviewed before the push',
      "obtain the user's explicit confirmation before reworking",
      'republishing requires separate authorization',
      'the version is never bumped automatically',
      'prompt-level constraints, not tool interception',
    ]) {
      expect(enLatest.body).toContain(fact)
    }
    for (const fact of [
      '发布版本、部署上线、对外发送',
      '当前内容通过后才按原授权执行',
      '会自动触发发布的版本标签须在推送前送审',
      '须先获用户明确确认才返工',
      '再次发布须另行授权',
      '不自动递增版本号',
      '提示词约束，不会拦截工具调用',
    ]) {
      expect(zhLatest.body).toContain(fact)
    }
    for (const fact of [
      'In multi-Agent collaboration, overall verification now runs once when the root Agent ends the current user-task turn',
      'related subagents and their descendants are working',
      'makes no verifier model call, and consumes no review or feedback allowance',
      'received and processed subagent settlement results',
      'discards that stale result',
      'Idle resident subagents parked on later input do not count as working',
      'completed, failed, or canceled subagents do not block verification',
      'Each turn still allows up to 8 reviews and 7 automatic remediation messages',
      'configuration, permissions, and other policies are unchanged, as is the enabled action-review prompt',
      'adding no model call or timed polling',
      'Settlement notices only continue the existing user task and are not treated as new user requirements',
    ]) {
      expect(enLatest.body).toContain(fact)
    }
    for (const fact of [
      '多 Agent 协作时，改为在根 Agent 结束当前用户任务轮次时统一整体验收',
      '相关子 Agent 及其后代仍在工作时暂缓',
      '不调用验收模型，也不消耗验收或反馈次数',
      '收到并处理子 Agent 的结算结果、再次准备结束时才进入验收',
      '丢弃本次过期结果',
      '空闲驻留且只在等待后续输入的子 Agent 不算仍在工作',
      '已完成、失败或取消的子 Agent 不阻塞验收',
      '每轮仍最多 8 次验收、7 条自动修复反馈',
      '配置、权限与其他策略不变；启用时的操作送审提示也不变',
      '被动门控只使用宿主事件与可选的子 Agent 状态查询，不增加模型调用或定时轮询',
      '结算通知只延续原用户任务，不当作新的用户需求',
    ]) {
      expect(zhLatest.body).toContain(fact)
    }

    expect(enPrevious.body).toContain('### Fixed')
    expect(zhPrevious.body).toContain('### 修复')
    expect(enPrevious.body).toContain('Corrected the version attribution')
    expect(zhPrevious.body).toContain('修正 `0.1.0-beta.4` 发布说明的版本归因')
    expect(findEntry(enEntries, '0.1.0-beta.4').body).toContain('### Changed')
    expect(findEntry(zhEntries, '0.1.0-beta.4').body).toContain('### 变更')
    expect(findEntry(enEntries, '0.1.0-beta.4').body).not.toContain('### Fixed')
    expect(findEntry(enEntries, '0.1.0-beta.3').body).toContain('### Changed')
    expect(findEntry(zhEntries, '0.1.0-beta.3').body).toContain('### 变更')
    expect(findEntry(enEntries, '0.1.0-beta.1').body).toContain('### Added')
    expect(findEntry(zhEntries, '0.1.0-beta.1').body).toContain('### 新增')

    expect(bulletCount(enLatest.body)).toBe(2)
    expect(bulletCount(zhLatest.body)).toBe(2)
    expect(bulletCount(enPrevious.body)).toBe(1)
    expect(bulletCount(zhPrevious.body)).toBe(1)
    expect(bulletCount(findEntry(enEntries, '0.1.0-beta.4').body)).toBe(2)
    expect(bulletCount(findEntry(zhEntries, '0.1.0-beta.4').body)).toBe(2)
    expect(bulletCount(findEntry(enEntries, '0.1.0-beta.3').body)).toBe(6)
    expect(bulletCount(findEntry(zhEntries, '0.1.0-beta.3').body)).toBe(6)
    expect(bulletCount(findEntry(enEntries, '0.1.0-beta.2').body)).toBe(7)
    expect(bulletCount(findEntry(zhEntries, '0.1.0-beta.2').body)).toBe(7)
    expect(bulletCount(findEntry(enEntries, '0.1.0-beta.1').body)).toBe(13)
    expect(bulletCount(findEntry(zhEntries, '0.1.0-beta.1').body)).toBe(13)
    expect(subheadingCount(enLatest.body)).toBe(2)
    expect(subheadingCount(zhLatest.body)).toBe(2)
    expect(subheadingCount(enPrevious.body)).toBe(1)
    expect(subheadingCount(zhPrevious.body)).toBe(1)
    expect(subheadingCount(findEntry(enEntries, '0.1.0-beta.4').body)).toBe(1)
    expect(subheadingCount(findEntry(zhEntries, '0.1.0-beta.4').body)).toBe(1)
    expect(subheadingCount(findEntry(enEntries, '0.1.0-beta.3').body)).toBe(2)
    expect(subheadingCount(findEntry(zhEntries, '0.1.0-beta.3').body)).toBe(2)
    expect(subheadingCount(findEntry(enEntries, '0.1.0-beta.2').body)).toBe(3)
    expect(subheadingCount(findEntry(zhEntries, '0.1.0-beta.2').body)).toBe(3)
    expect(subheadingCount(findEntry(enEntries, '0.1.0-beta.1').body)).toBe(1)
    expect(subheadingCount(findEntry(zhEntries, '0.1.0-beta.1').body)).toBe(1)
    expect(en).not.toMatch(/[\u3400-\u9fff]/)
    expect(en).not.toContain('\r')
    expect(zh).not.toContain('\r')
  })

  it('records beta.5 attribution corrections and the earlier release facts without rewriting history', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const enEntries = parseChangelog(en, 'CHANGELOG.en.md')
    const zhEntries = parseChangelog(zh, 'CHANGELOG.md')
    const enBeta5 = findEntry(enEntries, '0.1.0-beta.5')
    const zhBeta5 = findEntry(zhEntries, '0.1.0-beta.5')
    const enBeta4 = findEntry(enEntries, '0.1.0-beta.4')
    const zhBeta4 = findEntry(zhEntries, '0.1.0-beta.4')
    const enBeta3 = findEntry(enEntries, '0.1.0-beta.3')
    const zhBeta3 = findEntry(zhEntries, '0.1.0-beta.3')
    const enBeta2 = findEntry(enEntries, '0.1.0-beta.2')
    const zhBeta2 = findEntry(zhEntries, '0.1.0-beta.2')
    const enBeta1 = findEntry(enEntries, '0.1.0-beta.1')
    const zhBeta1 = findEntry(zhEntries, '0.1.0-beta.1')
    expect(enBeta5.body).toContain('Corrected the version attribution')
    expect(enBeta5.body).toContain('`v0.1.0-beta.3` uses the same independent subagent mechanism')
    expect(enBeta5.body).toContain('belong to `v0.1.0-beta.4`')
    expect(zhBeta5.body).toContain('修正 `0.1.0-beta.4` 发布说明的版本归因')
    expect(zhBeta5.body).toContain('`v0.1.0-beta.3` 使用相同的独立子 Agent 机制')
    expect(zhBeta5.body).toContain('均属于 `v0.1.0-beta.4`')
    // Releasing beta.6 must not retroactively rewrite earlier entries with its
    // action-review prompt or passive multi-Agent gate.
    for (const entry of [enBeta5, enBeta4, enBeta3, enBeta2, enBeta1]) {
      expect(entry.body).not.toContain('action review')
      expect(entry.body).not.toContain('multi-Agent')
      expect(entry.body).not.toContain('passive')
    }
    for (const entry of [zhBeta5, zhBeta4, zhBeta3, zhBeta2, zhBeta1]) {
      expect(entry.body).not.toContain('操作送审')
      expect(entry.body).not.toContain('多 Agent')
      expect(entry.body).not.toContain('被动')
    }
    for (const fact of ['Installed but not running', 'Mermaid CLI', '197.7 MB', 'pnpm dlx']) {
      expect(enBeta4.body).toContain(fact)
    }
    for (const fact of ['显示已安装但不运行', 'Mermaid CLI', '197.7 MB', 'pnpm dlx']) {
      expect(zhBeta4.body).toContain(fact)
    }
    for (const fact of [
      'up to 8 reviews and 7 automatic remediation messages',
      '`subagents` service',
      'IconThinkOutlineRegular',
      '30-second data flow',
      'review.ts',
      'truncated-output',
      'request-failed',
    ]) {
      expect(enBeta3.body).toContain(fact)
    }
    for (const fact of [
      '每轮最多 8 次验收',
      '`subagents` 服务',
      'IconThinkOutlineRegular',
      '30 秒数据流',
      'review.ts',
      'truncated-output',
      'request-failed',
    ]) {
      expect(zhBeta3.body).toContain(fact)
    }
    expect(enBeta2.body).toContain('single tool-less direct model request')
    expect(enBeta2.body).toContain('two reviews per task')
    expect(enBeta2.body).toContain('one automatic remediation feedback')
    expect(zhBeta2.body).toContain('一次无工具的直接模型请求')
    expect(zhBeta2.body).toContain('每个任务两次验收')
    expect(zhBeta2.body).toContain('一次自动修复反馈')
    expect(enBeta1.body).toContain('Repeated remediation while the verdict is `revise`')
    expect(zhBeta1.body).toContain('第八次验收仍为 `revise`')
    expect(enBeta1.body).not.toContain('NEEDS_CLARIFICATION')
    expect(zhBeta1.body).not.toContain('NEEDS_CLARIFICATION')
    expect(enBeta1.body).not.toContain('fortisloop-verification')
    expect(zhBeta1.body).not.toContain('fortisloop-verification')
  })

  it('extracts only the target release and keeps previous and unreleased sections separate', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    const result = extractReleaseNotes({ version: CURRENT_VERSION, english: en, chinese: zh })
    expect(result.notes).not.toContain('[Unreleased]')
    expect(result.notes).not.toContain('No unreleased changes')
    expect(result.notes).not.toContain('暂无未发布变更')
    expect(result.notes).toContain('### Added')
    expect(result.notes).toContain('### Changed')
    expect(result.notes).toContain('### 新增')
    expect(result.notes).toContain('### 变更')
    expect(result.notes).toContain('action-review')
    expect(result.notes).toContain('multi-Agent')
    expect(result.notes).toContain('操作送审')
    expect(result.notes).toContain('多 Agent')
    expect(result.notes).not.toContain('Corrected the version attribution')
    expect(result.notes).not.toContain('修正 `0.1.0-beta.4` 发布说明的版本归因')
    expect(result.notes).not.toContain('### Fixed')
    expect(result.notes).not.toContain('Mermaid CLI')
    expect(result.notes).not.toContain('# Changelog')
    expect(result.notes).not.toContain('# 更新日志')
    const previous = extractReleaseNotes({ version: PREVIOUS_VERSION, english: en, chinese: zh })
    expect(previous.notes).toBe(await readFile(PREVIOUS_NOTES_SNAPSHOT, 'utf8'))
    expect(previous.notes).toContain('Corrected the version attribution')
    expect(previous.notes).toContain('修正 `0.1.0-beta.4` 发布说明的版本归因')
    expect(previous.notes).toContain('### Fixed')
    expect(previous.notes).toContain('### 修复')
    expect(previous.notes).not.toContain('action-review')
    expect(previous.notes).not.toContain('操作送审')
    expect(previous.notes).not.toContain('multi-Agent')
    const beta4 = extractReleaseNotes({ version: '0.1.0-beta.4', english: en, chinese: zh })
    expect(beta4.notes).toBe(await readFile(fixturePath('0.1.0-beta.4'), 'utf8'))
    expect(beta4.notes).toContain('Installed but not running')
    expect(beta4.notes).toContain('显示已安装但不运行')
    const older = extractReleaseNotes({ version: '0.1.0-beta.3', english: en, chinese: zh })
    expect(older.notes).toBe(await readFile(fixturePath('0.1.0-beta.3'), 'utf8'))
    expect(older.notes).toContain('Independent verification returns to a fresh')
    expect(older.notes).toContain('独立验收恢复为全新的独立进程内子 Agent')
    const earlier = extractReleaseNotes({ version: '0.1.0-beta.2', english: en, chinese: zh })
    expect(earlier.notes).toBe(await readFile(fixturePath('0.1.0-beta.2'), 'utf8'))
    expect(earlier.notes).toContain('single tool-less direct model request')
    expect(earlier.notes).toContain('一次无工具的直接模型请求')
    const oldest = extractReleaseNotes({ version: '0.1.0-beta.1', english: en, chinese: zh })
    expect(oldest.notes).toBe(await readFile(fixturePath('0.1.0-beta.1'), 'utf8'))
    expect(oldest.notes).toContain('Repeated remediation while the verdict is `revise`')
    expect(oldest.notes).toContain('第八次验收仍为 `revise`')
  })

  it('keeps every published release-notes fixture intact and matching its historical changelog section', async () => {
    const en = await readFile(CHANGELOG_EN, 'utf8')
    const zh = await readFile(CHANGELOG_ZH, 'utf8')
    for (const version of releaseVersions) {
      const fixture = await readFile(fixturePath(version), 'utf8')
      const result = extractReleaseNotes({ version, english: en, chinese: zh })
      expect(result.notes, `fixture v${version}`).toBe(fixture)
      expect(sha256(fixture), `fixture hash v${version}`).toBe(fixtureHashes[version])
      expect(fixture.startsWith('## English\n\n'), `v${version}`).toBe(true)
      expect(fixture, `v${version}`).toContain('\n\n## 简体中文\n\n')
      expect(fixture.endsWith('\n'), `v${version}`).toBe(true)
      expect(fixture.endsWith('\n\n'), `v${version}`).toBe(false)
      expect(fixture, `v${version}`).not.toContain('\r')
      expect(fixture, `v${version}`).toMatch(/[\u4e00-\u9fff]/)
    }
    for (const version of historicalVersions) {
      const fixture = await readFile(fixturePath(version), 'utf8')
      expect(fixture.includes('## English'), `historical fixture v${version}`).toBe(true)
      expect(fixture.includes('## 简体中文'), `historical fixture v${version}`).toBe(true)
    }
    const beta5 = await readFile(fixturePath('0.1.0-beta.5'), 'utf8')
    expect(beta5).toContain('Corrected the version attribution')
    expect(beta5).toContain('修正 `0.1.0-beta.4` 发布说明的版本归因')
    expect(beta5).not.toContain('action-review')
    expect(beta5).not.toContain('multi-Agent')
    const beta4 = await readFile(fixturePath('0.1.0-beta.4'), 'utf8')
    expect(beta4).toContain('Installed but not running')
    expect(beta4).toContain('显示已安装但不运行')
    expect(beta4).not.toContain('Corrected the version attribution')
    const beta3 = await readFile(fixturePath('0.1.0-beta.3'), 'utf8')
    expect(beta3).toContain('Independent verification returns to a fresh')
    expect(beta3).not.toContain('Installed but not running')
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
    expect(result.english.split('\n').filter((line) => line.startsWith('- ')).length).toBe(2)
    expect(result.chinese.split('\n').filter((line) => line.startsWith('- ')).length).toBe(2)
    expect(result.english.split('\n').filter((line) => line.startsWith('### ')).length).toBe(2)
    expect(result.chinese.split('\n').filter((line) => line.startsWith('### ')).length).toBe(2)
    expect(result.english).toContain('### Added')
    expect(result.english).toContain('### Changed')
    expect(result.chinese).toContain('### 新增')
    expect(result.chinese).toContain('### 变更')
  })
})
