/**
 * One verification request: consume the provider stream, handle cancellation,
 * parse the strict protocol, and apply the
 * deterministic test gate. No Host object is touched in this module.
 */

import { buildEvidenceMessage, REVIEW_SYSTEM_PROMPT } from './prompt.js'
import type { EvidenceSnapshot, UnverifiedCode, VerifyResult } from './types.js'
import { enforceTestGate, MAX_REVIEW_OUTPUT_CHARS, parseVerdict } from './verdict.js'

export { buildEvidenceMessage, REVIEW_SYSTEM_PROMPT }

export type StreamReadResult =
  { kind: 'text'; text: string } | { kind: 'failed'; code: UnverifiedCode } | { kind: 'cancelled' }

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/**
 * Read text deltas only. Reasoning is ignored, a terminal `stop` finish is the
 * only successful end, and anything after the terminal finish is malformed.
 */
export async function consumeReviewStream(
  stream: AsyncIterable<unknown>,
  signal: AbortSignal,
): Promise<StreamReadResult> {
  let text = ''
  let finished = false
  try {
    for await (const item of stream) {
      if (signal.aborted) return { kind: 'cancelled' }
      if (finished) return { kind: 'failed', code: 'invalid-stream' }
      const chunk = asRecord(item)
      if (chunk === undefined || typeof chunk['type'] !== 'string') {
        return { kind: 'failed', code: 'invalid-stream' }
      }
      if (chunk['type'] === 'text-delta') {
        if (typeof chunk['text'] !== 'string') return { kind: 'failed', code: 'invalid-stream' }
        text += chunk['text']
        if (text.length > MAX_REVIEW_OUTPUT_CHARS) {
          return { kind: 'failed', code: 'truncated-output' }
        }
        continue
      }
      if (chunk['type'] !== 'finish') continue
      finished = true
      const reason = asRecord(chunk['reason'])
      const kind = reason?.['kind']
      if (kind === 'stop') continue
      if (signal.aborted) return { kind: 'cancelled' }
      if (kind === 'max-tokens') return { kind: 'failed', code: 'truncated-output' }
      if (kind === 'aborted' || kind === 'error') return { kind: 'failed', code: 'request-failed' }
      return { kind: 'failed', code: 'invalid-stream' }
    }
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : { kind: 'failed', code: 'request-failed' }
  }
  if (signal.aborted) return { kind: 'cancelled' }
  if (!finished) return { kind: 'failed', code: 'invalid-stream' }
  if (text.trim().length === 0) return { kind: 'failed', code: 'invalid-json' }
  return { kind: 'text', text }
}

export interface VerificationInput {
  snapshot: EvidenceSnapshot
  signal: AbortSignal
  /** Create the raw provider stream for one request attempt. */
  stream: (signal: AbortSignal) => AsyncIterable<unknown>
}

/**
 * Run one verification request without a plugin-imposed deadline. A provider
 * failure, malformed stream, invalid JSON, or bad citation yields `unverified`;
 * only explicit cancellation yields `cancelled`.
 */
export async function runVerification(input: VerificationInput): Promise<VerifyResult> {
  const { snapshot, signal, stream } = input
  if (signal.aborted) return { kind: 'cancelled' }

  let internal: AbortController
  try {
    internal = new AbortController()
  } catch {
    return { kind: 'unverified', code: 'request-failed' }
  }
  let resolveExternal: ((value: 'external') => void) | undefined
  const externalPromise = new Promise<'external'>((resolve) => {
    resolveExternal = resolve
  })
  const onAbort = (): void => {
    internal.abort(signal.reason)
    resolveExternal?.('external')
  }
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()

  let iterable: AsyncIterable<unknown>
  try {
    iterable = stream(internal.signal)
  } catch {
    signal.removeEventListener('abort', onAbort)
    return signal.aborted ? { kind: 'cancelled' } : { kind: 'unverified', code: 'request-failed' }
  }

  const work = consumeReviewStream(iterable, internal.signal)
  const safeWork = work.then(
    (result) => ({ kind: 'work' as const, result }),
    (): { kind: 'work'; result: StreamReadResult } => ({
      kind: 'work',
      result: signal.aborted ? { kind: 'cancelled' } : { kind: 'failed', code: 'request-failed' },
    }),
  )
  let winner: { kind: 'work'; result: StreamReadResult } | { kind: 'external' }
  try {
    winner = await Promise.race([safeWork, externalPromise.then(() => ({ kind: 'external' as const }))])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  if (winner.kind === 'external' || signal.aborted) return { kind: 'cancelled' }
  if (winner.result.kind === 'cancelled') return { kind: 'cancelled' }
  if (winner.result.kind === 'failed') return { kind: 'unverified', code: winner.result.code }

  const parsed = parseVerdict(winner.result.text, new Set(snapshot.evidence.map((record) => record.id)))
  if (!parsed.ok) return { kind: 'unverified', code: parsed.code }
  return { kind: 'verdict', verdict: enforceTestGate(parsed.verdict, snapshot) }
}
