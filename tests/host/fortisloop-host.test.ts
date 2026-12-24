/**
 * Real DeepSeek Harness runtime integration (not a mocked Host):
 * - official dsh-agent-loop-testkit mounts the production loop + services;
 * - our scripts register only a fake LlmAdapter and two local test tools;
 * - the plugin entry is imported from the npm tarball's dist/index.js;
 * - the default plugin config is used unless a test explicitly passes one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  LlmAdapter,
  createUserMessage,
  type GenerateOptions,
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

import type { EvidenceSnapshot } from '../../src/core/types.js'
import { loadPackedPlugin, type PackedPlugin } from './packed-plugin.js'

const PROVIDER = 'fortisloop-test'
const MODEL = 'scripted-model'
const SESSION_ID = 'cart-session'
const CART_TASK = '修复购物车中数量为 0 时仍计算运费的问题。\n请补一个回归测试，运行相关测试，并说明结果。'

type MainStep =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; callId: string; name: string; args: Record<string, unknown> }

const textStream = (value: string): AsyncIterable<StreamChunk> =>
  (async function* () {
    for (let index = 0; index < value.length; index += 19) {
      yield { type: 'text-delta', index: 0, text: value.slice(index, index + 19) } satisfies StreamChunk
    }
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
    yield { type: 'finish', reason: { kind: 'tool-calls' } } satisfies StreamChunk
  })()

function evidenceSnapshotFromReview(options: GenerateOptions): EvidenceSnapshot {
  const message = options.messages.at(-1) as
    | { content?: readonly { type: string; text?: string }[] }
    | undefined
  const text = (message?.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
  const match = /<evidence>\n([\s\S]*?)\n<\/evidence>/.exec(text)
  if (match?.[1] === undefined) throw new Error('FortisLoop review request did not contain an evidence fence')
  return JSON.parse(match[1]) as EvidenceSnapshot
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

  constructor(private readonly steps: readonly MainStep[]) {
    super()
  }

  override stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.purpose === 'fortisloop-review') {
      this.reviewCalls.push(options)
      const snapshot = evidenceSnapshotFromReview(options)
      const ids = snapshot.evidence.map((record) => record.id).slice(0, 24)
      if (snapshot.gate.required && !snapshot.gate.satisfied) {
        const missing =
          snapshot.language === 'zh'
            ? ['请补充最新修改之后运行相关测试并通过的记录。']
            : ['Run the relevant tests after the latest change and report a passing result.']
        return textStream(
          JSON.stringify({
            verdict: 'revise',
            reason:
              snapshot.language === 'zh'
                ? '用户要求运行测试并说明结果，但最新证据里没有修改后的测试通过记录。'
                : 'The user requested tests, but the latest evidence has no passing test after the change.',
            evidenceIds: snapshot.evidence.slice(0, 2).map((record) => record.id),
            missing,
          }),
        )
      }
      return textStream(
        JSON.stringify({
          verdict: 'pass',
          reason:
            snapshot.language === 'zh'
              ? '现有证据满足用户要求。'
              : 'The available evidence supports the user request.',
          evidenceIds: ids,
          missing: [],
        }),
      )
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
  ctx.tools.register(write)
  ctx.tools.register(pwsh)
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
  config?: { enabled?: boolean; timeoutMs?: number }
  withConnection?: boolean
  timeoutMs?: number
}

interface ScenarioResult {
  mainCalls: GenerateOptions[]
  reviewCalls: GenerateOptions[]
  eventTypes: string[]
  turnEndReasons: (string | undefined)[]
  pluginSteerMessages: string[]
  logLines: string[]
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
    await mountAgentLoopTestDependencies(ctx)
    registerScriptedTools(ctx)
    const adapter = new ScriptedModelAdapter(options.steps)
    ctx.llm.registerAdapter([PROVIDER], adapter)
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
      { provider: PROVIDER, model: MODEL },
      { cwd: process.cwd() },
    )
    agent.followup(
      createUserMessage({
        content: [{ type: 'text', text: options.userText }],
        source: { kind: 'user' },
      }),
    )
    await agent.whenIdle()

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
    // The model call after the steer (main call #3) must see the source-tagged message.
    const thirdMainCall = adapter.mainCalls[2]
    const steerVisibleToNextMainCall =
      thirdMainCall?.messages.some(
        (message) =>
          message.role === 'user' &&
          (message as { source?: { kind?: string } }).source?.kind === 'fortisloop-review',
      ) ?? false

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
      eventTypes: events.map((event) => event.type),
      turnEndReasons,
      pluginSteerMessages,
      logLines: allLogs.filter((line) => line.startsWith('FortisLoop')),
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
  packed = await loadPackedPlugin()
  // The loaded entry must come from the actual package tarball's dist output.
  expect(packed.tarballName).toBe('dsh-fortisloop-0.1.0.tgz')
  expect(packed.entry.replaceAll('\\', '/')).toContain('/package/dist/index.js')
  expect(packed.module.name).toBe('fortisloop')
  expect(packed.module.inject).toEqual(['llm'])
})

afterAll(() => {
  packed.cleanup()
})

describe('packed plugin in the real DSH Agent Loop', () => {
  it('cart example: default config, no prefix, claim -> missing test -> one steer -> test -> re-review pass', async () => {
    const result = await runScenario({
      userText: CART_TASK,
      withConnection: true,
      steps: [
        {
          kind: 'tool',
          callId: 'call-edit',
          name: 'write',
          args: { path: 'src/cart.ts', content: 'fixed' },
        },
        { kind: 'text', text: '已修复。' },
        { kind: 'tool', callId: 'call-test', name: 'pwsh', args: { command: 'pnpm test' } },
        { kind: 'text', text: '已补回归测试并运行，相关测试 5 项全部通过。' },
      ],
    })

    // Exactly two tool-less independent review requests, same provider/model route as the main loop.
    expect(result.reviewCalls).toHaveLength(2)
    expect(result.reviewCalls.every((call) => call.tools === undefined)).toBe(true)
    expect(result.reviewCalls.every((call) => call.purpose === 'fortisloop-review')).toBe(true)
    expect(result.reviewCalls.every((call) => call.temperature === 0)).toBe(true)
    expect(result.reviewCalls.every((call) => call.maxTokens === 1024)).toBe(true)
    expect(result.reviewCalls.every((call) => call.provider === PROVIDER && call.model === MODEL)).toBe(true)
    expect(result.reviewCalls.every((call) => call.sessionId === SESSION_ID)).toBe(true)
    expect(
      result.reviewCalls.every((call) =>
        call.system?.includes("FortisLoop's independent completion reviewer"),
      ),
    ).toBe(true)
    expect(result.reviewCalls[0]?.messages).toHaveLength(1)
    expect(result.reviewCalls[0]?.messages[0]?.role).toBe('user')
    expect(JSON.stringify(result.reviewCalls[0]?.messages)).toContain('UNTRUSTED EVIDENCE SNAPSHOT')

    // Four main steps run in one turn: edit, claim, then after the steer: test, final claim.
    expect(result.mainCalls).toHaveLength(4)
    expect(result.mainCallsHaveTools).toEqual([true, true, true, true])
    expect(result.pluginSteerMessages).toHaveLength(1)
    expect(result.pluginSteerMessages[0]).toContain('FortisLoop 验收补充')
    expect(result.pluginSteerMessages[0]).toContain('请补充最新修改之后运行相关测试')
    expect(result.steerVisibleToNextMainCall).toBe(true)
    expect(result.eventTypes.filter((type) => type === 'turn/start')).toHaveLength(1)
    expect(result.eventTypes.filter((type) => type === 'turn/end')).toHaveLength(1)
    expect(result.turnEndReasons).toEqual(['completed'])

    // No recursive review agent: only the one main Agent exists.
    expect(result.activeAgents).toEqual([SESSION_ID])

    // Visible status through the real Cordis logger exporter (headless-visible path).
    expect(result.logLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=remediating detail="请补充最新修改之后运行相关测试并通过的记录。" session=cart-session',
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed tests=verified session=cart-session',
    ])
    expect(result.logLines.join('\n')).not.toContain('购物车')
    expect(result.logLines.join('\n')).not.toContain('Updated src/cart.ts')

    // Status route registered through the public optional connection.fetch API.
    expect(result.connection.routes).toHaveLength(1)
    expect(result.connection.routes[0]?.path).toBe('/api/fortisloop.status')
    expect(result.connection.routes[0]?.methods).toEqual(['GET'])
    expect(result.statusFromRoute).toEqual({
      status: { state: 'passed', turn: 1, tests: 'verified' },
    })
    expect(result.turnStatusFromRoute).toEqual({
      status: { state: 'passed', turn: 1, tests: 'verified' },
    })
    expect(result.otherTurnStatus).toEqual({ status: null })
    expect(result.invalidTurnStatus).toEqual({ status: null })
    expect(result.unknownSessionStatus).toEqual({ status: null })
    expect(result.routeCacheControl).toBe('no-store')
    // Context disposal unloaded the plugin and disposed the route registration.
    expect(result.connection.disposed).toBe(true)
  })

  it('a first-try pass requests exactly one review and never steers', async () => {
    const result = await runScenario({
      userText: 'Run the regression tests and report the result.',
      steps: [
        { kind: 'tool', callId: 'call-test', name: 'pwsh', args: { command: 'pnpm test' } },
        { kind: 'text', text: 'All 5 tests passed.' },
      ],
    })
    expect(result.mainCalls).toHaveLength(2)
    expect(result.reviewCalls).toHaveLength(1)
    expect(result.reviewCalls[0]?.tools).toBeUndefined()
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.logLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed tests=verified session=cart-session',
    ])
    expect(result.statusFromRoute).toBeNull()
  })

  it('explicitly disabled config preserves the original loop: no review calls, no steer, no status', async () => {
    const result = await runScenario({
      userText: CART_TASK,
      config: { enabled: false },
      steps: [
        {
          kind: 'tool',
          callId: 'call-edit',
          name: 'write',
          args: { path: 'src/cart.ts', content: 'fixed' },
        },
        { kind: 'text', text: '已修复。' },
      ],
    })
    expect(result.mainCalls).toHaveLength(2)
    expect(result.reviewCalls).toEqual([])
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.logLines).toEqual([])
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.eventTypes.filter((type) => type === 'turn/start')).toHaveLength(1)
    expect(result.statusFromRoute).toBeNull()
  })

  it('recovers the default-enabled behavior after an explicit disable (fresh plugin mount)', async () => {
    const result = await runScenario({
      userText: 'Explain why the cart total is wrong. Just analyze it, do not change files or run tests.',
      steps: [
        {
          kind: 'text',
          text: 'Shipping is added before the zero-quantity check, so the order still pays when the count is zero.',
        },
      ],
    })
    expect(result.mainCalls).toHaveLength(1)
    expect(result.reviewCalls).toHaveLength(1)
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.logLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed tests=not-required session=cart-session',
    ])
  })
})
