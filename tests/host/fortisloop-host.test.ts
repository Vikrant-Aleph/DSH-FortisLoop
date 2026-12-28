/**
 * Real DeepSeek Harness runtime integration (not a mocked Host):
 * - official dsh-agent-loop-testkit mounts the production loop + services;
 * - our scripts register only a fake LlmAdapter and two local test tools;
 * - the plugin entry is imported from the npm tarball's dist/index.js;
 * - the default plugin config is used unless a test explicitly passes one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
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
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
  type AgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'
import * as subagentPlugin from '@deepseek-ai/dsh-subagent'
import * as spawnSubagentPlugin from '@deepseek-ai/dsh-subagent-spawn-in-process'

import type { VerificationIssue, VerificationResult } from '../../src/core/types.js'
import { loadPackedPlugin, type PackedPlugin } from './packed-plugin.js'

const PROVIDER = 'fortisloop-test'
const MODEL = 'scripted-model'
const SESSION_ID = 'cart-session'
const CART_TASK = '修复购物车中数量为 0 时仍计算运费的问题。\n请补一个回归测试，运行相关测试，并说明结果。'
const ARTIFACT_PATH = '.tmp/fortisloop-host-artifact-fixture.txt'
const ARTIFACT_CONTENT = 'export const shippingFor = (quantity: number): number => (quantity === 0 ? 0 : 5)\n'
const SIDE_SESSION_ID = 'fortisloop-side-chat-session'
const ACTION_REVIEW_MARKER = 'FortisLoop verification'
const OWN_PACKAGE = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  name: string
  version: string
}

function requirementView(
  requirements: readonly { text: string; context?: string }[] | undefined,
): { text: string; context?: string }[] {
  return (requirements ?? []).map(({ text, context }) => ({
    text,
    ...(context === undefined ? {} : { context }),
  }))
}

type MainStep =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; callId: string; name: string; args: Record<string, unknown> }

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

/**
 * A reasoning-model-shaped stream: hidden reasoning deltas consume the
 * provider's output budget before the final JSON text. Used to reproduce the
 * truncated-output regression (fixed maxTokens too small for reasoning + JSON).
 */
const reasonedTextStream = (value: string): AsyncIterable<StreamChunk> =>
  (async function* () {
    yield {
      type: 'reasoning-delta',
      index: 0,
      text: 'The reasoning step consumes output budget before the final JSON.',
    } satisfies StreamChunk
    for (let index = 0; index < value.length; index += 19) {
      yield { type: 'text-delta', index: 1, text: value.slice(index, index + 19) } satisfies StreamChunk
    }
    yield {
      type: 'usage',
      usage: { inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 0, outputTokens: 5 },
    } satisfies StreamChunk
    yield { type: 'finish', reason: { kind: 'stop' } } satisfies StreamChunk
  })()

const toolCallStream = (step: Extract<MainStep, { kind: 'tool' }>): AsyncIterable<StreamChunk> =>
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

/** Short semantic markers the main-Agent-only verification section must carry. */
const ACTION_REVIEW_KEY_PHRASES = [
  'explicit PASS',
  'pushing a tag that triggers a release needs that PASS first',
  'pause automatic rework',
  'separate explicit user authorization',
  'Never bump the version',
] as const

interface ReviewInput {
  requirements: { text: string; context?: string }[]
  priorClarifications?: unknown[]
  deliverable?: string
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

const SCRIPTED_PASS: VerificationResult = {
  verdict: 'PASS',
  summary: '现有证据满足用户要求。',
  evidence: ['脚本化证据显示相关要求和工具结果。'],
  issues: [],
  clarifications: [],
}

const SCRIPTED_CLARIFICATION: VerificationResult = {
  verdict: 'NEEDS_CLARIFICATION',
  summary: '导出格式尚未确定。',
  evidence: ['用户要求导出报表，但没有说明格式。'],
  issues: [],
  clarifications: [
    {
      question: '请选择导出格式：CSV 还是 JSON？',
      reason: '格式会改变最终交付物。',
      options: ['CSV', 'JSON'],
      recommendation: 'JSON。',
    },
  ],
}

function scriptedReview(input: ReviewInput): VerificationResult {
  const requiresTests = input.requirements.some((entry) => /(测试|tests?|regression test)/i.test(entry.text))
  if (!requiresTests) return SCRIPTED_PASS
  let latestChange = -1
  for (let index = 0; index < input.objectiveEvidence.length; index += 1) {
    if (input.objectiveEvidence[index]?.change === true) latestChange = index
  }
  const relevantTests = input.objectiveEvidence
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry, index }) => entry.test === true && index > latestChange)
  const latest = relevantTests.at(-1)?.entry
  if (latest?.ok === true && latest.testOutcome === 'passed') return SCRIPTED_PASS
  if (latest?.testOutcome === 'failed') {
    const issue: VerificationIssue = {
      type: 'incorrect',
      requirement: '确保相关测试通过。',
      finding: '最新修改之后的测试记录显示失败。',
      suggestion: '修复失败原因并在最新修改后重新运行测试。',
    }
    return {
      verdict: 'INCOMPLETE',
      summary: '测试仍然失败。',
      evidence: ['最新测试失败。'],
      issues: [issue],
      clarifications: [],
    }
  }
  const issue: VerificationIssue = {
    type: 'unverified',
    requirement: '运行相关测试并确认通过。',
    finding: '缺少最新修改之后的测试执行记录。',
    suggestion: '先运行相关测试并确认结果，再决定是否修改代码。',
  }
  return {
    verdict: 'UNVERIFIED',
    summary: '缺少测试证据。',
    evidence: ['只有代码修改记录。'],
    issues: [issue],
    clarifications: [],
  }
}

/**
 * A deterministic, tool-less reviewer. It follows the same rules the system
 * prompt states: a requested test needs a passing test after the latest
 * recognised change. The reviewer is a separate stream per review and never
 * creates another agent.
 */
class ScriptedModelAdapter extends LlmAdapter {
  readonly mainCalls: GenerateOptions[] = []
  readonly reviewCalls: GenerateOptions[] = []
  readonly sideCalls: GenerateOptions[] = []
  private readonly childCalls = new Map<string, number>()

  constructor(
    private readonly steps: readonly MainStep[],
    private readonly clarifyFirst = false,
    private readonly simulateReasoningBudget = false,
    private readonly childToolProbe = false,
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
    const promptText = (options.messages as readonly unknown[])
      .flatMap((message) => {
        const content = (message as { content?: unknown } | undefined)?.content
        if (!Array.isArray(content)) return []
        return content.map((block) =>
          block !== null &&
          typeof block === 'object' &&
          typeof (block as { text?: unknown }).text === 'string'
            ? (block as { text: string }).text
            : '',
        )
      })
      .join('\n')
    if (promptText.includes('<fortisloop-verification-input>')) {
      this.reviewCalls.push(options)
      const key = String(options.sessionId)
      const childIndex = this.childCalls.get(key) ?? 0
      this.childCalls.set(key, childIndex + 1)
      if (this.childToolProbe && childIndex === 0) {
        return toolCallStream({
          kind: 'tool',
          callId: 'child-verification-probe',
          name: 'pwsh',
          args: { command: 'echo fortisloop-verification-tool-probe' },
        })
      }
      const input = reviewInputFromCall(options)
      if (this.clarifyFirst && this.reviewCalls.length === 1) {
        return this.simulateReasoningBudget
          ? reasonedTextStream(JSON.stringify(SCRIPTED_CLARIFICATION))
          : textStream(JSON.stringify(SCRIPTED_CLARIFICATION))
      }
      const response = JSON.stringify(scriptedReview(input))
      if (this.simulateReasoningBudget) {
        // The old regression sent maxTokens: 4096, so a reasoning-heavy
        // provider finished with max-tokens before emitting the JSON. The
        // corrected call omits maxTokens and gets the model's default budget.
        if (options.maxTokens !== undefined && options.maxTokens <= 4_096) {
          return (async function* () {
            yield {
              type: 'reasoning-delta',
              index: 0,
              text: 'The fixed token budget is exhausted during reasoning.',
            } satisfies StreamChunk
            yield { type: 'finish', reason: { kind: 'max-tokens' } } satisfies StreamChunk
          })()
        }
        return reasonedTextStream(response)
      }
      return textStream(response)
    }
    if (String(options.sessionId) === SIDE_SESSION_ID) {
      this.sideCalls.push(options)
      return textStream('比如「潮汐」。')
    }

    const index = this.mainCalls.length
    this.mainCalls.push(options)
    const step = this.steps[index]
    if (step === undefined) {
      throw new Error(`scripted model received an unexpected main request #${index + 1}`)
    }
    return step.kind === 'text' ? textStream(step.text) : toolCallStream(step)
  }
}

function registerScriptedTools(ctx: Context): void {
  const write = defineContentToolFixture({
    name: 'write',
    description: 'Write the scripted cart module fix.',
    parameters: {
      path: { type: 'string', required: true },
      content: { type: 'string', required: true },
    },
    execute: async (args) => [{ type: 'text', text: `Updated ${args.path}` }],
  })
  const pwsh = defineContentToolFixture({
    name: 'pwsh',
    description: 'Run one scripted PowerShell command.',
    parameters: {
      command: { type: 'string', required: true },
    },
    execute: async (args) => [
      {
        type: 'text',
        text: args.command.includes('pnpm test')
          ? ' ✓ tests/cart.test.ts (5 tests)\n\n Test Files  1 passed (1)\n      Tests  5 passed (5)'
          : 'ok',
      },
    ],
  })
  const askUser = defineContentToolFixture({
    name: 'ask_user_question',
    description: 'Return one scripted answer batch for a user question.',
    parameters: {
      questions: { type: 'array', required: true, items: { type: 'json' } },
      answer: { type: 'string' },
    },
    execute: async (args) => {
      const questions = Array.isArray(args.questions) ? args.questions : []
      const first = questions[0] as { id?: unknown } | undefined
      const id = typeof first?.id === 'string' ? first.id : 'q1'
      return [
        { type: 'text', text: JSON.stringify({ answers: [{ id, selected: [args.answer ?? 'JSON'] }] }) },
      ]
    },
  })
  ctx.tools.register(write)
  ctx.tools.register(pwsh)
  ctx.tools.register(askUser)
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

interface ScenarioOptions {
  steps: readonly MainStep[]
  userText: string
  additionalUserMessages?: readonly string[]
  additionalQuestionReplies?: readonly Record<string, unknown>[]
  sideChatText?: string
  clarifyFirst?: boolean
  simulateReasoningBudget?: boolean
  childToolProbe?: boolean
  reasoningModels?: readonly string[]
  rootReasoningEffort?: string
  config?: {
    enabled?: boolean
    acceptanceModel?: { provider: string; model: string }
    acceptanceReasoningEffort?: string
  }
  withConnection?: boolean
}

interface ScenarioResult {
  mainCalls: GenerateOptions[]
  reviewCalls: GenerateOptions[]
  sideCalls: GenerateOptions[]
  eventTypes: string[]
  turnEndReasons: (string | undefined)[]
  pluginSteerMessages: string[]
  statusLogLines: string[]
  metricLines: string[]
  cacheSummaryLines: string[]
  mainUsageLines: string[]
  statusFromRoute: unknown
  turnStatusFromRoute: unknown
  otherTurnStatus: unknown
  invalidTurnStatus: unknown
  unknownSessionStatus: unknown
  routeCacheControl: string | null
  connection: ConnectionState
  activeAgents: string[]
  steerVisibleToNextMainCall: boolean
  mainCallsHaveTools: boolean[]
}

async function runScenario(options: ScenarioOptions): Promise<ScenarioResult> {
  const ctx = new Context()
  const allLogs: string[] = []
  ctx.logger.exporter({
    export(message) {
      allLogs.push(message.args.map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' '))
    },
  })
  try {
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    registerScriptedTools(ctx)
    const adapter = new ScriptedModelAdapter(
      options.steps,
      options.clarifyFirst === true,
      options.simulateReasoningBudget === true,
      options.childToolProbe === true,
      options.reasoningModels ?? [],
    )
    ctx.llm.registerAdapter([PROVIDER], adapter)
    await ctx.plugin(subagentPlugin.default as never, undefined as never)
    await ctx.plugin(spawnSubagentPlugin as never, undefined as never)
    const connection: ConnectionState = { routes: [], disposed: false }
    if (options.withConnection === true) provideFakeConnection(ctx, connection)

    if (options.config === undefined) {
      await ctx.plugin(packed.module as never, undefined as never)
    } else {
      await ctx.plugin(packed.module as never, options.config as never)
    }
    const harness: AgentLoopTestHarness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(
      brandString<SessionId>(SESSION_ID),
      {
        provider: PROVIDER,
        model: MODEL,
        ...(options.rootReasoningEffort === undefined
          ? {}
          : { reasoningEffort: brandString<ReasoningEffortId>(options.rootReasoningEffort) }),
      },
      { cwd: process.cwd() },
    )
    const sendUser = (text: string) => {
      agent.followup(
        createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        }),
      )
    }
    let settledTurns = 0
    const settleTurn = async (): Promise<void> => {
      settledTurns += 1
      await agent.whenIdle()
      const deadline = Date.now() + 15_000
      while (
        agent.session.snapshotEvents().filter((event) => event.type === 'turn/end').length < settledTurns &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(
        agent.session.snapshotEvents().filter((event) => event.type === 'turn/end').length,
      ).toBeGreaterThanOrEqual(settledTurns)
    }
    sendUser(options.userText)
    await settleTurn()
    for (const text of options.additionalUserMessages ?? []) {
      sendUser(text)
      await settleTurn()
    }
    for (const payload of options.additionalQuestionReplies ?? []) {
      agent.followup(
        createUserMessage({
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          source: { kind: 'user-question-reply', callId: 'ask-timed', outcome: 'answered' } as never,
        }),
      )
      await settleTurn()
    }
    if (options.sideChatText !== undefined) {
      // A side chat is a real DSH Agent created outside the main conversation;
      // it must still be able to use the model without receiving main-only prompts.
      const sideHandle = await ctx.agents.create({
        sessionId: brandString<SessionId>(SIDE_SESSION_ID),
        agentOptions: { provider: PROVIDER, model: MODEL },
        meta: { cwd: process.cwd(), origin: 'side' },
      })
      sideHandle.agent.followup(
        createUserMessage({
          content: [{ type: 'text', text: options.sideChatText }],
          source: { kind: 'user' },
        }),
      )
      await sideHandle.agent.whenIdle()
      await sideHandle.dispose()
    }

    const events = agent.session.snapshotEvents()
    const turnEndReasons = events
      .filter((event) => event.type === 'turn/end')
      .map((event) => (event.data as { reason?: { kind?: string } }).reason?.kind)
    const pluginSteerMessages = events
      .filter(
        (event) =>
          event.type === 'user/message' &&
          (event.data as { source?: { kind?: string } }).source?.kind === 'fortisloop-review',
      )
      .map((event) =>
        (event.data as { content: readonly { type: string; text?: string }[] }).content
          .filter((block) => block.type === 'text')
          .map((block) => block.text ?? '')
          .join(''),
      )
    const steerVisibleToNextMainCall = adapter.mainCalls.some((call) =>
      call.messages.some(
        (message) =>
          message.role === 'user' &&
          (message as { source?: { kind?: string } }).source?.kind === 'fortisloop-review',
      ),
    )

    let statusFromRoute: unknown = null
    let turnStatusFromRoute: unknown = null
    let otherTurnStatus: unknown = null
    let invalidTurnStatus: unknown = null
    let unknownSessionStatus: unknown = null
    let routeCacheControl: string | null = null
    const route = connection.routes.find((candidate) => candidate.path === '/api/fortisloop.status')
    if (route !== undefined) {
      const response = await route.fetch(
        new Request(`http://fortisloop.test/api/fortisloop.status?sessionId=${SESSION_ID}`),
      )
      routeCacheControl = response.headers.get('cache-control')
      statusFromRoute = await response.json()
      const turnResponse = await route.fetch(
        new Request(`http://fortisloop.test/api/fortisloop.status?sessionId=${SESSION_ID}&turn=1`),
      )
      turnStatusFromRoute = await turnResponse.json()
      const otherTurn = await route.fetch(
        new Request(`http://fortisloop.test/api/fortisloop.status?sessionId=${SESSION_ID}&turn=2`),
      )
      otherTurnStatus = await otherTurn.json()
      const invalidTurn = await route.fetch(
        new Request(`http://fortisloop.test/api/fortisloop.status?sessionId=${SESSION_ID}&turn=abc`),
      )
      invalidTurnStatus = await invalidTurn.json()
      const missing = await route.fetch(
        new Request('http://fortisloop.test/api/fortisloop.status?sessionId=no-such-session'),
      )
      unknownSessionStatus = await missing.json()
    }

    const activeAgents = (ctx.get('agents') as { list(): { id: unknown }[] })
      .list()
      .map((agentRef) => String(agentRef.id))
    const result: ScenarioResult = {
      mainCalls: adapter.mainCalls,
      reviewCalls: adapter.reviewCalls,
      sideCalls: adapter.sideCalls,
      eventTypes: events.map((event) => event.type),
      turnEndReasons,
      pluginSteerMessages,
      statusLogLines: allLogs.filter((line) => line.startsWith('FortisLoop turn=')),
      metricLines: allLogs.filter((line) => line.startsWith('FortisLoop review metrics')),
      cacheSummaryLines: allLogs.filter((line) => line.startsWith('FortisLoop review cache summary')),
      mainUsageLines: allLogs.filter((line) => line.startsWith('FortisLoop main flow usage')),
      statusFromRoute,
      turnStatusFromRoute,
      otherTurnStatus,
      invalidTurnStatus,
      unknownSessionStatus,
      routeCacheControl,
      connection,
      activeAgents,
      steerVisibleToNextMainCall,
      mainCallsHaveTools: adapter.mainCalls.map((call) => Array.isArray(call.tools)),
    }
    await disposeContext(ctx)
    return result
  } catch (error) {
    await disposeContext(ctx).catch(() => undefined)
    throw error
  }
}

let packed: PackedPlugin

beforeAll(async () => {
  fs.mkdirSync('.tmp', { recursive: true })
  fs.writeFileSync(ARTIFACT_PATH, ARTIFACT_CONTENT, 'utf8')
  packed = await loadPackedPlugin()
  expect(packed.tarballName).toBe(`${OWN_PACKAGE.name}-${OWN_PACKAGE.version}.tgz`)
  expect(packed.entry.replaceAll('\\', '/')).toContain('/package/dist/index.js')
  expect(packed.module.name).toBe('fortisloop')
  expect(packed.module.inject).toEqual([])
})

afterAll(() => {
  fs.rmSync(ARTIFACT_PATH, { force: true })
  packed.cleanup()
})

describe('packed plugin in the real DSH Agent Loop', () => {
  it('cart example: missing test evidence -> UNVERIFIED feedback -> test -> PASS with two independent verifier calls', async () => {
    const result = await runScenario({
      userText: CART_TASK,
      withConnection: true,
      sideChatText: '帮我想一个产品名字。',
      simulateReasoningBudget: true,
      steps: [
        { kind: 'tool', callId: 'call-edit', name: 'write', args: { path: ARTIFACT_PATH, content: 'fixed' } },
        { kind: 'text', text: '已修复。' },
        { kind: 'tool', callId: 'call-test', name: 'pwsh', args: { command: 'pnpm test' } },
        { kind: 'text', text: '已补回归测试并运行，相关测试 5 项全部通过。' },
      ],
    })

    expect(result.reviewCalls).toHaveLength(2)
    expect(result.reviewCalls.every((call) => Array.isArray(call.tools) && call.tools.length > 0)).toBe(true)
    expect(result.reviewCalls.every((call) => String(call.sessionId) !== SESSION_ID)).toBe(true)
    // Do not impose a fixed output-token cap: reasoning models need the
    // provider/model default budget so reasoning plus JSON fit without max-tokens.
    expect(result.reviewCalls.every((call) => call.maxTokens === undefined)).toBe(true)
    expect(result.reviewCalls.every((call) => call.provider === PROVIDER && call.model === MODEL)).toBe(true)
    expect(
      result.reviewCalls.every((call) =>
        JSON.stringify(call.messages).includes('You are an independent task verifier'),
      ),
    ).toBe(true)
    expect(
      result.reviewCalls.every((call) => JSON.stringify(call.messages).includes('NEEDS_CLARIFICATION')),
    ).toBe(true)
    expect(
      result.reviewCalls.every((call) =>
        JSON.stringify(call.messages).includes('Inherit parent Agent tools'),
      ),
    ).toBe(true)
    expect(
      result.reviewCalls.every((call) =>
        call.messages.some(
          (message) =>
            message.role === 'user' && JSON.stringify(message).includes('<fortisloop-verification-input>'),
        ),
      ),
    ).toBe(true)
    // Real Host integration: the actual file content is read from the session
    // cwd, included in both the first review and the recheck, and nothing is written by the verifier.
    const firstArtifactInput = reviewInputFromCall(result.reviewCalls[0]!)
    expect(firstArtifactInput.artifacts).toEqual([{ path: ARTIFACT_PATH, content: ARTIFACT_CONTENT }])
    const recheckArtifactInput = reviewInputFromCall(result.reviewCalls[1]!)
    expect(recheckArtifactInput.artifacts).toEqual([{ path: ARTIFACT_PATH, content: ARTIFACT_CONTENT }])

    // The real Host records the child subagent's expandable reasoning activity
    // on each reviewing history entry.
    const activityHistory = (
      result.turnStatusFromRoute as {
        history: {
          state: string
          activities?: { id?: string; kind: string; text: string; detail?: string; input?: string }[]
        }[]
      }
    ).history.filter((entry) => entry.state === 'reviewing')
    expect(activityHistory).toHaveLength(2)
    for (const review of activityHistory) {
      expect(
        review.activities?.some(
          (activity) =>
            activity.kind === 'thinking' &&
            activity.detail?.includes('reasoning step consumes output budget'),
        ),
      ).toBe(true)
    }

    expect(result.mainCalls).toHaveLength(4)
    expect(result.mainCallsHaveTools).toEqual([true, true, true, true])
    // Covers the initial request and every later request, including the ones
    // that carry FortisLoop feedback (DSH may deliver rules as a system update).
    for (const call of result.mainCalls) {
      const systemText = requestSystemText(call)
      expect(systemText).toContain(ACTION_REVIEW_MARKER)
      for (const phrase of ACTION_REVIEW_KEY_PHRASES) expect(systemText).toContain(phrase)
    }
    for (const call of result.reviewCalls) expect(requestModelText(call)).not.toContain(ACTION_REVIEW_MARKER)
    expect(result.sideCalls).toHaveLength(1)
    for (const call of result.sideCalls) expect(requestModelText(call)).not.toContain(ACTION_REVIEW_MARKER)
    expect(result.pluginSteerMessages).toHaveLength(1)
    expect(result.pluginSteerMessages[0]).toContain('<fortisloop-verification>')
    expect(result.pluginSteerMessages[0]).toContain('Status: UNVERIFIED\nAttempt: 1/8')
    expect(result.pluginSteerMessages[0]).toContain('Missing evidence:')
    expect(result.pluginSteerMessages[0]).toContain('先验证现有实现')
    expect(result.pluginSteerMessages[0]).toContain('</fortisloop-verification>')
    expect(result.steerVisibleToNextMainCall).toBe(true)
    expect(result.eventTypes.filter((type) => type === 'turn/start')).toHaveLength(1)
    expect(result.eventTypes.filter((type) => type === 'turn/end')).toHaveLength(1)
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.activeAgents).toEqual([SESSION_ID])
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=unverified session=cart-session',
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed session=cart-session',
    ])
    expect(result.statusLogLines.join('\n')).not.toContain('购物车')
    expect(result.statusLogLines.join('\n')).not.toContain('Updated src/cart.ts')
    expect(result.metricLines).toHaveLength(2)
    expect(result.metricLines[0]).toContain('attempt=1')
    expect(result.metricLines[0]).toContain('cacheReadTokens=20')
    expect(result.metricLines[0]).toContain('uncachedInputTokens=10')
    expect(result.metricLines[0]).toContain('outputTokens=5')
    expect(result.metricLines[0]).toContain('requests=1')
    expect(result.metricLines[0]).toMatch(/latencyMs=\d+/)
    expect(result.metricLines[1]).toContain('attempt=2')
    expect(result.metricLines.every((line) => !line.includes('购物车') && !line.includes('Updated'))).toBe(
      true,
    )
    expect(result.cacheSummaryLines).toHaveLength(1)
    expect(result.cacheSummaryLines[0]).toContain('attempts=2')
    expect(result.cacheSummaryLines[0]).toContain('requests=2')
    expect(result.cacheSummaryLines[0]).toContain('cacheReadTokens=40')
    expect(result.cacheSummaryLines[0]).toContain('uncachedInputTokens=20')
    expect(result.cacheSummaryLines[0]).toContain('totalInputTokens=60')
    expect(result.cacheSummaryLines[0]).toContain('cacheHitRate=66.7%')
    expect(result.mainUsageLines).toHaveLength(1)
    expect(result.mainUsageLines[0]).toContain('turn=1')
    expect(result.mainUsageLines[0]).toContain('requests=unknown')
    expect(result.mainUsageLines[0]).toContain('totalInputTokens=')
    expect(result.mainUsageLines[0]).toContain('cacheHitRate=')

    expect(result.connection.routes).toHaveLength(1)
    expect(result.connection.routes[0]?.path).toBe('/api/fortisloop.status')
    expect(result.connection.routes[0]?.methods).toEqual(['GET'])
    const status = (result.statusFromRoute as { status: { state: string; turn: number } }).status
    expect(status).toMatchObject({ state: 'passed', turn: 1 })
    expect(result.turnStatusFromRoute).toMatchObject({ status: { state: 'passed', turn: 1 } })
    expect(result.otherTurnStatus).toEqual({ status: null, history: [] })
    expect(result.invalidTurnStatus).toEqual({ status: null, history: [] })
    expect(result.unknownSessionStatus).toEqual({ status: null, history: [] })
    expect(result.routeCacheControl).toBe('no-store')
    expect(result.connection.disposed).toBe(true)
  })

  it('a first-try pass after a real test tool call requests exactly one verifier call and never steers', async () => {
    const result = await runScenario({
      userText: 'Run the regression tests and report the result.',
      steps: [
        { kind: 'tool', callId: 'call-test', name: 'pwsh', args: { command: 'pnpm test' } },
        { kind: 'text', text: 'All 5 tests passed.' },
      ],
    })
    expect(result.mainCalls).toHaveLength(2)
    expect(result.reviewCalls).toHaveLength(1)
    expect(Array.isArray(result.reviewCalls[0]?.tools)).toBe(true)
    expect(String(result.reviewCalls[0]?.sessionId)).not.toBe(SESSION_ID)
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed session=cart-session',
    ])
    expect(result.statusFromRoute).toBeNull()
  })

  it('explicitly disabled config preserves the original loop: no model call, steer, or status', async () => {
    const result = await runScenario({
      userText: CART_TASK,
      config: { enabled: false },
      steps: [
        { kind: 'tool', callId: 'call-edit', name: 'write', args: { path: 'src/cart.ts', content: 'fixed' } },
        { kind: 'text', text: '已修复。' },
      ],
    })
    expect(result.mainCalls).toHaveLength(2)
    for (const call of result.mainCalls) expect(requestModelText(call)).not.toContain(ACTION_REVIEW_MARKER)
    expect(result.reviewCalls).toEqual([])
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.statusLogLines).toEqual([])
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.statusFromRoute).toBeNull()
  })

  it('an explanation task carries the actual answer as deliverable and needs no tests', async () => {
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.mainCalls).toHaveLength(1)
    expect(result.reviewCalls).toHaveLength(1)
    expect(result.pluginSteerMessages).toEqual([])
    const payload = reviewInputFromCall(result.reviewCalls[0]!)
    expect(payload.deliverable).toBe('Shipping is added before the zero-quantity check.')
    expect(payload.requirements.map((entry) => entry.text).join('\n')).toContain('Explain why')
    expect(payload.objectiveEvidence).toEqual([])
  })

  it('clarification -> ask -> stop -> user answer -> new turn passes without another review while waiting', async () => {
    const result = await runScenario({
      userText: '请导出报表。',
      clarifyFirst: true,
      withConnection: true,
      additionalUserMessages: ['第二个，只导出本月。'],
      steps: [
        { kind: 'text', text: '你想导出 CSV 还是 JSON？' },
        { kind: 'text', text: '请选择导出格式：CSV 还是 JSON？' },
        { kind: 'text', text: '已按 JSON 只导出本月。' },
      ],
    })
    expect(result.mainCalls).toHaveLength(3)
    expect(result.reviewCalls).toHaveLength(2)
    expect(result.pluginSteerMessages).toHaveLength(1)
    expect(result.pluginSteerMessages[0]).toContain('Status: NEEDS_CLARIFICATION\nAttempt: 1/8')
    expect(result.pluginSteerMessages[0]).toContain('Question: 请选择导出格式：CSV 还是 JSON？')
    expect(result.pluginSteerMessages[0]).toContain('Options:\n   - CSV\n   - JSON')
    expect(result.steerVisibleToNextMainCall).toBe(true)
    expect(result.eventTypes.filter((type) => type === 'turn/start')).toHaveLength(2)
    expect(result.eventTypes.filter((type) => type === 'turn/end')).toHaveLength(2)
    expect(result.turnEndReasons).toEqual(['completed', 'completed'])
    // No verification happens at the stop after the main Agent asks its question.
    expect(result.reviewCalls).toHaveLength(2)
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=needs-clarification session=cart-session',
      'FortisLoop turn=2 state=reviewing session=cart-session',
      'FortisLoop turn=2 state=passed session=cart-session',
    ])
    const secondInput = reviewInputFromCall(result.reviewCalls[1]!)
    expect(secondInput.requirements.map((entry) => entry.text)).toEqual([
      '请导出报表。',
      '第二个，只导出本月。',
    ])
    expect(secondInput.priorClarifications).toHaveLength(1)
    expect(JSON.stringify(secondInput.priorClarifications)).toContain('CSV 还是 JSON')
    const turn1 = result.turnStatusFromRoute as {
      status: { state: string; detail?: string }
      history: { state: string }[]
    }
    expect(turn1.status.state).toBe('needs-clarification')
    expect(turn1.status.detail).toContain('请选择导出格式')
    expect(turn1.history.map((entry) => entry.state)).toEqual(['reviewing', 'needs-clarification'])
    const latest = result.statusFromRoute as { status: { state: string; turn: number } }
    expect(latest.status).toMatchObject({ state: 'passed', turn: 2 })
    expect(result.metricLines).toHaveLength(2)
    expect(result.connection.disposed).toBe(true)
  })

  it('ingests a blocking ask_user_question result and a reply-only user-question-reply turn as user decisions', async () => {
    const result = await runScenario({
      userText: '请导出报表，保留中文表头，不要上传。',
      steps: [
        {
          kind: 'tool',
          callId: 'ask-blocking',
          name: 'ask_user_question',
          args: {
            questions: [{ id: 'format', question: '请选择导出格式：CSV 还是 JSON？' }],
            answer: 'JSON',
          },
        },
        { kind: 'text', text: '已按 JSON 导出。' },
        { kind: 'text', text: '已按本月导出。' },
      ],
      additionalQuestionReplies: [
        {
          kind: 'answer_to_pending_question',
          tool: 'ask_user_question',
          callId: 'ask-timed',
          questions: [{ id: 'month', question: '请选择导出月份？' }],
          answers: [{ id: 'month', selected: ['本月'] }],
        },
      ],
    })
    expect(result.mainCalls).toHaveLength(3)
    expect(result.reviewCalls).toHaveLength(2)
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.eventTypes.filter((type) => type === 'turn/start')).toHaveLength(2)
    expect(result.turnEndReasons).toEqual(['completed', 'completed'])
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed session=cart-session',
      'FortisLoop turn=2 state=reviewing session=cart-session',
      'FortisLoop turn=2 state=passed session=cart-session',
    ])

    const firstInput = reviewInputFromCall(result.reviewCalls[0]!)
    expect(requirementView(firstInput.requirements)).toEqual([
      { text: '请导出报表，保留中文表头，不要上传。' },
      { text: 'JSON', context: '请选择导出格式：CSV 还是 JSON？' },
    ])
    // The unified evidence layer records the user's real clarification decision
    // as requirement history; the question tool itself is not objective work evidence.
    expect(firstInput.objectiveEvidence.some((entry) => entry.tool === 'ask_user_question')).toBe(false)
    const secondInput = reviewInputFromCall(result.reviewCalls[1]!)
    // The second turn has no source kind `user` message; the late user-question-reply is
    // still admitted as the real user decision and its embedded question context.
    expect(requirementView(secondInput.requirements)).toEqual([
      { text: '请导出报表，保留中文表头，不要上传。' },
      { text: 'JSON', context: '请选择导出格式：CSV 还是 JSON？' },
      { text: '本月', context: '请选择导出月份？' },
    ])
    expect(result.metricLines).toHaveLength(2)
    expect(result.mainUsageLines).toHaveLength(2)
  })

  it('a new unmarked user task clears the old pending clarification before the next real-Host verification', async () => {
    const result = await runScenario({
      userText: '请导出报表。',
      clarifyFirst: true,
      additionalUserMessages: ['写一首关于春天的诗。'],
      steps: [
        { kind: 'text', text: '请先告诉我你希望了解什么。' },
        { kind: 'text', text: '请选择导出格式。' },
        { kind: 'text', text: '春天来了，花开满枝。' },
      ],
    })
    expect(result.mainCalls).toHaveLength(3)
    expect(result.reviewCalls).toHaveLength(2)
    expect(result.pluginSteerMessages).toHaveLength(1)
    expect(result.pluginSteerMessages[0]).toContain('Status: NEEDS_CLARIFICATION')
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=needs-clarification session=cart-session',
      'FortisLoop turn=2 state=reviewing session=cart-session',
      'FortisLoop turn=2 state=passed session=cart-session',
    ])
    const secondInput = reviewInputFromCall(result.reviewCalls[1]!)
    expect(requirementView(secondInput.requirements)).toEqual([{ text: '写一首关于春天的诗。' }])
    expect(secondInput.priorClarifications).toBeUndefined()
    expect(secondInput.deliverable).toBe('春天来了，花开满枝。')
    expect(result.turnEndReasons).toEqual(['completed', 'completed'])
  })

  it('delegates verification to a real spawned subagent with inherited tools and run permissions', async () => {
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      childToolProbe: true,
      withConnection: true,
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.mainCalls).toHaveLength(1)
    expect(result.reviewCalls).toHaveLength(2)
    expect(result.reviewCalls.every((call) => Array.isArray(call.tools) && call.tools.length > 0)).toBe(true)
    expect(result.reviewCalls.every((call) => JSON.stringify(call.tools).includes('"pwsh"'))).toBe(true)
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed session=cart-session',
    ])
    const turn = result.turnStatusFromRoute as {
      history: { state: string; activities?: { kind?: string; text?: string }[] }[]
    }
    const reviewing = turn.history.find((entry) => entry.state === 'reviewing')
    expect(
      reviewing?.activities?.some(
        (activity) =>
          activity.kind === 'commands' &&
          activity.text?.includes('echo fortisloop-verification-tool-probe') === true,
      ),
    ).toBe(true)
  })

  it('passes an explicit acceptance provider/model and effort (including off) to the real verifier child only', async () => {
    const REVIEW_MODEL = 'review-only-model'
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      rootReasoningEffort: 'high',
      reasoningModels: [MODEL, REVIEW_MODEL],
      config: {
        acceptanceModel: { provider: PROVIDER, model: REVIEW_MODEL },
        acceptanceReasoningEffort: 'off',
      },
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.mainCalls).toHaveLength(1)
    expect(result.mainCalls[0]).toMatchObject({
      provider: PROVIDER,
      model: MODEL,
      reasoningEffort: 'high',
    })
    expect(result.reviewCalls).toHaveLength(1)
    expect(result.reviewCalls[0]).toMatchObject({
      provider: PROVIDER,
      model: REVIEW_MODEL,
      reasoningEffort: 'off',
    })
    expect(result.reviewCalls.every((call) => call.model === REVIEW_MODEL)).toBe(true)
    expect(result.mainCalls.every((call) => call.model === MODEL)).toBe(true)
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed session=cart-session',
    ])
  })

  it('keeps a selected model/provider while inheriting the parent effort that the target supports', async () => {
    const REVIEW_MODEL = 'review-inherit-effort-model'
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      rootReasoningEffort: 'high',
      reasoningModels: [MODEL, REVIEW_MODEL],
      config: { acceptanceModel: { provider: PROVIDER, model: REVIEW_MODEL } },
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.reviewCalls).toHaveLength(1)
    expect(result.reviewCalls[0]).toMatchObject({
      provider: PROVIDER,
      model: REVIEW_MODEL,
      reasoningEffort: 'high',
    })
    expect(result.mainCalls[0]).toMatchObject({
      provider: PROVIDER,
      model: MODEL,
      reasoningEffort: 'high',
    })
  })

  it('uses the selected model native default when it does not support the inherited parent effort', async () => {
    const PLAIN_MODEL = 'review-plain-model'
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      rootReasoningEffort: 'high',
      reasoningModels: [MODEL],
      config: { acceptanceModel: { provider: PROVIDER, model: PLAIN_MODEL } },
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.reviewCalls).toHaveLength(1)
    expect(result.reviewCalls[0]).toMatchObject({
      provider: PROVIDER,
      model: PLAIN_MODEL,
    })
    expect(result.reviewCalls[0]?.reasoningEffort).toBeUndefined()
    expect(result.mainCalls[0]).toMatchObject({
      provider: PROVIDER,
      model: MODEL,
      reasoningEffort: 'high',
    })
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed session=cart-session',
    ])
  })

  it('fails closed without a verifier request when an explicit effort is unsupported', async () => {
    const PLAIN_MODEL = 'review-unsupported-explicit-model'
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      config: {
        acceptanceModel: { provider: PROVIDER, model: PLAIN_MODEL },
        acceptanceReasoningEffort: 'high',
      },
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.mainCalls).toHaveLength(1)
    expect(result.mainCalls[0]).toMatchObject({ provider: PROVIDER, model: MODEL })
    expect(result.reviewCalls).toEqual([])
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=error code=request-failed session=cart-session',
    ])
  })

  it('fails closed without falling back when the explicitly selected provider/model is unavailable', async () => {
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it.',
      config: {
        acceptanceModel: { provider: 'missing-acceptance-provider', model: 'missing-acceptance-model' },
        acceptanceReasoningEffort: 'high',
      },
      steps: [{ kind: 'text', text: 'Shipping is added before the zero-quantity check.' }],
    })
    expect(result.mainCalls).toHaveLength(1)
    expect(result.mainCalls[0]).toMatchObject({ provider: PROVIDER, model: MODEL })
    expect(result.reviewCalls).toEqual([])
    expect(result.statusLogLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=error code=request-failed session=cart-session',
    ])
  })
})
