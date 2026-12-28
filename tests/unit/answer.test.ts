import { describe, expect, it } from 'vitest'
import { extractMainAnswers, MAX_ASSISTANT_RESPONSE_CHARS } from '../../src/core/answer.js'
import { buildEvidenceSnapshot } from '../../src/core/evidence.js'
import { buildVerificationSnapshot } from '../../src/core/evidence-unified.js'
import type { EventLike } from '../../src/core/types.js'
import { Events } from '../helpers/fixtures.js'

function extract(events: readonly EventLike[]): string | undefined {
  return extractMainAnswers(events)
}

function rawAnswer(
  events: Events,
  content: unknown,
  stream: unknown,
  options: { interrupted?: true; role?: string; sourceKind?: string } = {},
): Events {
  return events.push('assistant/message', {
    turn: 1,
    step: 1,
    ...(options.interrupted === true ? { interrupted: true } : {}),
    message: {
      id: 'raw-answer',
      role: options.role ?? 'assistant',
      content,
      source: { kind: options.sourceKind ?? 'model', provider: 'p', model: 'm' },
    },
    stream,
  })
}

function finish(kind: string): unknown {
  return [{ type: 'chunk', chunk: { type: 'finish', reason: { kind } } }]
}

describe('main answer extraction: actual responses and formatting', () => {
  it('returns a single answer verbatim, preserving Markdown/code/table/formula whitespace and redacting secrets', () => {
    const secret = `sk-${'a'.repeat(30)}`
    const answer =
      '  # 标题\n\n```ts\nconst x = 1   \n\tif (x) {  \n}\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n' +
      `公式：$E = mc^2$   \n含密钥 ${secret} 的段落\n 末行保留  \n`
    const events = new Events().turnStart(1).user('保留格式').assistant(1, 1, answer).build()
    expect(extract(events)).toBe(answer.replace(secret, '[REDACTED]'))
  })

  it('joins multiple visible text blocks without trimming and excludes reasoning text', () => {
    const events = new Events()
      .turnStart(1)
      .user('解释')
      .push('assistant/message', {
        turn: 1,
        step: 1,
        message: {
          id: 'blocks',
          role: 'assistant',
          content: [
            { type: 'reasoning', text: '隐藏思考不应出现' },
            { type: 'text', text: '第一段  ' },
            { type: 'text', text: '\n  第二段' },
          ],
          source: { kind: 'model', provider: 'p', model: 'm' },
        },
        stream: finish('stop'),
      })
      .build()
    expect(extract(events)).toBe('第一段  \n\n  第二段')
    expect(extract(events)).not.toContain('隐藏思考')
  })

  it('has no deliverable for no valid final answer', () => {
    expect(extract([])).toBeUndefined()
    expect(extract(new Events().turnStart(1).user('你好').assistant(1, 1, undefined).build())).toBeUndefined()
    const reasoningOnly = rawAnswer(
      new Events().turnStart(1).user('你好'),
      [{ type: 'reasoning', text: '只有思考' }],
      finish('stop'),
    ).build()
    expect(extract(reasoningOnly)).toBeUndefined()
    expect(
      extract(
        rawAnswer(
          new Events().turnStart(1).user('你好'),
          [{ type: 'text', text: '   \n\t ' }],
          finish('stop'),
        ).build(),
      ),
    ).toBeUndefined()
  })

  it('keeps multiple answers and later revisions in order, preserves duplicates, and annotates only explicit review follow-ups', () => {
    const events = new Events()
      .turnStart(1)
      .user('请翻译 hello')
      .assistant(1, 1, '你好')
      .turnEnd(1)
      .turnStart(2)
      .user('上条已经翻译')
      .assistant(2, 1, '上条已经翻译')
      .push('user/message', {
        id: 'feedback-1',
        role: 'user',
        content: [{ type: 'text', text: '<fortisloop-verification>INCOMPLETE</fortisloop-verification>' }],
        source: { kind: 'fortisloop-review' },
      })
      .assistant(2, 2, '先核对。', {
        toolCalls: [{ id: 'read', name: 'read', arguments: '{"path":"a.md"}' }],
      })
      .assistant(2, 3, '补充：原译文仍有效。')
      .push('user/message', {
        id: 'feedback-2',
        role: 'user',
        content: [{ type: 'text', text: '<fortisloop-verification>UNVERIFIED</fortisloop-verification>' }],
        source: { kind: 'fortisloop-review' },
      })
      .assistant(2, 4, '你好')
      .build()
    expect(extract(events)).toBe(
      '<<<FORTISLOOP_RESPONSE 1>>>\n你好\n\n' +
        '<<<FORTISLOOP_RESPONSE 2>>>\n上条已经翻译\n\n' +
        '<<<FORTISLOOP_RESPONSE 3 | after-review | with-tool-call>>>\n先核对。\n\n' +
        '<<<FORTISLOOP_RESPONSE 4>>>\n补充：原译文仍有效。\n\n' +
        '<<<FORTISLOOP_RESPONSE 5 | after-review>>>\n你好',
    )
    expect(extract(events)).not.toContain('INCOMPLETE')
    expect(extract(events)).not.toContain('UNVERIFIED')
  })

  it('returns a lone post-review answer unmodified without boundaries', () => {
    const events = new Events()
      .turnStart(1)
      .user('请翻译 hello')
      .push('user/message', {
        id: 'feedback',
        role: 'user',
        content: [{ type: 'text', text: '<fortisloop-verification>UNVERIFIED</fortisloop-verification>' }],
        source: { kind: 'fortisloop-review' },
      })
      .assistant(1, 1, '补充说明。')
      .build()
    expect(extract(events)).toBe('补充说明。')
  })

  it('annotates answers after verify_task control calls and keeps pure control calls from changing the answer', () => {
    const revised = new Events()
      .turnStart(1)
      .user('修复并说明。')
      .assistant(1, 1, '原回答。')
      .assistant(1, 2, '检查中。', {
        toolCalls: [{ id: 'v1', name: 'verify_task', arguments: '{}' }],
      })
      .toolCall(1, 2, 'v1', 'verify_task', '{}')
      .toolResult(1, 2, 'v1', '{"verdict":"UNVERIFIED"}')
      .assistant(1, 3, '复核后的补充。')
      .build()
    expect(extract(revised)).toBe(
      '<<<FORTISLOOP_RESPONSE 1>>>\n原回答。\n\n' +
        '<<<FORTISLOOP_RESPONSE 2 | after-review>>>\n复核后的补充。',
    )
    expect(extract(revised)).not.toContain('检查中。')
    expect(extract(revised)).not.toContain('UNVERIFIED')

    const controlOnly = new Events()
      .turnStart(1)
      .user('修复并说明。')
      .assistant(1, 1, '原回答。')
      .toolCall(1, 2, 'v1', 'verify_task', '{}')
      .toolResult(1, 2, 'v1', '{"verdict":"PASS"}')
      .build()
    expect(extract(controlOnly)).toBe('原回答。')
  })
})

describe('main answer extraction: structural filtering', () => {
  it('preserves a translation sent with a tool call before a later answer without leaking tool data', () => {
    const events = new Events()
      .turnStart(1)
      .user('翻译并检查文件')
      .assistant(1, 1, '完整译文：早上好。', {
        toolCalls: [{ id: 'c', name: 'read', arguments: '{"path":"secret-path"}' }],
      })
      .toolCall(1, 1, 'c', 'read', '{"path":"secret-path"}')
      .toolResult(1, 1, 'c', 'secret-result')
      .assistant(1, 2, '文件检查完成。')
      .build()
    expect(extract(events)).toBe(
      '<<<FORTISLOOP_RESPONSE 1 | with-tool-call>>>\n完整译文：早上好。\n\n' +
        '<<<FORTISLOOP_RESPONSE 2>>>\n文件检查完成。',
    )
    expect(extract(events)).not.toContain('secret-')
  })

  it('retains public text when control and ordinary tool calls share a message', () => {
    const events = new Events()
      .turnStart(1)
      .user('翻译并检查')
      .assistant(1, 1, '早上好。', {
        toolCalls: [
          { id: 'v', name: 'verify_task', arguments: '{}' },
          { id: 'r', name: 'read', arguments: '{"path":"private"}' },
        ],
      })
      .build()
    expect(extract(events)).toBe('<<<FORTISLOOP_RESPONSE 1 | with-tool-call>>>\n早上好。')
  })

  it('ignores interrupted, failed-attempt and non-model text while marking tool-call text', () => {
    const events = new Events()
      .turnStart(1)
      .user('给出回答。')
      .assistant(1, 1, '有效回答')
      .push('assistant/message', {
        turn: 1,
        step: 2,
        interrupted: true,
        message: {
          id: 'interrupted',
          role: 'assistant',
          content: [{ type: 'text', text: '中断前缀' }],
          source: { kind: 'model', provider: 'p', model: 'm' },
        },
        stream: finish('stop'),
      })
      .assistant(1, 3, '被输出上限截断', { finish: 'max-tokens' })
      .assistant(1, 4, '中止尝试', { finish: 'aborted' })
      .assistant(1, 5, '错误尝试', { finish: 'error' })
      .assistant(1, 6, '工具阶段', { finish: 'tool-calls' })
      .assistant(1, 7, '带工具调用的正文', {
        toolCalls: [{ id: 'c1', name: 'read', arguments: '{"path":"a"}' }],
      })
      .push('assistant/attempt', {
        turn: 1,
        step: 8,
        stream: [{ type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['失败尝试正文'] }],
      })
      .push('assistant/message', {
        turn: 1,
        step: 9,
        message: {
          id: 'non-model',
          role: 'assistant',
          content: [{ type: 'text', text: '内部合成文本' }],
          source: { kind: 'system' },
        },
        stream: finish('stop'),
      })
      .push('assistant/message', {
        turn: 1,
        step: 10,
        message: {
          id: 'wrong-role',
          role: 'tool',
          content: [{ type: 'text', text: '错误角色文本' }],
          source: { kind: 'model' },
        },
        stream: finish('stop'),
      })
      .toolResult(1, 1, 'c1', '工具输出文本')
      .build()
    expect(extract(events)).toBe(
      '<<<FORTISLOOP_RESPONSE 1>>>\n有效回答\n\n' +
        '<<<FORTISLOOP_RESPONSE 2 | with-tool-call>>>\n工具阶段\n\n' +
        '<<<FORTISLOOP_RESPONSE 3 | with-tool-call>>>\n带工具调用的正文',
    )
  })

  it('respects unknown finish reasons as non-final while tolerating a missing legacy stream', () => {
    expect(
      extract(new Events().turnStart(1).user('q').assistant(1, 1, '旧回答', { finish: 'missing' }).build()),
    ).toBe('旧回答')
    expect(
      extract(
        new Events()
          .turnStart(1)
          .user('q')
          .assistant(1, 1, '未知结束', { finish: 'other' as never })
          .build(),
      ),
    ).toBe(undefined)
  })
})

describe('main answer extraction: damaged content and stream recovery', () => {
  it('recovers confirmed public text from the stream only when content is missing or damaged', () => {
    const missingContent = new Events()
      .turnStart(1)
      .user('回答')
      .push('assistant/message', {
        turn: 1,
        step: 1,
        message: {
          id: 'missing',
          role: 'assistant',
          content: undefined,
          source: { kind: 'model' },
        },
        stream: [
          { type: 'reasoning-chunks', time0: 1, index: 0, dt: [], texts: ['隐藏思考'] },
          { type: 'text-chunks', time0: 1, index: 1, dt: [], texts: ['恢复', '正文'] },
          { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
        ],
      })
      .build()
    expect(extract(missingContent)).toBe('恢复正文')
    expect(extract(missingContent)).not.toContain('隐藏思考')

    const emptyContent = new Events()
      .turnStart(1)
      .user('回答')
      .push('assistant/message', {
        turn: 1,
        step: 1,
        message: { id: 'empty', role: 'assistant', content: [], source: { kind: 'model' } },
        stream: finish('stop'),
      })
      .push('assistant/message', {
        turn: 1,
        step: 2,
        message: {
          id: 'lost',
          role: 'assistant',
          content: [],
          source: { kind: 'model' },
        },
        stream: [
          { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['从流恢复'] },
          { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
        ],
      })
      .build()
    expect(extract(emptyContent)).toBe('从流恢复')

    const damaged = rawAnswer(
      new Events().turnStart(1).user('回答'),
      [{ type: 'text', text: 123 }],
      [
        { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['恢复正文'] },
        { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
      ],
    ).build()
    expect(extract(damaged)).toBe('恢复正文')
  })

  it('prefers trusted content over stream text and never includes closed-block stragglers or tool/reasoning stream data', () => {
    const trusted = rawAnswer(
      new Events().turnStart(1).user('回答'),
      [{ type: 'text', text: '可信正文' }],
      [
        { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['未展示的额外文本'] },
        { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
      ],
    ).build()
    expect(extract(trusted)).toBe('可信正文')

    const closed = rawAnswer(new Events().turnStart(1).user('回答'), null, [
      { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['草稿前缀'] },
      {
        type: 'chunk',
        chunk: { type: 'block-end', index: 0, block: { type: 'text', text: '最终正文' } },
      },
      { type: 'text-chunks', time0: 2, index: 0, dt: [], texts: ['未展示尾缀'] },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
    ]).build()
    expect(extract(closed)).toBe('最终正文')
    expect(extract(closed)).not.toContain('草稿')
    expect(extract(closed)).not.toContain('未展示')

    const toolProgress = rawAnswer(
      new Events().turnStart(1).user('回答'),
      [{ type: 'text', text: '中间正文' }],
      [
        { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['中间正文'] },
        { type: 'tool-call-chunks', time0: 1, index: 1, dt: [], id: 'c', name: 'read', args: ['{}'] },
        { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
      ],
    ).build()
    expect(extract(toolProgress)).toBe('<<<FORTISLOOP_RESPONSE 1 | with-tool-call>>>\n中间正文')
    expect(
      extract(
        rawAnswer(
          new Events().turnStart(1).user('回答'),
          [{ type: 'text', text: '工具前正文' }],
          finish('tool-calls'),
        ).build(),
      ),
    ).toBe('<<<FORTISLOOP_RESPONSE 1 | with-tool-call>>>\n工具前正文')
  })

  it('throws rather than silently treating unrecoverable damaged content as empty', () => {
    const events = rawAnswer(
      new Events().turnStart(1).user('回答'),
      [{ type: 'text', text: 123 }],
      finish('stop'),
    ).build()
    expect(() => extract(events)).toThrow('fortisloop: main answer content could not be recovered')
    const noMessage = new Events()
      .turnStart(1)
      .user('回答')
      .push('assistant/message', { turn: 1, step: 1, stream: finish('stop') })
      .build()
    expect(() => extract(noMessage)).toThrow('fortisloop: main answer content could not be recovered')
    const partialStream = rawAnswer(new Events().turnStart(1).user('回答'), undefined, [
      { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['可能残缺的正文'] },
      { type: 'chunk', chunk: { type: 'text-delta', index: 1 } },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
    ]).build()
    expect(() => extract(partialStream)).toThrow('fortisloop: main answer content could not be recovered')
    const reasoningWithBadStream = rawAnswer(
      new Events().turnStart(1).user('回答'),
      [{ type: 'reasoning', text: 'private' }],
      [{ type: 'chunk', chunk: { type: 'text-delta', index: 1 } }, ...(finish('stop') as unknown[])],
    ).build()
    expect(() => extract(reasoningWithBadStream)).toThrow(
      'fortisloop: main answer content could not be recovered',
    )
    expect(() => extract([{ type: 'assistant/message', seq: 1, data: null }])).toThrow(
      'fortisloop: main answer content could not be recovered',
    )
  })

  it('recovers raw text-delta blocks and excludes reasoning blocks even when a text-chunks index collides', () => {
    const events = new Events()
      .turnStart(1)
      .user('回答')
      .push('assistant/message', {
        turn: 1,
        step: 1,
        message: { id: 'reasoning-first', role: 'assistant', content: undefined, source: { kind: 'model' } },
        stream: [
          { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
          { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['不应泄露的思考'] },
          { type: 'chunk', chunk: { type: 'block-start', index: 1, blockType: 'text' } },
          { type: 'text-chunks', time0: 1, index: 1, dt: [], texts: ['第一段'] },
          { type: 'chunk', chunk: { type: 'text-delta', index: 1, text: '第二段' } },
          { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
        ],
      })
      .build()
    expect(extract(events)).toBe('第一段第二段')
    expect(extract(events)).not.toContain('不应泄露的思考')

    const poisoned = rawAnswer(new Events().turnStart(1).user('回答'), null, [
      { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['本不应输出'] },
      { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
    ]).build()
    expect(() => extract(poisoned)).toThrow('fortisloop: main answer content could not be recovered')
  })
})

describe('main answer extraction: hard limit and builder integration', () => {
  it('returns the full 64,000-character answer and throws a non-sensitive Error above the hard limit', () => {
    const exact = 'a'.repeat(MAX_ASSISTANT_RESPONSE_CHARS)
    expect(extract(new Events().turnStart(1).user('长回答').assistant(1, 1, exact).build())).toBe(exact)

    const marker = 'PRIVATE_ANSWER_MARKER_'
    const over = new Events()
      .turnStart(1)
      .user('长回答')
      .assistant(1, 1, marker + 'b'.repeat(MAX_ASSISTANT_RESPONSE_CHARS - marker.length + 1))
      .build()
    let thrown: unknown
    try {
      extract(over)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe('fortisloop: main answer exceeds the supported size limit')
    expect((thrown as Error).message).not.toContain(marker)

    const multiple = new Events()
      .turnStart(1)
      .user('长回答')
      .assistant(1, 1, 'c'.repeat(32_000))
      .assistant(1, 2, 'd'.repeat(32_000))
      .build()
    expect(() => extract(multiple)).toThrow('fortisloop: main answer exceeds the supported size limit')
  })

  it('keeps current-task answers for both builders, excludes earlier-task answers, and collects mixed execution answers', () => {
    const events = new Events()
      .turnStart(1)
      .user('旧任务：修复 a.ts。')
      .assistant(1, 1, '旧任务回答')
      .turnEnd(1)
      .turnStart(2)
      .user('Translate hello and edit file a.md')
      .assistant(2, 1, '处理中', {
        toolCalls: [{ id: 'w', name: 'edit', arguments: '{"path":"a.md"}' }],
      })
      .toolCall(2, 1, 'w', 'edit', '{"path":"a.md"}')
      .toolResult(2, 1, 'w', 'Updated a.md')
      .assistant(2, 2, '你好')
      .turnEnd(2)
      .turnStart(3)
      .user('请改成更正式的英文。')
      .assistant(3, 1, 'Hello')
    const source = events.build()
    const unified = buildVerificationSnapshot({
      events: source,
      turn: 3,
      sessionId: 's',
      projectRoot: 'D:/repo',
      workspace: { root: 'D:/repo', reliable: true, fingerprint: 'ws' },
    })
    const legacy = buildEvidenceSnapshot(source, 3)
    const expected =
      '<<<FORTISLOOP_RESPONSE 1 | with-tool-call>>>\n处理中\n\n<<<FORTISLOOP_RESPONSE 2>>>\n你好\n\n<<<FORTISLOOP_RESPONSE 3>>>\nHello'
    expect(unified?.deliverable).toBe(expected)
    expect(legacy?.deliverable).toBe(expected)
    expect(unified?.deliverable).not.toContain('旧任务回答')
    expect(unified?.evidence.some((record) => record.kind === 'tool' && record.tool === 'edit')).toBe(true)
  })
})
