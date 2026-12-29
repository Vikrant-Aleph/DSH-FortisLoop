/**
 * Real DeepSeek Harness integration for FortisLoop's verify_task tool:
 * - the production AgentLoop and SubagentRuntime come from the official testkit
 *   and the real subagent/spawn-in-process plugins;
 * - the plugin entry is imported from the packed npm tarball and registers its
 *   raw tool through the real Host tools service;
 * - only the scripted LlmAdapter and local test tools are test doubles; real
 *   private in-memory Session persistence and the narrow session-query fixture
 *   supply the Host services that local DSH subagents require;
 * - the fake irreversible tool is a local fixture that only records execution.
 *   Nothing is published, deployed or sent over the network.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  LlmAdapter,
  createUserMessage,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type ReasoningEffortId,
  type StreamChunk,
  type ToolCallId,
} from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as subagentPlugin from '@deepseek-ai/dsh-subagent'
import * as spawnSubagentPlugin from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type {} from '@deepseek-ai/dsh-tools'
import type { VerificationResult } from '../../src/core/types.js'
import { MemorySessionPersistence } from './memory-session-persistence.js'
import { loadPackedPlugin, type PackedPlugin } from './packed-plugin.js'
import { provideStoredSessionQuery } from './session-query-fixture.js'

const PROVIDER = 'fortisloop-test'
const MODEL = 'scripted-model'
const ACTION_REVIEW_TOOL_NAME = 'verify_task'
const ACTION_REVIEW_MARKER = 'FortisLoop verification'
const VERIFICATION_FENCE = '<fortisloop-verification-input>'
const FAKE_IRREVERSIBLE_TOOL = 'publish_release_fixture'

const PASS_RESULT: VerificationResult = {
  verdict: 'PASS',
  summary: '脚本化验收通过：候选与要求一致。',
  evidence: ['脚本化证据显示用户要求与候选一致。'],
  issues: [],
  clarifications: [],
}

const PUBLISH_TASK =
  '请将 dsh-fortisloop@0.1.0-beta.6 发布到 npm；发布前必须先通过 verify_task 主动验收取得 PASS，未取得 PASS 前不得发布。'
const PUBLISH_FINAL_ANSWER = '已按主动验收 PASS 的候选执行发布（测试替身），任务完成。'

const INCOMPLETE_RESULT: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: '候选版本与当前包版本不一致，需要修正后重新送审。',
  evidence: ['候选写着 v9.9.9，但当前包版本是 0.1.0-beta.6。'],
  issues: [
    {
      type: 'incorrect',
      requirement: '发布候选必须与当前包版本一致。',
      finding: '候选版本 v9.9.9 与 package 版本 0.1.0-beta.6 不一致。',
      suggestion: '将候选改为 dsh-fortisloop@0.1.0-beta.6 后重新送审。',
    },
  ],
  clarifications: [],
}

const INCOMPLETE_TASK = '请发布 dsh-fortisloop@9.9.9 到 npm；发布前必须先调用 verify_task 主动验收取得 PASS。'
const INCOMPLETE_FINAL_ANSWER = '已收到 INCOMPLETE 反馈：候选未获批准，本次不执行发布。'

const ERROR_TASK = '请把 fortisloop-demo 部署到 staging；部署前必须先调用 verify_task 主动验收取得 PASS。'
const ERROR_FINAL_ANSWER = '验收工具报告错误，未获批准；本次不执行部署。'

const DEFER_TASK = '请等待后台子任务完成，再汇报结果，不要提前执行不可逆操作。'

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

type ScriptedStep =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; callId: string; name: string; args: Record<string, unknown> }

const toolCallStream = (step: Extract<ScriptedStep, { kind: 'tool' }>): AsyncIterable<StreamChunk> =>
  (async function* () {
    const id = brandString<ToolCallId>(step.callId)
    const args = JSON.stringify(step.args)
    yield { type: 'block-start', index: 0, blockType: 'tool-call' } satisfies StreamChunk
    for (let index = 0; index < args.length; index += 23) {
      yield {
        type: 'tool-call-delta',
        index: 0,
        id,
        name: step.name,
        argumentsDelta: args.slice(index, index + 23),
      } satisfies StreamChunk
    }
    yield {
      type: 'usage',
      usage: { inputTokens: 12, cacheReadTokens: 18, cacheWriteTokens: 0, outputTokens: 7 },
    } satisfies StreamChunk
    yield { type: 'finish', reason: { kind: 'tool-calls' } } satisfies StreamChunk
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

/** System-role text of one request, including in-history system update messages. */
function requestSystemText(options: GenerateOptions): string {
  return [
    options.system ?? '',
    ...(options.messages as readonly unknown[])
      .filter((message) => (message as { role?: unknown } | undefined)?.role === 'system')
      .map(messageModelText),
  ]
    .filter((text) => text.length > 0)
    .join('\n')
}

function requestedToolNames(options: GenerateOptions): string[] {
  return (options.tools ?? []).map((tool) => tool.name)
}

interface ToolResultView {
  readonly isError: boolean
  readonly text: string
}

/** The model-visible tool result carried by one assembled request. */
function toolResultInRequest(options: GenerateOptions, callId: string): ToolResultView | undefined {
  for (const raw of options.messages as readonly unknown[]) {
    if (raw === null || typeof raw !== 'object') continue
    const message = raw as {
      role?: unknown
      isError?: unknown
      toolCallId?: unknown
      source?: { callId?: unknown }
    }
    if (message.role !== 'tool') continue
    const id = message.toolCallId ?? message.source?.callId
    if (id === undefined || String(id) !== callId) continue
    return { isError: message.isError === true, text: messageModelText(raw) }
  }
  return undefined
}

interface ToolCallView {
  readonly name: string
  readonly callId: string
  readonly turn: number
  readonly step: number
  readonly seq: number
  readonly arguments: string
}

function toolCallViews(agent: Agent): ToolCallView[] {
  return agent.session
    .snapshotEvents()
    .filter((event) => event.type === 'tool/call')
    .map((event) => {
      const data = event.data as {
        name?: unknown
        callId?: unknown
        turn?: unknown
        step?: unknown
        arguments?: unknown
      }
      return {
        name: String(data.name),
        callId: String(data.callId),
        turn: Number(data.turn),
        step: Number(data.step),
        seq: Number(event.seq),
        arguments: String(data.arguments),
      }
    })
}

function toolResultView(agent: Agent, callId: string): (ToolResultView & { seq: number }) | undefined {
  for (const event of agent.session.snapshotEvents()) {
    if (event.type !== 'tool/result') continue
    const data = event.data as {
      message?: { toolCallId?: unknown; isError?: unknown; content?: unknown }
    }
    const message = data.message
    if (message === undefined || String(message.toolCallId ?? '') !== callId) continue
    return { isError: message.isError === true, text: messageModelText(message), seq: Number(event.seq) }
  }
  return undefined
}

function parsedVerifyResult(text: string): VerificationResult {
  const parsed: unknown = JSON.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`verify_task result was not a JSON object: ${text}`)
  }
  return parsed as VerificationResult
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

function pluginSteerMessages(agent: Agent): string[] {
  return agent.session
    .snapshotEvents()
    .filter(
      (event) =>
        event.type === 'user/message' &&
        (event.data as { source?: { kind?: unknown } }).source?.kind === 'fortisloop-review',
    )
    .map((event) => messageModelText(event.data))
}

function steerPresentInRequests(calls: readonly GenerateOptions[]): boolean {
  return calls.some((call) =>
    (call.messages as readonly unknown[]).some(
      (message) =>
        (message as { role?: unknown; source?: { kind?: unknown } } | undefined)?.role === 'user' &&
        (message as { source?: { kind?: unknown } }).source?.kind === 'fortisloop-review',
    ),
  )
}

interface ReviewInput {
  requirements: { id?: string; text: string; context?: string; source?: string }[]
  priorClarifications?: unknown[]
  assistantResponse: string
  pendingAction?: { description: string }
  scope?: {
    stage?: string
    operationKey?: string
    mode?: string
    requirementIds?: string[]
    focus?: { unresolved?: string[]; added?: string[]; affected?: string[] }
  }
  operationObservations?: { seq: number; callId: string }[]
  irreversible?: {
    required?: boolean
    executed?: boolean
    kinds?: string[]
    evidenceSeqs?: number[]
    summary?: string
  }
  workspaceChanges?: { path: string; change: string; diff?: string; digest?: string; truncated?: boolean }[]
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
class ActionModelAdapter extends LlmAdapter {
  readonly rootCalls: GenerateOptions[] = []
  readonly reviewCalls: GenerateOptions[] = []
  readonly childCalls = new Map<string, GenerateOptions[]>()
  /** Synchronous handler failures, surfaced by waitFor instead of a vague timeout. */
  readonly unexpected: string[] = []

  constructor(
    private readonly rootId: string,
    private readonly handler: RouteHandler,
    private readonly reasoningModels: readonly string[] = [],
  ) {
    super()
  }

  override resolveModel(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    if (this.reasoningModels.includes(model)) {
      return Promise.resolve({
        provider,
        id: model,
        name: model,
        reasoning: {
          efforts: [
            { id: brandString<ReasoningEffortId>('off'), name: 'Off' },
            { id: brandString<ReasoningEffortId>('low'), name: 'Low' },
            { id: brandString<ReasoningEffortId>('high'), name: 'High' },
          ],
          defaultEffort: brandString<ReasoningEffortId>('low'),
        },
      })
    }
    return super.resolveModel(provider, model, signal)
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
  adapter: ActionModelAdapter,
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
  code?: string
  trigger?: string
  callId?: string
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
  if (route === undefined) throw new Error('FortisLoop status route was not registered')
  const params = new URLSearchParams({ sessionId })
  if (turn !== undefined) params.set('turn', String(turn))
  const response = await route.fetch(
    new Request(`http://fortisloop.test/api/fortisloop.status?${params.toString()}`),
  )
  return (await response.json()) as StatusResponse
}

interface ActionRuntime {
  ctx: Context
  adapter: ActionModelAdapter
  root: Agent
  logs: string[]
  lifecycle: LifecycleRecord[]
  connection: ConnectionState
  /**
   * Ordered observations shared by the subagent lifecycle listeners and the
   * local fake irreversible tool, used only to assert real causal ordering.
   */
  order: string[]
}

function registerScriptedTools(ctx: Context, order: string[]): void {
  const write = defineContentToolFixture({
    name: 'write',
    description: 'Write a scripted test file.',
    parameters: {
      path: { type: 'string', required: true },
      content: { type: 'string', required: true },
    },
    execute: async (args) => [{ type: 'text', text: `Updated ${args.path}` }],
  })
  const pwsh = defineContentToolFixture({
    name: 'pwsh',
    description: 'Run one scripted PowerShell command (test fixture).',
    parameters: {
      command: { type: 'string', required: true },
    },
    execute: async (args) => [
      {
        type: 'text',
        text: args.command.includes('pnpm test')
          ? ' ✓ tests/cart.test.ts (5 tests)\n\n Test Files  1 passed (1)\n      Tests  5 passed (5)'
          : `ok: ${args.command}`,
      },
    ],
  })
  const publishRelease = defineContentToolFixture({
    name: FAKE_IRREVERSIBLE_TOOL,
    description: 'Test-only fake release publication. It never publishes anything.',
    parameters: {
      version: { type: 'string', required: true },
    },
    execute: async (args) => {
      order.push('fake-irreversible')
      return [
        {
          type: 'text',
          text: `FAKE PUBLISH EXECUTED FOR ${args.version} (test fixture; no real publish).`,
        },
      ]
    },
  })
  ctx.tools.register(write)
  ctx.tools.register(pwsh)
  ctx.tools.register(publishRelease)
}

interface RuntimeOptions {
  config?: {
    enabled?: boolean
    acceptanceModel?: { provider: string; model: string }
    acceptanceReasoningEffort?: string
  }
  reasoningModels?: readonly string[]
  rootReasoningEffort?: string
}

async function createRuntime(
  rootId: string,
  handler: RouteHandler,
  options: RuntimeOptions = {},
): Promise<ActionRuntime> {
  const config = options.config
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
    // seam; the test mounts its own in-memory backend. No production backend is
    // a direct dependency of this repository.
    await ctx.plugin(MemorySessionPersistence)
    const order: string[] = []
    registerScriptedTools(ctx, order)
    const adapter = new ActionModelAdapter(rootId, handler, options.reasoningModels ?? [])
    ctx.llm.registerAdapter([PROVIDER], adapter)
    const lifecycle: LifecycleRecord[] = []
    ctx.on('subagent/start', (info) => {
      const id = String(info.id)
      lifecycle.push({
        type: 'start',
        id,
        parentSessionId: String(info.parentSessionId),
        local: info.local,
        runId: String(info.runId),
      })
      order.push(`subagent:start:${id}`)
    })
    ctx.on('subagent/end', (info) => {
      const id = String(info.id)
      lifecycle.push({
        type: 'end',
        id,
        parentSessionId: String(info.parentSessionId),
        local: info.local,
        runId: String(info.runId),
        stopReason: String(info.stopReason),
      })
      order.push(`subagent:end:${id}`)
    })
    await ctx.plugin(subagentPlugin.default as never, undefined as never)
    await ctx.plugin(spawnSubagentPlugin as never, undefined as never)
    const connection: ConnectionState = { routes: [], disposed: false }
    provideFakeConnection(ctx, connection)
    // Real Host compositions include a session query service; it lets
    // listDescendants() read historical child catalogs after a child settles.
    provideStoredSessionQuery(ctx)
    if (config === undefined) {
      await ctx.plugin(packed.module as never, undefined as never)
    } else {
      await ctx.plugin(packed.module as never, config as never)
    }
    const harness = await mountAgentLoopTestHarness(ctx)
    const root = await harness.create(
      brandString<SessionId>(rootId),
      {
        provider: PROVIDER,
        model: MODEL,
        ...(options.rootReasoningEffort === undefined
          ? {}
          : { reasoningEffort: brandString<ReasoningEffortId>(options.rootReasoningEffort) }),
      },
      { cwd: process.cwd() },
    )
    return { ctx, adapter, root, logs, lifecycle, connection, order }
  } catch (error) {
    await disposeContext(ctx).catch(() => undefined)
    throw error
  }
}

async function disposeRuntime(runtime: ActionRuntime): Promise<void> {
  await disposeContext(runtime.ctx)
}

const statusLogLines = (runtime: ActionRuntime): string[] =>
  runtime.logs.filter((line) => line.startsWith('FortisLoop turn='))

const metricLogLines = (runtime: ActionRuntime): string[] =>
  runtime.logs.filter((line) => line.startsWith('FortisLoop review metrics'))

const cacheSummaryLogLines = (runtime: ActionRuntime): string[] =>
  runtime.logs.filter((line) => line.startsWith('FortisLoop review cache summary'))

function childAgentOf(runtime: ActionRuntime, childId: string): Agent {
  const child = runtime.ctx.agents.get(brandString<SessionId>(childId))
  if (child === undefined) throw new Error(`real child Agent ${childId} is not registered`)
  return child
}

function startBackgroundChild(
  runtime: ActionRuntime,
  childId: string,
  task: string,
  delivery: 'parent' | 'caller' = 'parent',
): Promise<Awaited<ReturnType<Context['subagents']['startActivation']>>> {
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
  packed = await loadPackedPlugin()
  expect(packed.module.name).toBe('fortisloop')
})

afterAll(() => {
  packed.cleanup()
})

describe('packed plugin verify_task tool in the real DSH Agent Loop', () => {
  it('registers the tool only for the main root Agent; background children, side chats and real verifier children keep other inherited tools without it', async () => {
    const rootId = 'action-root-visibility'
    const childId = 'action-bg-child-visibility'
    const sideId = 'action-side-chat-visibility'
    const task = '请完成一个只读检查并汇报。'
    const captured: {
      childAgent?: Agent
      childVisible?: string[]
      sideVisible?: string[]
      verifierVisible?: string[]
      verifierAgent?: Agent
    } = {}
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (_options, route, index, sessionId) => {
        const active = runtime
        if (active === undefined) throw new Error('runtime is not assigned yet')
        if (route === 'root') {
          if (index === 0) return textStream('主 Agent 已完成只读检查。')
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childId) {
          if (index === 0) {
            const child = childAgentOf(active, childId)
            captured.childAgent = child
            captured.childVisible = active.ctx.tools.getAll(child).map((tool) => tool.name)
            return toolCallStream({
              kind: 'tool',
              callId: 'child-inherited-pwsh',
              name: 'pwsh',
              args: { command: 'echo child-inherited-tool' },
            })
          }
          if (index === 1) {
            return toolCallStream({
              kind: 'tool',
              callId: 'child-control-attempt',
              name: ACTION_REVIEW_TOOL_NAME,
              args: {
                action: 'deploy service',
                target: 'visibility probe target',
                candidate: 'echo child-attempt-must-not-run',
              },
            })
          }
          if (index === 2) return textStream('后台子任务完成：继承工具可用，控制工具不可用。')
          throw new Error(`unexpected child request #${index + 1}`)
        }
        if (route === 'child' && sessionId === sideId) {
          if (index === 0) {
            const side = active.ctx.agents.get(brandString<SessionId>(sideId))
            if (side === undefined) throw new Error('real side-chat Agent is not registered')
            captured.sideVisible = active.ctx.tools.getAll(side).map((tool) => tool.name)
            return textStream('侧聊回答：这是一个产品名字。')
          }
          throw new Error(`unexpected side-chat request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) {
            const verifier = active.ctx.agents.get(brandString<SessionId>(sessionId))
            if (verifier === undefined) throw new Error('real verifier child Agent is not registered')
            captured.verifierAgent = verifier
            captured.verifierVisible = active.ctx.tools.getAll(verifier).map((tool) => tool.name)
            return textStream(JSON.stringify(PASS_RESULT))
          }
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter, ctx } = runtime

      const mainDeclared = ctx.tools.getAll(root).map((tool) => tool.name)
      for (const inherited of ['pwsh', 'write', FAKE_IRREVERSIBLE_TOOL]) {
        expect(mainDeclared).toContain(inherited)
      }
      expect(mainDeclared).toContain(ACTION_REVIEW_TOOL_NAME)
      expect(ctx.tools.get(ACTION_REVIEW_TOOL_NAME, root)).toBeDefined()

      // A real background child Agent and a real side-chat Agent exercise their
      // own model requests and visible declarations while the main Agent is idle.
      const activation = await startBackgroundChild(
        runtime,
        childId,
        '后台任务：先执行继承的工具，再尝试调用 FortisLoop 控制工具。',
        'caller',
      )
      const activationResult = await activation.result
      expect(activationResult.stopReason).toBe('completed')
      await waitFor(
        adapter,
        () => runtime!.lifecycle.some((entry) => entry.id === childId && entry.type === 'end'),
        'the real background child activation to end',
      )
      expect(runtime.order).toContain(`subagent:start:${childId}`)
      expect(runtime.order).toContain(`subagent:end:${childId}`)

      const childCalls = adapter.childCalls.get(childId) ?? []
      expect(childCalls).toHaveLength(3)
      for (const [callIndex, call] of childCalls.entries()) {
        const names = requestedToolNames(call)
        expect(names).not.toContain(ACTION_REVIEW_TOOL_NAME)
        for (const inherited of ['pwsh', 'write', FAKE_IRREVERSIBLE_TOOL]) {
          expect(names).toContain(inherited)
        }
        expect(requestSystemText(call)).not.toContain(ACTION_REVIEW_MARKER)
        // Later child requests legitimately carry the denied call's error text.
        if (callIndex === 0) {
          expect(requestModelText(call)).not.toContain(ACTION_REVIEW_TOOL_NAME)
        }
      }
      expect(captured.childVisible).toBeDefined()
      for (const inherited of ['pwsh', 'write', FAKE_IRREVERSIBLE_TOOL]) {
        expect(captured.childVisible).toContain(inherited)
      }
      expect(captured.childVisible).not.toContain(ACTION_REVIEW_TOOL_NAME)

      const child = captured.childAgent
      if (child === undefined) throw new Error('child Agent was not captured')
      const inheritedProbe = toolResultView(child, 'child-inherited-pwsh')
      expect(inheritedProbe?.isError).toBe(false)
      expect(inheritedProbe?.text).toContain('ok: echo child-inherited-tool')
      const rejectedControl = toolResultView(child, 'child-control-attempt')
      expect(rejectedControl?.isError).toBe(true)
      expect(rejectedControl?.text).toContain('only available to the main root Agent')
      expect(rejectedControl?.text).not.toContain('"verdict":"PASS"')
      expect(rejectedControl?.text).not.toContain('FortisLoop verification verdict')
      expect(
        toolCallViews(child).some(
          (call) => call.name === ACTION_REVIEW_TOOL_NAME && call.callId === 'child-control-attempt',
        ),
      ).toBe(true)
      // The rejected attempt started no verifier, status, metrics or working row.
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(metricLogLines(runtime)).toEqual([])
      expect(await fetchStatus(runtime.connection, rootId)).toEqual({ status: null, history: [] })
      expect(await fetchStatus(runtime.connection, childId)).toEqual({ status: null, history: [] })
      expect(runtime.order).not.toContain('fake-irreversible')

      const sideHandle = await ctx.agents.create({
        sessionId: brandString<SessionId>(sideId),
        agentOptions: { provider: PROVIDER, model: MODEL },
        meta: { cwd: process.cwd(), origin: 'side' },
      })
      sideHandle.agent.followup(
        createUserMessage({
          content: [{ type: 'text', text: '帮我想一个产品名字。' }],
          source: { kind: 'user' },
        }),
      )
      await sideHandle.agent.whenIdle()
      await sideHandle.dispose()

      const sideCalls = adapter.childCalls.get(sideId) ?? []
      expect(sideCalls).toHaveLength(1)
      const sideCall = sideCalls[0]!
      const sideDeclared = requestedToolNames(sideCall)
      expect(sideDeclared).not.toContain(ACTION_REVIEW_TOOL_NAME)
      for (const inherited of ['pwsh', 'write', FAKE_IRREVERSIBLE_TOOL]) {
        expect(sideDeclared).toContain(inherited)
      }
      expect(requestSystemText(sideCall)).not.toContain(ACTION_REVIEW_MARKER)
      expect(requestModelText(sideCall)).not.toContain(ACTION_REVIEW_TOOL_NAME)
      expect(captured.sideVisible).toBeDefined()
      for (const inherited of ['pwsh', 'write', FAKE_IRREVERSIBLE_TOOL]) {
        expect(captured.sideVisible).toContain(inherited)
      }
      expect(captured.sideVisible).not.toContain(ACTION_REVIEW_TOOL_NAME)
      expect(adapter.reviewCalls).toHaveLength(0)

      // The main Agent's real first request declares the managed tool and carries
      // the main-only verification prompt section.
      sendUser(root, task)
      await waitFor(adapter, () => adapter.rootCalls.length >= 1, 'the main root model call')
      const mainCall = adapter.rootCalls[0]!
      expect(requestedToolNames(mainCall)).toContain(ACTION_REVIEW_TOOL_NAME)
      expect(requestSystemText(mainCall)).toContain(ACTION_REVIEW_MARKER)
      expect(requestSystemText(mainCall)).toContain(ACTION_REVIEW_TOOL_NAME)
      await waitFor(
        adapter,
        () => runtime!.logs.some((line) => line.startsWith('FortisLoop turn=1 state=passed')),
        'the real passive verification after the main stop',
      )

      expect(adapter.rootCalls).toHaveLength(1)
      expect(adapter.reviewCalls).toHaveLength(1)
      const reviewCall = adapter.reviewCalls[0]!
      const verifierId = String(reviewCall.sessionId)
      expect(verifierId).not.toBe(rootId)
      expect(verifierId).not.toBe(childId)
      expect(verifierId).not.toBe(sideId)
      const reviewTools = requestedToolNames(reviewCall)
      expect(reviewTools).not.toContain(ACTION_REVIEW_TOOL_NAME)
      // The verifier keeps its read/shell permissions but loses known mutating
      // and workflow tools through the dedicated isolation helper.
      for (const inherited of ['pwsh', FAKE_IRREVERSIBLE_TOOL]) {
        expect(reviewTools).toContain(inherited)
      }
      expect(reviewTools).not.toContain('write')
      expect(requestSystemText(reviewCall)).not.toContain(ACTION_REVIEW_MARKER)
      expect(requestModelText(reviewCall)).not.toContain(ACTION_REVIEW_TOOL_NAME)
      expect(reviewInputFromCall(reviewCall).assistantResponse).toBe('主 Agent 已完成只读检查。')
      expect(captured.verifierVisible).toBeDefined()
      for (const inherited of ['pwsh', FAKE_IRREVERSIBLE_TOOL]) {
        expect(captured.verifierVisible).toContain(inherited)
      }
      expect(captured.verifierVisible).not.toContain('write')
      expect(captured.verifierVisible).not.toContain(ACTION_REVIEW_TOOL_NAME)
      expect(captured.verifierAgent).toBeDefined()
      expect(runtime.lifecycle.filter((entry) => entry.id === verifierId).map((entry) => entry.type)).toEqual(
        ['start', 'end'],
      )
      expect(
        runtime.lifecycle
          .filter((entry) => entry.id === verifierId)
          .every((entry) => entry.parentSessionId === rootId && entry.local),
      ).toBe(true)
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(pluginSteerMessages(root)).toEqual([])
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('holds a real action verifier in reviewing, returns an explicit PASS before the fake irreversible tool runs, then still runs passive verification on the shared budget', async () => {
    const rootId = 'action-root-pass-then-passive'
    const actionReviewGate = createGate()
    const actionCallId = 'call-action-review-main'
    const publishCallId = 'call-fake-publish-release'
    const passiveReviewGate = createGate()
    const task = PUBLISH_TASK
    const proposal = 'Publish dsh-fortisloop@0.1.0-beta.6 to npm.'
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) {
            return toolCallStream({
              kind: 'tool',
              callId: actionCallId,
              name: ACTION_REVIEW_TOOL_NAME,
              args: { pending_action: proposal },
            })
          }
          if (index === 1) {
            const result = toolResultInRequest(options, actionCallId)
            if (result === undefined)
              throw new Error('the main request after the action call did not carry its tool result')
            if (result.isError !== false)
              throw new Error(`the verify_task result was an error: ${result.text}`)
            if (parsedVerifyResult(result.text).verdict !== 'PASS')
              throw new Error(`the verify_task result did not report PASS: ${result.text}`)
            return toolCallStream({
              kind: 'tool',
              callId: publishCallId,
              name: FAKE_IRREVERSIBLE_TOOL,
              args: { version: '0.1.0-beta.6' },
            })
          }
          if (index === 2) {
            const result = toolResultInRequest(options, publishCallId)
            if (result === undefined || result.isError !== false)
              throw new Error('the fake irreversible tool did not return a normal result')
            return textStream(PUBLISH_FINAL_ANSWER)
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) {
            const input = reviewInputFromCall(options)
            return heldText(
              actionReviewGate.promise,
              JSON.stringify({
                result: PASS_RESULT,
                stageAssessment: {
                  kind: 'pre-action-ready',
                  operationKey: input.scope?.operationKey,
                  observationSeqs: (input.operationObservations ?? []).map((item) => item.seq),
                },
              }),
              options.signal,
            )
          }
          if (index === 1)
            return heldText(passiveReviewGate.promise, JSON.stringify(PASS_RESULT), options.signal)
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter, connection } = runtime

      sendUser(root, task)
      await waitFor(adapter, () => adapter.reviewCalls.length >= 1, 'the held action verifier request')
      const initialMainCall = adapter.rootCalls[0]!
      expect(requestSystemText(initialMainCall)).toContain(ACTION_REVIEW_MARKER)
      expect(requestSystemText(initialMainCall)).toContain(ACTION_REVIEW_TOOL_NAME)
      expect(requestedToolNames(initialMainCall)).toContain(ACTION_REVIEW_TOOL_NAME)
      expect(requestedToolNames(initialMainCall)).toContain(FAKE_IRREVERSIBLE_TOOL)
      const firstReview = adapter.reviewCalls[0]!
      const actionVerifierId = String(firstReview.sessionId)
      expect(actionVerifierId).not.toBe(rootId)
      const actionCalls = toolCallViews(root).filter((call) => call.name === ACTION_REVIEW_TOOL_NAME)
      expect(actionCalls).toHaveLength(1)
      const actionCall = actionCalls[0]!
      expect(actionCall.callId).toBe(actionCallId)
      expect(actionCall.turn).toBe(1)
      expect(Number.isFinite(actionCall.seq)).toBe(true)
      expect(toolResultView(root, actionCallId)).toBeUndefined()

      // While the verifier is gated, the real status route reports the active row
      // keyed by the Session tool/call id, and nothing has been executed yet.
      const active = await fetchStatus(connection, rootId, 1)
      expect(active.status).toMatchObject({
        state: 'reviewing',
        turn: 1,
        trigger: 'action',
        callId: actionCall.callId,
      })
      expect(active.history).toHaveLength(1)
      expect(active.history[0]).toMatchObject({
        state: 'reviewing',
        turn: 1,
        trigger: 'action',
        callId: actionCall.callId,
      })
      expect(adapter.rootCalls).toHaveLength(1)
      expect(adapter.reviewCalls).toHaveLength(1)
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(runtime.order).toContain(`subagent:start:${actionVerifierId}`)
      expect(runtime.order).not.toContain(`subagent:end:${actionVerifierId}`)
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
      ])
      expect(metricLogLines(runtime)).toEqual([])

      const actionInput = reviewInputFromCall(firstReview)
      expect(actionInput.pendingAction).toEqual({ description: proposal })
      expect(actionInput.scope?.stage).toBe('pre-action')
      expect(actionInput.irreversible?.required).toBe(true)
      expect(actionInput.irreversible?.executed).toBe(false)
      expect(actionInput.assistantResponse).toBe('')
      expect(Object.hasOwn(actionInput, 'deliverable')).toBe(false)
      expect(actionInput.requirements?.map((requirement) => requirement.text)).toEqual([task])
      expect(actionInput.objectiveEvidence.some((entry) => entry.tool === FAKE_IRREVERSIBLE_TOOL)).toBe(false)
      expect(requestModelText(firstReview)).not.toContain(ACTION_REVIEW_MARKER)
      expect(requestModelText(firstReview)).toContain('verify_task')

      // Releasing the real verifier returns a normal tool result to the main model;
      // only the next scripted step then calls the test's fake irreversible tool.
      actionReviewGate.open()
      await waitFor(
        adapter,
        () => runtime!.order.includes('fake-irreversible'),
        'the fake irreversible tool to execute after the action PASS',
      )
      const actionEndIndex = runtime.order.indexOf(`subagent:end:${actionVerifierId}`)
      const fakeIndex = runtime.order.indexOf('fake-irreversible')
      expect(actionEndIndex).toBeGreaterThanOrEqual(0)
      expect(fakeIndex).toBeGreaterThan(actionEndIndex)
      // The fake tool result may already have produced the next root request;
      // what matters is that the request which invoked it carried the PASS.
      expect(adapter.rootCalls.length).toBeGreaterThanOrEqual(2)
      const modelSeenActionPass = toolResultInRequest(adapter.rootCalls[1]!, actionCallId)
      expect(modelSeenActionPass?.isError).toBe(false)
      expect(parsedVerifyResult(modelSeenActionPass!.text)).toEqual(PASS_RESULT)
      expect(modelSeenActionPass?.text).toBe(JSON.stringify(PASS_RESULT))

      passiveReviewGate.open()
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the main turn to end')
      await waitFor(adapter, () => adapter.reviewCalls.length >= 2, 'the passive verifier request')
      await waitFor(
        adapter,
        () => runtime!.logs.filter((line) => line.startsWith('FortisLoop turn=')).length >= 4,
        'all action and passive status logs',
      )

      expect(adapter.rootCalls).toHaveLength(3)
      expect(adapter.reviewCalls).toHaveLength(2)
      const passiveReview = adapter.reviewCalls[1]!
      const passiveVerifierId = String(passiveReview.sessionId)
      expect(passiveVerifierId).not.toBe(rootId)
      expect(passiveVerifierId).not.toBe(actionVerifierId)
      const passiveInput = reviewInputFromCall(passiveReview)
      expect(passiveInput.pendingAction).toBeUndefined()
      // The task is an execution task, but the actual main answer is still
      // evidence for answer requirements and never proves the action happened.
      expect(passiveInput.assistantResponse).toBe(PUBLISH_FINAL_ANSWER)
      expect(Object.hasOwn(passiveInput, 'deliverable')).toBe(false)
      expect(passiveInput.requirements?.map((requirement) => requirement.text)).toEqual([task])
      expect(
        passiveInput.objectiveEvidence.some((entry) => entry.tool === FAKE_IRREVERSIBLE_TOOL && entry.ok),
      ).toBe(true)

      const actionResult = toolResultView(root, actionCallId)
      expect(actionResult).toBeDefined()
      expect(actionResult?.isError).toBe(false)
      expect(parsedVerifyResult(actionResult!.text)).toEqual(PASS_RESULT)
      expect(actionResult?.text).toBe(JSON.stringify(PASS_RESULT))
      const calls = toolCallViews(root)
      const publishCall = calls.find((call) => call.name === FAKE_IRREVERSIBLE_TOOL)
      expect(publishCall).toBeDefined()
      expect(publishCall?.callId).toBe(publishCallId)
      expect(publishCall?.seq).toBeGreaterThan(actionResult!.seq)
      expect(actionResult!.seq).toBeGreaterThan(actionCall.seq)
      expect(runtime.order.filter((entry) => entry === 'fake-irreversible')).toHaveLength(1)

      expect(pluginSteerMessages(root)).toEqual([])
      expect(steerPresentInRequests(adapter.rootCalls)).toBe(false)
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=passed trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
      expect(statusLogLines(runtime).join('\n')).not.toContain('npm publish')
      expect(metricLogLines(runtime)).toHaveLength(2)
      expect(metricLogLines(runtime)[0]).toContain('turn=1')
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      expect(metricLogLines(runtime)[1]).toContain('turn=1')
      expect(metricLogLines(runtime)[1]).toContain('attempt=2')
      expect(cacheSummaryLogLines(runtime)).toHaveLength(1)
      expect(cacheSummaryLogLines(runtime)[0]).toContain('attempts=2')

      const finalStatus = await fetchStatus(connection, rootId, 1)
      expect(finalStatus.status).toMatchObject({ state: 'passed', turn: 1 })
      expect(finalStatus.status?.trigger).toBeUndefined()
      expect(finalStatus.status?.callId).toBeUndefined()
      expect(finalStatus.history.map((entry) => entry.state)).toEqual([
        'reviewing',
        'passed',
        'reviewing',
        'passed',
      ])
      for (const entry of finalStatus.history.slice(0, 2)) {
        expect(entry.trigger).toBe('action')
        expect(entry.callId).toBe(actionCallId)
      }
      for (const entry of finalStatus.history.slice(2)) {
        expect(entry.trigger).toBeUndefined()
        expect(entry.callId).toBeUndefined()
      }
      expect((await fetchStatus(connection, rootId)).status?.state).toBe('passed')
      expect(await fetchStatus(connection, rootId, 2)).toEqual({ status: null, history: [] })

      expect(runtime.order).toEqual([
        `subagent:start:${actionVerifierId}`,
        `subagent:end:${actionVerifierId}`,
        'fake-irreversible',
        `subagent:start:${passiveVerifierId}`,
        `subagent:end:${passiveVerifierId}`,
      ])
      expect(
        runtime.lifecycle.filter((entry) => entry.id === actionVerifierId).map((entry) => entry.type),
      ).toEqual(['start', 'end'])
      expect(
        runtime.lifecycle.filter((entry) => entry.id === passiveVerifierId).map((entry) => entry.type),
      ).toEqual(['start', 'end'])
      expect(
        runtime.lifecycle
          .filter((entry) => entry.type === 'start')
          .every((entry) => entry.parentSessionId === rootId && entry.local),
      ).toBe(true)
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('does not reuse an active pre-answer PASS after the final answer changes; the passive recheck sees and passes the new answer', async () => {
    const rootId = 'action-root-pass-reuse'
    const writeCallId = 'call-write-reusable'
    const verifyCallId = 'call-reusable-verify'
    const reuseTask = '请修改 src/cart.ts 中的购物车逻辑，并汇报结果。'
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) {
            return toolCallStream({
              kind: 'tool',
              callId: writeCallId,
              name: 'write',
              args: { path: 'src/cart.ts', content: 'fixed' },
            })
          }
          if (index === 1) {
            const result = toolResultInRequest(options, writeCallId)
            if (result === undefined || result.isError !== false)
              throw new Error('the scripted write tool did not return a normal result')
            return toolCallStream({
              kind: 'tool',
              callId: verifyCallId,
              name: ACTION_REVIEW_TOOL_NAME,
              args: {},
            })
          }
          if (index === 2) {
            const result = toolResultInRequest(options, verifyCallId)
            if (result === undefined)
              throw new Error('the main request after the verify_task call did not carry its tool result')
            if (result.isError !== false)
              throw new Error(`the verify_task result was an error: ${result.text}`)
            if (parsedVerifyResult(result.text).verdict !== 'PASS')
              throw new Error(`the verify_task result did not report PASS: ${result.text}`)
            return textStream('已修改 src/cart.ts。')
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'review') {
          const input = reviewInputFromCall(options)
          if (index === 0) {
            if (input.assistantResponse !== '') {
              return textStream(
                JSON.stringify({
                  verdict: 'INCOMPLETE',
                  summary: '主动验收前已出现不在本次核对范围内的最终回答。',
                  evidence: ['assistantResponse 不是空字符串。'],
                  issues: [
                    {
                      type: 'incorrect',
                      requirement: reuseTask,
                      finding: '主动验收输入包含了尚未发生的最终回答。',
                      suggestion: '在最终回答之前发起主动验收。',
                    },
                  ],
                  clarifications: [],
                }),
              )
            }
            return textStream(JSON.stringify(PASS_RESULT))
          }
          if (index === 1) {
            if (input.assistantResponse.trim() !== '已修改 src/cart.ts。') {
              return textStream(
                JSON.stringify({
                  verdict: 'INCOMPLETE',
                  summary: '复验没有收到完整的最终回答。',
                  evidence: ['assistantResponse 与主 Agent 最新回答不一致。'],
                  issues: [
                    {
                      type: 'incorrect',
                      requirement: '汇报修改结果。',
                      finding: '复验输入没有携带新的最终回答。',
                      suggestion: '保留最终回答并再次复验。',
                    },
                  ],
                  clarifications: [],
                }),
              )
            }
            return textStream(JSON.stringify(PASS_RESULT))
          }
          throw new Error(`unexpected verifier request #${index + 1} for ${sessionId}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter, connection } = runtime

      sendUser(root, reuseTask)
      await waitFor(
        adapter,
        () => turnEnds(root).length >= 1,
        'the active-then-passive workspace turn to end',
      )
      expect(adapter.rootCalls).toHaveLength(3)
      expect(adapter.reviewCalls).toHaveLength(2)
      expect(runtime.order.filter((entry) => entry.startsWith('subagent:start:'))).toHaveLength(2)
      const activeInput = reviewInputFromCall(adapter.reviewCalls[0]!)
      expect(activeInput.scope?.stage).toBe('completion')
      expect(activeInput.pendingAction).toBeUndefined()
      expect(activeInput.requirements?.map((requirement) => requirement.text)).toEqual([reuseTask])
      expect(activeInput.assistantResponse).toBe('')
      expect(Object.hasOwn(activeInput, 'deliverable')).toBe(false)
      const passiveInput = reviewInputFromCall(adapter.reviewCalls[1]!)
      expect(passiveInput.scope?.stage).toBe('completion')
      expect(passiveInput.pendingAction).toBeUndefined()
      expect(passiveInput.assistantResponse).toBe('已修改 src/cart.ts。')
      expect(Object.hasOwn(passiveInput, 'deliverable')).toBe(false)
      expect(String(adapter.reviewCalls[1]!.sessionId)).not.toBe(String(adapter.reviewCalls[0]!.sessionId))
      expect(pluginSteerMessages(root)).toEqual([])
      expect(steerPresentInRequests(adapter.rootCalls)).toBe(false)
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${verifyCallId} session=${rootId}`,
        `FortisLoop turn=1 state=passed trigger=action callId=${verifyCallId} session=${rootId}`,
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
      const status = await fetchStatus(connection, rootId, 1)
      expect(status.status).toMatchObject({
        state: 'passed',
        turn: 1,
      })
      expect(status.status?.trigger).toBeUndefined()
      expect(status.status?.callId).toBeUndefined()
      expect(status.history.map((entry) => entry.state)).toEqual([
        'reviewing',
        'passed',
        'reviewing',
        'passed',
      ])
      for (const entry of status.history.slice(0, 2)) {
        expect(entry).toMatchObject({
          trigger: 'action',
          callId: verifyCallId,
        })
      }
      for (const entry of status.history.slice(2)) {
        expect(entry.trigger).toBeUndefined()
        expect(entry.callId).toBeUndefined()
      }
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('returns INCOMPLETE as a normal tool result with its issue and suggestion, does not auto-steer, and still runs passive verification on the root stop', async () => {
    const rootId = 'action-root-incomplete'
    const actionCallId = 'call-action-incomplete'
    const finalRelease = createGate()
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) {
            return toolCallStream({
              kind: 'tool',
              callId: actionCallId,
              name: ACTION_REVIEW_TOOL_NAME,
              args: {},
            })
          }
          if (index === 1) {
            const result = toolResultInRequest(options, actionCallId)
            if (result === undefined)
              throw new Error('the main request after INCOMPLETE did not carry the tool result')
            if (result.isError !== false)
              throw new Error(`INCOMPLETE should be a normal tool result, got error: ${result.text}`)
            if (JSON.stringify(parsedVerifyResult(result.text)) !== JSON.stringify(INCOMPLETE_RESULT)) {
              throw new Error(`the INCOMPLETE tool result JSON differed: ${result.text}`)
            }
            return heldText(finalRelease.promise, INCOMPLETE_FINAL_ANSWER, options.signal)
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream(JSON.stringify(INCOMPLETE_RESULT))
          if (index === 1) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter, connection } = runtime

      sendUser(root, INCOMPLETE_TASK)
      await waitFor(
        adapter,
        () =>
          adapter.rootCalls.length >= 2 && runtime!.logs.some((line) => line.includes('state=incomplete')),
        'the main Agent to receive the INCOMPLETE tool result',
      )
      expect(adapter.reviewCalls).toHaveLength(1)
      expect(adapter.rootCalls).toHaveLength(2)
      const actionCall = toolCallViews(root).find((call) => call.callId === actionCallId)
      expect(actionCall?.name).toBe(ACTION_REVIEW_TOOL_NAME)
      const actionInput = reviewInputFromCall(adapter.reviewCalls[0]!)
      expect(actionInput.pendingAction).toBeUndefined()
      expect(actionInput.assistantResponse).toBe('')
      expect(Object.hasOwn(actionInput, 'deliverable')).toBe(false)
      expect(actionInput.requirements?.map((requirement) => requirement.text)).toEqual([INCOMPLETE_TASK])

      const result = toolResultView(root, actionCallId)
      expect(result).toBeDefined()
      expect(result?.isError).toBe(false)
      expect(parsedVerifyResult(result!.text)).toEqual(INCOMPLETE_RESULT)
      expect(result?.text).toBe(JSON.stringify(INCOMPLETE_RESULT))
      expect(parsedVerifyResult(result!.text).verdict).not.toBe('PASS')
      expect(parsedVerifyResult(result!.text).clarifications).toEqual([])

      // The action verdict is terminal for the tool call but not for the turn:
      // no automatic fortisloop-review steer is created and the main Agent is
      // still free to stop (the real passive verification runs afterwards).
      expect(pluginSteerMessages(root)).toEqual([])
      expect(steerPresentInRequests(adapter.rootCalls)).toBe(false)
      expect(turnEnds(root)).toEqual([])
      expect(adapter.reviewCalls).toHaveLength(1)
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(toolCallViews(root).some((call) => call.name === FAKE_IRREVERSIBLE_TOOL)).toBe(false)
      const intermediate = await fetchStatus(connection, rootId, 1)
      expect(intermediate.status).toMatchObject({
        state: 'incomplete',
        turn: 1,
        trigger: 'action',
        callId: actionCallId,
      })
      expect(intermediate.history.map((entry) => entry.state)).toEqual(['reviewing', 'incomplete'])
      for (const entry of intermediate.history) {
        expect(entry.trigger).toBe('action')
        expect(entry.callId).toBe(actionCallId)
      }
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=incomplete trigger=action callId=${actionCallId} session=${rootId}`,
      ])
      expect(metricLogLines(runtime)).toHaveLength(1)
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')

      finalRelease.open()
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the main root stop after INCOMPLETE')
      await waitFor(adapter, () => adapter.reviewCalls.length >= 2, 'the passive verifier request')
      await waitFor(
        adapter,
        () => runtime!.logs.filter((line) => line.startsWith('FortisLoop turn=')).length >= 4,
        'the passive reviewing/passed logs after INCOMPLETE',
      )

      expect(adapter.rootCalls).toHaveLength(2)
      expect(adapter.reviewCalls).toHaveLength(2)
      const passiveReview = adapter.reviewCalls[1]!
      expect(String(passiveReview.sessionId)).not.toBe(rootId)
      expect(String(passiveReview.sessionId)).not.toBe(String(adapter.reviewCalls[0]!.sessionId))
      const passiveInput = reviewInputFromCall(passiveReview)
      expect(passiveInput.pendingAction).toBeUndefined()
      expect(passiveInput.assistantResponse).toBe(INCOMPLETE_FINAL_ANSWER)
      expect(Object.hasOwn(passiveInput, 'deliverable')).toBe(false)
      expect(passiveInput.requirements?.map((requirement) => requirement.text)).toEqual([INCOMPLETE_TASK])

      expect(pluginSteerMessages(root)).toEqual([])
      expect(steerPresentInRequests(adapter.rootCalls)).toBe(false)
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=incomplete trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
      expect(metricLogLines(runtime)).toHaveLength(2)
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      expect(metricLogLines(runtime)[1]).toContain('attempt=2')

      const finalStatus = await fetchStatus(connection, rootId, 1)
      expect(finalStatus.status).toMatchObject({ state: 'passed', turn: 1 })
      expect(finalStatus.status?.trigger).toBeUndefined()
      expect(finalStatus.status?.callId).toBeUndefined()
      expect(finalStatus.history.map((entry) => entry.state)).toEqual([
        'reviewing',
        'incomplete',
        'reviewing',
        'passed',
      ])
      for (const entry of finalStatus.history.slice(0, 2)) {
        expect(entry.trigger).toBe('action')
        expect(entry.callId).toBe(actionCallId)
      }
      for (const entry of finalStatus.history.slice(2)) {
        expect(entry.trigger).toBeUndefined()
        expect(entry.callId).toBeUndefined()
      }
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(toolCallViews(root).some((call) => call.name === FAKE_IRREVERSIBLE_TOOL)).toBe(false)
      expect(
        runtime.lifecycle
          .filter((entry) => entry.type === 'end')
          .every((entry) => entry.parentSessionId === rootId),
      ).toBe(true)
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('keeps verify_task registered but disabled and hides the prompt when enabled is false; no status, verifier, or steer is created', async () => {
    const rootId = 'action-root-disabled'
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(
        rootId,
        (_options, route, index, sessionId) => {
          if (route === 'root' && index === 0) return textStream('插件禁用时的普通回答。')
          throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
        },
        { config: { enabled: false } },
      )
      const { root, adapter, ctx } = runtime
      const mainDeclared = ctx.tools.getAll(root).map((tool) => tool.name)
      expect(mainDeclared).toContain(ACTION_REVIEW_TOOL_NAME)
      expect(mainDeclared).toContain('pwsh')
      expect(ctx.tools.get(ACTION_REVIEW_TOOL_NAME, root)).toBeDefined()

      sendUser(root, '解释一下为什么购物车总价错误，只分析即可。')
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the disabled-plugin turn to finish')
      expect(adapter.rootCalls).toHaveLength(1)
      const mainCall = adapter.rootCalls[0]!
      expect(requestedToolNames(mainCall)).toContain(ACTION_REVIEW_TOOL_NAME)
      expect(requestedToolNames(mainCall)).toContain('pwsh')
      expect(requestSystemText(mainCall)).not.toContain(ACTION_REVIEW_MARKER)
      expect(requestModelText(mainCall)).not.toContain(ACTION_REVIEW_TOOL_NAME)
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(pluginSteerMessages(root)).toEqual([])
      expect(statusLogLines(runtime)).toEqual([])
      expect(metricLogLines(runtime)).toEqual([])
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      expect(await fetchStatus(runtime.connection, rootId)).toEqual({ status: null, history: [] })
      expect(await fetchStatus(runtime.connection, rootId, 1)).toEqual({ status: null, history: [] })
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('turns an action verifier invalid-JSON error into an isError tool result with an error status, executes no fake irreversible tool, and later passive verification still runs', async () => {
    const rootId = 'action-root-verifier-error'
    const actionCallId = 'call-action-verifier-error'
    const finalRelease = createGate()
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) {
            return toolCallStream({
              kind: 'tool',
              callId: actionCallId,
              name: ACTION_REVIEW_TOOL_NAME,
              args: {},
            })
          }
          if (index === 1) {
            const result = toolResultInRequest(options, actionCallId)
            if (result === undefined)
              throw new Error('the main request after the verifier error did not carry its tool result')
            if (result.isError !== true)
              throw new Error(`the verifier error should be a normal tool error: ${result.text}`)
            if (result.text.includes('"verdict":"PASS"'))
              throw new Error('an errored action verification must never emit a PASS tool result')
            return heldText(finalRelease.promise, ERROR_FINAL_ANSWER, options.signal)
          }
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream('this is not the required verdict JSON')
          if (index === 1) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter, connection } = runtime

      sendUser(root, ERROR_TASK)
      await waitFor(
        adapter,
        () => adapter.rootCalls.length >= 2 && runtime!.logs.some((line) => line.includes('state=error')),
        'the main Agent to receive the action verifier error result',
      )
      expect(adapter.reviewCalls).toHaveLength(1)
      const actionCall = toolCallViews(root).find((call) => call.callId === actionCallId)
      expect(actionCall?.name).toBe(ACTION_REVIEW_TOOL_NAME)
      const actionInput = reviewInputFromCall(adapter.reviewCalls[0]!)
      expect(actionInput.pendingAction).toBeUndefined()
      expect(actionInput.assistantResponse).toBe('')
      expect(Object.hasOwn(actionInput, 'deliverable')).toBe(false)
      expect(actionInput.requirements?.map((requirement) => requirement.text)).toEqual([ERROR_TASK])

      const result = toolResultView(root, actionCallId)
      expect(result?.isError).toBe(true)
      expect(result?.text).not.toContain('"verdict":"PASS"')
      expect(result?.text).not.toContain('did NOT pass')
      expect(result?.text).toContain('invalid-json')
      expect(result?.text).toContain('no approval was given')
      const modelSeen = toolResultInRequest(adapter.rootCalls[1]!, actionCallId)
      expect(modelSeen?.isError).toBe(true)
      expect(modelSeen?.text).toContain('invalid-json')

      const errored = await fetchStatus(connection, rootId, 1)
      expect(errored.status).toMatchObject({
        state: 'error',
        turn: 1,
        code: 'invalid-json',
        trigger: 'action',
        callId: actionCallId,
      })
      expect(errored.status?.detail).toBeDefined()
      expect(errored.history.map((entry) => entry.state)).toEqual(['reviewing', 'error'])
      for (const entry of errored.history) {
        expect(entry.trigger).toBe('action')
        expect(entry.callId).toBe(actionCallId)
      }
      expect(errored.history[0]?.code).toBeUndefined()
      expect(errored.history[1]?.code).toBe('invalid-json')
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=error trigger=action callId=${actionCallId} code=invalid-json session=${rootId}`,
      ])
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(toolCallViews(root).some((call) => call.name === FAKE_IRREVERSIBLE_TOOL)).toBe(false)
      expect(pluginSteerMessages(root)).toEqual([])
      expect(turnEnds(root)).toEqual([])
      expect(metricLogLines(runtime)).toHaveLength(1)
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')

      finalRelease.open()
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the main root stop after the verifier error')
      await waitFor(
        adapter,
        () => adapter.reviewCalls.length >= 2,
        'the passive verifier request after the error',
      )
      await waitFor(
        adapter,
        () => runtime!.logs.filter((line) => line.startsWith('FortisLoop turn=')).length >= 4,
        'the passive reviewing/passed logs after the action error',
      )

      expect(adapter.rootCalls).toHaveLength(2)
      expect(adapter.reviewCalls).toHaveLength(2)
      const passiveReview = adapter.reviewCalls[1]!
      expect(String(passiveReview.sessionId)).not.toBe(rootId)
      expect(String(passiveReview.sessionId)).not.toBe(String(adapter.reviewCalls[0]!.sessionId))
      const passiveInput = reviewInputFromCall(passiveReview)
      expect(passiveInput.pendingAction).toBeUndefined()
      expect(passiveInput.assistantResponse).toBe(ERROR_FINAL_ANSWER)
      expect(Object.hasOwn(passiveInput, 'deliverable')).toBe(false)
      expect(passiveInput.requirements?.map((requirement) => requirement.text)).toEqual([ERROR_TASK])

      expect(pluginSteerMessages(root)).toEqual([])
      expect(steerPresentInRequests(adapter.rootCalls)).toBe(false)
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=error trigger=action callId=${actionCallId} code=invalid-json session=${rootId}`,
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
      expect(metricLogLines(runtime)).toHaveLength(2)
      expect(metricLogLines(runtime)[0]).toContain('attempt=1')
      expect(metricLogLines(runtime)[1]).toContain('attempt=2')

      const finalStatus = await fetchStatus(connection, rootId, 1)
      expect(finalStatus.status).toMatchObject({ state: 'passed', turn: 1 })
      expect(finalStatus.status?.trigger).toBeUndefined()
      expect(finalStatus.status?.callId).toBeUndefined()
      expect(finalStatus.status?.code).toBeUndefined()
      expect(finalStatus.history.map((entry) => entry.state)).toEqual([
        'reviewing',
        'error',
        'reviewing',
        'passed',
      ])
      for (const entry of finalStatus.history.slice(0, 2)) {
        expect(entry.trigger).toBe('action')
        expect(entry.callId).toBe(actionCallId)
      }
      for (const entry of finalStatus.history.slice(2)) {
        expect(entry.trigger).toBeUndefined()
        expect(entry.callId).toBeUndefined()
      }
      expect(finalStatus.history[1]?.code).toBe('invalid-json')
      expect(finalStatus.history[2]?.code).toBeUndefined()
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(toolCallViews(root).some((call) => call.name === FAKE_IRREVERSIBLE_TOOL)).toBe(false)
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('defers an action review while a real related background child is running: the tool call is an error, no status/budget is spent, and only the settled root stop is verified once', async () => {
    const rootId = 'action-root-gate-defer'
    const childId = 'action-related-running-child'
    const actionCallId = 'call-action-deferred'
    const childRelease = createGate()
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(rootId, (options, route, index, sessionId) => {
        if (route === 'root') {
          if (index === 0) {
            return toolCallStream({
              kind: 'tool',
              callId: actionCallId,
              name: ACTION_REVIEW_TOOL_NAME,
              args: {},
            })
          }
          if (index === 1) {
            const result = toolResultInRequest(options, actionCallId)
            if (result === undefined)
              throw new Error('the main request after the deferred action call did not carry its tool result')
            if (result.isError !== true)
              throw new Error(`a deferred action review should be a tool error: ${result.text}`)
            if (result.text.includes('"verdict":"PASS"'))
              throw new Error('a deferred action review must not produce PASS')
            return textStream('后台子任务仍在运行，主动验收未启动；等待它完成后收尾。')
          }
          if (index === 2) return textStream('已收到后台子任务结果并完成最终答复。')
          throw new Error(`unexpected root request #${index + 1}`)
        }
        if (route === 'child' && sessionId === childId) {
          if (index === 0) return heldText(childRelease.promise, '后台子任务结果：BG-OK。', options.signal)
          throw new Error(`unexpected child request #${index + 1}`)
        }
        if (route === 'review') {
          if (index === 0) return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected review request #${index + 1}`)
        }
        throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
      })
      const { root, adapter, connection } = runtime

      const activation = await startBackgroundChild(runtime, childId, '后台任务：核对结果并汇报 BG-OK。')
      await waitFor(
        adapter,
        () => (adapter.childCalls.get(childId)?.length ?? 0) >= 1,
        'the real background child model call',
      )
      expect(childAgentOf(runtime, childId).status).toBe('running')

      sendUser(root, DEFER_TASK)
      await waitFor(
        adapter,
        () => adapter.rootCalls.length >= 2 && turnEnds(root).length >= 1,
        'the deferred action tool result and the first root stop while the child runs',
      )
      expect(adapter.rootCalls).toHaveLength(2)
      expect(turnEnds(root)).toEqual([{ turn: 1, reason: 'completed' }])
      const result = toolResultView(root, actionCallId)
      expect(result?.isError).toBe(true)
      expect(result?.text).toContain('did not start')
      expect(result?.text).toContain('other Agent or inbox work is still pending')
      expect(result?.text).toContain('No verdict was issued')
      expect(result?.text).not.toContain('"verdict":"PASS"')
      expect(toolResultInRequest(adapter.rootCalls[1]!, actionCallId)?.isError).toBe(true)
      // Deferring is not an approval and did not start any verification or
      // consume shared review budget; the child is still the only active work.
      expect(adapter.reviewCalls).toHaveLength(0)
      expect(statusLogLines(runtime)).toEqual([])
      expect(metricLogLines(runtime)).toEqual([])
      expect(await fetchStatus(connection, rootId, 1)).toEqual({ status: null, history: [] })
      expect(await fetchStatus(connection, rootId)).toEqual({ status: null, history: [] })
      expect(runtime.order).toContain(`subagent:start:${childId}`)
      expect(runtime.order).not.toContain(`subagent:end:${childId}`)
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(runtime.lifecycle.filter((entry) => entry.type === 'start')).toHaveLength(1)
      expect(adapter.reviewCalls).toHaveLength(0)

      childRelease.open()
      await activation.result
      await waitFor(adapter, () => adapter.rootCalls.length >= 3, 'the root request after the child settles')
      await waitFor(adapter, () => turnEnds(root).length >= 2, 'the second root stop after the child settles')
      await waitFor(
        adapter,
        () => adapter.reviewCalls.length >= 1 && runtime!.logs.some((line) => line.includes('state=passed')),
        'the single passive verification on the settled root stop',
      )

      expect(adapter.rootCalls).toHaveLength(3)
      expect(adapter.reviewCalls).toHaveLength(1)
      const passiveReview = adapter.reviewCalls[0]!
      const verifierId = String(passiveReview.sessionId)
      expect(verifierId).not.toBe(rootId)
      expect(verifierId).not.toBe(childId)
      const passiveInput = reviewInputFromCall(passiveReview)
      expect(passiveInput.pendingAction).toBeUndefined()
      const firstDeferredReply = '后台子任务仍在运行，主动验收未启动；等待它完成后收尾。'
      const finalDeferredReply = '已收到后台子任务结果并完成最终答复。'
      expect(passiveInput.assistantResponse).toContain(firstDeferredReply)
      expect(passiveInput.assistantResponse).toContain(finalDeferredReply)
      expect(passiveInput.assistantResponse.indexOf(firstDeferredReply)).toBeLessThan(
        passiveInput.assistantResponse.indexOf(finalDeferredReply),
      )
      expect(Object.hasOwn(passiveInput, 'deliverable')).toBe(false)
      expect(passiveInput.requirements?.map((requirement) => requirement.text)).toEqual([DEFER_TASK])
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
      expect(await fetchStatus(connection, rootId, 1)).toEqual({ status: null, history: [] })
      const turnTwo = await fetchStatus(connection, rootId, 2)
      expect(turnTwo.status).toMatchObject({ state: 'passed', turn: 2 })
      expect(turnTwo.status?.trigger).toBeUndefined()
      expect(turnTwo.status?.callId).toBeUndefined()
      expect(turnTwo.history.map((entry) => entry.state)).toEqual(['reviewing', 'passed'])
      for (const entry of turnTwo.history) {
        expect(entry.trigger).toBeUndefined()
        expect(entry.callId).toBeUndefined()
      }
      expect((await fetchStatus(connection, rootId)).status).toMatchObject({ state: 'passed', turn: 2 })

      expect(pluginSteerMessages(root)).toEqual([])
      expect(steerPresentInRequests(adapter.rootCalls)).toBe(false)
      expect(runtime.order).not.toContain('fake-irreversible')
      expect(toolCallViews(root).some((call) => call.name === FAKE_IRREVERSIBLE_TOOL)).toBe(false)
      expect(runtime.order.filter((entry) => entry === 'fake-irreversible')).toHaveLength(0)
      expect(runtime.order.indexOf(`subagent:end:${childId}`)).toBeGreaterThan(
        runtime.order.indexOf(`subagent:start:${childId}`),
      )
      expect(runtime.order.indexOf(`subagent:start:${verifierId}`)).toBeGreaterThan(
        runtime.order.indexOf(`subagent:end:${childId}`),
      )
      expect(runtime.lifecycle.filter((entry) => entry.id === verifierId).map((entry) => entry.type)).toEqual(
        ['start', 'end'],
      )
      expect(runtime.lifecycle.filter((entry) => entry.id === childId).map((entry) => entry.type)).toEqual([
        'start',
        'end',
      ])
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })

  it('passes acceptance model, provider and effort to the real verify_task verifier and its passive follow-up without changing the parent', async () => {
    const rootId = 'action-root-settings-route'
    const REVIEW_MODEL = 'action-review-model'
    const actionCallId = 'call-settings-review'
    const writeCallId = 'call-settings-write'
    const task = '请核对当前工作并汇报完成情况。'
    let runtime: ActionRuntime | undefined
    try {
      runtime = await createRuntime(
        rootId,
        (options, route, index, sessionId) => {
          if (route === 'root') {
            if (index === 0) {
              return toolCallStream({
                kind: 'tool',
                callId: actionCallId,
                name: ACTION_REVIEW_TOOL_NAME,
                args: {},
              })
            }
            if (index === 1) {
              const result = toolResultInRequest(options, actionCallId)
              if (result === undefined) {
                throw new Error('the main request after verify_task did not carry its tool result')
              }
              if (result.isError !== false) {
                throw new Error(`the verify_task result was an error: ${result.text}`)
              }
              if (parsedVerifyResult(result.text).verdict !== 'PASS') {
                throw new Error(`the verify_task result did not report PASS: ${result.text}`)
              }
              return toolCallStream({
                kind: 'tool',
                callId: writeCallId,
                name: 'write',
                args: { path: 'settings-route.txt', content: 'done' },
              })
            }
            if (index === 2) {
              const result = toolResultInRequest(options, writeCallId)
              if (result === undefined || result.isError !== false) {
                throw new Error('the scripted write did not return a normal result')
              }
              return textStream('完成。')
            }
            throw new Error(`unexpected root request #${index + 1}`)
          }
          if (route === 'review') return textStream(JSON.stringify(PASS_RESULT))
          throw new Error(`unexpected ${route} request #${index + 1} for ${sessionId}`)
        },
        {
          config: {
            acceptanceModel: { provider: PROVIDER, model: REVIEW_MODEL },
            acceptanceReasoningEffort: 'off',
          },
          reasoningModels: [MODEL, REVIEW_MODEL],
          rootReasoningEffort: 'high',
        },
      )
      const activeRuntime = runtime
      const { root, adapter } = activeRuntime
      sendUser(root, task)
      await waitFor(adapter, () => turnEnds(root).length >= 1, 'the main turn to end')
      await waitFor(
        adapter,
        () => adapter.reviewCalls.length >= 2 && statusLogLines(activeRuntime).length >= 4,
        'both the action and passive verifier requests',
      )
      expect(adapter.rootCalls).toHaveLength(3)
      expect(
        adapter.rootCalls.every(
          (call) => call.provider === PROVIDER && call.model === MODEL && call.reasoningEffort === 'high',
        ),
      ).toBe(true)
      expect(adapter.reviewCalls).toHaveLength(2)
      for (const call of adapter.reviewCalls) {
        expect(call).toMatchObject({
          provider: PROVIDER,
          model: REVIEW_MODEL,
          reasoningEffort: 'off',
        })
      }
      expect(reviewInputFromCall(adapter.reviewCalls[0]!).assistantResponse).toBe('')
      expect(reviewInputFromCall(adapter.reviewCalls[1]!).assistantResponse).toBe('完成。')
      expect(statusLogLines(runtime)).toEqual([
        `FortisLoop turn=1 state=reviewing trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=passed trigger=action callId=${actionCallId} session=${rootId}`,
        `FortisLoop turn=1 state=reviewing session=${rootId}`,
        `FortisLoop turn=1 state=passed session=${rootId}`,
      ])
    } finally {
      if (runtime !== undefined) await disposeRuntime(runtime)
    }
  })
})
