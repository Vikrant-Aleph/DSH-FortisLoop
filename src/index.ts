/**
 * DSH-FortisLoop — the thin DeepSeek Harness Host adapter.
 *
 * All decisions live in `./core`. This module observes documented Host events,
 * runs the independent, tool-less verifier model request with its own fixed
 * system prompt, steers the same main Agent only with plugin-rendered feedback,
 * and exposes a small authenticated status route when the optional Web
 * Connection service is present.
 */

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'

import { resolveConfig, type ResolvedConfig } from './core/config.js'
import { FortisLoopController } from './core/controller.js'
import { isMainAgentHeader } from './core/evidence.js'
import {
  formatCacheHitRate,
  hitRateOf,
  summarizeReviewMetrics,
  totalInputTokensOf,
  type UsageSummary,
} from './core/metrics.js'
import { VERIFIER_SYSTEM_PROMPT } from './core/prompt.js'
import { runVerification } from './core/review.js'
import type {
  ActivityReporter,
  ArtifactReader,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  LogEntry,
  PublicStatus,
  ReviewMetrics,
  VerifyResult,
} from './core/types.js'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'fortisloop-review': true
  }
}

/** Loader row name and diagnostics label. */
export const name = 'fortisloop'
/** The shared streaming LLM runtime is required for the independent verifier request. */
export const inject = ['llm']

/** Source kind carried by each plugin feedback message. */
const STEER_SOURCE_KIND = 'fortisloop-review'
/** Exact authenticated Fetch route path used by the in-reply status row. */
const STATUS_ROUTE_PATH = '/api/fortisloop.status'
/** Fixed verifier output budget; the response is still bounded by the parser. */
const REVIEW_MAX_OUTPUT_TOKENS = 4_096
/** Never load an unbounded file into the plugin process; the artifact builder bounds it again. */
const MAX_ARTIFACT_READ_BYTES = 131_072

export interface Config {
  /** Defaults to true. False skips verification and feedback. */
  enabled?: boolean
}

/** Cordis schema: validates the row and fills defaults before `apply` runs. */
export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .description('Enable independent completion checks. Defaults to true.'),
})

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

/** A one-shot structural facade for the optional browser Connection Fetch registry. */
interface FetchRoute {
  path: string
  methods: readonly string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response>
}

interface ConnectionLike {
  fetch: {
    register(route: FetchRoute): () => void | Promise<void>
  }
}

interface InjectCapable {
  inject(deps: string[], callback: (scope: Context) => void): unknown
}

/** A structural view of the Host projections service used only for read-only waiting/usage signals. */
interface ProjectionsLike {
  getProjections(
    session: unknown,
    keys?: readonly string[],
  ): { values?: Readonly<Record<string, unknown>> } | undefined
}

function optionalService<T>(ctx: Context, name: string): T | undefined {
  try {
    const context = ctx as unknown as { get(name: string): unknown }
    const value = context.get(name)
    return value !== null && typeof value === 'object' ? (value as T) : undefined
  } catch {
    return undefined
  }
}

function formatLogEntry(entry: LogEntry): string {
  const parts = [`FortisLoop`, `turn=${entry.turn}`, `state=${entry.state}`]
  if (entry.code !== undefined) parts.push(`code=${entry.code}`)
  if (entry.detail !== undefined) parts.push(`detail=${JSON.stringify(entry.detail)}`)
  parts.push(`session=${entry.sessionId}`)
  return parts.join(' ')
}

function formatMetric(value: number | undefined): string {
  return value === undefined ? 'unknown' : String(value)
}

/** Numbers-only telemetry; never includes prompts, evidence, outputs or secrets. */
function formatReviewMetrics(turn: number, metrics: ReviewMetrics): string {
  return [
    'FortisLoop review metrics',
    `turn=${turn}`,
    `attempt=${formatMetric(metrics.attempt)}`,
    `requests=${metrics.requestCount}`,
    `latencyMs=${Math.round(metrics.latencyMs)}`,
    `cacheReadTokens=${formatMetric(metrics.cacheReadTokens)}`,
    `cacheWriteTokens=${formatMetric(metrics.cacheWriteTokens)}`,
    `uncachedInputTokens=${formatMetric(metrics.uncachedInputTokens)}`,
    `outputTokens=${formatMetric(metrics.outputTokens)}`,
  ].join(' ')
}

interface UsageTotals {
  uncachedInputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  outputTokens?: number
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Optional host-main-flow usage from the existing session tokenUsage projection. */
function readSessionUsage(ctx: Context, session: unknown): UsageTotals | undefined {
  try {
    const projections = optionalService<ProjectionsLike>(ctx, 'sessionProjections')
    if (projections === undefined) return undefined
    const usage = asRecord(projections.getProjections(session, ['tokenUsage'])?.values?.['tokenUsage'])
    if (usage === undefined) return undefined
    const totals: UsageTotals = {}
    const uncached = numberField(usage['uncachedInputTokens'])
    const cacheRead = numberField(usage['cacheReadTokens'])
    const cacheWrite = numberField(usage['cacheWriteTokens'])
    const output = numberField(usage['outputTokens'])
    if (uncached !== undefined) totals.uncachedInputTokens = uncached
    if (cacheRead !== undefined) totals.cacheReadTokens = cacheRead
    if (cacheWrite !== undefined) totals.cacheWriteTokens = cacheWrite
    if (output !== undefined) totals.outputTokens = output
    return Object.keys(totals).length === 0 ? undefined : totals
  } catch {
    return undefined
  }
}

function usageDelta(
  current: UsageTotals | undefined,
  baseline: UsageTotals | undefined,
): { key: keyof UsageTotals; value: number | undefined }[] {
  const keys: (keyof UsageTotals)[] = [
    'uncachedInputTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'outputTokens',
  ]
  return keys.map((key) => {
    const now = current?.[key]
    const before = baseline?.[key]
    // Without both readings we cannot compute a turn delta; report unknown
    // rather than mislabeling the session's cumulative usage as this turn's.
    const value = now !== undefined && before !== undefined && now >= before ? now - before : undefined
    return { key, value }
  })
}

/** Numbers-only main-flow usage for the turn, computed from the existing tokenUsage projection. */
function formatMainUsage(
  turn: number,
  current: UsageTotals | undefined,
  baseline: UsageTotals | undefined,
): string {
  const delta = Object.fromEntries(usageDelta(current, baseline).map(({ key, value }) => [key, value]))
  const totals: UsageTotals = {
    ...(typeof delta['cacheReadTokens'] === 'number' ? { cacheReadTokens: delta['cacheReadTokens'] } : {}),
    ...(typeof delta['cacheWriteTokens'] === 'number' ? { cacheWriteTokens: delta['cacheWriteTokens'] } : {}),
    ...(typeof delta['uncachedInputTokens'] === 'number'
      ? { uncachedInputTokens: delta['uncachedInputTokens'] }
      : {}),
    ...(typeof delta['outputTokens'] === 'number' ? { outputTokens: delta['outputTokens'] } : {}),
  }
  return [
    'FortisLoop main flow usage',
    `turn=${turn}`,
    `requests=unknown`,
    `latencyMs=unknown`,
    `cacheReadTokens=${formatMetric(delta['cacheReadTokens'] as number | undefined)}`,
    `cacheWriteTokens=${formatMetric(delta['cacheWriteTokens'] as number | undefined)}`,
    `uncachedInputTokens=${formatMetric(delta['uncachedInputTokens'] as number | undefined)}`,
    `outputTokens=${formatMetric(delta['outputTokens'] as number | undefined)}`,
    `totalInputTokens=${formatMetric(totalInputTokensOf(totals))}`,
    `cacheHitRate=${formatCacheHitRate(hitRateOf(totals))}`,
  ].join(' ')
}

function formatReviewCacheSummary(turn: number, attempts: number, summary: UsageSummary): string {
  return [
    'FortisLoop review cache summary',
    `turn=${turn}`,
    `attempts=${attempts}`,
    `requests=${formatMetric(summary.requestCount)}`,
    `latencyMs=${formatMetric(summary.latencyMs === undefined ? undefined : Math.round(summary.latencyMs))}`,
    `cacheReadTokens=${formatMetric(summary.cacheReadTokens)}`,
    `cacheWriteTokens=${formatMetric(summary.cacheWriteTokens)}`,
    `uncachedInputTokens=${formatMetric(summary.uncachedInputTokens)}`,
    `outputTokens=${formatMetric(summary.outputTokens)}`,
    `totalInputTokens=${formatMetric(summary.totalInputTokens)}`,
    `cacheHitRate=${formatCacheHitRate(summary.cacheHitRate)}`,
  ].join(' ')
}

/**
 * Extract only questions that the Host confirms are still open/awaited.
 * `userQuestions.active` also contains `continued` timed questions that the
 * main Agent has moved past; those are answerable later and must not suppress
 * verification. Missing `state` is accepted for older projection shapes.
 */
export function activeWaitingQuestionsFromView(view: unknown): string[] {
  const record = asRecord(view)
  const active = Array.isArray(record?.['active']) ? record['active'] : []
  const questions: string[] = []
  for (const entry of active) {
    const pending = asRecord(entry)
    if (pending === undefined) continue
    const state = pending['state']
    if (state !== undefined && state !== 'open') continue
    const items = Array.isArray(pending['questions']) ? pending['questions'] : []
    for (const item of items) {
      const question = asRecord(item)?.['question']
      if (typeof question === 'string' && question.trim().length > 0) questions.push(question)
    }
  }
  return questions
}

/** Questions the Host itself confirms are still being asked/awaited by the main Agent. */
function waitingQuestionsOf(ctx: Context, agent: Agent): string[] {
  try {
    const projections = optionalService<ProjectionsLike>(ctx, 'sessionProjections')
    if (projections === undefined) return []
    const snapshot = projections.getProjections(agent.session, ['userQuestions'])
    return activeWaitingQuestionsFromView(snapshot?.values?.['userQuestions'])
  } catch {
    return []
  }
}

function makeSteerMessage(text: string): UserMessage {
  const content = Object.freeze([Object.freeze({ type: 'text' as const, text })])
  return Object.freeze({
    id: randomUUID() as UserMessage['id'],
    role: 'user' as const,
    content,
    source: Object.freeze({ kind: STEER_SOURCE_KIND }),
  }) as unknown as UserMessage
}

function userMessageText(message: unknown): string {
  const content = asRecord(message)?.['content']
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      const record = asRecord(block)
      return record?.['type'] === 'text' && typeof record['text'] === 'string' ? record['text'] : ''
    })
    .join('\n')
}

function currentRoute(agent: Agent): { provider: string; model: string } | undefined {
  const header = agent.session.requestHeader()
  const route = header?.config ?? agent.model.current()
  if (route === undefined || route.provider.length === 0 || route.model.length === 0) return undefined
  return { provider: route.provider, model: route.model }
}

/**
 * Build a read-only artifact reader rooted at the session cwd. Only paths
 * requested by task-scoped change tools are passed here; absolute/relative
 * escapes and symlinks leaving the session workspace are rejected. No file is
 * ever written, and the plugin redacts/truncates content before sending it.
 */
function makeArtifactReader(agent: Agent): ArtifactReader | undefined {
  const cwd = agent.session.header.cwd
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  let root: string
  try {
    root = fs.realpathSync(cwd)
  } catch {
    return undefined
  }
  return (requestedPath) => {
    if (requestedPath.length === 0 || requestedPath.includes('\0')) return undefined
    try {
      const candidate = path.resolve(root, requestedPath)
      const real = fs.realpathSync(candidate)
      if (real !== root && !real.startsWith(root + path.sep)) return undefined
      const stat = fs.statSync(real)
      if (!stat.isFile()) return undefined
      const length = Math.min(stat.size, MAX_ARTIFACT_READ_BYTES)
      const buffer = Buffer.alloc(length)
      const fd = fs.openSync(real, 'r')
      let read = 0
      try {
        read = fs.readSync(fd, buffer, 0, length, 0)
      } finally {
        fs.closeSync(fd)
      }
      const content = buffer.subarray(0, read).toString('utf8')
      if (content.includes('\0')) return undefined
      return {
        content,
        ...(stat.size > read ? { truncated: true } : {}),
      }
    } catch {
      return undefined
    }
  }
}

/**
 * Run the independent verifier as one hand-built, tool-less LLM request:
 * fixed verifier system prompt, one user message made only from plugin-selected
 * material, no main-Agent session ID, tools, role, reasoning, history or
 * continuation state. There is no replay of main-Agent context and no fallback
 * to the main execution loop.
 */
async function verifyWithHost(
  ctx: Context,
  agent: Agent,
  snapshot: EvidenceSnapshot,
  signal: AbortSignal,
  attempt: number,
  onMetrics: (metrics: ReviewMetrics) => void,
): Promise<VerifyResult> {
  const route = currentRoute(agent)
  if (route === undefined) {
    return { kind: 'error', code: 'request-failed' }
  }
  return runVerification({
    snapshot,
    signal,
    route,
    attempt,
    stream: (streamSignal, prompt) => {
      const options: GenerateOptions = {
        provider: route.provider,
        model: route.model,
        system: VERIFIER_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: prompt }],
          },
        ],
        temperature: 0,
        maxTokens: REVIEW_MAX_OUTPUT_TOKENS,
        purpose: 'fortisloop-review',
        signal: streamSignal,
      }
      return ctx.llm.stream(options)
    },
  }).then((result) => {
    if (result.kind !== 'cancelled' && result.metrics !== undefined) onMetrics(result.metrics)
    return result
  })
}

function registerStatusRoute(ctx: Context, controller: FortisLoopController): void {
  try {
    const optional = ctx as unknown as InjectCapable
    optional.inject(['connection'], (scope) => {
      const connection = (scope as unknown as { connection: ConnectionLike }).connection
      scope.effect(
        () =>
          connection.fetch.register({
            path: STATUS_ROUTE_PATH,
            methods: ['GET'],
            requestBody: 'buffered',
            fetch: (request: Request): Promise<Response> => {
              let sessionId: string | null = null
              let turn: number | undefined
              let validTurn = true
              try {
                const params = new URL(request.url, 'http://fortisloop.local').searchParams
                sessionId = params.get('sessionId')
                const rawTurn = params.get('turn')
                if (rawTurn !== null) {
                  if (/^\d+$/.test(rawTurn)) {
                    const parsed = Number(rawTurn)
                    if (Number.isSafeInteger(parsed)) turn = parsed
                    else validTurn = false
                  } else {
                    validTurn = false
                  }
                }
              } catch {
                sessionId = null
                validTurn = false
              }
              let status: PublicStatus | null = null
              let history: PublicStatus[] = []
              if (validTurn && sessionId !== null && sessionId.length > 0 && sessionId.length <= 200) {
                status = controller.statusFor(sessionId, turn)
                history = controller.historyFor(sessionId, turn)
              }
              return Promise.resolve(
                Response.json({ status, history }, { headers: { 'cache-control': 'no-store' } }),
              )
            },
          }),
        'fortisloop: status route',
      )
    })
  } catch {
    // The in-reply status row is optional; the Host review still works without a Connection service.
  }
}

/**
 * Mount the plugin. All listeners, routes and in-flight reviews live in one
 * Cordis effect so plugin unload removes them and aborts active work.
 */
export function apply(ctx: Context, config?: Config): void {
  const resolved: ResolvedConfig = resolveConfig(config)
  const logger = ctx.logger('fortisloop')
  const controller = new FortisLoopController({
    config: resolved,
    log: (entry) => logger.info(formatLogEntry(entry)),
  })
  const lifecycle = new AbortController()
  const active = new Set<Promise<void>>()
  const finalOutcomes = new WeakMap<Agent, Map<string, FinalToolOutcome>>()
  const reviewAttempts = new Map<string, number>()
  const reviewMetricsByTurn = new Map<string, ReviewMetrics[]>()
  const usageBaselines = new Map<string, UsageTotals | undefined>()
  const askUserCalls = new Map<string, Set<string>>()
  let accepting = true

  const recordFinalOutcome = (
    agent: Agent | undefined,
    callId: string,
    result: { readonly isError: boolean; readonly value?: unknown },
  ): void => {
    if (agent === undefined) return
    let map = finalOutcomes.get(agent)
    if (map === undefined) {
      map = new Map()
      finalOutcomes.set(agent, map)
    }
    const value = asRecord(result.value)
    const exitCode = value?.['exitCode']
    const outcome: FinalToolOutcome = {
      isError: result.isError,
      ...(typeof exitCode === 'number' || exitCode === null ? { exitCode } : {}),
    }
    map.set(callId, outcome)
    if (map.size > 512) {
      const oldest = map.keys().next().value
      if (oldest !== undefined) map.delete(oldest)
    }
  }

  ctx.effect(function* () {
    yield ctx.on('agent/turn-stopping', async (payload) => {
      if (!accepting || lifecycle.signal.aborted) return
      const work = (async (): Promise<void> => {
        try {
          const agent = payload.agent
          if (!isMainAgentHeader(agent.session.header)) return
          const sessionId = String(agent.session.id)
          const boundarySeq = Number(agent.session.seq)
          const events = agent.session.snapshotEvents() as unknown as readonly EventLike[]
          const outcomes = finalOutcomes.get(agent)
          const readArtifact = makeArtifactReader(agent)
          await controller.handleTurnStopping({
            sessionId,
            turn: payload.turn,
            boundarySeq,
            events,
            signal: payload.signal,
            eligible: true,
            waitingQuestions: waitingQuestionsOf(ctx, agent),
            ...(outcomes === undefined ? {} : { outcomes }),
            ...(readArtifact === undefined ? {} : { readArtifact }),
            verify: (snapshot, signal, report: ActivityReporter) => {
              void report
              const attemptKey = `${sessionId}:${payload.turn}`
              const attempt = (reviewAttempts.get(attemptKey) ?? 0) + 1
              reviewAttempts.set(attemptKey, attempt)
              return verifyWithHost(ctx, agent, snapshot, signal, attempt, (metrics) => {
                try {
                  logger.info(formatReviewMetrics(payload.turn, metrics))
                  const key = `${sessionId}:${payload.turn}`
                  const list = reviewMetricsByTurn.get(key)
                  if (list === undefined) reviewMetricsByTurn.set(key, [metrics])
                  else list.push(metrics)
                } catch {
                  // Telemetry is best-effort and never affects verification.
                }
              })
            },
            steer: (text) => {
              if (!accepting || lifecycle.signal.aborted) {
                throw new Error('fortisloop: plugin is unloading')
              }
              agent.steer(makeSteerMessage(text))
            },
            isCurrent: () => {
              if (!accepting || lifecycle.signal.aborted) return false
              // The verifier request never appends main-session events. Any
              // advance past the stop boundary is new main-Agent activity (or
              // a new user input, which aborts the signal and is handled
              // before this check) and invalidates this result.
              return Number(agent.session.seq) === boundarySeq
            },
          })
        } catch {
          // A verification integration failure must never turn into a main-agent error.
          logger.warn('FortisLoop internal failure during a turn stop; the original turn continues')
        }
      })()
      active.add(work)
      try {
        await work
      } finally {
        active.delete(work)
      }
    })

    yield ctx.on('tools/result', (exec, result) => {
      try {
        recordFinalOutcome(exec.agent, exec.callId, result)
      } catch {
        // Observation only: a malformed final value must not affect tool dispatch.
      }
    })

    yield ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      const kind = String(message.source.kind)
      const sessionId = String(agent.session.id)
      if (kind === 'user') {
        controller.handleUserInput(sessionId, { text: userMessageText(message), source: 'user' })
      } else if (kind === 'user-question-reply') {
        controller.handleUserInput(sessionId, { source: 'user-question-reply' })
      }
    })

    yield ctx.on('session/event', (session, event) => {
      const data = asRecord(event.data)
      const sessionId = String(session.id)
      if (event.type === 'tool/call') {
        if (data?.['name'] === 'ask_user_question' && typeof data['callId'] === 'string') {
          let calls = askUserCalls.get(sessionId)
          if (calls === undefined) {
            calls = new Set()
            askUserCalls.set(sessionId, calls)
          }
          calls.add(data['callId'])
        }
        return
      }
      if (event.type === 'tool/result') {
        const message = asRecord(data?.['message'])
        const callId = typeof message?.['toolCallId'] === 'string' ? message['toolCallId'] : undefined
        const calls = askUserCalls.get(sessionId)
        if (callId !== undefined && calls?.has(callId)) {
          calls.delete(callId)
          const errored = message?.['isError'] === true || data?.['error'] !== undefined
          let pending = false
          if (!errored) {
            try {
              const content = Array.isArray(message?.['content']) ? message['content'] : []
              const text = content
                .map((block) => {
                  const record = asRecord(block)
                  return record?.['type'] === 'text' && typeof record['text'] === 'string'
                    ? record['text']
                    : ''
                })
                .join('')
              const parsed = asRecord(JSON.parse(text))
              pending = parsed?.['pending'] === true
            } catch {
              pending = false
            }
          }
          if (!errored && !pending) controller.handleUserInput(sessionId, { source: 'ask-answer' })
        }
        return
      }
      const turn = typeof data?.['turn'] === 'number' ? data['turn'] : undefined
      if (turn === undefined) return
      const reason = asRecord(data?.['reason'])
      const reasonKind = typeof reason?.['kind'] === 'string' ? reason['kind'] : undefined
      if (event.type === 'turn/start') {
        controller.handleTurnStart(sessionId, turn)
        usageBaselines.set(`${sessionId}:${turn}`, readSessionUsage(ctx, session))
      } else if (event.type === 'turn/end') {
        controller.handleTurnEnd(sessionId, turn, reasonKind)
        const key = `${sessionId}:${turn}`
        if (reviewAttempts.has(key)) {
          try {
            logger.info(
              formatReviewCacheSummary(
                turn,
                reviewAttempts.get(key) ?? 0,
                summarizeReviewMetrics(reviewMetricsByTurn.get(key) ?? []),
              ),
            )
          } catch {
            // Usage telemetry is best effort and never affects verification.
          }
        }
        if (reviewAttempts.has(key)) {
          try {
            logger.info(formatMainUsage(turn, readSessionUsage(ctx, session), usageBaselines.get(key)))
          } catch {
            // Usage telemetry is best effort and never affects verification.
          }
        }
        reviewAttempts.delete(key)
        reviewMetricsByTurn.delete(key)
        usageBaselines.delete(key)
      }
    })

    yield ctx.on('agent/disposed', ({ agent }) => {
      const sessionId = String(agent.session.id)
      askUserCalls.delete(sessionId)
      controller.handleSessionDisposed(sessionId)
    })

    yield ctx.on('session/disposed', (session) => {
      const sessionId = String(session.id)
      askUserCalls.delete(sessionId)
      controller.handleSessionDisposed(sessionId)
    })

    yield async () => {
      accepting = false
      lifecycle.abort(new Error('fortisloop: plugin unloaded'))
      controller.dispose()
      await Promise.allSettled([...active])
    }
  }, 'fortisloop lifecycle')

  registerStatusRoute(ctx, controller)
}
