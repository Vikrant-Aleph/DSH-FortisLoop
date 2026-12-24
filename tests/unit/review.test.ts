import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEvidenceSnapshot } from '../../src/core/evidence.js'
import { consumeReviewStream, runVerification, type StreamReadResult } from '../../src/core/review.js'
import type { EvidenceSnapshot, VerifyResult } from '../../src/core/types.js'
import { MAX_REVIEW_OUTPUT_CHARS } from '../../src/core/verdict.js'
import { cartTurn, validVerdictJson } from '../helpers/fixtures.js'

async function* from(items: readonly unknown[]): AsyncGenerator<unknown> {
  for (const item of items) yield item
}

const finish = (kind: string) => ({ type: 'finish', reason: { kind } })
const text = (value: string) => ({ type: 'text-delta', text: value })

describe('consumeReviewStream', () => {
  it('joins text deltas, ignores reasoning, and accepts only a terminal stop', async () => {
    const signal = new AbortController().signal
    const result = await consumeReviewStream(
      from([
        { type: 'block-start', index: 0, blockType: 'reasoning' },
        { type: 'reasoning-delta', index: 0, text: 'secret reasoning' },
        { type: 'block-start', index: 1, blockType: 'text' },
        text('{"verdict":'),
        text('"pass"}'),
        { type: 'block-end', index: 1, block: { type: 'text', text: 'ignored' } },
        { type: 'usage', usage: {} },
        finish('stop'),
      ]),
      signal,
    )
    expect(result).toEqual({ kind: 'text', text: '{"verdict":"pass"}' })
  })

  it.each([
    ['max-tokens', { kind: 'failed', code: 'truncated-output' }],
    ['error', { kind: 'failed', code: 'request-failed' }],
    ['aborted', { kind: 'failed', code: 'request-failed' }],
    ['tool-calls', { kind: 'failed', code: 'invalid-stream' }],
    ['something-new', { kind: 'failed', code: 'invalid-stream' }],
  ] as [string, StreamReadResult][])('maps finish kind %s to %o', async (kind, expected) => {
    const result = await consumeReviewStream(from([text('x'), finish(kind)]), new AbortController().signal)
    expect(result).toEqual(expected)
  })

  it('rejects missing finishes, trailing data, malformed chunks, and empty text', async () => {
    const signal = new AbortController().signal
    expect(await consumeReviewStream(from([text('{"a":1}')]), signal)).toEqual({
      kind: 'failed',
      code: 'invalid-stream',
    })
    expect(await consumeReviewStream(from([text('x'), finish('stop'), text('more')]), signal)).toEqual({
      kind: 'failed',
      code: 'invalid-stream',
    })
    expect(await consumeReviewStream(from([null]), signal)).toEqual({
      kind: 'failed',
      code: 'invalid-stream',
    })
    expect(await consumeReviewStream(from([{ noType: true }]), signal)).toEqual({
      kind: 'failed',
      code: 'invalid-stream',
    })
    expect(await consumeReviewStream(from([{ type: 'text-delta', text: 3 }]), signal)).toEqual({
      kind: 'failed',
      code: 'invalid-stream',
    })
    expect(await consumeReviewStream(from([text('   '), finish('stop')]), signal)).toEqual({
      kind: 'failed',
      code: 'invalid-json',
    })
  })

  it('bounds raw text output with a truncation failure', async () => {
    const chunks = [text('a'.repeat(MAX_REVIEW_OUTPUT_CHARS + 1))]
    expect(await consumeReviewStream(from(chunks), new AbortController().signal)).toEqual({
      kind: 'failed',
      code: 'truncated-output',
    })
  })

  it('returns cancelled for aborted signals before the next chunk and maps stream errors', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await consumeReviewStream(from([text('x')]), controller.signal)).toEqual({ kind: 'cancelled' })

    const failed = (async function* () {
      yield text('x')
      throw new Error('provider exploded')
    })()
    expect(await consumeReviewStream(failed, new AbortController().signal)).toEqual({
      kind: 'failed',
      code: 'request-failed',
    })
    const abortedController = new AbortController()
    const aborted = (async function* () {
      yield text('before abort')
      abortedController.abort()
      throw new Error('aborted')
    })()
    expect(await consumeReviewStream(aborted, abortedController.signal)).toEqual({ kind: 'cancelled' })
  })

  it('returns cancelled when cancellation occurs while a finish chunk is being read', async () => {
    const controller = new AbortController()
    const racingFinish = {
      type: 'finish',
      get reason() {
        controller.abort()
        return { kind: 'error' }
      },
    }
    const result = await consumeReviewStream(from([text('partial'), racingFinish]), controller.signal)
    expect(result).toEqual({ kind: 'cancelled' })
  })
})

describe('runVerification', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const snapshotWithPassTest = (): EvidenceSnapshot =>
    buildEvidenceSnapshot(cartTurn({ test: true }).build(), 1) as EvidenceSnapshot
  const snapshotWithoutTest = (): EvidenceSnapshot =>
    buildEvidenceSnapshot(cartTurn({ test: false }).build(), 1) as EvidenceSnapshot

  function run(
    snapshot: EvidenceSnapshot,
    items: readonly unknown[],
    options: { timeoutMs?: number; signal?: AbortSignal; calls?: { count: number } } = {},
  ): Promise<VerifyResult> {
    return runVerification({
      snapshot,
      timeoutMs: options.timeoutMs ?? 1000,
      signal: options.signal ?? new AbortController().signal,
      stream: () => {
        if (options.calls !== undefined) options.calls.count += 1
        return from(items)
      },
    })
  }

  it('parses a valid pass and cites existing evidence', async () => {
    const snapshot = snapshotWithPassTest()
    const body = JSON.stringify({
      verdict: 'pass',
      reason: 'The fix and the later passing test support the request.',
      evidenceIds: ['E3', 'E4'],
      missing: [],
    })
    const result = await run(snapshot, [text(body), finish('stop')], { calls: { count: 0 } })
    expect(result.kind).toBe('verdict')
    if (result.kind !== 'verdict') return
    expect(result.verdict.verdict).toBe('pass')
    expect(result.verdict.evidenceIds).toEqual(['E3', 'E4'])
  })

  it('accepts revise and blocked verdicts unchanged', async () => {
    const snapshot = snapshotWithoutTest()
    const revise = await run(snapshot, [
      text(
        JSON.stringify({
          verdict: 'revise',
          reason: 'Tests were requested but not run.',
          evidenceIds: ['E1', 'E3'],
          missing: ['Run the relevant tests after the latest change.'],
        }),
      ),
      finish('stop'),
    ])
    expect(revise.kind === 'verdict' && revise.verdict.verdict === 'revise').toBe(true)
    const blocked = await run(snapshot, [
      text(
        JSON.stringify({
          verdict: 'blocked',
          reason: 'The user needs to provide test credentials.',
          evidenceIds: ['E1'],
          missing: [],
        }),
      ),
      finish('stop'),
    ])
    expect(blocked.kind === 'verdict' && blocked.verdict.verdict === 'blocked').toBe(true)
  })

  it('reports invalid JSON, invalid shape, forged citations, and stream failures as unverified', async () => {
    const snapshot = snapshotWithoutTest()
    expect(await run(snapshot, [text('not json'), finish('stop')])).toEqual({
      kind: 'unverified',
      code: 'invalid-json',
    })
    expect(await run(snapshot, [text(JSON.stringify({ verdict: 'pass' })), finish('stop')])).toEqual({
      kind: 'unverified',
      code: 'invalid-verdict',
    })
    expect(
      await run(snapshot, [text(validVerdictJson({ evidenceIds: ['E1', 'E999'] })), finish('stop')]),
    ).toEqual({ kind: 'unverified', code: 'invalid-references' })
    expect(await run(snapshot, [text('partial')])).toEqual({ kind: 'unverified', code: 'invalid-stream' })
    expect(await run(snapshot, [text('partial'), finish('error')])).toEqual({
      kind: 'unverified',
      code: 'request-failed',
    })
    expect(await run(snapshot, [text('partial'), finish('max-tokens')])).toEqual({
      kind: 'unverified',
      code: 'truncated-output',
    })
  })

  it('downgrades a model pass when the deterministic test gate is not satisfied', async () => {
    const snapshot = snapshotWithoutTest()
    const body = validVerdictJson({
      evidenceIds: ['E1', 'E3'],
      reason: 'The agent says it fixed the bug and tested it.',
    })
    const result = await run(snapshot, [text(body), finish('stop')])
    expect(result.kind).toBe('verdict')
    if (result.kind !== 'verdict') return
    expect(result.verdict.verdict).toBe('revise')
    expect(result.verdict.missing.length).toBe(1)
    expect(result.verdict.evidenceIds).toEqual(['E1', 'E3'])
  })

  it('returns request-failed when the stream factory throws or an object is not iterable', async () => {
    const snapshot = snapshotWithoutTest()
    const base = { snapshot, timeoutMs: 1000, signal: new AbortController().signal }
    expect(
      await runVerification({
        ...base,
        stream: () => {
          throw new Error('no adapter')
        },
      }),
    ).toEqual({ kind: 'unverified', code: 'request-failed' })
    expect(
      await runVerification({ ...base, stream: () => ({}) as unknown as AsyncIterable<unknown> }),
    ).toEqual({ kind: 'unverified', code: 'request-failed' })
  })

  it('enforces one total deadline without retrying and returns timeout unverified', async () => {
    vi.useFakeTimers()
    const snapshot = snapshotWithoutTest()
    const calls = { count: 0 }
    const pending = runVerification({
      snapshot,
      timeoutMs: 15_000,
      signal: new AbortController().signal,
      stream: (signal) => {
        calls.count += 1
        return (async function* () {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve()
            else signal.addEventListener('abort', () => resolve(), { once: true })
          })
        })()
      },
    })
    await vi.advanceTimersByTimeAsync(14_999)
    expect(calls.count).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toEqual({ kind: 'unverified', code: 'timeout' })
    expect(calls.count).toBe(1)
  })

  it('returns cancelled immediately on external cancellation and never calls the stream', async () => {
    vi.useFakeTimers()
    const snapshot = snapshotWithoutTest()
    const controller = new AbortController()
    controller.abort()
    const calls = { count: 0 }
    await expect(
      runVerification({
        snapshot,
        timeoutMs: 15_000,
        signal: controller.signal,
        stream: () => {
          calls.count += 1
          return from([])
        },
      }),
    ).resolves.toEqual({ kind: 'cancelled' })
    expect(calls.count).toBe(0)

    const second = new AbortController()
    const pending = runVerification({
      snapshot,
      timeoutMs: 15_000,
      signal: second.signal,
      stream: (signal) =>
        (async function* () {
          await new Promise<void>((resolve) => {
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
        })(),
    })
    second.abort()
    await expect(pending).resolves.toEqual({ kind: 'cancelled' })
  })

  it('returns cancelled when the signal aborts after an otherwise valid answer is produced', async () => {
    const snapshot = snapshotWithPassTest()
    const controller = new AbortController()
    const result = await runVerification({
      snapshot,
      timeoutMs: 15_000,
      signal: controller.signal,
      stream: (signal) =>
        (async function* () {
          yield text(
            JSON.stringify({
              verdict: 'pass',
              reason: 'ok',
              evidenceIds: ['E1'],
              missing: [],
            }),
          )
          yield finish('stop')
          controller.abort()
          void signal
        })(),
    })
    expect(result).toEqual({ kind: 'cancelled' })
  })

  it('returns cancelled when the stream factory throws after the external signal aborts', async () => {
    const snapshot = snapshotWithoutTest()
    const controller = new AbortController()
    const result = await runVerification({
      snapshot,
      timeoutMs: 15_000,
      signal: controller.signal,
      stream: () => {
        controller.abort()
        throw new Error('adapter refused after abort')
      },
    })
    expect(result).toEqual({ kind: 'cancelled' })
  })
})
