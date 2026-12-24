import { describe, expect, it } from 'vitest'
import { extractActivities } from '../../src/core/activity.js'

const event = (type: string, data: unknown): { type: string; seq: number; data: unknown } => ({
  type,
  seq: 1,
  data,
})

describe('in-reply activity extraction', () => {
  it('turns reasoning blocks into one bounded thinking row, but not the final prose', () => {
    expect(
      extractActivities(
        event('assistant/message', {
          message: {
            content: [
              { type: 'reasoning', text: '  Check the\n test evidence  ' },
              { type: 'text', text: 'All done.' },
            ],
          },
        }),
      ),
    ).toEqual([{ kind: 'thinking', text: 'Check the test evidence' }])
    expect(
      extractActivities(event('assistant/message', { message: { content: [{ type: 'text', text: 'ok' }] } })),
    ).toEqual([])
  })

  it('uses compact argument summaries for command, read, search, write, edit, web and subagent tools', () => {
    const tool = (name: string, args: string) =>
      extractActivities(event('tool/call', { name, arguments: args }))
    expect(tool('pwsh', JSON.stringify({ command: 'pnpm test --run' }))).toEqual([
      { kind: 'commands', text: 'pnpm test --run' },
    ])
    expect(tool('read', JSON.stringify({ path: 'src/cart.ts' }))).toEqual([
      { kind: 'read', text: 'src/cart.ts' },
    ])
    expect(tool('search_files', JSON.stringify({ pattern: 'cart|shipping' }))).toEqual([
      { kind: 'search', text: 'cart|shipping' },
    ])
    expect(tool('write', JSON.stringify({ file_path: 'tests/cart.test.ts' }))).toEqual([
      { kind: 'write', text: 'tests/cart.test.ts' },
    ])
    expect(tool('edit', JSON.stringify({ target: 'src/cart.ts' }))).toEqual([
      { kind: 'edit', text: 'src/cart.ts' },
    ])
    expect(tool('web_search', JSON.stringify({ query: 'vitest docs' }))).toEqual([
      { kind: 'webSearch', text: 'vitest docs' },
    ])
    expect(tool('web_fetch', JSON.stringify({ url: 'https://example.test' }))).toEqual([
      { kind: 'webFetch', text: 'https://example.test' },
    ])
    expect(tool('subagent', JSON.stringify({ label: 'read-only check' }))).toEqual([
      { kind: 'subagents', text: 'read-only check' },
    ])
    expect(tool('mystery_tool', JSON.stringify({ value: 'x' }))).toEqual([
      { kind: 'tools', text: 'mystery_tool · {"value":"x"}' },
    ])
  })

  it('handles malformed or empty arguments without throwing', () => {
    expect(extractActivities(event('tool/call', { name: 'pwsh', arguments: '{"command":' }))).toEqual([
      { kind: 'commands', text: '{"command":' },
    ])
    expect(extractActivities(event('tool/call', { name: 'pwsh', arguments: '   ' }))).toEqual([])
    expect(extractActivities(event('tool/call', { name: '', arguments: '{}' }))).toEqual([])
    expect(extractActivities(event('tool/call', { name: 'pwsh' }))).toEqual([])
    expect(extractActivities(event('tool/call', null))).toEqual([])
    expect(extractActivities(event('user/message', { role: 'user', content: [] }))).toEqual([])
    expect(extractActivities(event('tool/result', { message: { content: [] } }))).toEqual([])
    expect(extractActivities({ type: 'tool/call', seq: 2, data: undefined })).toEqual([])
  })

  it('clips long reasoning and normalizes whitespace to a single row', () => {
    const [row] = extractActivities(
      event('assistant/message', {
        message: { content: [{ type: 'reasoning', text: `  ${'word '.repeat(80)}  ` }] },
      }),
    )
    expect(row?.kind).toBe('thinking')
    expect(row?.text.startsWith('word word')).toBe(true)
    expect(row?.text).not.toMatch(/[\r\n]/)
    expect(row?.text.length).toBeLessThanOrEqual(180)
  })

  it('covers missing or non-string fields and empty fallbacks without inventing rows', () => {
    expect(
      extractActivities(
        event('assistant/message', {
          message: {
            content: [null, { type: 'reasoning', text: 42 }, { type: 'reasoning', text: '   ' }],
          },
        }),
      ),
    ).toEqual([])
    expect(extractActivities(event('assistant/message', { message: { content: 'not-an-array' } }))).toEqual(
      [],
    )
    expect(extractActivities(event('assistant/message', { message: null }))).toEqual([])
    expect(extractActivities(event('tool/call', { name: 42, arguments: '{}' }))).toEqual([])

    const tool = (name: string, args: string) =>
      extractActivities(event('tool/call', { name, arguments: args }))[0]
    for (const name of ['read', 'search_files', 'write', 'edit', 'pwsh', 'web_search', 'web_fetch']) {
      expect(tool(name, JSON.stringify({ other: 'x' }))?.text).toBe('{"other":"x"}')
    }
    expect(tool('subagent', JSON.stringify({ other: 'x' }))).toEqual({
      kind: 'subagents',
      text: 'subagent',
    })
    expect(tool('read', JSON.stringify({ path: '   ', other: 'x' }))?.text).toBe('{"path":" ","other":"x"}')
    expect(tool('mystery_tool', '')).toEqual({ kind: 'tools', text: 'mystery_tool' })
    expect(tool('pwsh', '{}')).toEqual({ kind: 'commands', text: '{}' })
    expect(tool('read', '{}')).toEqual({ kind: 'read', text: '{}' })
    expect(extractActivities(event('tool/call', { name: 'pwsh', arguments: 5 }))).toEqual([])
  })
})
