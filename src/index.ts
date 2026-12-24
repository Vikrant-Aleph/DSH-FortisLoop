/**
 * DSH-FortisLoop — the thin DeepSeek Harness Host adapter.
 *
 * All decisions live in `./core`. This module only subscribes to documented
 * Host events, forwards structural data to the controller, makes the one
 * tool-less `ctx.llm.stream` request, steers the same Agent with a
 * source-tagged user message, and exposes a small authenticated status route
 * when the optional Web Connection service is present.
 */

import { randomUUID } from 'node:crypto'
import Schema from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'

import { resolveConfig, type ResolvedConfig } from './core/config.js'
import { FortisLoopController } from './core/controller.js'
import { isMainAgentHeader } from './core/evidence.js'
import { buildEvidenceMessage, REVIEW_SYSTEM_PROMPT, runVerification } from './core/review.js'
import type { EventLike, EvidenceSnapshot, FinalToolOutcome, LogEntry, VerifyResult } from './core/types.js'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'fortisloop-review': true
  }
}

/** Loader row name and diagnostics label. */
export const name = 'fortisloop'
/** The only mandatory Host service is the shared streaming LLM runtime. */
export const inject = ['llm']

/** Maximum output for the independent verifier call (also bounds reasoning tokens). */
const REVIEW_MAX_OUTPUT_TOKENS = 1_024
/** Source kind carried by each gap steering message. */
const STEER_SOURCE_KIND = 'fortisloop-review'
/** Exact authenticated Fetch route path used by the in-reply status row. */
const STATUS_ROUTE_PATH = '/api/fortisloop.status'

export interface Config {
  /** Defaults to true. False skips evidence collection, inference, and steering. */
  enabled?: boolean
  /** One verification request's total deadline in milliseconds. */
  timeoutMs?: number
}

/** Cordis schema: validates the row and fills defaults before `apply` runs. */
export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .description('Enable independent completion checks. Defaults to true.'),
  timeoutMs: Schema.number()
    .min(1)
    .max(600_000)
    .default(15_000)
    .description('Deadline in milliseconds for one verification request. Defaults to 15000.'),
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

function formatLogEntry(entry: LogEntry): string {
  const parts = [`FortisLoop`, `turn=${entry.turn}`, `state=${entry.state}`]
  if (entry.tests !== undefined) parts.push(`tests=${entry.tests}`)
  if (entry.code !== undefined) parts.push(`code=${entry.code}`)
  if (entry.detail !== undefined) parts.push(`detail=${JSON.stringify(entry.detail)}`)
  parts.push(`session=${entry.sessionId}`)
  return parts.join(' ')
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

function streamReview(
  ctx: Context,
  agent: Agent,
  snapshot: EvidenceSnapshot,
  signal: AbortSignal,
): AsyncIterable<StreamChunk> {
  const header = agent.session.requestHeader()
  const route = header?.config ?? agent.model.current()
  if (route === undefined || route.provider.length === 0 || route.model.length === 0) {
    throw new Error('fortisloop: the session has no current model route')
  }
  const options: GenerateOptions = {
    provider: route.provider,
    model: route.model,
    system: REVIEW_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: buildEvidenceMessage(snapshot) }],
      },
    ],
    temperature: 0,
    maxTokens: REVIEW_MAX_OUTPUT_TOKENS,
    sessionId: agent.session.id,
    purpose: 'fortisloop-review',
    signal,
  }
  return ctx.llm.stream(options)
}

async function verifyWithHost(
  ctx: Context,
  agent: Agent,
  snapshot: EvidenceSnapshot,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<VerifyResult> {
  const header = agent.session.requestHeader()
  const route = header?.config ?? agent.model.current()
  if (route === undefined || route.provider.length === 0 || route.model.length === 0) {
    return { kind: 'unverified', code: 'request-failed' }
  }
  return runVerification({
    snapshot,
    timeoutMs,
    signal,
    stream: (streamSignal) => streamReview(ctx, agent, snapshot, streamSignal),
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
              const status =
                validTurn && sessionId !== null && sessionId.length > 0 && sessionId.length <= 200
                  ? controller.statusFor(sessionId, turn)
                  : null
              return Promise.resolve(Response.json({ status }, { headers: { 'cache-control': 'no-store' } }))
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
 * Mount the plugin. Listening is registered inside one Cordis effect so plugin
 * unload removes every listener and route and drains all in-flight reviews.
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
          await controller.handleTurnStopping({
            sessionId,
            turn: payload.turn,
            boundarySeq,
            events,
            signal: payload.signal,
            eligible: true,
            ...(outcomes === undefined ? {} : { outcomes }),
            verify: (snapshot, signal, timeoutMs) => verifyWithHost(ctx, agent, snapshot, signal, timeoutMs),
            steer: (text) => {
              if (!accepting || lifecycle.signal.aborted) {
                throw new Error('fortisloop: plugin is unloading')
              }
              agent.steer(makeSteerMessage(text))
            },
            isCurrent: () =>
              accepting && !lifecycle.signal.aborted && Number(agent.session.seq) === boundarySeq,
          })
        } catch {
          // A review integration failure must never turn into a main-agent error.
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
        recordFinalOutcome(exec.agent, String(exec.callId), result)
      } catch {
        // Observation only: a malformed final value must not affect tool dispatch.
      }
    })

    yield ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      if (message.source.kind === 'user') {
        controller.handleUserInput(String(agent.session.id))
      }
    })

    yield ctx.on('session/event', (session, event) => {
      const data = asRecord(event.data)
      const turn = typeof data?.['turn'] === 'number' ? data['turn'] : undefined
      if (turn === undefined) return
      const sessionId = String(session.id)
      if (event.type === 'turn/start') controller.handleTurnStart(sessionId, turn)
      else if (event.type === 'turn/end') controller.handleTurnEnd(sessionId, turn)
    })

    yield ctx.on('agent/disposed', ({ agent }) => {
      controller.handleSessionDisposed(String(agent.session.id))
    })

    yield ctx.on('session/disposed', (session) => {
      controller.handleSessionDisposed(String(session.id))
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
