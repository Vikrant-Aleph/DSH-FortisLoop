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
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'

import { createActivityCollector } from './core/activity.js'
import { resolveConfig, type ResolvedConfig } from './core/config.js'
import { FortisLoopController } from './core/controller.js'
import { isMainAgentHeader } from './core/evidence.js'
import { buildVerifierAgentPrompt } from './core/prompt.js'
import { enforceTestGate, parseVerdict } from './core/verdict.js'
import type {
  ActivityReporter,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  LogEntry,
  PublicStatus,
  VerifyResult,
} from './core/types.js'

/** Loader row name and diagnostics label. */
export const name = 'fortisloop'
/** The verifier agent is resolved at verification time through the optional subagent service. */
export const inject: string[] = []

/** Source kind carried by each gap steering message. */
const STEER_SOURCE_KIND = 'fortisloop-review'
/** Exact authenticated Fetch route path used by the in-reply status row. */
const STATUS_ROUTE_PATH = '/api/fortisloop.status'
/** Maximum graceful wait for a timed-out/cancelled verifier to dispose. */
const SUBAGENT_DISPOSE_GRACE_MS = 1_000

export interface Config {
  /** Defaults to true. False skips evidence collection, inference, and steering. */
  enabled?: boolean
  /** One verification subagent run's total deadline in milliseconds. */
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
    .default(120_000)
    .description(
      'Deadline in milliseconds for one independent verification subagent run. Defaults to 120000.',
    ),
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

interface SubagentResultLike {
  output?: unknown
  structured?: unknown
  stopReason?: { readonly kind?: string } | string
  diagnostic?: string
}

interface SubagentActivationLike {
  childId: string
  result: Promise<SubagentResultLike>
  dispose(): Promise<void>
}

interface SubagentServiceLike {
  getProvider?: (name: string) => unknown
  startActivation: (spec: unknown) => Promise<SubagentActivationLike>
}

interface AgentsServiceLike {
  get?: (id: string) => Agent | undefined
}

function optionalService<T>(ctx: Context, name: string): T | undefined {
  try {
    const getter = (ctx as unknown as { get?: (key: string) => unknown }).get
    if (typeof getter !== 'function') return undefined
    const value = getter.call(ctx, name)
    return value !== null && typeof value === 'object' ? (value as T) : undefined
  } catch {
    return undefined
  }
}

function subagentStopKind(result: SubagentResultLike): string | undefined {
  if (typeof result.stopReason === 'string') return result.stopReason
  return result.stopReason !== null && typeof result.stopReason === 'object'
    ? result.stopReason.kind
    : undefined
}

function subagentOutputText(result: SubagentResultLike): string {
  if (Array.isArray(result.output)) {
    const text = result.output
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block !== null &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'text' &&
          typeof (block as { text?: unknown }).text === 'string',
      )
      .map((block) => block.text)
      .join('')
    if (text.trim().length > 0) return text
  }
  return result.structured === undefined ? '' : JSON.stringify(result.structured)
}

async function disposeSubagentQuietly(activation: SubagentActivationLike): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const disposal = Promise.resolve()
      .then(() => activation.dispose())
      .then(
        () => undefined,
        () => undefined,
      )
    const grace = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SUBAGENT_DISPOSE_GRACE_MS)
    })
    await Promise.race([disposal, grace])
  } catch {
    // Cleanup failures cannot be allowed to replace the verification result.
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Run verification as a fresh in-process subagent. The child has its own
 * context and the profile's tools; its concrete activity is streamed into the
 * reviewing status entry as bounded rows. Only `completed` output is parsed.
 */
async function verifyWithHost(
  ctx: Context,
  agent: Agent,
  snapshot: EvidenceSnapshot,
  signal: AbortSignal,
  timeoutMs: number,
  report: ActivityReporter,
): Promise<VerifyResult> {
  if (signal.aborted) return { kind: 'cancelled' }
  const subagents = optionalService<SubagentServiceLike>(ctx, 'subagents')
  if (
    subagents === undefined ||
    typeof subagents.startActivation !== 'function' ||
    typeof subagents.getProvider !== 'function' ||
    subagents.getProvider('spawn') === undefined
  ) {
    return { kind: 'unverified', code: 'request-failed' }
  }

  let timedOut = false
  const internal = new AbortController()
  let resolveTimeout: ((value: 'timeout') => void) | undefined
  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    resolveTimeout = resolve
  })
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
  const timer = setTimeout(() => {
    timedOut = true
    internal.abort(new Error('fortisloop: verification subagent timeout'))
    resolveTimeout?.('timeout')
  }, timeoutMs)

  let activation: SubagentActivationLike | undefined
  let detachChildEvents: (() => void) | undefined
  try {
    const startPromise: Promise<
      { kind: 'activation'; value: SubagentActivationLike } | { kind: 'start-error'; error: unknown }
    > = subagents
      .startActivation({
        provider: 'spawn',
        label: 'FortisLoop independent verification',
        parent: agent,
        signal: internal.signal,
        delivery: 'caller',
        prompt: [{ type: 'text', text: buildVerifierAgentPrompt(snapshot) }],
      })
      .then(
        (value) => ({ kind: 'activation' as const, value }),
        (error: unknown) => ({ kind: 'start-error' as const, error }),
      )
    const started = await Promise.race([
      startPromise,
      timeoutPromise.then((): { kind: 'timeout' } => ({ kind: 'timeout' })),
      externalPromise.then((): { kind: 'external' } => ({ kind: 'external' })),
    ])
    if (started.kind === 'timeout' || started.kind === 'external') {
      void startPromise.then(async (later) => {
        if (later.kind === 'activation') await disposeSubagentQuietly(later.value)
      })
      return started.kind === 'timeout' || timedOut
        ? { kind: 'unverified', code: 'timeout' }
        : { kind: 'cancelled' }
    }
    if (started.kind === 'start-error') {
      return signal.aborted
        ? { kind: 'cancelled' }
        : { kind: 'unverified', code: timedOut ? 'timeout' : 'request-failed' }
    }
    activation = started.value

    let lastSeq = Number.NEGATIVE_INFINITY
    const childEvents = createActivityCollector()
    const ingest = (event: unknown): void => {
      try {
        const candidate = event as EventLike
        if (!Number.isFinite(candidate.seq) || candidate.seq <= lastSeq) return
        lastSeq = candidate.seq
        for (const activity of childEvents.consume(candidate)) report(activity)
      } catch {
        // Activity rows are display-only; never let them invalidate a verdict.
      }
    }
    const childId = String(activation.childId)
    try {
      const eventContext = ctx as unknown as {
        on?: (name: string, listener: (session: unknown, event: unknown) => void) => unknown
      }
      if (typeof eventContext.on === 'function') {
        const detach = eventContext.on('session/event', (session, event) => {
          try {
            if (
              session !== null &&
              typeof session === 'object' &&
              String((session as { id?: unknown }).id) === childId
            ) {
              ingest(event)
            }
          } catch {
            // Ignore malformed child activity; verification still proceeds.
          }
        })
        if (typeof detach === 'function') detachChildEvents = detach as () => void
      }
    } catch {
      // The snapshot read below still collects child events when available.
    }
    const agents = optionalService<AgentsServiceLike>(ctx, 'agents')
    try {
      const child = agents?.get?.(childId)
      if (child !== undefined) {
        for (const event of child.session.snapshotEvents() as unknown as readonly EventLike[]) {
          ingest(event)
        }
      }
    } catch {
      // Activity rows are display-only; never let them invalidate a verdict.
    }
    const resultPromise: Promise<
      { kind: 'result'; value: SubagentResultLike } | { kind: 'result-error'; error: unknown }
    > = activation.result.then(
      (value) => ({ kind: 'result' as const, value }),
      (error: unknown) => ({ kind: 'result-error' as const, error }),
    )
    const finished = await Promise.race([
      resultPromise,
      timeoutPromise.then((): { kind: 'timeout' } => ({ kind: 'timeout' })),
      externalPromise.then((): { kind: 'external' } => ({ kind: 'external' })),
    ])
    if (finished.kind === 'timeout' || timedOut) return { kind: 'unverified', code: 'timeout' }
    if (finished.kind === 'external' || signal.aborted) return { kind: 'cancelled' }
    if (finished.kind === 'result-error') return { kind: 'unverified', code: 'request-failed' }
    const stop = subagentStopKind(finished.value)
    if (stop === 'max-tokens') return { kind: 'unverified', code: 'truncated-output' }
    if (stop === 'aborted') {
      return signal.aborted ? { kind: 'cancelled' } : { kind: 'unverified', code: 'request-failed' }
    }
    if (stop !== 'completed') return { kind: 'unverified', code: 'request-failed' }
    const parsed = parseVerdict(
      subagentOutputText(finished.value),
      new Set(snapshot.evidence.map((record) => record.id)),
    )
    if (!parsed.ok) return { kind: 'unverified', code: parsed.code }
    return { kind: 'verdict', verdict: enforceTestGate(parsed.verdict, snapshot) }
  } catch {
    return signal.aborted
      ? { kind: 'cancelled' }
      : { kind: 'unverified', code: timedOut ? 'timeout' : 'request-failed' }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    if (detachChildEvents !== undefined) {
      try {
        detachChildEvents()
      } catch {
        // Cleanup failures are contained.
      }
    }
    if (activation !== undefined) await disposeSubagentQuietly(activation)
  }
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
  const repairCollectors = new Map<
    string,
    {
      turn: number
      report: ActivityReporter
      collector: ReturnType<typeof createActivityCollector>
    }
  >()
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
            verify: (snapshot, signal, timeoutMs, report) => {
              repairCollectors.delete(sessionId)
              return verifyWithHost(ctx, agent, snapshot, signal, timeoutMs, report)
            },
            steer: (text, report) => {
              if (!accepting || lifecycle.signal.aborted) {
                throw new Error('fortisloop: plugin is unloading')
              }
              repairCollectors.set(sessionId, {
                turn: payload.turn,
                report,
                collector: createActivityCollector(),
              })
              try {
                agent.steer(makeSteerMessage(text))
              } catch (error) {
                repairCollectors.delete(sessionId)
                throw error
              }
            },
            isCurrent: () => {
              if (!accepting || lifecycle.signal.aborted) return false
              const currentSeq = Number(agent.session.seq)
              if (currentSeq === boundarySeq) return true
              // Starting the verifier subagent appends its catalog fact to the
              // parent session. That is our own bookkeeping, not new main-agent
              // activity, so tolerate it without relaxing the boundary check
              // for any other event.
              if (currentSeq < boundarySeq) return false
              try {
                const added = (agent.session.snapshotEvents() as unknown as readonly EventLike[]).filter(
                  (event) => event.seq >= boundarySeq,
                )
                return added.length > 0 && added.every((event) => event.type === 'subagent/catalog')
              } catch {
                return false
              }
            },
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
        repairCollectors.delete(String(agent.session.id))
        controller.handleUserInput(String(agent.session.id))
      }
    })

    yield ctx.on('session/event', (session, event) => {
      const data = asRecord(event.data)
      const turn = typeof data?.['turn'] === 'number' ? data['turn'] : undefined
      const sessionId = String(session.id)
      const collector = repairCollectors.get(sessionId)
      if (collector !== undefined && turn === collector.turn) {
        try {
          for (const activity of collector.collector.consume(event as unknown as EventLike)) {
            collector.report(activity)
          }
        } catch {
          // Display-only activity collection must never affect the Host loop.
        }
      }
      if (turn === undefined) return
      if (event.type === 'turn/start') {
        repairCollectors.delete(sessionId)
        controller.handleTurnStart(sessionId, turn)
      } else if (event.type === 'turn/end') {
        repairCollectors.delete(sessionId)
        controller.handleTurnEnd(sessionId, turn)
      }
    })

    yield ctx.on('agent/disposed', ({ agent }) => {
      repairCollectors.delete(String(agent.session.id))
      controller.handleSessionDisposed(String(agent.session.id))
    })

    yield ctx.on('session/disposed', (session) => {
      repairCollectors.delete(String(session.id))
      controller.handleSessionDisposed(String(session.id))
    })

    yield async () => {
      accepting = false
      lifecycle.abort(new Error('fortisloop: plugin unloaded'))
      controller.dispose()
      repairCollectors.clear()
      await Promise.allSettled([...active])
    }
  }, 'fortisloop lifecycle')

  registerStatusRoute(ctx, controller)
}
