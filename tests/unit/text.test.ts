import { describe, expect, it } from 'vitest'
import { cleanText, oneLine, safeExcerpt, safeOneLine, truncateMiddle } from '../../src/core/text.js'
import { redactSecrets } from '../../src/core/redact.js'

describe('text helpers', () => {
  it('normalises line endings, strips ANSI/NUL and trims trailing spaces', () => {
    const input = '\u001b[31mred\u001b[0m\r\nline  \rnext\u0000  \n'
    expect(cleanText(input)).toBe('red\nline\nnext')
  })

  it('collapses whitespace to a single line', () => {
    expect(oneLine(' a\n\t b  c ')).toBe('a b c')
  })

  it('keeps short strings untouched and respects the exact max for long strings', () => {
    expect(truncateMiddle('short', 10)).toBe('short')
    const text = `${'HEAD'.repeat(100)}${'TAIL'.repeat(100)}`
    for (const max of [32, 64, 100, 400]) {
      const result = truncateMiddle(text, max)
      expect(result.length).toBeLessThanOrEqual(max)
      expect(result).toContain('chars omitted')
      expect(result.startsWith('HEAD')).toBe(true)
      expect(result.endsWith('TAIL')).toBe(true)
    }
  })

  it('keeps both ends of a long output and reports the omitted count', () => {
    const result = truncateMiddle(`start-${'x'.repeat(500)}-end`, 120)
    expect(result.length).toBeLessThanOrEqual(120)
    expect(result.startsWith('start-')).toBe(true)
    expect(result.endsWith('-end')).toBe(true)
    expect(result).toMatch(/\d+ chars omitted/)
  })

  it('falls back to a prefix for tiny bounds and empty input', () => {
    expect(truncateMiddle('abcdef', 4)).toBe('abcd')
    expect(truncateMiddle('abc', 0)).toBe('')
    expect(truncateMiddle('abc', -3)).toBe('')
  })

  it('redacts before truncating and one-lining', () => {
    const secret = `sk-${'a'.repeat(30)}`
    const result = safeExcerpt(`token=${secret}\nmore`, 200)
    expect(result).not.toContain(secret)
    expect(result).toContain('[REDACTED]')
    expect(safeOneLine('a\tb')).toBe('a b')
  })

  it('scrubs common credential shapes without touching normal test text', () => {
    const sample = [
      `sk-${'a1'.repeat(12)}`,
      `ghp_${'A1b2'.repeat(8)}`,
      `github_pat_${'Ab_1'.repeat(8)}`,
      `xoxb-${'1234567890-abcd'}`,
      'AKIAIOSFODNN7EXAMPLE',
      `npm_${'a1'.repeat(15)}`,
      `AIza${'a'.repeat(35)}`,
      'Authorization: Bearer abcdefghijklmnop',
      'https://user:super-secret@example.com/x',
      'api_key = "top-secret-value"',
      '{"password":"hunter2"}',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\n-----END RSA PRIVATE KEY-----',
    ].join('\n')
    const redacted = redactSecrets(sample)
    expect(redacted).not.toContain('sk-a1')
    expect(redacted).not.toContain('ghp_A1')
    expect(redacted).not.toContain('github_pat_')
    expect(redacted).not.toContain('xoxb-')
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(redacted).not.toContain('npm_a1')
    expect(redacted).not.toContain('AIzaaaaa')
    expect(redacted).not.toContain('abcdefghijklmnop')
    expect(redacted).not.toContain('super-secret')
    expect(redacted).not.toContain('top-secret-value')
    expect(redacted).not.toContain('hunter2')
    expect(redacted).not.toContain('MIIEabc')
    expect(redacted).toContain('[REDACTED PRIVATE KEY]')
    expect(redacted).toContain('Authorization:')
    expect(redacted).toContain('https://[REDACTED]@example.com/x')

    const clean = 'Tests  5 passed (5)\nThe token budget is documented.\nNo failed cases.'
    expect(redactSecrets(clean)).toBe(clean)
  })
})
