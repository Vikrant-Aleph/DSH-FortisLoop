/**
 * Real DeepSeek Harness runtime integration (not a mocked Host):
 * - official dsh-agent-loop-testkit mounts the production loop + services;
 * - our scripts register a fake LlmAdapter, two local test tools, and a
 *   deterministic fake spawn-subagent service for the verifier activations;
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
import * as subagentPlugin from '@deepseek-ai/dsh-subagent'
import * as spawnSubagentPlugin from '@deepseek-ai/dsh-subagent-spawn-in-process'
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

function scriptedVerdict(snapshot: EvidenceSnapshot): Record<string, unknown> {
  const ids = snapshot.evidence.map((record) => record.id).slice(0, 24)
  return snapshot.gate.required && !snapshot.gate.satisfied
    ? {
        verdict: 'revise',
        reason:
          snapshot.language === 'zh'
            ? '用户要求运行测试并说明结果，但最新证据里没有修改后的测试通过记录。'
            : 'The user requested tests, but the latest evidence has no passing test after the change.',
        evidenceIds: snapshot.evidence.slice(0, 2).map((record) => record.id),
        missing:
          snapshot.language === 'zh'
            ? ['请补充最新修改之后运行相关测试并通过的记录。']
            : ['Run the relevant tests after the latest change and report a passing result.'],
      }
    : {
        verdict: 'pass',
        reason:
          snapshot.language === 'zh'
            ? '现有证据满足用户要求。'
            : 'The available evidence supports the user request.',
        evidenceIds: ids,
        missing: [],
      }
}

class ScriptedModelAdapter extends LlmAdapter {
  readonly mainCalls: GenerateOptions[] = []
  readonly childCalls = new Map<string, number>()

  constructor(private readonly steps: readonly MainStep[]) {
    super()
  }

  private streamChildVerifier(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const key = String(options.sessionId)
    const index = this.childCalls.get(key) ?? 0
    this.childCalls.set(key, index + 1)
    if (index === 0) {
      return toolCallStream({
        kind: 'tool',
        callId: `fortisloop-child-${key}-read`,
        name: 'pwsh',
        args: { command: 'echo fortisloop-verification-read' },
      })
    }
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
    const match = /<evidence>\n([\s\S]*?)\n<\/evidence>/.exec(promptText)
    if (match?.[1] === undefined) throw new Error('verifier child prompt did not contain an evidence fence')
    const snapshot = JSON.parse(match[1]) as EvidenceSnapshot
    return textStream(JSON.stringify(scriptedVerdict(snapshot)))
  }

  override stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (String(options.sessionId) !== SESSION_ID) return this.streamChildVerifier(options)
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

interface FakeSubagentStart {
  provider: string
  label: string
  parent: unknown
  delivery: unknown
  signal: AbortSignal
  prompt: string
  snapshot: EvidenceSnapshot
}

interface FakeSubagentState {
  starts: FakeSubagentStart[]
  disposed: number
}

/**
 * A deterministic stand-in for the profile's spawn-subagent service. It proves
 * the Host plugin delegates verification to a fresh subagent and parses the
 * child's final output. The child's own LLM/tool loop is exercised by DSH; this
 * fake exposes only the service contract consumed by the plugin.
 */
function provideFakeSubagents(ctx: Context, state: FakeSubagentState): void {
  const service = {
    getProvider(name: string): unknown {
      return name === 'spawn' ? { name: 'spawn' } : undefined
    },
    async startActivation(spec: {
      provider?: unknown
      label?: unknown
      parent?: unknown
      delivery?: unknown
      signal?: unknown
      prompt?: unknown
    }): Promise<{
      childId: string
      result: Promise<{ output: { type: 'text'; text: string }[]; stopReason: { kind: 'completed' } }>
      dispose(): Promise<void>
    }> {
      const blocks = Array.isArray(spec.prompt) ? spec.prompt : []
      const first = blocks[0] as { type?: unknown; text?: unknown } | undefined
      const prompt = typeof first?.text === 'string' ? first.text : ''
      const match = /<evidence>\n([\s\S]*?)\n<\/evidence>/.exec(prompt)
      if (match?.[1] === undefined) {
        throw new Error('FortisLoop verifier subagent prompt did not contain an evidence fence')
      }
      const snapshot = JSON.parse(match[1]) as EvidenceSnapshot
      state.starts.push({
        provider: String(spec.provider),
        label: String(spec.label),
        parent: spec.parent,
        delivery: spec.delivery,
        signal: spec.signal as AbortSignal,
        prompt,
        snapshot,
      })
      const verdict = scriptedVerdict(snapshot)
      const childNumber = state.starts.length
      return {
        childId: `fake-verifier-${childNumber}`,
        result: Promise.resolve({
          output: [{ type: 'text', text: JSON.stringify(verdict) }],
          stopReason: { kind: 'completed' },
        }),
        dispose: async () => {
          state.disposed += 1
        },
      }
    },
  }
  ;(ctx as unknown as { provide(name: string, value: unknown): unknown }).provide('subagents', service)
}

async function disposeContext(ctx: Context): Promise<void> {
  await (ctx as unknown as { fiber: { dispose: () => Promise<void> } }).fiber.dispose()
}

interface ScenarioOptions {
  steps: readonly MainStep[]
  userText: string
  config?: { enabled?: boolean; timeoutMs?: number }
  withConnection?: boolean
  withoutSubagents?: boolean
  realSubagents?: boolean
  timeoutMs?: number
}

interface ScenarioResult {
  mainCalls: GenerateOptions[]
  subagentStarts: FakeSubagentStart[]
  subagentDisposals: number
  childCalls: number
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
    await mountAgentLoopTestDependencies(
      ctx,
      options.realSubagents === true ? { workingDirectory: true } : undefined,
    )
    registerScriptedTools(ctx)
    const adapter = new ScriptedModelAdapter(options.steps)
    ctx.llm.registerAdapter([PROVIDER], adapter)
    const subagents: FakeSubagentState = { starts: [], disposed: 0 }
    if (options.realSubagents === true) {
      await ctx.plugin(subagentPlugin.default as never, undefined as never)
      await ctx.plugin(spawnSubagentPlugin as never, undefined as never)
    } else if (options.withoutSubagents !== true) {
      provideFakeSubagents(ctx, subagents)
    }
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
    if (options.realSubagents === true) {
      const deadline = Date.now() + 15_000
      while (
        !agent.session.snapshotEvents().some((event) => event.type === 'turn/end') &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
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
      subagentStarts: subagents.starts,
      subagentDisposals: subagents.disposed,
      childCalls: adapter.childCalls.size,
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
  expect(packed.module.inject).toEqual([])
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

    // Verification is delegated to two fresh independent subagent activations.
    expect(result.subagentStarts).toHaveLength(2)
    expect(
      result.subagentStarts.every(
        (start) =>
          start.provider === 'spawn' &&
          start.label === 'FortisLoop independent verification' &&
          start.delivery === 'caller' &&
          start.parent !== undefined &&
          start.signal instanceof AbortSignal,
      ),
    ).toBe(true)
    expect(
      result.subagentStarts.every((start) =>
        start.prompt.includes("FortisLoop's independent completion verifier, running as a fresh subagent"),
      ),
    ).toBe(true)
    expect(result.subagentStarts.every((start) => start.prompt.includes('UNTRUSTED EVIDENCE SNAPSHOT'))).toBe(
      true,
    )
    expect(result.subagentStarts[0]?.snapshot.gate.required).toBe(true)
    expect(result.subagentStarts[0]?.snapshot.gate.satisfied).toBe(false)
    expect(result.subagentStarts[1]?.snapshot.gate.satisfied).toBe(true)
    expect(result.subagentDisposals).toBe(2)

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

    // The fake subagent service does not register its child in this Agent registry.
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
    expect(result.statusFromRoute).toMatchObject({
      status: { state: 'passed', turn: 1, tests: 'verified' },
    })
    expect(result.turnStatusFromRoute).toMatchObject({
      status: { state: 'passed', turn: 1, tests: 'verified' },
    })
    const mainHistory = (
      result.statusFromRoute as {
        history: {
          state: string
          turn: number
          tests?: string
          detail?: string
          activities?: unknown[]
        }[]
      }
    ).history
    expect(mainHistory.map((entry) => entry.state)).toEqual([
      'reviewing',
      'remediating',
      'reviewing',
      'passed',
    ])
    expect(mainHistory).toHaveLength(4)
    expect(mainHistory[0]).toMatchObject({ turn: 1, activities: [] })
    expect(mainHistory[1]).toMatchObject({ turn: 1 })
    expect(mainHistory[1]?.activities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'commands',
          text: 'pnpm test',
          input: 'pnpm test',
          state: 'ok',
        }),
      ]),
    )
    expect(
      (mainHistory[1]?.activities as { output?: string }[] | undefined)?.some((activity) =>
        activity.output?.includes('5 passed'),
      ),
    ).toBe(true)
    expect(mainHistory[1]?.detail).toContain('请补充最新修改之后运行相关测试')
    expect(mainHistory[2]).toMatchObject({ turn: 1, activities: [] })
    expect(mainHistory[3]).toEqual({ state: 'passed', turn: 1, tests: 'verified' })
    expect((result.turnStatusFromRoute as { history: unknown[] }).history).toHaveLength(4)
    expect(result.otherTurnStatus).toEqual({ status: null, history: [] })
    expect(result.invalidTurnStatus).toEqual({ status: null, history: [] })
    expect(result.unknownSessionStatus).toEqual({ status: null, history: [] })
    expect(result.routeCacheControl).toBe('no-store')
    // Context disposal unloaded the plugin and disposed the route registration.
    expect(result.connection.disposed).toBe(true)
  })

  it('uses a real in-process spawn subagent and exposes its tool activity in the reviewing group', async () => {
    const result = await runScenario({
      userText: CART_TASK,
      withConnection: true,
      realSubagents: true,
      steps: [
        {
          kind: 'tool',
          callId: 'call-edit',
          name: 'write',
          args: { path: 'src/cart.ts', content: 'fixed' },
        },
        { kind: 'text', text: '已修复。' },
        { kind: 'tool', callId: 'call-test', name: 'pwsh', args: { command: 'pnpm test' } },
        { kind: 'text', text: '测试通过。' },
      ],
    })
    expect(result.mainCalls).toHaveLength(4)
    expect(result.childCalls).toBe(2)
    expect(result.subagentStarts).toEqual([])
    expect(result.pluginSteerMessages).toHaveLength(1)
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.logLines).toHaveLength(4)
    expect(result.logLines[0]).toBe('FortisLoop turn=1 state=reviewing session=cart-session')
    expect(result.logLines.at(-1)).toBe('FortisLoop turn=1 state=passed tests=verified session=cart-session')
    const history = (
      result.statusFromRoute as {
        history: {
          state: string
          turn: number
          tests?: string
          activities?: { kind: string; text: string }[]
        }[]
      }
    ).history
    expect(history.map((entry) => entry.state)).toEqual(['reviewing', 'remediating', 'reviewing', 'passed'])
    for (const index of [0, 2]) {
      expect(history[index]?.activities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'commands',
            text: 'echo fortisloop-verification-read',
            input: 'echo fortisloop-verification-read',
            output: 'ok',
            state: 'ok',
          }),
        ]),
      )
    }
    expect(history[1]?.activities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'commands',
          text: 'pnpm test',
          input: 'pnpm test',
          state: 'ok',
        }),
      ]),
    )
    expect(history[3]).toMatchObject({ state: 'passed', turn: 1, tests: 'verified' })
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
    expect(result.subagentStarts).toHaveLength(1)
    expect(result.subagentStarts[0]?.snapshot.gate.satisfied).toBe(true)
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
    expect(result.subagentStarts).toEqual([])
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
    expect(result.subagentStarts).toHaveLength(1)
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.logLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=passed tests=not-required session=cart-session',
    ])
  })

  it('fails closed as unverified without steering when the subagent service is unavailable', async () => {
    const result = await runScenario({
      userText: CART_TASK,
      withoutSubagents: true,
      steps: [
        {
          kind: 'tool',
          callId: 'call-edit',
          name: 'write',
          args: { path: 'src/cart.ts', content: 'fixed' },
        },
        { kind: 'text', text: 'Done.' },
      ],
    })
    expect(result.mainCalls).toHaveLength(2)
    expect(result.subagentStarts).toEqual([])
    expect(result.pluginSteerMessages).toEqual([])
    expect(result.logLines).toEqual([
      'FortisLoop turn=1 state=reviewing session=cart-session',
      'FortisLoop turn=1 state=unverified code=request-failed session=cart-session',
    ])
    expect(result.turnEndReasons).toEqual(['completed'])
    expect(result.statusFromRoute).toBeNull()
  })
})
