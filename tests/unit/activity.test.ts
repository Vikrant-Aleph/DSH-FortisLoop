import { describe, expect, it } from 'vitest'
import { createActivityCollector, extractActivities } from '../../src/core/activity.js'

const event = (type: string, data: unknown, seq = 1): { type: string; seq: number; data: unknown } => ({
  type,
  seq,
  data,
})

const call = (name: string, args: unknown, callId?: string) =>
  event('tool/call', { ...(callId === undefined ? {} : { callId }), name, arguments: JSON.stringify(args) })

const result = (
  toolCallId: string | undefined,
  text: string | undefined,
  isError = false,
  viaSource = false,
) =>
  event('tool/result', {
    message: {
      ...(toolCallId === undefined ? {} : viaSource ? { source: { callId: toolCallId } } : { toolCallId }),
      isError,
      ...(text === undefined ? {} : { content: [{ type: 'text', text }] }),
    },
  })

describe('activity extraction and collected details', () => {
  it('keeps the first reasoning line as summary and complete redacted reasoning as detail', () => {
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
    ).toEqual([{ kind: 'thinking', text: 'Check the', detail: 'Check the\n test evidence' }])
    expect(
      extractActivities(
        event('assistant/message', {
          message: { content: [{ type: 'text', text: 'ok' }, null, { type: 'reasoning', text: 42 }] },
        }),
      ),
    ).toEqual([])
    expect(extractActivities(event('assistant/message', { message: { content: 'bad' } }))).toEqual([])
    expect(extractActivities(event('assistant/message', { message: null }))).toEqual([])
  })

  it('summarizes each tool kind with a compact summary and full expanded input', () => {
    expect(extractActivities(call('pwsh', { command: 'pnpm test --run' }))).toEqual([
      { kind: 'commands', text: 'pnpm test --run', input: 'pnpm test --run' },
    ])
    expect(extractActivities(call('read', { path: 'src/cart.ts' }, 'read-1'))).toEqual([
      {
        id: 'tool:read-1',
        kind: 'read',
        text: 'src/cart.ts',
        input: JSON.stringify({ path: 'src/cart.ts' }),
      },
    ])
    expect(extractActivities(call('search_files', { pattern: 'cart|shipping' }, 'search-1'))).toEqual([
      {
        id: 'tool:search-1',
        kind: 'search',
        text: 'cart|shipping',
        input: JSON.stringify({ pattern: 'cart|shipping' }),
      },
    ])
    expect(extractActivities(call('write', { file_path: 'tests/cart.test.ts' }, 'write-1'))).toMatchObject([
      { id: 'tool:write-1', kind: 'write', text: 'tests/cart.test.ts' },
    ])
    expect(extractActivities(call('edit', { target: 'src/cart.ts' }, 'edit-1'))).toMatchObject([
      { id: 'tool:edit-1', kind: 'edit', text: 'src/cart.ts' },
    ])
    expect(extractActivities(call('web_search', { query: 'vitest docs' }, 'web-1'))).toEqual([
      {
        id: 'tool:web-1',
        kind: 'webSearch',
        text: 'vitest docs',
        input: JSON.stringify({ query: 'vitest docs' }),
      },
    ])
    expect(extractActivities(call('web_fetch', { url: 'https://example.test' }, 'web-2'))).toMatchObject([
      { id: 'tool:web-2', kind: 'webFetch', text: 'https://example.test' },
    ])
    expect(extractActivities(call('subagent', { label: 'read-only check' }, 'agent-1'))).toMatchObject([
      { id: 'tool:agent-1', kind: 'subagents', text: 'read-only check' },
    ])
    expect(extractActivities(call('mystery_tool', { value: 'x' }, 'm-1'))).toEqual([
      {
        id: 'tool:m-1',
        kind: 'tools',
        text: 'mystery_tool · {"value":"x"}',
        input: JSON.stringify({ value: 'x' }),
      },
    ])
  })

  it('updates the same tool row with its result output and error state', () => {
    const collector = createActivityCollector()
    expect(collector.consume(call('pwsh', { command: 'pnpm test --run' }, 'c1'))).toEqual([
      { id: 'tool:c1', kind: 'commands', text: 'pnpm test --run', input: 'pnpm test --run' },
    ])
    expect(collector.consume(result('c1', 'Test Files 1 passed (1)\nTests 3 passed (3)'))).toEqual([
      {
        id: 'tool:c1',
        kind: 'commands',
        text: 'pnpm test --run',
        input: 'pnpm test --run',
        output: 'Test Files 1 passed (1)\nTests 3 passed (3)',
        state: 'ok',
      },
    ])
    expect(collector.consume(call('read', { path: 'missing.ts' }, 'c2'))[0]?.kind).toBe('read')
    expect(collector.consume(result('c2', 'ENOENT: no such file', true))).toEqual([
      {
        id: 'tool:c2',
        kind: 'read',
        text: 'missing.ts',
        input: '{"path":"missing.ts"}',
        output: 'ENOENT: no such file',
        state: 'error',
      },
    ])
    expect(collector.consume(call('write', { path: 'x.ts' }, 'c3'))[0]?.kind).toBe('write')
    expect(collector.consume(result('c3', 'ok', false, true))[0]).toMatchObject({
      id: 'tool:c3',
      output: 'ok',
      state: 'ok',
    })
  })

  it('ignores orphan, malformed, empty and unrelated events without inventing rows', () => {
    const collector = createActivityCollector()
    expect(collector.consume(result('never-seen', 'output'))).toEqual([])
    expect(collector.consume(result(undefined, 'output'))).toEqual([])
    expect(collector.consume(call('pwsh', { command: 'x' }))[0]?.id).toBeUndefined()
    expect(collector.consume(call('pwsh', { command: 'x' }, 'c4'))).toHaveLength(1)
    expect(collector.consume(result('c4', undefined, false))[0]).toEqual({
      id: 'tool:c4',
      kind: 'commands',
      text: 'x',
      input: 'x',
      state: 'ok',
    })
    expect(collector.consume(call('pwsh', { command: 'y' }, 'c5'))).toHaveLength(1)
    expect(collector.consume(result('c5', undefined, true))[0]).toEqual({
      id: 'tool:c5',
      kind: 'commands',
      text: 'y',
      input: 'y',
      state: 'error',
    })
    expect(collector.consume(event('tool/call', { name: 'pwsh', arguments: '   ' }))).toEqual([])
    expect(collector.consume(call('', { command: 'x' }))).toEqual([])
    expect(extractActivities(event('tool/call', { name: 42, arguments: '{}' }))).toEqual([])
    expect(extractActivities(event('tool/call', null))).toEqual([])
    expect(extractActivities(event('user/message', { role: 'user', content: [] }))).toEqual([])
    expect(extractActivities(event('tool/result', { message: { content: [] } }))).toEqual([])
    expect(extractActivities({ type: 'tool/call', seq: 2, data: undefined })).toEqual([])
  })

  it('handles missing or non-string fields and empty fallbacks', () => {
    const tool = (name: string, args: string) =>
      createActivityCollector().consume(event('tool/call', { name, arguments: args }))[0]
    for (const name of ['read', 'search_files', 'write', 'edit', 'pwsh', 'web_search', 'web_fetch']) {
      expect(tool(name, JSON.stringify({ other: 'x' }))).toMatchObject({
        text: '{"other":"x"}',
        input: '{"other":"x"}',
      })
    }
    expect(tool('subagent', JSON.stringify({ other: 'x' }))).toMatchObject({
      kind: 'subagents',
      text: 'subagent',
      input: '{"other":"x"}',
    })
    expect(tool('mystery_tool', '')).toEqual({
      kind: 'tools',
      text: 'mystery_tool',
    })
    expect(tool('pwsh', '{"command":')).toMatchObject({
      kind: 'commands',
      text: '{"command":',
      input: '{"command":',
    })
    expect(tool('pwsh', '{"command": 5}')).toMatchObject({
      kind: 'commands',
      text: '{"command": 5}',
      input: '{"command": 5}',
    })
    expect(tool('pwsh', '{}')).toEqual({ kind: 'commands', text: '{}', input: '{}' })
    expect(tool('read', '{}')).toEqual({ kind: 'read', text: '{}', input: '{}' })
    expect(tool('pwsh', '   ')).toBeUndefined()
    expect(tool('pwsh', JSON.stringify({ command: 'echo hi', other: 'x' }))).toMatchObject({
      kind: 'commands',
      text: 'echo hi',
      input: 'echo hi',
    })
    expect(tool('read', JSON.stringify({ path: '   ', other: 'x' }))).toMatchObject({
      kind: 'read',
      text: '{"path":" ","other":"x"}',
    })
  })

  it('bounds summaries, reasoning and tool IO while redacting secrets', () => {
    const secret = `sk-${'q'.repeat(30)}`
    const longReasoning = `word ${secret} ${'more '.repeat(80)}`
    const [thinking] = extractActivities(
      event('assistant/message', {
        message: { content: [{ type: 'reasoning', text: `First line\n\n${longReasoning}` }] },
      }),
    )
    expect(thinking?.text).toBe('First line')
    expect(thinking?.detail).not.toContain(secret)
    expect(thinking?.detail?.length).toBeLessThanOrEqual(8_000)

    const longLine = 'task '.repeat(120)
    const [longThink] = extractActivities(
      event('assistant/message', {
        message: { content: [{ type: 'reasoning', text: longLine }] },
      }),
    )
    expect(longThink?.text.endsWith('…')).toBe(true)
    expect(longThink?.text.length).toBeLessThanOrEqual(241)
    expect(longThink?.text.length).toBeGreaterThan(200)
    expect(longThink?.text).not.toMatch(/[\r\n]/)

    const collector = createActivityCollector()
    const longCommand = `pnpm test ${secret} ${'a'.repeat(5_000)}`
    const [running] = collector.consume(call('pwsh', { command: longCommand }, 'long'))
    expect(running?.text.endsWith('…')).toBe(true)
    expect(running?.text.length).toBeLessThanOrEqual(241)
    expect(running?.text.length).toBeGreaterThan(200)
    expect(running?.input).not.toContain(secret)
    expect(running?.input?.length).toBe(4_000)
    const [finished] = collector.consume(result('long', `passed\n${'o'.repeat(5_000)}`, false))
    expect(finished?.output?.length).toBeLessThanOrEqual(4_000)
    expect(finished?.output?.includes('chars omitted')).toBe(true)
  })
})
