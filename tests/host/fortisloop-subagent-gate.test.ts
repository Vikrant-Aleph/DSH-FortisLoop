/**
 * Real DeepSeek Harness integration for the passive multi-Agent gate:
 * - the production AgentLoop and SubagentRuntime come from the official testkit
 *   and the real subagent/spawn-in-process plugins;
 * - our scripts register only a fake LlmAdapter (the sole mock);
 * - the plugin entry is imported from the packed npm tarball;
 * - root Agents, background child Agents, real DSH settlement notices, and
 *   verifier child Agents all run in the real Host, not as pure-function stubs.
 */

import fs from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as subagentPlugin from '@deepseek-ai/dsh-subagent'
import * as spawnSubagentPlugin from '@deepseek-ai/dsh-subagent-spawn-in-process'
import type { VerificationResult } from '../../src/core/types.js'
import { MemorySessionPersistence } from './memory-session-persistence.js'
import { loadPackedPlugin, type PackedPlugin } from './packed-plugin.js'
import { provideStoredSessionQuery } from './session-query-fixture.js'

const PROVIDER = 'fortisloop-test'
const MODEL = 'scripted-model'
const VERIFICATION_FENCE = '<fortisloop-verification-input>'

const PASS_RESULT: VerificationResult = {
  verdict: 'PASS',
  summary: '脚本化验收通过。',
  evidence: ['脚本化证据满足用户要求。'],
  issues: [],
  clarifications: [],
}

function requirementView(
  requirements: readonly { text: string; context?: string }[] | undefined,
): { text: string; context?: string }[] {
  return (requirements ?? []).map(({ text, context }) => ({
    text,
    ...(context === undefined ? {} : { context }),
  }))
}

const textStream = (value: string): AsyncIterable<StreamChunk> =>
  (async function* () {
    for (let index = 0; index < value.length; index += 19) {
      yield { type: 'text-delta', index: 0, text: value.slice(index, index + 19) } satisfies StreamChunk
    }
    yield {
      type: 'usage',
      usage: { inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 0, outputTokens: 5 },
    } satisfies StreamChunk
    yield { type: 'finish', reason: { kind: 'stop' } } satisfies StreamChunk
  })()

function messageModelText(message: unknown): string {
  const content = (message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) =>
      block !== null && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string'
        ? (block as { text: string }).text
        : '',
    )
    .filter((text) => text.length > 0)
    .join('\n')
}

/** Every message text actually sent in one assembled LLM request. */
function requestModelText(options: GenerateOptions): string {
  return [options.system ?? '', ...(options.messages as readonly unknown[]).map(messageModelText)]
    .filter((text) => text.length > 0)
    .join('\n')
}

interface ReviewInput {
  requirements: { text: string; context?: string }[]
  priorClarifications?: unknown[]
  assistantResponse: string
  artifacts?: { path: string; content: string; truncated?: boolean }[]
  objectiveEvidence: {
    tool: string
    call: string
    ok: boolean
    change: boolean
    test: boolean
    testOutcome: string | null
    output: string
  }[]
}

function reviewInputFromCall(options: GenerateOptions): ReviewInput {
  const text = options.messages
    .flatMap((message) => (message as { content?: readonly { type: string; text?: string }[] }).content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
  const match = /<fortisloop-verification-input>\n([\s\S]*?)\n<\/fortisloop-verification-input>/.exec(text)
  if (match?.[1] === undefined)
    throw new Error('FortisLoop review request did not contain the verification input fence')
  return JSON.parse(match[1]) as ReviewInput
}

function isSubagentNoticeSource(kind: unknown): boolean {
  return kind === 'subagent-settled' || kind === 'agent-message'
}

/** User-role subagent settlement/agent messages actually present in one request. */
function subagentNoticeTexts(options: GenerateOptions): string[] {
  return (options.messages as readonly unknown[])
    .filter(
      (message) =>
        (message as { role?: unknown } | undefined)?.role === 'user' &&
        isSubagentNoticeSource((message as { source?: { kind?: unknown } } | undefined)?.source?.kind),
    )
    .map(messageModelText)
    .filter((text) => text.length > 0)
}

function assistantTexts(agent: Agent): string[] {
  return agent.session
    .snapshotEvents()
    .filter((event) => event.type === 'assistant/message')
    .map((event) => messageModelText((event.data as { message?: unknown } | undefined)?.message))
    .filter((text) => text.length > 0)
}

/**
 * Every real root reply must be present in chronological order, with the latest
 * reply as the final content. The wrapper separator is intentionally not fixed.
 */
function expectAssistantResponsesInOrder(actual: unknown, responses: readonly string[]): void {
  expect(typeof actual).toBe('string')
  if (typeof actual !== 'string') return
  let cursor = 0
  for (const response of responses) {
    const at = actual.indexOf(response, cursor)
    expect(at, `assistantResponse is missing the root reply: ${response}`).toBeGreaterThanOrEqual(0)
    if (at < 0) return
    cursor = at + response.length
  }
  expect(actual.slice(cursor).trim()).toBe('')
}

function turnEnds(agent: Agent): { turn: number | undefined; reason: string | undefined }[] {
  return agent.session
    .snapshotEvents()
    .filter((event) => event.type === 'turn/end')
    .map((event) => {
      const data = event.data as { turn?: number; reason?: { kind?: string } }
      return { turn: data.turn, reason: data.reason?.kind }
    })
}

function sendUser(agent: Agent, text: string): void {
  agent.followup(
    createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    }),
  )
}

/** A one-shot gate that holds a model stream until the test releases it. */
function createGate(): { promise: Promise<void>; open: () => void } {
  let open: (() => void) | undefined
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open: () => open?.() }
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('aborted')
}

/** Wait for a test gate, but reject promptly when the real Host aborts the call. */
function waitWithAbort(promise: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return promise
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => reject(abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

/** A held scripted text response that respects the Host abort signal. */
function heldText(
  release: Promise<void>,
  value: string,
  signal: AbortSignal | undefined,
): AsyncIterable<StreamChunk> {
  return (async function* () {
    await waitWithAbort(release, signal)
    yield* textStream(value)
  })()
}

type ModelRouteKind = 'root' | 'review' | 'child'

type RouteHandler = (
  options: GenerateOptions,
  route: ModelRouteKind,
  index: number,
  sessionId: string,
) => AsyncIterable<StreamChunk>

/**
 * Route scripted responses by real Session identity / request purpose. Review
 * and verifier-child sessions are allocated by the production Host, so review
 * requests are identified by the real verification fence in their prompt.
 */
class GateModelAdapter extends LlmAdapter {
  readonly rootCalls: GenerateOptions[] = []
  readonly reviewCalls: GenerateOptions[] = []
  readonly childCalls = new Map<string, GenerateOptions[]>()
  /** Synchronous handler failures, surfaced by waitFor instead of a vague timeout. */
  readonly unexpected: string[] = []

  constructor(
    private readonly rootId: string,
    private readonly handler: RouteHandler,
  ) {
    super()
  }

  override stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const sessionId = String(options.sessionId)
    let route: ModelRouteKind
    let index: number
    if (requestModelText(options).includes(VERIFICATION_FENCE)) {
      route = 'review'
      index = this.reviewCalls.length
      this.reviewCalls.push(options)
    } else if (sessionId === this.rootId) {
      route = 'root'
      index = this.rootCalls.length
      this.rootCalls.push(options)
    } else {
      route = 'child'
      let calls = this.childCalls.get(sessionId)
      if (calls === undefined) {
        calls = []
        this.childCalls.set(sessionId, calls)
      }
      index = calls.length
      calls.push(options)
    }
    try {
      return this.handler(options, route, index, sessionId)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.unexpected.push(`${route}[${index}] ${sessionId}: ${message}`)
      const failure = error instanceof Error ? error : new Error(String(error))
      return {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(failure),
        }),
      }
    }
  }
}

/** Bounded wait for a real Host state transition (tests only; never production). */
async function waitFor(
  adapter: GateModelAdapter,
  condition: () => boolean,
  description: string,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (adapter.unexpected.length > 0) {
      throw new Error(`unexpected model request: ${adapter.unexpected.join('; ')}`)
    }
    if (condition()) return
    if (Date.now() >= deadline) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for ${description}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

interface LifecycleRecord {
  type: 'start' | 'end'
  id: string
  parentSessionId: string
  local: boolean
  runId: string
  stopReason?: string
}

interface CapturedRoute {
  path: string
  methods: readonly string[]
  requestBody?: string
  fetch: (request: Request) => Promise<Response>
}

interface ConnectionState {
  routes: CapturedRoute[]
  disposed: boolean
}

function provideFakeConnection(ctx: Context, state: ConnectionState): void {
  const service = {
    fetch: {
      register(route: CapturedRoute) {
        state.routes.push(route)
        return () => {
          state.disposed = true
        }
      },
    },
  }
  ;(ctx as unknown as { provide(name: string, value: unknown): unknown }).provide('connection', service)
}

async function disposeContext(ctx: Context): Promise<void> {
  await (ctx as unknown as { fiber: { dispose: () => Promise<void> } }).fiber.dispose()
}

interface StatusSnapshot {
  state: string
  turn: number
  detail?: string
}

interface StatusResponse {
  status: StatusSnapshot | null
  history: StatusSnapshot[]
}

async function fetchStatus(
  connection: ConnectionState,
  sessionId: string,
  turn?: number,
): Promise<StatusResponse> {
  const route = connection.routes.find((candidate) => candidate.path === '/api/fortisloop.status')
  if (route === undefined) throw new Error('FortiLoop status route was not registered')
  const params = new URLSearchParams({ sessionId })
  if (turn !== undefined) params.set('turn', String(turn))
  const response = await route.fetch(
    new Request(`http://fortisloop.test/api/fortisloop.status?${params.toString()}`),
  )
  return (await response.json()) as StatusResponse
}

interface GateRuntime {
  ctx: Context
  adapter: GateModelAdapter
  root: Agent
  logs: string[]
  lifecycle: LifecycleRecord[]
  connection: ConnectionState
}

async function createRuntime(rootId: string, handler: RouteHandler): Promise<GateRuntime> {
  const ctx = new Context()
  const logs: string[] = []
  ctx.logger.exporter({
    export(message) {
      logs.push(message.args.map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' '))
    },
  })
  try {
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    // DSH local parent-delivered subagents require the public sessionPersistence
    // seam; the test mounts its own in-memory backend (no production backend is
    // a direct dependency of this repository).
    await ctx.plugin(MemorySessionPersistence)
    const adapter = new GateModelAdapter(rootId, handler)
    ctx.llm.registerAdapter([PROVIDER], adapter)
    const lifecycle: LifecycleRecord[] = []
    ctx.on('subagent/start', (info) => {
      lifecycle.push({
        type: 'start',
        id: String(info.id),
        parentSessionId: String(info.parentSessionId),
        local: info.local,
        runId: String(info.runId),
      })
    })
    ctx.on('subagent/end', (info) => {
      lifecycle.push({
        type: 'end',
        id: String(info.id),
        parentSessionId: String(info.parentSessionId),
        local: info.local,
        runId: String(info.runId),
        stopReason: String(info.stopReason),
      })
    })
    await ctx.plugin(subagentPlugin.default as never, undefined as never)
    await ctx.plugin(spawnSubagentPlugin as never, undefined as never)
    const connection: ConnectionState = { routes: [], disposed: false }
    provideFakeConnection(ctx, connection)
    // Real Host compositions include a session query service; it lets
    // listDescendants() read historical child catalogs after a child settles.
    provideStoredSessionQuery(ctx)
    await ctx.plugin(packed.module as never, undefined as never)
    const harness = await mountAgentLoopTestHarness(ctx)
    const root = await harness.create(
      brandString<SessionId>(rootId),
      { provider: PROVIDER, model: MODEL },
      { cwd: process.cwd() },
    )
    return { ctx, adapter, root, logs, lifecycle, connection }
  } catch (error) {
    await disposeContext(ctx).catch(() => undefined)
    throw error
  }
}

async function disposeRuntime(runtime: GateRuntime): Promise<void> {
  await disposeContext(runtime.ctx)
}

const statusLogLines = (runtime: GateRuntime): string[] =>
  runtime.logs.filter((line) => line.startsWith('FortisLoop turn='))

const metricLogLines = (runtime: GateRuntime): string[] =>
  runtime.logs.filter((line) => line.startsWith('FortisLoop review metrics'))

const cacheSummaryLogLines = (runtime: GateRuntime): string[] =>
  runtime.logs.filter((line) => line.startsWith('FortisLoop review cache summary'))

function childAgentOf(runtime: GateRuntime, childId: string): Agent {
  const child = runtime.ctx.agents.get(brandString<SessionId>(childId))
  if (child === undefined) throw new Error(`real child Agent ${childId} is not registered`)
  return child
}

function startBackgroundChild(
  runtime: GateRuntime,
  childId: string,
  task: string,
  delivery: 'parent' | 'caller' = 'parent',
): Promise<Awaited<ReturnType<GateRuntime['ctx']['subagents']['startActivation']>>> {
  return runtime.ctx.subagents.startActivation({
    provider: 'spawn',
    label: `related work ${childId}`,
    childId: brandString<SessionId>(childId),
    parent: runtime.root,
    signal: new AbortController().signal,
    delivery,
    prompt: [{ type: 'text', text: task }],
  })
}

let packed: PackedPlugin

beforeAll(async () => {
  fs.mkdirSync('.tmp', { recursive: true })
  packed = await loadPackedPlugin()
  expect(packed.module.name).toBe('fortisloop')
})

afterAll(() => {
  packed.cleanup()
})

describe('packed plugin passive root gate in the real DSH Agent Loop', () => {
  it('A: a running background child defers the root stop with no verifier call/status/budget, then one review runs only after the root processes the settlement notice', async () => {
    const rootId = 'gate-root-background-child'
    const childId = 'related-child-alpha'
    const originalTask =
      '请让后台子 Agent 分析数据，并把整合后的结果总结给我。原本的用户要求：结论必须包含“子任务结果是 42”。'
    const childRelease = createGate()
    const noticeProcessing = createGate()
    let runtime: GateRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) return textStream('已安排后台子 Agent，等它完成后我会整合结果。')
          if (index === 1) {
            return heldText(
              noticeProcessing.promise,
              '已处理子任务通知并整合：子任务结果是 42。',
              options.signal,
            )
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childId) {
          if (index === 0)
            return heldText(childRelease.promise, '后台子任务完成：结果是 42。', options.signal)
          throw new Error(`unexpected child request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request for ${sessionId}`)
      })
      const { root, adapter } = runtime

      // Real DSH background child: local spawn child, parent delivery = DSH's own
      // subagent-settled notice wakes the root when it finishes.
      const activation = await startBackgroundChild(runtime, childId, '后台任务：核对并计算结果 42。')
      await waitFor(
        adapter,
        () => (adapter.childCalls.get(childId)?.length ?? 0) >= 1,
        'the real child model call',
      )
      expect(activation.childId).toBe(childId)

      sendUser(root, originalTask)
      await waitFor(adapter, () => adapter.rootCalls.length >= 1, 'the first root model call')
      await waitFor(
        adapter,
        () => turnEnds(root).length >= 1,
        'the first root stop to be deferred and the turn to end while the child is still running',
      )

      // The passive gate deferred: no verifier model call, no reviewing state/log,
      // no consumed verification attempt, and no status row for the root turn.
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(metricLogLines(runtime)).toEqual([])
      expect((await fetchStatus(runtime.connection, rootId, 1)).status).toBeNull()
      expect((await fetchStatus(runtime.connection, rootId)).status).toBeNull()
      expect(childAgentOf(runtime, childId).status).toBe('running')
      expect(runtime.lifecycle.filter((entry) => entry.id === childId).map((entry) => entry.type)).toEqual([
        'start',
      ])
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      // The child's own model request was real work, not a verification call.
      expect(requestModelText(adapter.childCalls.get(childId)![0]!)).not.toContain(VERIFICATION_FENCE)

      // Child finishes; only DSH's parent-delivery settlement notice wakes the root.
      childRelease.open()
      await activation.result
      await waitFor(
        adapter,
        () => adapter.rootCalls.length >= 2,
        'the settlement-notice-driven root request (held while the root processes it)',
      )
      expect(turnEnds(root)).toHaveLength(1)
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      const noticeCall = adapter.rootCalls[1]!
      const notices = subagentNoticeTexts(noticeCall)
      expect(notices).toHaveLength(1)
      expect(notices.join('\n')).toContain('后台子任务完成：结果是 42。')
      // Still no verification while the root is merely handling the notice.
      expect(adapter.reviewCalls).toHaveLength(0)
      expect((await fetchStatus(runtime.connection, rootId)).status).toBeNull()

      // Root integration finishes; its own stop now sees only a settled tree.
      noticeProcessing.open()
      await waitFor(adapter, () => turnEnds(root).length >= 2, 'the root integration turn to finish')
      await waitFor(
        adapter,
        () => runtime!.logs.some((line) => line.includes('state=passed')),
        'the single PASS review to be published',
      )

      expect(adapter.rootCalls).toHaveLength(2)
      expect(adapter.reviewCalls).toHaveLength(1)
      const reviewCall = adapter.reviewCalls[0]!
      const reviewSessionId = String(reviewCall.sessionId)
      expect(reviewSessionId).not.toBe(rootId)
      expect(reviewSessionId).not.toBe(childId)
      expect(reviewCall.signal?.aborted).toBe(false)
      const reviewInput = reviewInputFromCall(reviewCall)
      // The settlement notice is not a new user requirement; the snapshot is still
      // anchored on the original user task.
      expect(requirementView(reviewInput.requirements)).toEqual([{ text: originalTask }])
      const expectedRootReplies = [
        '已安排后台子 Agent，等它完成后我会整合结果。',
        '已处理子任务通知并整合：子任务结果是 42。',
      ]
      expectAssistantResponsesInOrder(reviewInput.assistantResponse, expectedRootReplies)
      expect(Object.hasOwn(reviewInput, 'deliverable')).toBe(false)
      expect(reviewInput.objectiveEvidence).toEqual([])
      expect(JSON.stringify(reviewInput)).not.toContain('subagent-settled')

      // Every root answer in the task turn, ending with the integrated result,
      // is present in the real sent review input and in the root conversation.
      expect(assistantTexts(root)).toEqual(expectedRootReplies)
      // The deferral consumed no attempt: this is attempt 1 of the verifying turn.
      expect(metricLogLines(runtime)).toHaveLength(1)
      expect(metricLogLines(runtime)[0]).toContain('turn=2')
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      expect(cacheSummaryLogLines(runtime)).toHaveLength(1)
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=2 state=reviewing session=${rootId}`,
        `FortisLoop turn=2 state=passed session=${rootId}`,
      ])
      expect(turnEnds(root)).toEqual([
        { turn: 1, reason: 'completed' },
        { turn: 2, reason: 'completed' },
      ])
      expect((await fetchStatus(runtime.connection, rootId, 1)).status).toBeNull()
      expect((await fetchStatus(runtime.connection, rootId, 2)).status?.state).toBe('passed')
      // The verifier is a real spawned child: its own subagent/catalog + start/end
      // must be tolerated (self-excluded), or the PASS above could not be published.
      expect(
        root.session
          .snapshotEvents()
          .some(
            (event) =>
              event.type === 'subagent/catalog' &&
              String((event.data as { childId?: unknown }).childId) === reviewSessionId,
          ),
      ).toBe(true)
      const verifierLifecycle = runtime.lifecycle.filter((entry) => entry.id === reviewSessionId)
      expect(verifierLifecycle.map((entry) => entry.type)).toEqual(['start', 'end'])
      expect(verifierLifecycle.every((entry) => entry.parentSessionId === rootId && entry.local)).toBe(true)
      const childLifecycle = runtime.lifecycle.filter((entry) => entry.id === childId)
      expect(childLifecycle.map((entry) => entry.type)).toEqual(['start', 'end'])
      expect(childLifecycle.every((entry) => entry.parentSessionId === rootId && entry.local)).toBe(true)
      expect(childLifecycle[1]?.stopReason).toBe('completed')
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('B: two related children settle into the same root turn and are processed once; the root stops once and exactly one overall review runs', async () => {
    const rootId = 'gate-root-two-children'
    const childA = 'related-child-a'
    const childB = 'related-child-b'
    const task = '请并行分析 A、B 两份结果，并在两者都完成后给出整合结论。'
    const releaseA = createGate()
    const releaseB = createGate()
    const holdRootStep = createGate()
    const holdFinalStep = createGate()
    let runtime: GateRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) return textStream('已安排两个后台子任务，等待它们都完成。')
          if (index === 1) {
            return heldText(holdRootStep.promise, '已收到第一个子任务的结果：A-OK。', options.signal)
          }
          if (index === 2) {
            return heldText(holdFinalStep.promise, '已整合两个子任务的结果：A-OK，B-OK。', options.signal)
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childA) {
          if (index === 0) return heldText(releaseA.promise, 'A 子任务结果：A-OK。', options.signal)
          throw new Error(`unexpected child A request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childB) {
          if (index === 0) return heldText(releaseB.promise, 'B 子任务结果：B-OK。', options.signal)
          throw new Error(`unexpected child B request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request for ${sessionId}`)
      })
      const { root, adapter } = runtime

      const activationA = await startBackgroundChild(runtime, childA, '后台任务 A：核对结果 A。')
      const activationB = await startBackgroundChild(runtime, childB, '后台任务 B：核对结果 B。')
      await waitFor(
        adapter,
        () =>
          (adapter.childCalls.get(childA)?.length ?? 0) >= 1 &&
          (adapter.childCalls.get(childB)?.length ?? 0) >= 1,
        'both real child model calls',
      )

      sendUser(root, task)
      await waitFor(adapter, () => adapter.rootCalls.length >= 1, 'the first root model call')
      await waitFor(
        adapter,
        () => turnEnds(root).length >= 1,
        'the first root turn end (both children running)',
      )
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])

      // First child settles and wakes the root; the root is held while handling it.
      releaseA.open()
      await activationA.result
      await waitFor(adapter, () => adapter.rootCalls.length >= 2, 'the root request for the first settlement')
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(turnEnds(root)).toHaveLength(1)
      expect(subagentNoticeTexts(adapter.rootCalls[1]!).join('\n')).toContain('A 子任务结果：A-OK。')
      expect(subagentNoticeTexts(adapter.rootCalls[1]!).join('\n')).not.toContain('B 子任务结果：B-OK。')

      // Second child settles while the root is still running: DSH steers the notice
      // into the root's next step. Both notices are processed in the same root turn.
      releaseB.open()
      await activationB.result
      expect(turnEnds(root)).toHaveLength(1)
      holdRootStep.open()
      await waitFor(
        adapter,
        () => adapter.rootCalls.length >= 3,
        'the root request with both settlement notices',
      )
      const mergedRequestText = subagentNoticeTexts(adapter.rootCalls[2]!).join('\n')
      expect(mergedRequestText).toContain('A 子任务结果：A-OK。')
      expect(mergedRequestText).toContain('B 子任务结果：B-OK。')
      expect(subagentNoticeTexts(adapter.rootCalls[2]!)).toHaveLength(2)
      // No verification happened after the first settlement was processed and no
      // intermediate turn-ending stop happened either.
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(turnEnds(root)).toHaveLength(1)

      holdFinalStep.open()
      await waitFor(adapter, () => turnEnds(root).length >= 2, 'the single root integration turn to finish')
      await waitFor(
        adapter,
        () => runtime!.logs.some((line) => line.includes('state=passed')),
        'the single PASS review to be published',
      )

      expect(adapter.rootCalls).toHaveLength(3)
      expect(adapter.reviewCalls).toHaveLength(1)
      expect(turnEnds(root)).toEqual([
        { turn: 1, reason: 'completed' },
        { turn: 2, reason: 'completed' },
      ])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=2 state=reviewing session=${rootId}`,
        `FortisLoop turn=2 state=passed session=${rootId}`,
      ])
      expect(metricLogLines(runtime)).toHaveLength(1)
      expect(metricLogLines(runtime)[0]).toContain('turn=2')
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      const reviewCall = adapter.reviewCalls[0]!
      expect(String(reviewCall.sessionId)).not.toBe(rootId)
      expect(String(reviewCall.sessionId)).not.toBe(childA)
      expect(String(reviewCall.sessionId)).not.toBe(childB)
      const input = reviewInputFromCall(reviewCall)
      expect(requirementView(input.requirements)).toEqual([{ text: task }])
      const expectedRootReplies = [
        '已安排两个后台子任务，等待它们都完成。',
        '已收到第一个子任务的结果：A-OK。',
        '已整合两个子任务的结果：A-OK，B-OK。',
      ]
      expectAssistantResponsesInOrder(input.assistantResponse, expectedRootReplies)
      expect(Object.hasOwn(input, 'deliverable')).toBe(false)
      expect(assistantTexts(root)).toEqual(expectedRootReplies)
      expect((await fetchStatus(runtime.connection, rootId, 2)).status?.state).toBe('passed')
      // Two real child activations, one root PASS review with its verifier child,
      // and no review call on any child's own turn-stopping.
      expect(runtime.lifecycle.filter((entry) => entry.type === 'start')).toHaveLength(3)
      expect(runtime.lifecycle.filter((entry) => entry.type === 'end')).toHaveLength(3)
      expect(runtime.lifecycle.filter((entry) => entry.id === childA).map((entry) => entry.type)).toEqual([
        'start',
        'end',
      ])
      expect(runtime.lifecycle.filter((entry) => entry.id === childB).map((entry) => entry.type)).toEqual([
        'start',
        'end',
      ])
      const reviewIndexInLifecycle = runtime.lifecycle.findIndex(
        (entry) => entry.id === String(reviewCall.sessionId) && entry.type === 'start',
      )
      expect(reviewIndexInLifecycle).toBeGreaterThan(-1)
      // Both child ends happened before the verifier ever started.
      for (const child of [childA, childB]) {
        const endIndex = runtime.lifecycle.findIndex((entry) => entry.id === child && entry.type === 'end')
        expect(endIndex).toBeGreaterThan(-1)
        expect(endIndex).toBeLessThan(reviewIndexInLifecycle)
      }
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('C: a real related child starting during an in-flight verification aborts that review, drops its verdict, and the root re-verifies after processing the new result', async () => {
    const rootId = 'gate-root-invalidate'
    const lateChildId = 'related-late-child'
    const task = '请分析当前功能是否正常，并给出最终结论。'
    const firstReviewRelease = createGate()
    const lateChildRelease = createGate()
    let runtime: GateRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) return textStream('初步结论：当前实现看起来正常。')
          if (index === 1) return textStream('已整合新子任务结果：LATE-OK。')
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'child' && sessionId === lateChildId) {
          if (index === 0)
            return heldText(lateChildRelease.promise, '新子任务结果：LATE-OK。', options.signal)
          throw new Error(`unexpected late child request #${index + 1}`)
        }
        if (route === 'review') {
          // The first verifier holds its scripted PASS until after the new child
          // has already invalidated the review.
          if (index === 0)
            return heldText(firstReviewRelease.promise, JSON.stringify(PASS_RESULT), options.signal)
          if (index === 1) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request for ${sessionId}`)
      })
      const { root, adapter } = runtime

      sendUser(root, task)
      await waitFor(adapter, () => adapter.reviewCalls.length >= 1, 'the first held verifier request')
      const firstReview = adapter.reviewCalls[0]!
      expectAssistantResponsesInOrder(reviewInputFromCall(firstReview).assistantResponse, [
        '初步结论：当前实现看起来正常。',
      ])
      const firstSignal = firstReview.signal
      expect(firstSignal).toBeDefined()
      expect(firstSignal?.aborted).toBe(false)
      expect(turnEnds(root)).toHaveLength(0)
      expect((await fetchStatus(runtime.connection, rootId, 1)).status?.state).toBe('reviewing')
      expect(statusLogLines(runtime)).toEqual([`FortisLoop turn=1 state=reviewing session=${rootId}`])

      // Real DSH event while the verifier is held: creating a related local child
      // appends subagent/catalog to the root Session, which invalidates in-flight.
      const lateChild = await startBackgroundChild(
        runtime,
        lateChildId,
        '新子任务：给我一个新的结果 LATE-OK。',
      )
      await waitFor(adapter, () => firstSignal?.aborted === true, 'the in-flight verifier signal to abort')
      await waitFor(
        adapter,
        () => turnEnds(root).length >= 1,
        'the invalidated root turn to finish without publishing a verdict',
      )
      expect(adapter.reviewCalls).toHaveLength(1)
      const turnOneStatus = await fetchStatus(runtime.connection, rootId, 1)
      // In-progress status was cleared and no PASS/UNVERIFIED/INCOMPLETE published.
      expect(turnOneStatus.status).toBeNull()
      expect(turnOneStatus.history.map((entry) => entry.state)).toEqual(['reviewing'])
      expect(statusLogLines(runtime)).toEqual([`FortisLoop turn=1 state=reviewing session=${rootId}`])
      expect(metricLogLines(runtime)).toEqual([])

      // Releasing the old held result afterwards cannot publish anything: the real
      // Host already aborted that verification attempt.
      firstReviewRelease.open()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(adapter.reviewCalls).toHaveLength(1)
      expect(statusLogLines(runtime)).toEqual([`FortisLoop turn=1 state=reviewing session=${rootId}`])
      expect((await fetchStatus(runtime.connection, rootId, 1)).status).toBeNull()
      expect((await fetchStatus(runtime.connection, rootId, 1)).history.map((entry) => entry.state)).toEqual([
        'reviewing',
      ])

      // The new related child finishes; root handles the new evidence in a new turn,
      // then stops and is verified again with a fresh verifier.
      lateChildRelease.open()
      await lateChild.result
      await waitFor(
        adapter,
        () => adapter.rootCalls.length >= 2,
        'the root turn processing the new child result',
      )
      expect(subagentNoticeTexts(adapter.rootCalls[1]!).join('\n')).toContain('新子任务结果：LATE-OK。')
      await waitFor(adapter, () => turnEnds(root).length >= 2, 'the second root turn to finish')
      await waitFor(adapter, () => adapter.reviewCalls.length >= 2, 'the fresh second verifier request')
      await waitFor(
        adapter,
        () => runtime!.logs.some((line) => line.includes('state=passed')),
        'the PASS from the fresh second verifier',
      )

      expect(adapter.reviewCalls).toHaveLength(2)
      const secondReview = adapter.reviewCalls[1]!
      expect(String(secondReview.sessionId)).not.toBe(rootId)
      expect(String(secondReview.sessionId)).not.toBe(lateChildId)
      expect(String(secondReview.sessionId)).not.toBe(String(firstReview.sessionId))
      expect(secondReview.signal?.aborted).toBe(false)
      const input = reviewInputFromCall(secondReview)
      expect(requirementView(input.requirements)).toEqual([{ text: task }])
      const expectedRootReplies = ['初步结论：当前实现看起来正常。', '已整合新子任务结果：LATE-OK。']
      expectAssistantResponsesInOrder(input.assistantResponse, expectedRootReplies)
      expect(Object.hasOwn(input, 'deliverable')).toBe(false)
      expect(assistantTexts(root)).toEqual(expectedRootReplies)
      expect(turnEnds(root)).toEqual([
        { turn: 1, reason: 'completed' },
        { turn: 2, reason: 'completed' },
      ])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=2 state=reviewing session=${rootId}`,
        `FortisLoop turn=2 state=passed session=${rootId}`,
      ])
      expect((await fetchStatus(runtime.connection, rootId, 2)).status?.state).toBe('passed')
      expect((await fetchStatus(runtime.connection, rootId, 2)).history.map((entry) => entry.state)).toEqual([
        'reviewing',
        'passed',
      ])
      expect(metricLogLines(runtime)).toHaveLength(1)
      expect(metricLogLines(runtime)[0]).toContain('turn=2')
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      // Both verifier activations were real local subagents of this root; the first
      // one was aborted and settled without contributing any verdict.
      const firstLifecycle = runtime.lifecycle.filter((entry) => entry.id === String(firstReview.sessionId))
      expect(firstLifecycle.map((entry) => entry.type)).toEqual(['start', 'end'])
      expect(firstLifecycle.every((entry) => entry.parentSessionId === rootId)).toBe(true)
      const secondLifecycle = runtime.lifecycle.filter((entry) => entry.id === String(secondReview.sessionId))
      expect(secondLifecycle.map((entry) => entry.type)).toEqual(['start', 'end'])
      expect(
        runtime.lifecycle.filter((entry) => entry.id === lateChildId).map((entry) => entry.type),
      ).toEqual(['start', 'end'])
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('D: a real idle resident child with parked inbox input is waiting, not work, so the root stop is verified without hanging', async () => {
    const rootId = 'gate-root-idle-resident'
    const idleChildId = 'related-idle-resident'
    const task = '请确认后台驻留任务只是在等待输入，不要等待它完成，直接给出最终答复。'
    const rootRelease = createGate()
    const childRelease = createGate()
    let runtime: GateRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) {
            return heldText(
              rootRelease.promise,
              '已确认后台驻留任务只是驻留等待输入，现在给出最终答复。',
              options.signal,
            )
          }
          return textStream('收尾：驻留任务已释放。')
        }
        if (route === 'child' && sessionId === idleChildId) {
          if (index === 0) return heldText(childRelease.promise, '不应作为完成结果。', options.signal)
          throw new Error(`unexpected resident child request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream(JSON.stringify(PASS_RESULT))
          return textStream(JSON.stringify(PASS_RESULT))
        }
        throw new Error(`unexpected ${route} request for ${sessionId}`)
      })
      const { root, adapter } = runtime

      sendUser(root, task)
      await waitFor(adapter, () => adapter.rootCalls.length >= 1, 'the held first root model call')

      const activation = await startBackgroundChild(runtime, idleChildId, '驻留任务：先执行一轮。')
      await waitFor(
        adapter,
        () => (adapter.childCalls.get(idleChildId)?.length ?? 0) >= 1,
        'the real resident child model call',
      )
      const child = childAgentOf(runtime, idleChildId)
      // Queue real next-turn input, then cancel only the active turn while keeping
      // the queued inbox: DSH keeps this child resident and idle (waiting input).
      child.followup(
        createUserMessage({
          content: [{ type: 'text', text: '排队等待输入：稍后再处理这条消息。' }],
          source: { kind: 'user' },
        }),
      )
      expect(child.inbox.nextTurn.length).toBeGreaterThan(0)
      let activationSettled = false
      void activation.result.then(
        () => {
          activationSettled = true
        },
        () => {
          activationSettled = true
        },
      )
      child.cancel({ kind: 'user' }, { keepInbox: true })
      await child.whenIdle()
      expect(child.status).toBe('idle')
      expect(child.inbox.nextTurn.length).toBeGreaterThan(0)
      // Real residency: the child Agent is still registered, its activation has not
      // ended, and the durable catalog makes it a related descendant.
      expect(childAgentOf(runtime, idleChildId)).toBe(child)
      expect(activationSettled).toBe(false)
      const descendants = await runtime.ctx.subagents.listDescendants(brandString<SessionId>(rootId))
      expect(descendants.some((row) => String(row.id) === idleChildId)).toBe(true)
      expect(
        runtime.lifecycle.filter((entry) => entry.id === idleChildId).map((entry) => entry.type),
      ).toEqual(['start'])

      // Root now stops while the real idle resident child is still an active run,
      // but it only waits with parked input: the gate must allow verification.
      rootRelease.open()
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the root turn to stop and finish')
      await waitFor(
        adapter,
        () => adapter.reviewCalls.length >= 1,
        'the verifier request despite the idle resident',
      )
      await waitFor(
        adapter,
        () => runtime!.logs.some((line) => line.includes('state=passed')),
        'the PASS review with an idle resident child',
      )
      expect(adapter.reviewCalls).toHaveLength(1)
      const reviewCall = adapter.reviewCalls[0]!
      expect(String(reviewCall.sessionId)).not.toBe(idleChildId)
      const input = reviewInputFromCall(reviewCall)
      expect(requirementView(input.requirements)).toEqual([{ text: task }])
      const expectedRootReplies = ['已确认后台驻留任务只是驻留等待输入，现在给出最终答复。']
      expectAssistantResponsesInOrder(input.assistantResponse, expectedRootReplies)
      expect(Object.hasOwn(input, 'deliverable')).toBe(false)
      expect(assistantTexts(root)).toEqual(expectedRootReplies)
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      // Still resident/not ended even after verification: it never blocked the gate.
      expect(activationSettled).toBe(false)
      expect(
        runtime.lifecycle.filter((entry) => entry.id === idleChildId).map((entry) => entry.type),
      ).toEqual(['start'])
      // The verifier child was real and its own catalog/run was self-excluded.
      expect(
        runtime.lifecycle
          .filter((entry) => entry.id === String(reviewCall.sessionId))
          .map((entry) => entry.type),
      ).toEqual(['start', 'end'])

      // Explicit teardown of the parked resident child; its later settlement (if any)
      // may wake the root, and the scripted handler tolerates that cleanup turn.
      await activation.dispose()
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('E: a related child finishing its own turn with caller delivery never triggers verification; only a root stop can', async () => {
    const rootId = 'gate-root-quiet'
    const childId = 'related-child-caller'
    let runtime: GateRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (_options, route, index, sessionId) => {
        if (route === 'child' && sessionId === childId) {
          if (index === 0) return textStream('子任务完成：只汇报，不触发任何验收。')
          throw new Error(`unexpected child request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter } = runtime

      const activation = await startBackgroundChild(
        runtime,
        childId,
        '子任务：直接完成并汇报结果。',
        'caller',
      )
      const result = await activation.result
      expect(result.stopReason).toBe('completed')
      await waitFor(
        adapter,
        () => runtime!.lifecycle.some((entry) => entry.id === childId && entry.type === 'end'),
        'the real child activation to end',
      )

      // The child's own turn-stopping ran above (it had to finish to settle). If a
      // non-root stop were treated as eligible, a review call / status would exist.
      expect(adapter.rootCalls).toHaveLength(0)
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(metricLogLines(runtime)).toEqual([])
      expect(turnEnds(root)).toEqual([])
      const rootStatus = await fetchStatus(runtime.connection, rootId)
      const childStatus = await fetchStatus(runtime.connection, childId)
      expect(rootStatus).toEqual({ status: null, history: [] })
      expect(childStatus).toEqual({ status: null, history: [] })
      expect(runtime.lifecycle.filter((entry) => entry.id === childId).map((entry) => entry.type)).toEqual([
        'start',
        'end',
      ])
      // Only the child was ever started; no verifier child was ever spawned.
      expect(runtime.lifecycle.filter((entry) => entry.type === 'start')).toHaveLength(1)
      expect(adapter.childCalls.has(childId)).toBe(true)
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('F: after one of two related children settles and its notice is processed, a root stop still defers while the other child runs; only the stable stop is reviewed once', async () => {
    const rootId = 'gate-root-sequential'
    const childA = 'sequential-child-a'
    const childB = 'sequential-child-b'
    const task = '请等待两个后台子任务先后分析完成，等两者都结束后再给出整合结论。'
    const releaseA = createGate()
    const releaseB = createGate()
    const holdFinalRoot = createGate()
    let runtime: GateRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) return textStream('已安排两个后台子任务，等待它们完成。')
          if (index === 1) return textStream('已收到第一个子任务的结果：SEQ-A-OK；第二个仍在运行。')
          if (index === 2) {
            return heldText(
              holdFinalRoot.promise,
              '已整合两个先后完成的结果：SEQ-A-OK，SEQ-B-OK。',
              options.signal,
            )
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childA) {
          if (index === 0) return heldText(releaseA.promise, 'SEQ-A-OK', options.signal)
          throw new Error(`unexpected child A request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childB) {
          if (index === 0) return heldText(releaseB.promise, 'SEQ-B-OK', options.signal)
          throw new Error(`unexpected child B request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request for ${sessionId}`)
      })
      const { root, adapter } = runtime

      const activationA = await startBackgroundChild(runtime, childA, '后台任务 A：先完成。')
      const activationB = await startBackgroundChild(runtime, childB, '后台任务 B：后完成。')
      await waitFor(
        adapter,
        () =>
          (adapter.childCalls.get(childA)?.length ?? 0) >= 1 &&
          (adapter.childCalls.get(childB)?.length ?? 0) >= 1,
        'both real sequential child model calls',
      )
      sendUser(root, task)
      await waitFor(adapter, () => adapter.rootCalls.length >= 1, 'the first root model call')
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the first deferred root turn end')

      // Child A settles; root processes it and stops again while child B is running.
      releaseA.open()
      await activationA.result
      await waitFor(adapter, () => adapter.rootCalls.length >= 2, 'the root request for the A settlement')
      expect(subagentNoticeTexts(adapter.rootCalls[1]!).join('\n')).toContain('SEQ-A-OK')
      await waitFor(adapter, () => turnEnds(root).length >= 2, 'the second root turn end')
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(metricLogLines(runtime)).toEqual([])
      expect(childAgentOf(runtime, childB).status).toBe('running')
      expect(turnEnds(root).map((entry) => entry.turn)).toEqual([1, 2])
      expect((await fetchStatus(runtime.connection, rootId)).status).toBeNull()
      expect(runtime.lifecycle.filter((entry) => entry.id === childB).map((entry) => entry.type)).toEqual([
        'start',
      ])

      // Child B settles after the root processed A: the root integrates both and
      // stops on a stable tree; exactly one verification runs on this turn.
      releaseB.open()
      await activationB.result
      await waitFor(
        adapter,
        () => adapter.rootCalls.length >= 3,
        'the root request processing the B settlement',
      )
      expect(subagentNoticeTexts(adapter.rootCalls[2]!).join('\n')).toContain('SEQ-B-OK')
      // Still no verification while the root is only preparing its final answer
      // on the turn that saw child B settle.
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(turnEnds(root)).toHaveLength(2)
      holdFinalRoot.open()
      await waitFor(adapter, () => turnEnds(root).length >= 3, 'the third root turn end')
      await waitFor(
        adapter,
        () => runtime!.logs.some((line) => line.includes('state=passed')),
        'the single PASS review on the final stable turn',
      )
      expect(adapter.rootCalls).toHaveLength(3)
      expect(adapter.reviewCalls).toHaveLength(1)
      expect(turnEnds(root)).toEqual([
        { turn: 1, reason: 'completed' },
        { turn: 2, reason: 'completed' },
        { turn: 3, reason: 'completed' },
      ])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=3 state=reviewing session=${rootId}`,
        `FortisLoop turn=3 state=passed session=${rootId}`,
      ])
      expect(metricLogLines(runtime)).toHaveLength(1)
      expect(metricLogLines(runtime)[0]).toContain('turn=3')
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      const reviewCall = adapter.reviewCalls[0]!
      const input = reviewInputFromCall(reviewCall)
      expect(requirementView(input.requirements)).toEqual([{ text: task }])
      const expectedRootReplies = [
        '已安排两个后台子任务，等待它们完成。',
        '已收到第一个子任务的结果：SEQ-A-OK；第二个仍在运行。',
        '已整合两个先后完成的结果：SEQ-A-OK，SEQ-B-OK。',
      ]
      expectAssistantResponsesInOrder(input.assistantResponse, expectedRootReplies)
      expect(Object.hasOwn(input, 'deliverable')).toBe(false)
      expect(assistantTexts(root)).toEqual(expectedRootReplies)
      expect((await fetchStatus(runtime.connection, rootId, 2)).status).toBeNull()
      expect((await fetchStatus(runtime.connection, rootId, 3)).status?.state).toBe('passed')
      expect((await fetchStatus(runtime.connection, rootId, 3)).history.map((entry) => entry.state)).toEqual([
        'reviewing',
        'passed',
      ])
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })
})
