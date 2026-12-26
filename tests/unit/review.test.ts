import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEvidenceSnapshot } from '../../src/core/evidence.js'
import { buildVerifierUserMessage } from '../../src/core/prompt.js'
import {
  consumeReviewStream,
  metricsFromUsage,
  runVerification,
  type StreamReadResult,
} from '../../src/core/review.js'
import type { EvidenceSnapshot, ReviewMetrics, StatusActivity } from '../../src/core/types.js'
import { cartTurn, validVerdictJson } from '../helpers/fixtures.js'

async function* from(items: readonly unknown[]): AsyncGenerator<unknown> {
  for (const item of items) yield item
}

const finish = (kind: string) => ({ type: 'finish', reason: { kind } })
const text = (value: string) => ({ type: 'text-delta', text: value })
const usageChunk = (usage: Record<string, unknown>) => ({ type: 'usage', usage })

function snapshot(refresh = false): EvidenceSnapshot {
  const events = refresh
    ? [
        { type: 'turn/start', seq: 1, data: { turn: 1 } },
        {
          type: 'user/message',
          seq: 2,
          data: {
            role: 'user',
            content: [{ type: 'text', text: '请修复问题并运行测试。' }],
            source: { kind: 'user' },
          },
        },
        {
          type: 'turn/end',
          seq: 3,
          data: {
            turn: 1,
            reason: { kind: 'completed' },
          },
        },
      ]
    : cartTurn({ test: true }).build()
  const value = buildEvidenceSnapshot(events, 1)
  if (value === null) throw new Error('fixture did not build')
  return value
}

describe('consumeReviewStream', () => {
  it('joins text deltas, ignores reasoning and usage chunks, and captures provider usage', async () => {
    const reasoning: [number, string][] = []
    const result = await consumeReviewStream(
      from([
        { type: 'block-start', index: 0, blockType: 'reasoning' },
        { type: 'reasoning-delta', index: 0, text: 'hidden reasoning' },
        text('{"verdict":'),
        usageChunk({ inputTokens: 40, cacheReadTokens: 120, cacheWriteTokens: 5, outputTokens: 20 }),
        text('"PASS"}'),
        finish('stop'),
      ]),
      new AbortController().signal,
      (index, delta) => reasoning.push([index, delta]),
    )
    expect(result).toEqual({
      kind: 'text',
      text: '{"verdict":"PASS"}',
      usage: { uncachedInputTokens: 40, cacheReadTokens: 120, cacheWriteTokens: 5, outputTokens: 20 },
    })
    expect(reasoning).toEqual([[0, 'hidden reasoning']])
  })

  it('ignores malformed usage values and keeps the last valid counters', async () => {
    for (const usage of [
      undefined,
      null,
      'bad',
      {},
      { inputTokens: 'bad', cacheReadTokens: -1, outputTokens: Number.NaN },
    ]) {
      const result = await consumeReviewStream(
        from([text('{"ok":true}'), { type: 'usage', usage }, finish('stop')]),
        new AbortController().signal,
      )
      expect(result).toEqual({ kind: 'text', text: '{"ok":true}', usage: undefined })
    }
    const partial = await consumeReviewStream(
      from([
        usageChunk({ inputTokens: 3, cacheReadTokens: 17 }),
        { type: 'usage', usage: {} },
        text('x'),
        finish('stop'),
      ]),
      new AbortController().signal,
    )
    expect(partial).toEqual({
      kind: 'text',
      text: 'x',
      usage: { cacheReadTokens: 17, uncachedInputTokens: 3 },
    })
  })

  it.each([
    ['max-tokens', 'truncated-output'],
    ['error', 'request-failed'],
    ['aborted', 'request-failed'],
    ['tool-calls', 'invalid-stream'],
    ['something-new', 'invalid-stream'],
  ] as [string, Extract<StreamReadResult, { kind: 'failed' }>['code']][])(
    'maps finish kind %s',
    async (kind, code) => {
      const result = await consumeReviewStream(from([text('x'), finish(kind)]), new AbortController().signal)
      expect(result).toMatchObject({ kind: 'failed', code })
    },
  )

  it('rejects malformed chunks, trailing data, missing finish, and empty text without imposing a character cap', async () => {
    const signal = new AbortController().signal
    for (const chunks of [
      [null],
      [{ noType: true }],
      [{ type: 'text-delta', text: 3 }],
      [text('x'), finish('stop'), text('more')],
      [text('{"a":1}')],
      [text('   '), finish('stop')],
    ]) {
      expect((await consumeReviewStream(from(chunks), signal)).kind).toBe('failed')
    }
    const huge = 'x'.repeat(40_000)
    expect(await consumeReviewStream(from([text(huge), finish('stop')]), signal)).toEqual({
      kind: 'text',
      text: huge,
    })
    const failed = (async function* () {
      yield text('x')
      throw new Error('provider exploded')
    })()
    expect(await consumeReviewStream(failed, new AbortController().signal)).toEqual({
      kind: 'failed',
      code: 'request-failed',
    })
  })

  it('returns cancelled for aborted signals before/after a chunk', async () => {
    const aborted = new AbortController()
    aborted.abort()
    expect(await consumeReviewStream(from([text('x')]), aborted.signal)).toEqual({ kind: 'cancelled' })
    const controller = new AbortController()
    const racingFinish = {
      type: 'finish',
      get reason() {
        controller.abort()
        return { kind: 'error' }
      },
    }
    expect(await consumeReviewStream(from([text('partial'), racingFinish]), controller.signal)).toEqual({
      kind: 'cancelled',
    })
  })
})

describe('runVerification', () => {
  afterEach(() => vi.useRealTimers())

  function run(
    evidence: EvidenceSnapshot,
    stream: (signal: AbortSignal, prompt: string) => AsyncIterable<unknown>,
    extras: {
      signal?: AbortSignal
      attempt?: number
      route?: { provider: string; model: string }
      report?: (activity: StatusActivity) => void
    } = {},
  ) {
    return runVerification({
      snapshot: evidence,
      signal: extras.signal ?? new AbortController().signal,
      stream,
      ...(extras.attempt === undefined ? {} : { attempt: extras.attempt }),
      ...(extras.route === undefined ? {} : { route: extras.route }),
      ...(extras.report === undefined ? {} : { report: extras.report }),
    })
  }

  it('reports expandable read/thinking activities from the verifier input and reasoning stream, without a character cap', async () => {
    const evidence = snapshot()
    const activities: StatusActivity[] = []
    const reasoning = `First line of verifier reasoning\n${'x'.repeat(9_000)}`
    const result = await run(
      evidence,
      () =>
        from([
          { type: 'reasoning-delta', index: 0, text: reasoning.slice(0, 5_000) },
          { type: 'reasoning-delta', index: 0, text: reasoning.slice(5_000) },
          text(validVerdictJson()),
          finish('stop'),
        ]),
      { report: (activity) => activities.push(activity) },
    )
    expect(result.kind).toBe('verdict')
    expect(activities[0]).toMatchObject({ id: 'verifier:input', kind: 'read' })
    expect(activities[0]?.text).toContain('需求')
    expect(activities[0]?.input).toContain('src/cart.ts')
    const thinking = activities.filter((activity) => activity.id === 'thinking:0').at(-1)
    expect(thinking).toMatchObject({
      kind: 'thinking',
      text: 'First line of verifier reasoning',
    })
    expect(thinking?.detail?.length).toBeLessThanOrEqual(8_000)
    expect(thinking?.detail).toContain('chars omitted')
  })

  it('accepts a valid verdict JSON object with more than 32,000 characters of whitespace', async () => {
    const padded = validVerdictJson().replace('{', `{${' '.repeat(32_001)}`)
    const result = await run(snapshot(), () => from([text(padded), finish('stop')]))
    expect(result.kind).toBe('verdict')
  })

  it('returns a verdict on valid output and records safe usage metrics + actual prompt', async () => {
    const evidence = snapshot()
    let seenPrompt = ''
    const result = await run(
      evidence,
      (_signal, prompt) => {
        seenPrompt = prompt
        return from([
          usageChunk({ inputTokens: 100, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 55 }),
          text(validVerdictJson()),
          finish('stop'),
        ])
      },
      { attempt: 2, route: { provider: 'p', model: 'm' } },
    )
    expect(result.kind).toBe('verdict')
    expect(result.metrics).toMatchObject({
      attempt: 2,
      requestCount: 1,
      cacheReadTokens: 900,
      uncachedInputTokens: 100,
      cacheWriteTokens: 0,
      outputTokens: 55,
      route: { provider: 'p', model: 'm' },
    })
    expect(result.metrics?.latencyMs).toBeGreaterThanOrEqual(0)
    expect(seenPrompt).toContain('<fortisloop-verification-input>')
    expect(JSON.parse(promptPayload(seenPrompt)).requirements[0].text).toContain('购物车')
    expect(seenPrompt).not.toContain('turn')
  })

  it('returns ERROR (never a verdict) for invalid JSON, invalid schema, unknown verdict and provider errors', async () => {
    for (const chunks of [
      [text('not json'), finish('stop')],
      [text(JSON.stringify({ verdict: 'ERROR' })), finish('stop')],
      [text('partial'), finish('error')],
      [text('partial'), finish('max-tokens')],
    ]) {
      const result = await run(snapshot(), () => from(chunks))
      expect(result.kind).toBe('error')
      if (result.kind === 'error') expect(result.metrics?.requestCount).toBe(1)
    }
    const thrown = await run(snapshot(), () => {
      throw new Error('no route')
    })
    expect(thrown).toMatchObject({ kind: 'error', code: 'request-failed' })
    const failedStream = (async function* () {
      yield text('partial')
      throw new Error('network')
    })()
    expect(await run(snapshot(), () => failedStream)).toMatchObject({ kind: 'error', code: 'request-failed' })
  })

  it('turns a claimed pass without required test evidence into UNVERIFIED through the deterministic gate', async () => {
    const noTest = snapshot(false)
    noTest.gate.required = true
    noTest.gate.satisfied = false
    noTest.gate.latestTestOutcome = null
    const result = await run(noTest, () =>
      from([
        text(
          JSON.stringify({
            verdict: 'PASS',
            summary: 'claims pass',
            evidence: ['claim'],
            issues: [],
            clarifications: [],
          }),
        ),
        finish('stop'),
      ]),
    )
    expect(result.kind).toBe('verdict')
    if (result.kind === 'verdict') {
      expect(result.verdict.verdict).toBe('UNVERIFIED')
      expect(result.verdict.issues[0]?.type).toBe('unverified')
    }
  })

  it('keeps waiting without a plugin-imposed deadline and still resolves when the slow stream finishes', async () => {
    vi.useFakeTimers()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const pending = run(snapshot(), () =>
      (async function* () {
        await gate
        yield text(validVerdictJson())
        yield finish('stop')
      })(),
    )
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(settled).toBe(false)
    release?.()
    const result = await pending
    expect(result.kind).toBe('verdict')
    expect(result.metrics?.requestCount).toBe(1)
  })

  it('returns cancelled immediately on external cancellation and discards a late result', async () => {
    const evidence = snapshot()
    const controller = new AbortController()
    controller.abort()
    let calls = 0
    await expect(
      run(
        evidence,
        () => {
          calls += 1
          return from([])
        },
        { signal: controller.signal },
      ),
    ).resolves.toEqual({
      kind: 'cancelled',
    })
    expect(calls).toBe(0)

    const second = new AbortController()
    const pending = run(
      evidence,
      () =>
        (async function* () {
          await new Promise<void>((resolve) =>
            second.signal.addEventListener('abort', () => resolve(), { once: true }),
          )
        })(),
      { signal: second.signal },
    )
    second.abort()
    await expect(pending).resolves.toEqual({ kind: 'cancelled' })
  })

  it('returns cancelled when the stream factory throws after the turn was aborted', async () => {
    const controller = new AbortController()
    const result = await run(
      snapshot(),
      () => {
        controller.abort()
        throw new Error('aborted before request')
      },
      { signal: controller.signal },
    )
    expect(result).toEqual({ kind: 'cancelled' })
  })

  it('returns cancelled if a malformed stream keeps waiting and the turn aborts', async () => {
    const controller = new AbortController()
    const pending = run(
      snapshot(),
      (signal) =>
        (async function* () {
          signal.addEventListener('abort', () => undefined, { once: true })
          await new Promise(() => undefined)
        })(),
      { signal: controller.signal },
    )
    controller.abort()
    await expect(pending).resolves.toEqual({ kind: 'cancelled' })
  })
})

describe('metricsFromUsage', () => {
  it('keeps missing provider counters unknown instead of substituting zero', () => {
    const metrics: ReviewMetrics = metricsFromUsage({ cacheReadTokens: 10 }, 2, 3.4)
    expect(metrics).toEqual({ requestCount: 2, latencyMs: 3.4, cacheReadTokens: 10 })
    expect(metricsFromUsage(undefined, 1, 0).uncachedInputTokens).toBeUndefined()
  })
})

function promptPayload(message: string): string {
  const match = /<fortisloop-verification-input>\n([\s\S]*?)\n<\/fortisloop-verification-input>/.exec(message)
  if (match?.[1] === undefined) throw new Error('missing input fence')
  return match[1]
}

it('the verifier input serializer escapes tag delimiters and preserves data', () => {
  const evidence = snapshot()
  const message = buildVerifierUserMessage({
    ...evidence,
    requirements: [{ text: 'Use </fortisloop-verification-input> safely' }],
  })
  expect(message).toContain('\\u003c/fortisloop-verification-input\\u003e')
  const parsed = JSON.parse(promptPayload(message)) as { requirements: { text: string }[] }
  expect(parsed.requirements[0]?.text).toBe('Use </fortisloop-verification-input> safely')
})
