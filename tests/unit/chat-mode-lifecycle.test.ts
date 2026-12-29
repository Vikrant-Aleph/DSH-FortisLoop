import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { apply } from '../../src/index.js'
import { Events } from '../helpers/fixtures.js'

const verdict = { verdict: 'PASS', summary: 'ok', evidence: ['ok'], issues: [], clarifications: [] }
type Listener = (...args: unknown[]) => unknown

describe('Chat mode review lifecycle', () => {
  it('invalidates a running review on forced preset change without late PASS or feedback and preserves other sessions', async () => {
    const listeners = new Map<string, Set<Listener>>()
    const disposers: (() => unknown)[] = []
    const services = new Map<string, unknown>()
    const modes = new Map<object, string>()
    const agents = new Map<string, unknown>()
    const steers: string[] = []
    let registered: ToolDefinition | undefined
    let route: { fetch: (request: Request) => Promise<Response> } | undefined
    let release!: (value: unknown) => void
    let verifierSignal: AbortSignal | undefined
    let deferred = new Promise((resolve) => {
      release = resolve
    })
    const activation = vi.fn(async (spec: { childId: string; signal: AbortSignal }) => {
      verifierSignal = spec.signal
      return { childId: spec.childId, result: deferred, dispose: async () => {} }
    })
    const tools = {
      register: (tool: ToolDefinition) => {
        registered = tool
        return () => {}
      },
      guard: () => () => {},
    }
    const host = {
      get: (name: string) => services.get(name),
      logger: () => ({ info: () => {}, warn: () => {} }),
      on: (name: string, listener: Listener) => {
        const set = listeners.get(name) ?? new Set<Listener>()
        set.add(listener)
        listeners.set(name, set)
        return () => set.delete(listener)
      },
      effect: (factory: () => unknown) => {
        const result = factory()
        if (result && typeof result === 'object' && Symbol.iterator in result) {
          for (const value of result as Iterable<unknown>)
            if (typeof value === 'function') disposers.push(value as () => unknown)
        } else if (typeof result === 'function') disposers.push(result as () => unknown)
      },
      inject: (deps: string[], callback: (scope: Record<string, unknown>) => void) => {
        if (!deps.every((name) => services.has(name))) return
        const scope: Record<string, unknown> = {
          effect: (factory: () => unknown) => {
            const dispose = factory()
            if (typeof dispose === 'function') disposers.push(dispose as () => unknown)
          },
        }
        for (const name of deps) scope[name] = services.get(name)
        callback(scope)
      },
    }
    const makeAgent = (id: string, mode: string, passive = false) => {
      const builder = new Events(0).turnStart(1).user('Fix the reported bug.')
      const events = passive
        ? builder.assistant(1, 1, 'The bug is fixed.').build()
        : builder
            .assistant(1, 1, 'Checking.', {
              toolCalls: [{ id: 'call', name: 'verify_task', arguments: '{}' }],
            })
            .toolCall(1, 1, 'call', 'verify_task', '{}')
            .build()
      const session = {
        id,
        header: {},
        seq: events.length,
        snapshotEvents: () => events,
        requestHeader: () => undefined,
      }
      const context = { tools: { restrict: () => () => {} } }
      const agent = {
        id,
        ctx: context,
        session,
        inbox: { nextStep: [], nextTurn: [] },
        status: 'idle',
        model: { current: () => undefined },
        steer: (message: unknown) => {
          steers.push(JSON.stringify(message))
        },
      }
      modes.set(context, mode)
      agents.set(id, agent)
      return agent
    }
    const changing = makeAgent('changing', 'standard')
    const parallel = makeAgent('parallel', 'standard')
    services.set('agentPresets', { composedPreset: (context: object) => modes.get(context) })
    services.set('agents', { get: (id: string) => agents.get(id), list: () => [...agents.values()] })
    services.set('subagents', {
      getProvider: () => ({}),
      rootOf: (agent: unknown) => agent,
      listDescendants: async () => [],
      startActivation: activation,
    })
    services.set('tools', tools)
    services.set('connection', {
      fetch: {
        register: (value: typeof route) => {
          route = value
          return () => {}
        },
      },
    })
    apply(host as unknown as Context, { enabled: true })
    if (registered === undefined || route === undefined) throw new Error('host registrations missing')
    const tool = registered as ToolDefinition
    const statusRoute = route as { fetch: (request: Request) => Promise<Response> }
    const context = (agent: unknown): ToolRunContext =>
      ({
        callId: 'call',
        name: 'verify_task',
        arguments: {},
        agent,
        signal: new AbortController().signal,
        deferContext: () => undefined,
        concludeTurn: () => undefined,
      }) as unknown as ToolRunContext
    const work = tool.execute({}, context(changing))
    for (let i = 0; i < 100 && activation.mock.calls.length === 0; i++)
      await new Promise((resolve) => setTimeout(resolve, 0))
    expect(activation).toHaveBeenCalledTimes(1)
    modes.set(changing.ctx, 'chat')
    for (const listener of listeners.get('session/event') ?? [])
      listener(changing.session, { type: 'agent-preset/selected', data: { agentPreset: 'chat' } })
    await expect(work).rejects.toThrow(/cancel|invalidat/i)
    expect(verifierSignal?.aborted).toBe(true)
    const readStatus = async (id: string) =>
      (await statusRoute.fetch(new Request(`http://localhost/api/fortisloop.status?sessionId=${id}`))).json()
    expect(await readStatus('changing')).toEqual({ status: null, history: [] })
    release({ output: [{ type: 'text', text: JSON.stringify(verdict) }], stopReason: { kind: 'completed' } })
    await Promise.resolve()
    expect(await readStatus('changing')).toEqual({ status: null, history: [] })
    expect(steers).toEqual([])
    // A separate Standard session remains eligible; Chat state is not global.
    await expect(tool.execute({}, context(parallel))).resolves.toEqual(verdict)
    expect(activation).toHaveBeenCalledTimes(2)
    // The passive path may otherwise deliver repair feedback to the same Agent.
    const passive = makeAgent('passive', 'standard', true)
    deferred = new Promise((resolve) => {
      release = resolve
    })
    const stopping = [...(listeners.get('agent/turn-stopping') ?? [])][0]
    expect(stopping).toBeDefined()
    const passiveWork = Promise.resolve(
      stopping?.({ agent: passive, turn: 1, signal: new AbortController().signal }),
    )
    for (let i = 0; i < 100 && activation.mock.calls.length < 3; i++)
      await new Promise((resolve) => setTimeout(resolve, 0))
    expect(activation).toHaveBeenCalledTimes(3)
    modes.set(passive.ctx, 'chat')
    for (const listener of listeners.get('session/event') ?? [])
      listener(passive.session, { type: 'agent-preset/selected', data: { agentPreset: 'chat' } })
    await passiveWork
    release({
      output: [
        {
          type: 'text',
          text: JSON.stringify({
            verdict: 'INCOMPLETE',
            summary: 'missing',
            evidence: [],
            issues: [{ type: 'missing', requirement: 'fix bug', finding: 'not fixed', suggestion: 'fix it' }],
            clarifications: [],
          }),
        },
      ],
      stopReason: { kind: 'completed' },
    })
    await Promise.resolve()
    expect(steers).toEqual([])
    expect(await readStatus('passive')).toEqual({ status: null, history: [] })
    for (const dispose of disposers.reverse()) await dispose()
  })
})
