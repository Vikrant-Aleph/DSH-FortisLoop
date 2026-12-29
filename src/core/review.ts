/**
 * One independent, read-only verification request. This module only consumes
 * a provider stream, handles cancellation, parses the
 * strict five-field protocol, applies the deterministic test gate, and records
 * provider usage. No Host object or main-Agent context is read here.
 */

import { buildVerifierUserMessage } from './prompt.js'
import { reasoningActivity, verifierInputActivity } from './activity.js'
import type {
  ActivityReporter,
  EvidenceSnapshot,
  ReviewErrorCode,
  ReviewMetrics,
  VerifyResult,
} from './types.js'
import { enforceTestGate, parseVerifierResponse } from './verdict.js'

export type StreamReadResult =
  | { kind: 'text'; text: string; usage?: UsageSnapshot | undefined }
  | { kind: 'failed'; code: ReviewErrorCode; usage?: UsageSnapshot | undefined }
  | { kind: 'cancelled' }

/** Provider-reported usage subset. Counts are disjoint: uncached input, cache read, cache write, output. */
export interface UsageSnapshot {
  uncachedInputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  outputTokens?: number
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function tokenCount(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function readUsage(value: unknown): UsageSnapshot | undefined {
  const usage = asRecord(value)
  if (usage === undefined) return undefined
  const snapshot: UsageSnapshot = {}
  const input = tokenCount(usage, 'inputTokens')
  const cacheRead = tokenCount(usage, 'cacheReadTokens')
  const cacheWrite = tokenCount(usage, 'cacheWriteTokens')
  const output = tokenCount(usage, 'outputTokens')
  if (input !== undefined) snapshot.uncachedInputTokens = input
  if (cacheRead !== undefined) snapshot.cacheReadTokens = cacheRead
  if (cacheWrite !== undefined) snapshot.cacheWriteTokens = cacheWrite
  if (output !== undefined) snapshot.outputTokens = output
  return Object.keys(snapshot).length > 0 ? snapshot : undefined
}

/** Keep only numeric provider usage facts; never copy arbitrary provider metadata. */
export function metricsFromUsage(
  usage: UsageSnapshot | undefined,
  requestCount: number,
  latencyMs: number,
  route?: { provider: string; model: string },
  attempt?: number,
): ReviewMetrics {
  const metrics: ReviewMetrics = { requestCount, latencyMs }
  if (usage?.uncachedInputTokens !== undefined) metrics.uncachedInputTokens = usage.uncachedInputTokens
  if (usage?.cacheReadTokens !== undefined) metrics.cacheReadTokens = usage.cacheReadTokens
  if (usage?.cacheWriteTokens !== undefined) metrics.cacheWriteTokens = usage.cacheWriteTokens
  if (usage?.outputTokens !== undefined) metrics.outputTokens = usage.outputTokens
  if (route !== undefined) metrics.route = { ...route }
  if (attempt !== undefined) metrics.attempt = attempt
  return metrics
}

/**
 * Read only text deltas and the terminal finish reason. Reasoning and tool
 * arguments are ignored and malformed after-finish content is rejected.
 */
export async function consumeReviewStream(
  stream: AsyncIterable<unknown>,
  signal: AbortSignal,
  onReasoning?: (index: number, delta: string) => void,
): Promise<StreamReadResult> {
  let text = ''
  let finished = false
  let usage: UsageSnapshot | undefined
  try {
    for await (const item of stream) {
      if (signal.aborted) return { kind: 'cancelled' }
      if (finished) return { kind: 'failed', code: 'invalid-stream', usage }
      const chunk = asRecord(item)
      if (chunk === undefined || typeof chunk['type'] !== 'string') {
        return { kind: 'failed', code: 'invalid-stream', usage }
      }
      if (chunk['type'] === 'usage') {
        usage = readUsage(chunk['usage']) ?? usage
        continue
      }
      if (chunk['type'] === 'reasoning-delta') {
        if (typeof chunk['text'] === 'string') {
          const index = typeof chunk['index'] === 'number' ? chunk['index'] : 0
          onReasoning?.(index, chunk['text'])
        }
        continue
      }
      if (chunk['type'] === 'text-delta') {
        if (typeof chunk['text'] !== 'string') {
          return { kind: 'failed', code: 'invalid-stream', usage }
        }
        text += chunk['text']
        continue
      }
      if (chunk['type'] !== 'finish') continue
      finished = true
      const reason = asRecord(chunk['reason'])
      const kind = reason?.['kind']
      if (kind === 'stop') continue
      if (signal.aborted) return { kind: 'cancelled' }
      if (kind === 'max-tokens') {
        return { kind: 'failed', code: 'truncated-output', usage }
      }
      if (kind === 'aborted' || kind === 'error') {
        return { kind: 'failed', code: 'request-failed', usage }
      }
      return { kind: 'failed', code: 'invalid-stream', usage }
    }
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : { kind: 'failed', code: 'request-failed', usage }
  }
  if (signal.aborted) return { kind: 'cancelled' }
  if (!finished) return { kind: 'failed', code: 'invalid-stream', usage }
  if (text.trim().length === 0) return { kind: 'failed', code: 'invalid-json', usage }
  return { kind: 'text', text, usage }
}

export interface VerificationInput {
  snapshot: EvidenceSnapshot
  signal: AbortSignal
  /** Create the raw provider stream for one request. It must be an independent verifier request. */
  stream: (signal: AbortSignal, prompt: string) => AsyncIterable<unknown>
  /** Optional route and attempt labels for safe usage telemetry (never sent to the model). */
  route?: { provider: string; model: string }
  attempt?: number
  /** Optional live activity reporter for reviewing status rows. */
  report?: ActivityReporter
}

/**
 * Run one independent verification request without a plugin-imposed deadline.
 * Provider failure, malformed stream, invalid JSON, or an invalid result becomes
 * a plugin-side ERROR outcome; only explicit turn cancellation yields
 * `cancelled`. Business verdicts stay in `verdict` and are never merged with
 * runtime errors.
 */
export async function runVerification(input: VerificationInput): Promise<VerifyResult> {
  const { snapshot, signal, stream, route, attempt, report } = input
  if (signal.aborted) return { kind: 'cancelled' }
  if (report !== undefined) report(verifierInputActivity(snapshot))

  const startedAt = Date.now()
  let internal: AbortController
  try {
    internal = new AbortController()
  } catch {
    return {
      kind: 'error',
      code: 'request-failed',
      metrics: metricsFromUsage(undefined, 0, Date.now() - startedAt, route, attempt),
    }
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

  let iterable: AsyncIterable<unknown>
  try {
    iterable = stream(internal.signal, buildVerifierUserMessage(snapshot))
  } catch {
    signal.removeEventListener('abort', onAbort)
    return signal.aborted
      ? { kind: 'cancelled' }
      : {
          kind: 'error',
          code: 'request-failed',
          metrics: metricsFromUsage(undefined, 1, Date.now() - startedAt, route, attempt),
        }
  }

  const reasoningByIndex = new Map<number, string>()
  const reportedLengths = new Map<number, number>()
  const reportReasoning = (index: number, delta: string): void => {
    if (report === undefined) return
    const text = `${reasoningByIndex.get(index) ?? ''}${delta}`
    reasoningByIndex.set(index, text)
    const previousLength = reportedLengths.get(index)
    if (previousLength !== undefined && text.length - previousLength < 200) return
    const activity = reasoningActivity(text, `thinking:${index}`)
    if (activity === undefined) return
    reportedLengths.set(index, text.length)
    report(activity)
  }
  const flushReasoning = (): void => {
    if (report === undefined) return
    for (const [index, text] of reasoningByIndex) {
      const activity = reasoningActivity(text, `thinking:${index}`)
      if (activity !== undefined) report(activity)
    }
  }
  const work = (async (): Promise<StreamReadResult> => {
    try {
      return await consumeReviewStream(iterable, internal.signal, reportReasoning)
    } finally {
      flushReasoning()
    }
  })()
  const safeWork = work.then(
    (result) => ({ kind: 'work' as const, result }),
    (): { kind: 'work'; result: StreamReadResult } => ({
      kind: 'work',
      result: { kind: 'failed', code: 'request-failed' },
    }),
  )
  let winner: { kind: 'work'; result: StreamReadResult } | { kind: 'external' }
  try {
    winner = await Promise.race([safeWork, externalPromise.then(() => ({ kind: 'external' as const }))])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  const finishMetrics = (usage?: UsageSnapshot): ReviewMetrics =>
    metricsFromUsage(usage, 1, Date.now() - startedAt, route, attempt)
  if (winner.kind === 'external' || signal.aborted) return { kind: 'cancelled' }
  if (winner.result.kind === 'cancelled') return { kind: 'cancelled' }
  if (winner.result.kind === 'failed') {
    return { kind: 'error', code: winner.result.code, metrics: finishMetrics(winner.result.usage) }
  }

  const parsed = parseVerifierResponse(winner.result.text)
  if (!parsed.ok) {
    return { kind: 'error', code: parsed.code, metrics: finishMetrics(winner.result.usage) }
  }
  return {
    kind: 'verdict',
    verdict: enforceTestGate(parsed.verdict, snapshot),
    ...(parsed.stageInconsistency === undefined ? {} : { stageInconsistency: parsed.stageInconsistency }),
    ...(parsed.stageAssessment === undefined ? {} : { stageAssessment: parsed.stageAssessment }),
    ...(parsed.postActionCorrespondence === undefined
      ? {}
      : { postActionCorrespondence: parsed.postActionCorrespondence }),
    metrics: finishMetrics(winner.result.usage),
  }
}

/** Re-export used by tests and the Host adapter. */
export { VERIFIER_SYSTEM_PROMPT } from './prompt.js'
