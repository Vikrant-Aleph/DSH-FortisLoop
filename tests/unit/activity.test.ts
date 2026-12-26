import { describe, expect, it } from 'vitest'
import {
  createActivityCollector,
  extractActivities,
  reasoningActivity,
  verifierInputActivity,
} from '../../src/core/activity.js'
import { buildEvidenceSnapshot } from '../../src/core/evidence.js'
import { cartTurn } from '../helpers/fixtures.js'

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

describe('direct verifier stream activities', () => {
  it('reports the bounded read activity describing the verifier input, including tool evidence and artifact paths', () => {
    const snapshot = buildEvidenceSnapshot(cartTurn({ test: true }).build(), 1, undefined, {
      readArtifact: () => ({ content: 'secret file body', truncated: true }),
    })
    expect(snapshot).not.toBeNull()
    const activity = verifierInputActivity(snapshot!)
    expect(activity).toMatchObject({ id: 'verifier:input', kind: 'read' })
    expect(activity.text).toContain('需求')
    expect(activity.text).toContain('文件')
    expect(activity.input).toContain('需求：')
    expect(activity.input).toContain('src/cart.ts')
    expect(activity.input).toContain('(truncated)')
    expect(activity.input).not.toContain('secret file body')
    expect(activity.input?.length ?? 0).toBeLessThanOrEqual(4_000)
  })

  it('builds expandable thinking rows with a first-line preview and bounded redacted detail', () => {
    const value = `First reasoning line\n${'x'.repeat(9_000)}`
    const activity = reasoningActivity(value, 'thinking:0')
    expect(activity).toMatchObject({
      id: 'thinking:0',
      kind: 'thinking',
      text: 'First reasoning line',
    })
    expect(activity?.detail?.length ?? 0).toBeLessThanOrEqual(8_000)
    expect(activity?.detail).toContain('chars omitted')
    expect(reasoningActivity('   \n\t')).toBeUndefined()
    expect(reasoningActivity('Single reasoning line')?.id).toBeUndefined()
  })

  it('localizes the verifier input row, includes clarifications and deliverable summary, and falls back when input is empty', () => {
    const base = buildEvidenceSnapshot(cartTurn({ test: true }).build(), 1, undefined, {
      readArtifact: () => ({ content: 'file text' }),
    })
    expect(base).not.toBeNull()
    const clarification = { question: 'Which format?', reason: 'Changes output.', options: ['CSV', 'JSON'] }
    const zh = verifierInputActivity({
      ...base!,
      priorClarifications: [clarification],
      deliverable: '最终回答',
      artifacts: [{ path: 'src/a.ts', content: 'file text' }],
    })
    expect(zh.text).toContain('条澄清')
    expect(zh.text).toContain('交付文本')
    expect(zh.input).toContain('先前澄清：')
    expect(zh.input).toContain('Which format?')
    expect(zh.input).toContain('交付文本：4 字符')
    expect(zh.input).toContain('src/a.ts')
    const en = verifierInputActivity({
      ...base!,
      language: 'en',
      priorClarifications: [clarification],
      deliverable: 'Final answer',
      artifacts: [{ path: 'src/a.ts', content: 'file text', truncated: true }],
    })
    expect(en.text).toContain('clarification(s)')
    expect(en.text).toContain('deliverable text')
    expect(en.input).toContain('Prior clarifications:')
    expect(en.input).toContain('Deliverable: 12 characters')
    expect(en.input).toContain('(truncated)')
    const { artifacts: _artifacts, deliverable: _deliverable, ...withoutOptional } = base!
    for (const language of ['zh', 'en'] as const) {
      const empty = verifierInputActivity({
        ...withoutOptional,
        language,
        requirements: [],
        evidence: [],
        priorClarifications: [],
      })
      expect(empty.text).toBe(language === 'zh' ? '验收输入' : 'verification input')
      expect(empty.input).toBeUndefined()
    }
  })
})
