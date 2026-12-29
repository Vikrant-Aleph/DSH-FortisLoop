import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { assertSupportedJsonSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import {
  VERIFIER_SYSTEM_PROMPT,
  VERIFY_TASK_SYSTEM_PROMPT,
  VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT,
} from '../../src/core/prompt.js'
import type { EventLike, VerificationResult } from '../../src/core/types.js'
import {
  VERIFY_TASK_OUTPUT_SCHEMA,
  VERIFY_TASK_TOOL_DESCRIPTION,
  VERIFY_TASK_TOOL_NAME,
  apply,
  inject,
  readCandidateObservation,
  readTaskWorkspaceState,
  renderVerifyTaskResultText,
  toVerifyTaskResult,
  turnForVerifyTaskCall,
  validateVerifyTaskArgs,
} from '../../src/index.js'
import { Events } from '../helpers/fixtures.js'

const PASS: VerificationResult = {
  verdict: 'PASS',
  summary: 'The current work satisfies the requirement.',
  evidence: ['The requested change is present.'],
  issues: [],
  clarifications: [],
}
const INCOMPLETE: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: 'The implementation is incomplete.',
  evidence: ['The requested change is missing.'],
  issues: [
    {
      type: 'missing',
      requirement: 'Make the requested change.',
      finding: 'The requested change is absent.',
      suggestion: 'Apply the requested change.',
    },
  ],
  clarifications: [],
}

type Listener = (...args: unknown[]) => unknown
type Disposer = () => unknown

class FakeHost {
  readonly services = new Map<string, unknown>()
  readonly disposers: Disposer[] = []
  readonly listeners = new Map<string, Set<Listener>>()
  readonly logs: Array<{ level: 'info' | 'warn'; message: string }> = []
  readonly injectCalls: string[][] = []
  readonly ctx: Record<string, unknown>

  constructor() {
    this.ctx = {
      logger: () => ({
        info: (message: string) => {
          this.logs.push({ level: 'info', message })
        },
        warn: (message: string) => {
          this.logs.push({ level: 'warn', message })
        },
      }),
      on: (name: string, listener: Listener) => {
        let set = this.listeners.get(name)
        if (set === undefined) {
          set = new Set()
          this.listeners.set(name, set)
        }
        set.add(listener)
        return () => {
          set?.delete(listener)
        }
      },
      effect: (execute: unknown) => this.runEffect(execute),
      inject: (deps: string[], callback: (scope: Record<string, unknown>) => void) =>
        this.inject(deps, callback),
      get: (name: string) => this.services.get(name),
    }
  }

  addDisposer(value: unknown): void {
    if (typeof value === 'function') this.disposers.push(value as Disposer)
  }

  runEffect(execute: unknown): Disposer {
    if (typeof execute !== 'function') return () => undefined
    if (Object.prototype.toString.call(execute) === '[object GeneratorFunction]') {
      const iterator = (execute as () => Generator<unknown, unknown, unknown>)()
      while (true) {
        const step = iterator.next()
        if (step.done) {
          this.addDisposer(step.value)
          break
        }
        this.addDisposer(step.value)
      }
      return () => undefined
    }
    this.addDisposer((execute as () => unknown)())
    return () => undefined
  }

  inject(deps: string[], callback: (scope: Record<string, unknown>) => void): void {
    this.injectCalls.push([...deps])
    if (!deps.every((dep) => this.services.has(dep))) return
    const scope: Record<string, unknown> = {
      effect: (execute: unknown) => this.runEffect(execute),
    }
    for (const dep of deps) scope[dep] = this.services.get(dep)
    callback(scope)
  }

  async emit(name: string, ...args: unknown[]): Promise<void> {
    for (const listener of [...(this.listeners.get(name) ?? [])]) await listener(...args)
  }

  async unload(): Promise<void> {
    while (this.disposers.length > 0) {
      const dispose = this.disposers.pop()
      if (dispose === undefined) continue
      try {
        const result = dispose()
        if (result !== null && typeof result === 'object' && 'then' in result) await result
      } catch {
        // cleanup failures are irrelevant to the assertions
      }
    }
  }

  infoLines(): string[] {
    return this.logs.filter((entry) => entry.level === 'info').map((entry) => entry.message)
  }
}

interface AgentState {
  restrictionFilters: Record<string, unknown>[]
  restrictionLifted: number
  steers: string[]
}

function makeAgent(
  host: FakeHost,
  id: string,
  options: { header?: Record<string, unknown>; events?: readonly EventLike[] } = {},
) {
  const state: AgentState = { restrictionFilters: [], restrictionLifted: 0, steers: [] }
  const events = [...(options.events ?? [])]
  const session = {
    id,
    header: options.header ?? {},
    events,
    get seq() {
      return events.length === 0 ? 0 : (events[events.length - 1]?.seq ?? 0) + 1
    },
    snapshotEvents: () => [...events],
    requestHeader: () => undefined,
  }
  const agent: Record<string, unknown> = {
    id,
    session,
    inbox: { nextStep: [], nextTurn: [] },
    status: 'idle',
    model: { current: () => undefined },
    steer: (message: unknown) => {
      state.steers.push(JSON.stringify(message))
    },
    ctx: {
      tools: {
        restrict: (filter: Record<string, unknown>) => {
          state.restrictionFilters.push(filter)
          return () => {
            state.restrictionLifted += 1
          }
        },
      },
    },
  }
  void host
  return { agent, session, state }
}

function makeTools() {
  const registered: unknown[] = []
  const guards: unknown[] = []
  const service = {
    registered,
    guards,
    register: (tool: unknown) => {
      registered.push(tool)
      return () => {
        const index = registered.indexOf(tool)
        if (index >= 0) registered.splice(index, 1)
      }
    },
    guard: (guard: unknown) => {
      guards.push(guard)
      return () => {
        const index = guards.indexOf(guard)
        if (index >= 0) guards.splice(index, 1)
      }
    },
  }
  return { service, registered, guards }
}

interface PromptSection {
  name: string
  order: number
  interpolate: boolean
  text: (assembly: { session?: { header?: unknown } }) => string
}

function makeSystemPrompt(host: FakeHost) {
  const sections: PromptSection[] = []
  const service = {
    sections,
    section: (definition: PromptSection) => {
      sections.push(definition)
      const dispose = () => {
        const index = sections.indexOf(definition)
        if (index >= 0) sections.splice(index, 1)
      }
      host.addDisposer(dispose)
      return dispose
    },
  }
  return { service, sections }
}

interface FetchRoute {
  path: string
  methods: readonly string[]
  requestBody: string
  fetch: (request: Request) => Promise<Response>
}

function makeConnection() {
  const routes: FetchRoute[] = []
  const service = {
    routes,
    fetch: {
      register: (route: FetchRoute) => {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
  }
  return { service, routes }
}

interface ScriptedSubagent {
  verdict?: VerificationResult
  stop?: string
  manual?: boolean
  response?: (spec: Record<string, unknown>) => unknown
}

interface SubagentResultLike {
  output: { type: string; text: string }[]
  stopReason: { kind: string }
}

interface SubagentState {
  queue: ScriptedSubagent[]
  activations: Record<string, unknown>[]
  disposed: number
  release?: (verdict?: VerificationResult, stop?: string) => void
}

function makeSubagents(host: FakeHost, rootFor: Map<unknown, unknown>, gate: { descendants: unknown[] }) {
  const state: SubagentState = { queue: [], activations: [], disposed: 0 }
  const service = {
    state,
    gate,
    rootFor,
    getProvider: (name: string) => (name === 'spawn' ? {} : undefined),
    rootOf: (caller: unknown) => rootFor.get(caller) ?? caller,
    listDescendants: async (_rootSessionId: string) => gate.descendants,
    startActivation: async (spec: Record<string, unknown>) => {
      state.activations.push(spec)
      const entry = state.queue.shift() ?? { verdict: PASS }
      const childId = String(spec['childId'] ?? 'child')
      const dispose = async () => {
        state.disposed += 1
      }
      if (entry.manual === true) {
        const result = new Promise<SubagentResultLike>((resolve) => {
          state.release = (verdict = PASS, stop = 'completed') => {
            resolve({
              output: [{ type: 'text', text: JSON.stringify(verdict) }],
              stopReason: { kind: stop },
            })
          }
        })
        return { childId, result, dispose }
      }
      return {
        childId,
        result: Promise.resolve({
          output: [{ type: 'text', text: JSON.stringify(entry.response?.(spec) ?? entry.verdict ?? PASS) }],
          stopReason: { kind: entry.stop ?? 'completed' },
        }),
        dispose,
      }
    },
  }
  void host
  return { service, state }
}

function makeAgents(initial: Record<string, unknown>[]) {
  const byId = new Map(initial.map((agent) => [String(agent['id']), agent]))
  const list = [...initial]
  return {
    byId,
    list,
    service: {
      get: (id: string) => byId.get(id),
      list: () => [...list],
    },
  }
}

function verifyEvents(callId: string): readonly EventLike[] {
  return new Events(0)
    .turnStart(1)
    .user('Fix the reported bug.')
    .assistant(1, 1, 'Checking the current work.', {
      toolCalls: [{ id: callId, name: VERIFY_TASK_TOOL_NAME, arguments: '{}' }],
    })
    .toolCall(1, 1, callId, VERIFY_TASK_TOOL_NAME, '{}')
    .build()
}

/** Real PTC event shape: no tool/call for the nested verify_task sub-call. */
function ptcVerifyEvents(runCallId: string, subCallId: string): readonly EventLike[] {
  return new Events(0)
    .turnStart(1)
    .user('Fix the reported bug.')
    .assistant(1, 1, 'Running the verification program.', {
      toolCalls: [{ id: runCallId, name: 'run_code', arguments: '{"code":"await tools.verify_task({})"}' }],
    })
    .toolCall(1, 1, runCallId, 'run_code', '{"code":"await tools.verify_task({})"}')
    .push('tool/ptc-dispatch-start', {
      rootCallId: runCallId,
      parentCallId: runCallId,
      subCallId,
      name: VERIFY_TASK_TOOL_NAME,
      arguments: {},
    })
    .build()
}

function runContext(agent: unknown, callId: string, parent?: unknown): ToolRunContext {
  return {
    callId,
    name: VERIFY_TASK_TOOL_NAME,
    arguments: {},
    agent,
    signal: new AbortController().signal,
    ...(parent === undefined ? {} : { parent }),
    deferContext: () => undefined,
    concludeTurn: () => undefined,
  } as unknown as ToolRunContext
}

function verifierPayload(spec: Record<string, unknown>): Record<string, unknown> {
  const prompt = spec['prompt'] as { type?: string; text?: string }[] | undefined
  const text = prompt?.[0]?.text ?? ''
  const match = /<fortisloop-verification-input>\n([\s\S]*?)\n<\/fortisloop-verification-input>/.exec(text)
  if (match?.[1] === undefined) throw new Error('missing verifier input fence')
  return JSON.parse(match[1]) as Record<string, unknown>
}

async function waitUntil(check: () => boolean, attempts = 400): Promise<void> {
  for (let index = 0; index < attempts; index += 1) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('condition not reached')
}

function setupEnabled(
  events: readonly EventLike[] = verifyEvents('review-1'),
  cwd?: string,
  options: { config?: Record<string, unknown>; llm?: unknown } = {},
) {
  const host = new FakeHost()
  const tools = makeTools()
  const systemPrompt = makeSystemPrompt(host)
  const connection = makeConnection()
  const main = makeAgent(host, 'main-session', {
    events,
    ...(cwd === undefined ? {} : { header: { cwd } }),
  })
  const agents = makeAgents([main.agent])
  const rootFor = new Map<unknown, unknown>([[main.agent, main.agent]])
  const gate = { descendants: [] as unknown[] }
  const subagents = makeSubagents(host, rootFor, gate)
  host.services.set('tools', tools.service)
  host.services.set('systemPrompt', systemPrompt.service)
  host.services.set('connection', connection.service)
  host.services.set('agents', agents.service)
  host.services.set('subagents', subagents.service)
  if (options.llm !== undefined) host.services.set('llm', options.llm)
  if (options.config === undefined) apply(host.ctx as never)
  else apply(host.ctx as never, options.config as never)
  const tool = tools.registered[0] as ToolDefinition
  return { host, tools, systemPrompt, connection, main, agents, rootFor, gate, subagents, tool }
}

function statusRoute(connection: { routes: FetchRoute[] }) {
  const route = connection.routes.find((item) => item.path === '/api/fortisloop.status')
  if (route === undefined) throw new Error('missing status route')
  return async (sessionId: string, turn?: number) => {
    const params = new URLSearchParams({ sessionId })
    if (turn !== undefined) params.set('turn', String(turn))
    const response = await route.fetch(
      new Request(`http://fortisloop.local/api/fortisloop.status?${params.toString()}`),
    )
    return (await response.json()) as {
      status: { state: string; turn: number; trigger?: string; callId?: string } | null
      history: { state: string; trigger?: string; callId?: string }[]
    }
  }
}

let tempRoots: string[] = []
async function makeTempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'fortisloop-workspace-'))
  tempRoots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

function toolEvents(
  calls: readonly { name: string; args: unknown }[],
  task = 'Fix the file.',
): readonly EventLike[] {
  const b = new Events(0).turnStart(1).user(task)
  calls.forEach((call, index) => {
    const id = `call-${index + 1}`
    const serialized = JSON.stringify(call.args)
    b.assistant(1, 1, 'Working.', { toolCalls: [{ id, name: call.name, arguments: serialized }] })
    b.toolCall(1, 1, id, call.name, serialized)
  })
  return b.build()
}

describe('verify_task registration, static schema and prompt', () => {
  it('keeps verify_task registered but disabled and hides its prompt when configured off', async () => {
    expect(inject).toEqual([])
    const disabledHost = new FakeHost()
    const disabledTools = makeTools()
    const disabledPrompt = makeSystemPrompt(disabledHost)
    const disabledConnection = makeConnection()
    disabledHost.services.set('tools', disabledTools.service)
    disabledHost.services.set('systemPrompt', disabledPrompt.service)
    disabledHost.services.set('connection', disabledConnection.service)
    apply(disabledHost.ctx as never, { enabled: false })
    expect(disabledTools.registered).toHaveLength(1)
    expect(disabledTools.guards).toHaveLength(1)
    expect(disabledPrompt.sections).toHaveLength(1)
    expect(disabledPrompt.sections[0]?.name).toContain('verify')
    expect(disabledPrompt.sections[0]?.text({ session: { header: {} } })).toBe('')
    expect(disabledHost.injectCalls.some((deps) => deps.includes('tools'))).toBe(true)
    expect(disabledHost.injectCalls.some((deps) => deps.includes('systemPrompt'))).toBe(true)
    expect(disabledHost.logs).toEqual([])
    await disabledHost.unload()

    const enabled = setupEnabled()
    const tool = enabled.tool
    expect(tool.name).toBe('verify_task')
    expect(enabled.tools.registered).toHaveLength(1)
    expect(enabled.tools.guards).toHaveLength(1)
    expect(tool.output.schema).toBe(VERIFY_TASK_OUTPUT_SCHEMA)
    assertSupportedJsonSchema(tool.parameters as unknown)
    assertSupportedJsonSchema(tool.output.schema as unknown)
    const parameters = tool.parameters as {
      type?: unknown
      properties: Record<string, unknown>
      required?: unknown
      additionalProperties?: unknown
    }
    expect(Object.keys(parameters).sort()).toEqual(['additionalProperties', 'properties', 'type'])
    expect(parameters.type).toBe('object')
    expect(parameters.properties).toEqual({
      pending_action: {
        type: 'string',
        description: expect.stringContaining('Optional natural-language description'),
      },
    })
    expect(parameters.required).toBeUndefined()
    expect(parameters.additionalProperties).toBe(false)
    expect(tool.description).toContain("Independently verify current work against the user's requirements")
    expect(tool.description).toBe(VERIFY_TASK_TOOL_DESCRIPTION)
    expect(tool.description).toContain('wait for an explicit PASS')
    expect(tool.description).toContain('not additional authorization or proof of execution')
    for (const verdict of [PASS, INCOMPLETE]) {
      expect(
        validateJsonSchemaValue(tool.output.schema as never, toVerifyTaskResult(verdict) as never, 'result'),
      ).toEqual([])
    }
    expect(
      validateJsonSchemaValue(
        tool.output.schema as never,
        { ...toVerifyTaskResult(PASS), outcome: 'verdict' } as never,
        'result',
      ).length,
    ).toBeGreaterThan(0)
    expect(
      validateJsonSchemaValue(tool.output.schema as never, 'PASS' as never, 'result').length,
    ).toBeGreaterThan(0)

    const rendered = tool.output.render({}, toVerifyTaskResult(PASS) as never)
    expect(rendered).toHaveLength(1)
    const block = rendered[0] as { type?: unknown; text?: unknown }
    expect(block.type).toBe('text')
    expect(String(block.text)).toBe(JSON.stringify(toVerifyTaskResult(PASS)))
    const parsedPass = JSON.parse(String(block.text)) as VerificationResult
    expect(parsedPass).toEqual(toVerifyTaskResult(PASS))
    expect(validateJsonSchemaValue(tool.output.schema as never, parsedPass as never, 'result')).toEqual([])
    const parsedIncomplete = JSON.parse(
      renderVerifyTaskResultText(toVerifyTaskResult(INCOMPLETE)),
    ) as VerificationResult
    expect(parsedIncomplete).toEqual(toVerifyTaskResult(INCOMPLETE))
    expect(validateJsonSchemaValue(tool.output.schema as never, parsedIncomplete as never, 'result')).toEqual(
      [],
    )

    // JSON stays parseable, escapes embedded newlines, and keeps redaction /
    // markup containment without any enclosing prose.
    const sensitive: VerificationResult = {
      ...PASS,
      summary: 'line one\nline two <tag>',
      evidence: ['token sk-abcdefghijklmnopqrstuvwxyz', 'a\r\nb'],
    }
    const sensitiveJson = renderVerifyTaskResultText(sensitive)
    expect(sensitiveJson).toContain('line one\\nline two')
    expect(sensitiveJson).toContain('a\\r\\nb')
    const sensitiveParsed = JSON.parse(sensitiveJson) as VerificationResult
    expect(sensitiveParsed.summary).toBe('line one\nline two ‹tag›')
    expect(sensitiveParsed.evidence[0]).toBe('token [REDACTED]')
    expect(sensitiveParsed.evidence[1]).toBe('a\r\nb')
    expect(validateJsonSchemaValue(tool.output.schema as never, sensitiveParsed as never, 'result')).toEqual(
      [],
    )

    const section = enabled.systemPrompt.sections[0] as PromptSection
    expect(enabled.systemPrompt.sections).toHaveLength(1)
    expect(section.name).toBe('fortisloop-verify-task')
    expect(section.order).toBe(700)
    expect(section.interpolate).toBe(false)
    expect(section.text({ session: { header: {} } })).toBe(VERIFY_TASK_SYSTEM_PROMPT)
    expect(section.text({ session: { header: { origin: 'subagent' } } })).toBe('')
    expect(section.text({ session: { header: { delegationDepth: 1 } } })).toBe('')
    expect(section.text({})).toBe('')
    expect(section.text({ session: { header: {} } })).not.toContain('You are an independent task verifier')

    await enabled.host.unload()
    expect(enabled.tools.registered).toEqual([])
    expect(enabled.tools.guards).toEqual([])
    expect(enabled.systemPrompt.sections).toEqual([])
    expect(enabled.connection.routes).toEqual([])
  })

  it('falls back to safe pause guidance when the tools service is missing', async () => {
    const host = new FakeHost()
    const prompt = makeSystemPrompt(host)
    host.services.set('systemPrompt', prompt.service)
    apply(host.ctx as never)
    expect(host.injectCalls.some((deps) => deps.includes('tools'))).toBe(true)
    const section = prompt.sections[0] as PromptSection | undefined
    expect(section).toBeDefined()
    expect(section?.text({ session: { header: {} } })).toBe(VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT)
    expect(section?.text({ session: { header: {} } })).not.toContain('verify_task')
    expect(section?.text({ session: { header: { origin: 'subagent' } } })).toBe('')
    expect(host.logs).toEqual([])
    await host.unload()
  })
})

describe('verify_task permissions: main root only in Native and PTC', () => {
  it('restricts the tool for every non-main Agent and guards direct, nested-PTC and non-root calls', async () => {
    const host = new FakeHost()
    const tools = makeTools()
    const systemPrompt = makeSystemPrompt(host)
    const main = makeAgent(host, 'main')
    const existingChild = makeAgent(host, 'existing-child', { header: { origin: 'subagent' } })
    const side = makeAgent(host, 'side', { header: { origin: 'side' } })
    const agents = makeAgents([main.agent, existingChild.agent, side.agent])
    const rootFor = new Map<unknown, unknown>([
      [main.agent, main.agent],
      [existingChild.agent, main.agent],
      [side.agent, side.agent],
    ])
    const subagents = makeSubagents(host, rootFor, { descendants: [] })
    host.services.set('tools', tools.service)
    host.services.set('systemPrompt', systemPrompt.service)
    host.services.set('agents', agents.service)
    host.services.set('subagents', subagents.service)
    apply(host.ctx as never)

    expect(main.state.restrictionFilters).toEqual([])
    expect(existingChild.state.restrictionFilters).toEqual([{ deny: ['verify_task'] }])
    expect(side.state.restrictionFilters).toEqual([{ deny: ['verify_task'] }])

    const futureChild = makeAgent(host, 'future-child', { header: { origin: 'subagent' } })
    rootFor.set(futureChild.agent, main.agent)
    agents.byId.set('future-child', futureChild.agent)
    agents.list.push(futureChild.agent)
    await host.emit('agent/created', { agent: futureChild.agent })
    expect(futureChild.state.restrictionFilters).toEqual([{ deny: ['verify_task'] }])
    await host.emit('agent/created', { agent: futureChild.agent })
    expect(futureChild.state.restrictionFilters).toHaveLength(1)

    const futureMain = makeAgent(host, 'future-main')
    rootFor.set(futureMain.agent, futureMain.agent)
    agents.byId.set('future-main', futureMain.agent)
    agents.list.push(futureMain.agent)
    await host.emit('agent/created', { agent: futureMain.agent })
    expect(futureMain.state.restrictionFilters).toEqual([])

    const guard = tools.guards[0] as (execution: Record<string, unknown>) => unknown
    expect(guard({ name: 'pwsh', agent: main.agent })).toBeUndefined()
    expect(guard({ name: VERIFY_TASK_TOOL_NAME })).toEqual(expect.any(String))
    expect(guard({ name: VERIFY_TASK_TOOL_NAME, agent: existingChild.agent })).toEqual(expect.any(String))
    expect(guard({ name: VERIFY_TASK_TOOL_NAME, agent: side.agent })).toEqual(expect.any(String))
    // Native direct and PTC program calls by the main root Agent are both allowed.
    expect(guard({ name: VERIFY_TASK_TOOL_NAME, agent: main.agent })).toBeUndefined()
    expect(guard({ name: VERIFY_TASK_TOOL_NAME, agent: main.agent, parent: {} })).toBeUndefined()
    const notRoot = makeAgent(host, 'not-root')
    rootFor.set(notRoot.agent, main.agent)
    expect(guard({ name: VERIFY_TASK_TOOL_NAME, agent: notRoot.agent })).toEqual(expect.any(String))

    await host.unload()
    expect(tools.registered).toEqual([])
    expect(tools.guards).toEqual([])
    expect(existingChild.state.restrictionLifted).toBeGreaterThan(0)
    expect(futureChild.state.restrictionLifted).toBeGreaterThan(0)
  })
})

describe('verify_task execute contract', () => {
  it('observes git metadata without invoking configured worktree filters', async () => {
    const root = await makeTempRoot()
    const git = (...args: string[]): void => {
      execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' })
    }
    git('init')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.invalid')
    await writeFile(path.join(root, 'file.txt'), 'initial\n')
    git('add', 'file.txt')
    git('commit', '-m', 'fixture')
    const marker = path.join(root, 'filter-ran')
    const script = path.join(root, 'filter.cjs')
    await writeFile(script, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'unexpected')\n`)
    git('config', 'filter.test.clean', `node "${script.replaceAll('\\', '/')}"`)
    await writeFile(path.join(root, '.gitattributes'), '*.txt filter=test\n')
    await writeFile(path.join(root, 'file.txt'), 'modified\n')
    const observation = await readCandidateObservation(root)
    expect(observation).toMatchObject({ source: 'git', reliable: true })
    expect(observation?.content).toContain('Worktree contents and untracked files not inspected')
    await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('cleans up both verifier children after a grounded correction', async () => {
    const enabled = setupEnabled()
    const { tool, main, subagents, gate, agents, host } = enabled
    subagents.state.queue.push(
      {
        response: (spec) => {
          const payload = verifierPayload(spec)
          const scope = payload['scope'] as { operationKey: string; requirementIds: string[] }
          const requirementId = scope.requirementIds[0] as string
          return {
            result: {
              verdict: 'UNVERIFIED',
              summary: 'Not executed',
              evidence: [],
              issues: [
                {
                  type: 'unverified',
                  requirement: requirementId,
                  finding: 'Not executed',
                  suggestion: 'Check',
                },
              ],
              clarifications: [],
            },
            stageInconsistency: {
              kind: 'pending-action-deferral',
              operationKey: scope.operationKey,
              requirementId,
            },
          }
        },
      },
      {
        response: (spec) => {
          const payload = verifierPayload(spec)
          const scope = payload['scope'] as { operationKey: string }
          const observations = (payload['operationObservations'] ?? []) as { seq: number }[]
          return {
            result: PASS,
            stageAssessment: {
              kind: 'pre-action-ready',
              operationKey: scope.operationKey,
              observationSeqs: observations.map((item) => item.seq),
            },
          }
        },
      },
    )
    expect(
      await tool.execute(
        { pending_action: 'Propose an action for the requested bug fix' },
        runContext(main.agent, 'review-1'),
      ),
    ).toEqual(PASS)
    expect(subagents.state.activations).toHaveLength(2)
    expect(subagents.state.disposed).toBe(2)
    const firstChild = String(subagents.state.activations[0]?.['childId'])
    gate.descendants.push({ kind: 'child', id: firstChild, parentId: 'main-session' })
    agents.byId.set(firstChild, { id: firstChild, status: 'running' })
    await expect(tool.execute({}, runContext(main.agent, 'review-1'))).rejects.toThrow('still pending')
    expect(subagents.state.activations).toHaveLength(2)
    await host.unload()
  })

  it('explains a persistent pre-action stage inconsistency without granting approval', async () => {
    const enabled = setupEnabled()
    const response = (spec: Record<string, unknown>) => {
      const scope = verifierPayload(spec)['scope'] as { operationKey: string; requirementIds: string[] }
      const requirementId = scope.requirementIds[0] as string
      return {
        result: {
          verdict: 'UNVERIFIED',
          summary: 'Not executed',
          evidence: [],
          issues: [
            { type: 'unverified', requirement: requirementId, finding: 'Not executed', suggestion: 'Check' },
          ],
          clarifications: [],
        },
        stageInconsistency: {
          kind: 'pending-action-deferral',
          operationKey: scope.operationKey,
          requirementId,
        },
      }
    }
    enabled.subagents.state.queue.push({ response }, { response })
    const call = () =>
      enabled.tool.execute(
        { pending_action: 'Propose an action for the requested bug fix' },
        runContext(enabled.main.agent, 'review-1'),
      )
    const message =
      'post-action-only evidence during a pre-action review; unchanged scope will not be retried. This is NOT a PASS and no approval was given.'
    await expect(call()).rejects.toThrow(message)
    await expect(call()).rejects.toThrow(message)
    expect(enabled.subagents.state.activations).toHaveLength(2)
    await enabled.host.unload()
  })

  it('runs the shared Host verifier, returns the five-field PASS, records action status, and still runs a later passive review', async () => {
    const enabled = setupEnabled()
    const { host, subagents, main, connection, tool } = enabled
    const value = await tool.execute({}, runContext(main.agent, 'review-1'))
    expect(value).toEqual(PASS)
    expect(value).not.toHaveProperty('outcome')
    expect(validateJsonSchemaValue(tool.output.schema as never, value as never, 'result')).toEqual([])
    expect(subagents.state.activations).toHaveLength(1)
    const spec = subagents.state.activations[0] ?? {}
    expect(spec['provider']).toBe('spawn')
    expect(spec['parent']).toBe(main.agent)
    expect(spec['delivery']).toBe('caller')
    expect(spec['label']).toContain('FortisLoop')
    expect(String(spec['childId'])).not.toHaveLength(0)
    const verifierPrompt = JSON.stringify(spec['prompt'])
    expect(verifierPrompt).toContain('fortisloop-verification-input')
    expect(verifierPrompt).toContain('Fix the reported bug.')
    expect(verifierPrompt).not.toContain('You are an independent task verifier')
    expect(verifierPrompt).not.toContain(VERIFIER_SYSTEM_PROMPT.slice(0, 40))
    expect(verifierPrompt).not.toContain('fortisloop_action_review')
    expect(spec['signal']).toBeInstanceOf(AbortSignal)
    expect(main.state.steers).toEqual([])
    expect(subagents.state.disposed).toBe(1)

    let statusLines = host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(statusLines).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=passed trigger=action callId=review-1 session=main-session',
    ])
    expect(statusLines.join('\n')).not.toContain('Fix the reported bug.')
    let metricLines = host.infoLines().filter((line) => line.startsWith('FortisLoop review metrics'))
    expect(metricLines).toHaveLength(1)
    expect(metricLines[0]).toContain('turn=1')
    expect(metricLines[0]).toContain('attempt=1')

    const readStatus = statusRoute(connection)
    const afterActive = await readStatus('main-session', 1)
    expect(afterActive.status).toMatchObject({
      state: 'passed',
      turn: 1,
      trigger: 'action',
      callId: 'review-1',
    })
    expect(afterActive.history.map((entry) => [entry.state, entry.trigger, entry.callId])).toEqual([
      ['reviewing', 'action', 'review-1'],
      ['passed', 'action', 'review-1'],
    ])

    // A later passive stop on the same turn is a fresh (not cacheable here)
    // verification and never auto-steers the active tool path.
    const lastSeq = main.session.events[main.session.events.length - 1]?.seq ?? 0
    main.session.events.push(
      {
        type: 'tool/result',
        seq: lastSeq + 1,
        data: {
          turn: 1,
          step: 1,
          message: {
            toolCallId: 'review-1',
            content: [{ type: 'text', text: 'FortisLoop verification verdict: PASS' }],
            isError: false,
          },
        },
      },
      {
        type: 'assistant/message',
        seq: lastSeq + 2,
        data: { turn: 1, step: 2, message: { content: [{ type: 'text', text: 'Finished.' }] } },
      },
    )
    await host.emit('agent/turn-stopping', {
      agent: main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(subagents.state.activations).toHaveLength(2)
    expect(main.state.steers).toEqual([])
    statusLines = host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(statusLines.slice(2)).toEqual([
      'FortisLoop turn=1 state=reviewing session=main-session',
      'FortisLoop turn=1 state=passed session=main-session',
    ])
    metricLines = host.infoLines().filter((line) => line.startsWith('FortisLoop review metrics'))
    expect(metricLines).toHaveLength(2)
    expect(metricLines[0]).toContain('attempt=1')
    expect(metricLines[1]).toContain('attempt=2')
    const afterPassive = await readStatus('main-session', 1)
    expect(afterPassive.status).toMatchObject({ state: 'passed', turn: 1 })
    expect(afterPassive.status?.trigger).toBeUndefined()
    expect(afterPassive.status?.callId).toBeUndefined()
    await host.unload()
  })

  it('accepts a main-Agent PTC nested call, resolves its subCallId turn and publishes that callId', async () => {
    // The PTC nested call carries subCallId and parent; no tool/call exists for it.
    const runId = 'run-1'
    const subCallId = 'run-1:ptc:1'
    const events = ptcVerifyEvents(runId, subCallId)
    expect(turnForVerifyTaskCall(events, subCallId)).toBe(1)
    const enabled = setupEnabled(events)
    const { host, subagents, main, tool, connection } = enabled
    const value = await tool.execute({}, runContext(main.agent, subCallId, { token: Symbol('parent') }))
    expect(value).toEqual(PASS)
    expect(subagents.state.activations).toHaveLength(1)
    const spec = subagents.state.activations[0] ?? {}
    expect(spec['childId']).not.toBe(subCallId)
    expect(JSON.stringify(spec['prompt'])).toContain('fortisloop-verification-input')
    expect(host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([
      `FortisLoop turn=1 state=reviewing trigger=action callId=${subCallId} session=main-session`,
      `FortisLoop turn=1 state=passed trigger=action callId=${subCallId} session=main-session`,
    ])
    const readStatus = statusRoute(connection)
    const active = await readStatus('main-session', 1)
    expect(active.status).toMatchObject({ state: 'passed', trigger: 'action', callId: subCallId })
    expect(active.history.map((entry) => [entry.state, entry.callId])).toEqual([
      ['reviewing', subCallId],
      ['passed', subCallId],
    ])
    expect(main.state.steers).toEqual([])
    await host.unload()
  })

  it('forwards a PTC pending_action as untrusted pre-action data', async () => {
    const subCallId = 'run-2:ptc:1'
    const enabled = setupEnabled(ptcVerifyEvents('run-2', subCallId))
    const proposal = 'Send the reviewed message to the intended recipient'
    enabled.subagents.state.queue.push({
      response: (spec) => {
        const payload = verifierPayload(spec)
        expect(payload['pendingAction']).toEqual({ description: proposal })
        const scope = payload['scope'] as { stage: string; operationKey: string }
        expect(scope.stage).toBe('pre-action')
        const observations = (payload['operationObservations'] ?? []) as { seq: number }[]
        return {
          result: PASS,
          stageAssessment: {
            kind: 'pre-action-ready',
            operationKey: scope.operationKey,
            observationSeqs: observations.map((item) => item.seq),
          },
        }
      },
    })
    const value = await enabled.tool.execute(
      { pending_action: proposal },
      runContext(enabled.main.agent, subCallId, { token: Symbol('parent') }),
    )
    expect(value).toEqual(PASS)
    expect(Object.keys(value as object).sort()).toEqual([
      'clarifications',
      'evidence',
      'issues',
      'summary',
      'verdict',
    ])
    await enabled.host.unload()
  })

  it('coalesces a concurrent same-task verify_task request into one verifier, tolerating verification control events', async () => {
    const enabled = setupEnabled()
    const { host, subagents, main, tool } = enabled
    subagents.state.queue.push({ manual: true })
    const first = tool.execute({}, runContext(main.agent, 'review-1'))
    await waitUntil(
      () =>
        subagents.state.activations.length === 1 &&
        host.infoLines().some((line) => line.includes('state=reviewing')),
    )
    const nextSeq = main.session.seq
    const secondCall: EventLike = {
      type: 'tool/call',
      seq: nextSeq,
      data: { turn: 1, step: 1, callId: 'review-2', name: VERIFY_TASK_TOOL_NAME, arguments: '{}' },
    }
    main.session.events.push(secondCall)
    await host.emit('session/event', main.session, secondCall)
    const second = tool.execute({}, runContext(main.agent, 'review-2'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(subagents.state.activations).toHaveLength(1)
    expect(host.infoLines().some((line) => line.includes('state=error'))).toBe(false)
    subagents.state.release?.(PASS)
    const [firstValue, secondValue] = await Promise.all([first, second])
    expect(firstValue).toEqual(PASS)
    expect(secondValue).toEqual(PASS)
    expect(subagents.state.activations).toHaveLength(1)
    expect(host.infoLines().filter((line) => line.startsWith('FortisLoop review metrics'))).toHaveLength(1)
    const statusLines = host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(statusLines).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=passed trigger=action callId=review-1 session=main-session',
    ])
    expect(main.state.steers).toEqual([])
    await host.unload()
  })

  it('re-observes the task-scoped workspace before delivery and discards PASS when a referenced file changed externally', async () => {
    const root = await makeTempRoot()
    const target = 'a.txt'
    await writeFile(path.join(root, target), 'before', 'utf8')
    const buildEvents = (): readonly EventLike[] =>
      new Events(0)
        .turnStart(1)
        .user('Fix the file.')
        .assistant(1, 1, 'Working.', {
          toolCalls: [
            {
              id: 'call-write',
              name: 'write',
              arguments: JSON.stringify({ file_path: target }),
            },
          ],
        })
        .toolCall(1, 1, 'call-write', 'write', JSON.stringify({ file_path: target }))
        .assistant(1, 2, 'Verify.', {
          toolCalls: [{ id: 'review-1', name: VERIFY_TASK_TOOL_NAME, arguments: '{}' }],
        })
        .toolCall(1, 2, 'review-1', VERIFY_TASK_TOOL_NAME, '{}')
        .build()

    // The session log does not change, but the task-scoped file does while the
    // verifier is running. The PASS must be discarded before delivery.
    const changed = setupEnabled(buildEvents(), root)
    changed.subagents.state.queue.push({ manual: true })
    const changedReview = changed.tool.execute({}, runContext(changed.main.agent, 'review-1'))
    await waitUntil(
      () =>
        changed.subagents.state.activations.length === 1 &&
        changed.host.infoLines().some((line) => line.includes('state=reviewing')),
    )
    await writeFile(path.join(root, target), 'after', 'utf8')
    changed.subagents.state.release?.(PASS)
    await expect(changedReview).rejects.toThrow(/cancelled or invalidated/)
    expect(changed.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=error trigger=action callId=review-1 session=main-session',
    ])
    expect(changed.host.infoLines().join('\n')).not.toContain('state=passed')
    expect(changed.main.state.steers).toEqual([])
    await changed.host.unload()

    // An unrelated external edit is outside the task-scoped fingerprint; it is
    // not read and does not invalidate the verified verdict.
    await writeFile(path.join(root, target), 'before', 'utf8')
    const unrelated = setupEnabled(buildEvents(), root)
    unrelated.subagents.state.queue.push({ manual: true })
    const unrelatedReview = unrelated.tool.execute({}, runContext(unrelated.main.agent, 'review-1'))
    await waitUntil(
      () =>
        unrelated.subagents.state.activations.length === 1 &&
        unrelated.host.infoLines().some((line) => line.includes('state=reviewing')),
    )
    await writeFile(path.join(root, 'unrelated.txt'), 'changed', 'utf8')
    unrelated.subagents.state.release?.(PASS)
    await expect(unrelatedReview).resolves.toEqual(PASS)
    expect(unrelated.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=passed trigger=action callId=review-1 session=main-session',
    ])
    await unrelated.host.unload()

    // A changed task-scoped file after an active PASS also defeats cache reuse:
    // the passive stop must start a fresh verifier rather than return the old PASS.
    await writeFile(path.join(root, target), 'before', 'utf8')
    const cacheCase = setupEnabled(buildEvents(), root)
    await expect(cacheCase.tool.execute({}, runContext(cacheCase.main.agent, 'review-1'))).resolves.toEqual(
      PASS,
    )
    expect(cacheCase.subagents.state.activations).toHaveLength(1)
    const lastSeq = cacheCase.main.session.events[cacheCase.main.session.events.length - 1]?.seq ?? 0
    cacheCase.main.session.events.push(
      {
        type: 'tool/result',
        seq: lastSeq + 1,
        data: {
          turn: 1,
          step: 2,
          message: {
            toolCallId: 'review-1',
            content: [{ type: 'text', text: JSON.stringify(PASS) }],
            isError: false,
          },
        },
      },
      {
        type: 'assistant/message',
        seq: lastSeq + 2,
        data: { turn: 1, step: 3, message: { content: [{ type: 'text', text: 'Done.' }] } },
      },
    )
    await writeFile(path.join(root, target), 'after', 'utf8')
    await cacheCase.host.emit('agent/turn-stopping', {
      agent: cacheCase.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(cacheCase.subagents.state.activations).toHaveLength(2)
    expect(cacheCase.main.state.steers).toEqual([])
    expect(cacheCase.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=passed trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=reviewing session=main-session',
      'FortisLoop turn=1 state=passed session=main-session',
    ])
    await cacheCase.host.unload()
  })

  it('rejects invalid arguments and unauthorized contexts before any status, budget or verifier is used', async () => {
    expect(validateVerifyTaskArgs(undefined)).toEqual({})
    expect(validateVerifyTaskArgs({})).toEqual({})
    expect(() => validateVerifyTaskArgs({ action: 'push' })).toThrow(/unexpected argument/)
    expect(() => validateVerifyTaskArgs(null)).toThrow(/takes no arguments/)
    expect(() => validateVerifyTaskArgs([])).toThrow(/takes no arguments/)

    const enabled = setupEnabled()
    const { host, subagents, main, tool, agents, rootFor, gate } = enabled
    const before = host.logs.length
    await expect(tool.execute({ action: 'push' }, runContext(main.agent, 'review-1'))).rejects.toThrow(
      /unexpected argument/,
    )
    await expect(tool.execute({}, runContext(undefined, 'review-1'))).rejects.toThrow(
      /requires the calling main root/,
    )
    const child = makeAgent(host, 'child-agent', {
      header: { origin: 'subagent', delegationDepth: 1 },
      events: verifyEvents('review-1'),
    })
    rootFor.set(child.agent, main.agent)
    agents.byId.set('child-agent', child.agent)
    agents.list.push(child.agent)
    await expect(tool.execute({}, runContext(child.agent, 'review-1'))).rejects.toThrow(
      /only available to the main root Agent/,
    )
    expect(subagents.state.activations).toEqual([])
    expect(host.logs.length).toBe(before)

    // A deferred Host gate is NOT-STARTED: no status, no attempt, no verifier.
    const busyChild = { status: 'running', inbox: { nextStep: [], nextTurn: [] } }
    agents.byId.set('busy-child', busyChild)
    gate.descendants = [{ kind: 'child', id: 'busy-child', parentId: 'main-session', mode: 'continuable' }]
    await expect(tool.execute({}, runContext(main.agent, 'review-1'))).rejects.toThrow(
      /did not start because other Agent or inbox work is still pending/,
    )
    expect(subagents.state.activations).toEqual([])
    expect(host.logs.filter((entry) => entry.message.startsWith('FortisLoop turn='))).toEqual([])
    expect(host.logs.filter((entry) => entry.level === 'warn')).toEqual([])

    gate.descendants = []
    const value = await tool.execute({}, runContext(main.agent, 'review-1'))
    expect(value).toEqual(PASS)
    expect(subagents.state.activations).toHaveLength(1)
    expect(host.infoLines().filter((line) => line.startsWith('FortisLoop review metrics'))).toHaveLength(1)
    await host.unload()
  })

  it('rejects a pre-aborted tool signal without starting a verifier', async () => {
    const enabled = setupEnabled()
    const controller = new AbortController()
    controller.abort()
    const exec = runContext(enabled.main.agent, 'review-1')
    await expect(
      enabled.tool.execute({}, { ...exec, signal: controller.signal } as unknown as ToolRunContext),
    ).rejects.toThrow(/cancelled before the review started/)
    expect(enabled.subagents.state.activations).toEqual([])
    expect(enabled.host.logs.filter((entry) => entry.message.startsWith('FortisLoop turn='))).toEqual([])
    await enabled.host.unload()
  })

  it('turns verifier ERROR and cancellation into isError results, never a PASS or structured verdict', async () => {
    const errorHarness = setupEnabled()
    errorHarness.subagents.state.queue.push({ stop: 'max-tokens' })
    await expect(
      errorHarness.tool.execute({}, runContext(errorHarness.main.agent, 'review-1')),
    ).rejects.toThrow(/verifier error \(truncated-output\)/)
    const errorLogs = errorHarness.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(errorLogs).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=error trigger=action callId=review-1 code=truncated-output session=main-session',
    ])
    expect(errorHarness.main.state.steers).toEqual([])
    await errorHarness.host.unload()

    const cancelHarness = setupEnabled()
    cancelHarness.subagents.state.queue.push({ manual: true })
    const execution = cancelHarness.tool.execute({}, runContext(cancelHarness.main.agent, 'review-1'))
    await waitUntil(
      () =>
        cancelHarness.subagents.state.activations.length === 1 &&
        cancelHarness.host.infoLines().some((line) => line.includes('state=reviewing')),
    )
    const newSeq = cancelHarness.main.session.seq
    const event: EventLike = {
      type: 'tool/call',
      seq: newSeq,
      data: { turn: 1, step: 1, callId: 'other-call', name: 'pwsh', arguments: '{}' },
    }
    cancelHarness.main.session.events.push(event)
    await cancelHarness.host.emit('session/event', cancelHarness.main.session, event)
    await expect(execution).rejects.toThrow(/cancelled or invalidated/)
    const cancelLogs = cancelHarness.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(cancelLogs).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=error trigger=action callId=review-1 session=main-session',
    ])
    expect(cancelLogs.join('\n')).not.toContain('PASS')
    expect(cancelHarness.main.state.steers).toEqual([])
    await cancelHarness.host.unload()

    // A mixed PTC program's non-verification sub-call is work evidence: it must
    // invalidate the in-flight review rather than being treated as control noise.
    const ptcHarness = setupEnabled(ptcVerifyEvents('run-1', 'run-1:ptc:1'))
    ptcHarness.subagents.state.queue.push({ manual: true })
    const ptcExecution = ptcHarness.tool.execute(
      {},
      runContext(ptcHarness.main.agent, 'run-1:ptc:1', { token: Symbol('parent') }),
    )
    await waitUntil(
      () =>
        ptcHarness.subagents.state.activations.length === 1 &&
        ptcHarness.host.infoLines().some((line) => line.includes('state=reviewing')),
    )
    const mixedSeq = ptcHarness.main.session.seq
    const mixed: EventLike = {
      type: 'tool/ptc-dispatch-start',
      seq: mixedSeq,
      data: {
        rootCallId: 'run-1',
        parentCallId: 'run-1',
        subCallId: 'run-1:ptc:2',
        name: 'pwsh',
        arguments: { command: 'pnpm test' },
      },
    }
    ptcHarness.main.session.events.push(mixed)
    await ptcHarness.host.emit('session/event', ptcHarness.main.session, mixed)
    await expect(ptcExecution).rejects.toThrow(/cancelled or invalidated/)
    expect(ptcHarness.host.infoLines().join('\n')).not.toContain('state=passed')
    await ptcHarness.host.unload()
  })
})

describe('host event recovery and internal context failures', () => {
  function answerVerifyEvents(): readonly EventLike[] {
    return new Events(0)
      .turnStart(1)
      .user('Translate hello and edit file a.md.')
      .assistant(1, 1, '你好，这是译文。')
      .assistant(1, 1, 'Working.', {
        toolCalls: [{ id: 'review-1', name: VERIFY_TASK_TOOL_NAME, arguments: '{}' }],
      })
      .toolCall(1, 1, 'review-1', VERIFY_TASK_TOOL_NAME, '{}')
      .build()
  }

  it('uses readEvents only after snapshotEvents fails, keeps the same boundary, and sends assistantResponse to the real verifier request', async () => {
    const sync = setupEnabled(answerVerifyEvents())
    let syncReads = 0
    Object.assign(sync.main.session, {
      readEvents: async () => {
        syncReads += 1
        return []
      },
    })
    await expect(sync.tool.execute({}, runContext(sync.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(syncReads).toBe(0)
    await sync.host.unload()

    const enabled = setupEnabled(answerVerifyEvents())
    const boundary = enabled.main.session.seq
    const reads: [number, number][] = []
    Object.assign(enabled.main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
      readEvents: async (fromSeq = 0, toSeqExclusive = enabled.main.session.seq) => {
        reads.push([fromSeq, toSeqExclusive])
        return enabled.main.session.events.filter(
          (event) => event.seq >= fromSeq && event.seq < toSeqExclusive,
        )
      },
    })
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(reads).toEqual([[0, boundary]])
    expect(enabled.subagents.state.activations).toHaveLength(1)
    const payload = verifierPayload(enabled.subagents.state.activations[0] ?? {})
    expect(payload['assistantResponse']).toBe('你好，这是译文。')
    expect(payload).not.toHaveProperty('deliverable')
    expect(enabled.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([
      'FortisLoop turn=1 state=reviewing trigger=action callId=review-1 session=main-session',
      'FortisLoop turn=1 state=passed trigger=action callId=review-1 session=main-session',
    ])
    await enabled.host.unload()
  })

  it('recovers passive stop context through readEvents and carries assistantResponse to the independent verifier', async () => {
    const enabled = setupEnabled(answerVerifyEvents())
    const boundary = enabled.main.session.seq
    const reads: [number, number][] = []
    Object.assign(enabled.main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
      readEvents: async (fromSeq = 0, toSeqExclusive = enabled.main.session.seq) => {
        reads.push([fromSeq, toSeqExclusive])
        return enabled.main.session.events.filter(
          (event) => event.seq >= fromSeq && event.seq < toSeqExclusive,
        )
      },
    })
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(reads).toEqual([[0, boundary]])
    expect(enabled.subagents.state.activations).toHaveLength(1)
    const payload = verifierPayload(enabled.subagents.state.activations[0] ?? {})
    expect(payload['assistantResponse']).toBe('你好，这是译文。')
    expect(payload).not.toHaveProperty('deliverable')
    expect(enabled.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([
      'FortisLoop turn=1 state=reviewing session=main-session',
      'FortisLoop turn=1 state=passed session=main-session',
    ])
    expect(enabled.main.state.steers).toEqual([])
    await enabled.host.unload()
  })

  it('reports request-failed without starting a verifier or steer when both public event readers fail', async () => {
    const active = setupEnabled(answerVerifyEvents())
    Object.assign(active.main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
    })
    await expect(active.tool.execute({}, runContext(active.main.agent, 'review-1'))).rejects.toThrow(
      /could not read the task evidence/,
    )
    expect(active.subagents.state.activations).toEqual([])
    expect(active.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([])
    expect(active.main.state.steers).toEqual([])
    await active.host.unload()

    const passive = setupEnabled(answerVerifyEvents())
    Object.assign(passive.main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
      readEvents: async () => {
        throw new Error('asynchronous history is unavailable')
      },
    })
    await passive.host.emit('agent/turn-stopping', {
      agent: passive.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(passive.subagents.state.activations).toEqual([])
    expect(passive.main.state.steers).toEqual([])
    const statusLines = passive.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(statusLines).toContain('FortisLoop turn=1 state=error code=request-failed session=main-session')
    expect(statusLines.join('\n')).not.toContain('state=passed')
    expect(passive.host.logs.filter((entry) => entry.level === 'warn')).toHaveLength(1)
    await passive.host.unload()
  })

  it('recovers a truncated or gapped synchronous snapshot through readEvents instead of trusting it', async () => {
    for (const mode of ['tail', 'gap', 'empty'] as const) {
      const enabled = setupEnabled(answerVerifyEvents())
      const full = enabled.main.session.events
      let reads = 0
      Object.assign(enabled.main.session, {
        snapshotEvents: () => {
          if (mode === 'tail') return full.slice(0, 2)
          if (mode === 'gap') return full.filter((event) => event.seq !== 2)
          return []
        },
        readEvents: async (fromSeq = 0, toSeqExclusive = enabled.main.session.seq) => {
          reads += 1
          return full.filter((event) => event.seq >= fromSeq && event.seq < toSeqExclusive)
        },
      })
      await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(
        PASS,
      )
      expect(reads).toBe(1)
      expect(enabled.subagents.state.activations).toHaveLength(1)
      expect(verifierPayload(enabled.subagents.state.activations[0] ?? {})['assistantResponse']).toBe(
        '你好，这是译文。',
      )
      await enabled.host.unload()
    }
  })

  it('treats an unrecoverable or still-incomplete recovered snapshot as an internal context failure', async () => {
    for (const readEvents of [undefined, async () => [] as readonly EventLike[]]) {
      const active = setupEnabled(answerVerifyEvents())
      const full = active.main.session.events
      Object.assign(active.main.session, {
        snapshotEvents: () => full.slice(0, 2),
        ...(readEvents === undefined ? {} : { readEvents }),
      })
      await expect(active.tool.execute({}, runContext(active.main.agent, 'review-1'))).rejects.toThrow(
        /could not read the task evidence/,
      )
      expect(active.subagents.state.activations).toEqual([])
      expect(active.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([])
      await active.host.unload()

      const passive = setupEnabled(answerVerifyEvents())
      const passiveFull = passive.main.session.events
      Object.assign(passive.main.session, {
        snapshotEvents: () => passiveFull.slice(0, 2),
        ...(readEvents === undefined ? {} : { readEvents }),
      })
      await passive.host.emit('agent/turn-stopping', {
        agent: passive.main.agent,
        turn: 1,
        signal: new AbortController().signal,
      })
      expect(passive.subagents.state.activations).toEqual([])
      expect(passive.main.state.steers).toEqual([])
      expect(passive.host.infoLines()).toContain(
        'FortisLoop turn=1 state=error code=request-failed session=main-session',
      )
      await passive.host.unload()
    }
  })

  it('rejects a recovered snapshot when the Session boundary moves while the freshness read is in flight', async () => {
    const enabled = setupEnabled(answerVerifyEvents())
    const { host, subagents, main, tool } = enabled
    subagents.state.queue.push({ manual: true })
    let reads = 0
    let releaseFreshnessRead: (() => void) | undefined
    Object.assign(main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
      readEvents: async (fromSeq = 0, toSeqExclusive = main.session.seq) => {
        reads += 1
        const captured = main.session.events.filter(
          (event) => event.seq >= fromSeq && event.seq < toSeqExclusive,
        )
        if (reads === 1) return captured
        await new Promise<void>((resolve) => {
          releaseFreshnessRead = resolve
        })
        return captured
      },
    })
    const execution = tool.execute({}, runContext(main.agent, 'review-1'))
    await waitUntil(
      () =>
        subagents.state.activations.length === 1 &&
        host.infoLines().some((line) => line.includes('state=reviewing')),
    )
    const firstControl: EventLike = {
      type: 'tool/call',
      seq: main.session.seq,
      data: { turn: 1, step: 1, callId: 'review-2', name: VERIFY_TASK_TOOL_NAME, arguments: '{}' },
    }
    main.session.events.push(firstControl)
    await host.emit('session/event', main.session, firstControl)
    subagents.state.release?.(PASS)
    await waitUntil(() => releaseFreshnessRead !== undefined)
    const secondControl: EventLike = {
      type: 'tool/call',
      seq: main.session.seq,
      data: { turn: 1, step: 1, callId: 'review-3', name: VERIFY_TASK_TOOL_NAME, arguments: '{}' },
    }
    main.session.events.push(secondControl)
    await host.emit('session/event', main.session, secondControl)
    releaseFreshnessRead?.()
    await expect(execution).rejects.toThrow(/cancelled or invalidated/)
    expect(host.infoLines().join('\n')).not.toContain('state=passed')
    expect(main.state.steers).toEqual([])
    await host.unload()
  })

  it('treats an aborted readEvents recovery as cancelled without status, verifier or budget', async () => {
    const active = setupEnabled(answerVerifyEvents())
    Object.assign(active.main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
      readEvents: () => new Promise<readonly EventLike[]>(() => undefined),
    })
    const activeAbort = new AbortController()
    const activeExecution = active.tool.execute(
      {},
      { ...runContext(active.main.agent, 'review-1'), signal: activeAbort.signal },
    )
    activeAbort.abort()
    await expect(activeExecution).rejects.toThrow(/cancelled before the review started/)
    expect(active.subagents.state.activations).toEqual([])
    expect(active.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([])
    await active.host.unload()

    const passive = setupEnabled(answerVerifyEvents())
    Object.assign(passive.main.session, {
      snapshotEvents: () => {
        throw new Error('synchronous history is unavailable')
      },
      readEvents: () => new Promise<readonly EventLike[]>(() => undefined),
    })
    const passiveAbort = new AbortController()
    const emitted = passive.host.emit('agent/turn-stopping', {
      agent: passive.main.agent,
      turn: 1,
      signal: passiveAbort.signal,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    passiveAbort.abort()
    await emitted
    expect(passive.subagents.state.activations).toEqual([])
    expect(passive.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))).toEqual([])
    expect(passive.main.state.steers).toEqual([])
    await passive.host.unload()
  })
})

describe('acceptance verifier settings', () => {
  const rootSelection = { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' }

  function liveConfig(initialModel?: { provider: string; model: string }) {
    const state: { model?: { provider: string; model: string }; effort?: string; enabled: boolean } = {
      enabled: true,
      ...(initialModel === undefined ? {} : { model: initialModel }),
    }
    return {
      state,
      config: {
        enabled: { get: () => state.enabled },
        acceptanceModel: { get: () => state.model },
        acceptanceReasoningEffort: { get: () => state.effort },
      },
    }
  }

  function makeLlm(
    onsupported?: (config: { provider: string; model: string; reasoningEffort?: string }) => unknown,
  ) {
    const calls: { provider: string; model: string; reasoningEffort?: string }[] = []
    return {
      calls,
      service: {
        resolveCallConfig: async (config: { provider: string; model: string; reasoningEffort?: string }) => {
          calls.push({ ...config })
          return onsupported === undefined ? config : onsupported(config)
        },
      },
    }
  }

  function verifyEventsWithFile(): readonly EventLike[] {
    return new Events(0)
      .turnStart(1)
      .user('Fix the file.')
      .assistant(1, 1, 'Working.', {
        toolCalls: [
          {
            id: 'call-write',
            name: 'write',
            arguments: JSON.stringify({ file_path: 'a.txt' }),
          },
        ],
      })
      .toolCall(1, 1, 'call-write', 'write', JSON.stringify({ file_path: 'a.txt' }))
      .toolResult(1, 1, 'call-write', 'written')
      .assistant(1, 2, 'Verify.', {
        toolCalls: [{ id: 'review-1', name: VERIFY_TASK_TOOL_NAME, arguments: '{}' }],
      })
      .toolCall(1, 2, 'review-1', VERIFY_TASK_TOOL_NAME, '{}')
      .build()
  }

  function appendVerificationControl(main: { session: { events: EventLike[] } }, text: string): void {
    const lastSeq = main.session.events[main.session.events.length - 1]?.seq ?? 0
    main.session.events.push(
      {
        type: 'tool/result',
        seq: lastSeq + 1,
        data: {
          turn: 1,
          step: 2,
          message: {
            toolCallId: 'review-1',
            content: [{ type: 'text', text: JSON.stringify(PASS) }],
            isError: false,
          },
        },
      },
      {
        type: 'assistant/message',
        seq: lastSeq + 2,
        data: { turn: 1, step: 3, message: { content: [{ type: 'text', text }] } },
      },
    )
  }

  it('passes both explicit overrides to the verifier from both entry points without changing the parent', async () => {
    const live = liveConfig({ provider: 'target-provider', model: 'target-model' })
    live.state.effort = 'off'
    const enabled = setupEnabled(undefined, undefined, { config: live.config })
    enabled.main.agent['model'] = { current: () => rootSelection }
    const parentBefore = enabled.main.agent['model']

    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(enabled.subagents.state.activations).toHaveLength(1)
    expect(enabled.subagents.state.activations[0]?.['agentOptions']).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'off',
    })
    expect(enabled.main.agent['model']).toBe(parentBefore)
    expect(enabled.main.agent['model']).toMatchObject({ current: expect.any(Function) })

    appendVerificationControl(enabled.main, 'Finished.')
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(enabled.subagents.state.activations).toHaveLength(2)
    expect(enabled.subagents.state.activations[1]?.['agentOptions']).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'off',
    })
    await enabled.host.unload()
  })

  it('omits agentOptions entirely when neither setting is configured', async () => {
    const enabled = setupEnabled()
    enabled.main.agent['model'] = { current: () => rootSelection }
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    const spec = enabled.subagents.state.activations[0] ?? {}
    expect(spec).not.toHaveProperty('agentOptions')
    await enabled.host.unload()
  })

  it('stops starting reviews while disabled and resumes the same session with its selection intact', async () => {
    const live = liveConfig({ provider: 'target-provider', model: 'target-model' })
    live.state.effort = 'off'
    const enabled = setupEnabled(undefined, undefined, { config: live.config })
    enabled.main.agent['model'] = { current: () => rootSelection }
    live.state.enabled = false
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).rejects.toThrow(
      /disabled/,
    )
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(enabled.subagents.state.activations).toHaveLength(0)
    expect(enabled.main.state.steers).toEqual([])
    live.state.enabled = true
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(enabled.subagents.state.activations).toHaveLength(1)
    expect(enabled.subagents.state.activations[0]?.['agentOptions']).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'off',
    })
    await enabled.host.unload()
  })

  it('can enable a session whose volatile setting was disabled at registration', async () => {
    const live = liveConfig()
    live.state.enabled = false
    const enabled = setupEnabled(undefined, undefined, { config: live.config })
    expect(enabled.tools.registered).toHaveLength(1)
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).rejects.toThrow(
      /disabled/,
    )
    const section = enabled.systemPrompt.sections.find((item) => item.name.includes('verify'))
    expect(section).toBeDefined()
    expect(section?.text({ session: { header: {} } })).toBe('')
    live.state.enabled = true
    expect(section?.text({ session: { header: {} } })).toContain('verify_task')
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(enabled.subagents.state.activations).toHaveLength(1)
    await enabled.host.unload()
  })

  it('does not deliver automatic feedback from a review that finishes while disabled', async () => {
    const live = liveConfig()
    const enabled = setupEnabled(undefined, undefined, { config: live.config })
    enabled.subagents.state.queue.push({ manual: true })
    const stopping = enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    await waitUntil(() => enabled.subagents.state.release !== undefined)
    live.state.enabled = false
    expect(enabled.subagents.state.disposed).toBe(0)
    enabled.subagents.state.release?.(INCOMPLETE)
    await stopping
    expect(enabled.subagents.state.activations).toHaveLength(1)
    expect(enabled.main.state.steers).toEqual([])
    await enabled.host.unload()
  })

  it('keeps the selected provider/model while inheriting the parent explicit effort for an unset effort', async () => {
    const live = liveConfig({ provider: 'target-provider', model: 'target-model' })
    const llm = makeLlm()
    const enabled = setupEnabled(undefined, undefined, { config: live.config, llm: llm.service })
    enabled.main.agent['model'] = { current: () => rootSelection }
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(llm.calls).toEqual([
      { provider: 'target-provider', model: 'target-model', reasoningEffort: 'high' },
    ])
    expect(enabled.subagents.state.activations[0]?.['agentOptions']).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'high',
    })
    await enabled.host.unload()
  })

  it('falls back only to the selected model native default when it rejects inherited effort', async () => {
    const live = liveConfig({ provider: 'target-provider', model: 'target-model' })
    const llm = makeLlm((config) => {
      if (config.reasoningEffort === 'high') {
        throw Object.assign(new Error('unsupported'), { code: 'UNSUPPORTED_REASONING_EFFORT' })
      }
      return { ...config, reasoningEffort: 'low' }
    })
    const enabled = setupEnabled(undefined, undefined, { config: live.config, llm: llm.service })
    enabled.main.agent['model'] = { current: () => rootSelection }
    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(llm.calls).toEqual([
      { provider: 'target-provider', model: 'target-model', reasoningEffort: 'high' },
    ])
    const agentOptions = enabled.subagents.state.activations[0]?.['agentOptions'] as Record<string, unknown>
    expect(agentOptions).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: undefined,
    })
    expect(Object.hasOwn(agentOptions, 'reasoningEffort')).toBe(true)
    await enabled.host.unload()
  })

  it('does not reuse a cached PASS after a live verifier change, without resetting budget or status', async () => {
    const root = await makeTempRoot()
    await writeFile(path.join(root, 'a.txt'), 'before', 'utf8')
    const live = liveConfig()
    const llm = makeLlm()
    const enabled = setupEnabled(verifyEventsWithFile(), root, { config: live.config, llm: llm.service })
    enabled.main.agent['model'] = { current: () => rootSelection }

    await expect(enabled.tool.execute({}, runContext(enabled.main.agent, 'review-1'))).resolves.toEqual(PASS)
    expect(enabled.subagents.state.activations).toHaveLength(1)
    const appendVerificationResult = (callId: string): void => {
      const lastSeq = enabled.main.session.events[enabled.main.session.events.length - 1]?.seq ?? 0
      enabled.main.session.events.push(
        {
          type: 'tool/call',
          seq: lastSeq + 1,
          data: { turn: 1, step: 1, callId, name: VERIFY_TASK_TOOL_NAME, arguments: '{}' },
        },
        {
          type: 'tool/result',
          seq: lastSeq + 2,
          data: {
            turn: 1,
            step: 2,
            message: {
              toolCallId: callId,
              content: [{ type: 'text', text: JSON.stringify(PASS) }],
              isError: false,
            },
          },
        },
      )
    }
    // Advancing the boundary with verification-control events leaves the
    // answer text and objective evidence unchanged, so the cached PASS is reused.
    appendVerificationResult('review-1')
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    // The reliable, unchanged evidence still reuses the cached PASS.
    expect(enabled.subagents.state.activations).toHaveLength(1)

    live.state.model = { provider: 'target-provider', model: 'target-model' }
    appendVerificationResult('review-2')
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(enabled.subagents.state.activations).toHaveLength(2)
    expect(enabled.subagents.state.activations[1]?.['agentOptions']).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'high',
    })
    const metricLines = enabled.host
      .infoLines()
      .filter((line) => line.startsWith('FortisLoop review metrics'))
    expect(metricLines).toHaveLength(2)
    expect(metricLines[1]).toContain('attempt=2')
    const statusLines = enabled.host.infoLines().filter((line) => line.startsWith('FortisLoop turn='))
    expect(statusLines).toHaveLength(4)
    expect(statusLines.filter((line) => line.includes('state=passed'))).toHaveLength(2)

    live.state.effort = 'off'
    appendVerificationResult('review-3')
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(enabled.subagents.state.activations).toHaveLength(3)
    expect(enabled.subagents.state.activations[2]?.['agentOptions']).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'off',
    })

    delete live.state.model
    delete live.state.effort
    appendVerificationResult('review-4')
    await enabled.host.emit('agent/turn-stopping', {
      agent: enabled.main.agent,
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(enabled.subagents.state.activations).toHaveLength(4)
    expect(enabled.subagents.state.activations[3]).not.toHaveProperty('agentOptions')
    await enabled.host.unload()
  })
})

describe('task-scoped workspace observation', () => {
  it('hashes only explicit task file paths and ignores unrelated workspace changes', async () => {
    const root = await makeTempRoot()
    await writeFile(path.join(root, 'a.txt'), 'first', 'utf8')
    await writeFile(path.join(root, 'unrelated.txt'), 'one', 'utf8')
    const events = toolEvents([
      { name: 'write', args: { file_path: 'a.txt' } },
      { name: 'read', args: { file_path: 'a.txt' } },
    ])
    const first = await readTaskWorkspaceState(events, 1, root)
    expect(first.reliable).toBe(true)
    expect(first.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(first.boundarySeq).toBeUndefined()
    await writeFile(path.join(root, 'unrelated.txt'), 'two', 'utf8')
    const unrelatedChanged = await readTaskWorkspaceState(events, 1, root)
    expect(unrelatedChanged).toEqual(first)
    await writeFile(path.join(root, 'a.txt'), 'second', 'utf8')
    const targetChanged = await readTaskWorkspaceState(events, 1, root)
    expect(targetChanged.reliable).toBe(true)
    expect(targetChanged.fingerprint).not.toBe(first.fingerprint)
  })

  it('uses a reliable empty set only for a pure answer task with no execution tools', async () => {
    const rootA = await makeTempRoot()
    const rootB = await makeTempRoot()
    await writeFile(path.join(rootA, 'private.txt'), 'do not read', 'utf8')
    const events = new Events(1)
      .turnStart(1)
      .user('请解释一下这个概念，只回答即可。')
      .assistant(1, 1, '这是一个概念的解释。')
      .build()
    const a = await readTaskWorkspaceState(events, 1, rootA)
    const b = await readTaskWorkspaceState(events, 1, rootB)
    expect(a.reliable).toBe(true)
    expect(a.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(b.fingerprint).toBe(a.fingerprint)
    // A code-change task with no observed paths is not a trustworthy empty set.
    const codeTask = toolEvents([], 'Fix the reported bug.')
    const codeWorkspace = await readTaskWorkspaceState(codeTask, 1, rootA)
    expect(codeWorkspace.reliable).toBe(false)
    expect(codeWorkspace.reason).toBe('workspace-coverage-incomplete')
  })

  it('fails closed for shell/unknown coverage, directories, escapes, limits and aborts without reading unrelated files', async () => {
    const root = await makeTempRoot()
    await writeFile(path.join(root, 'a.txt'), 'content', 'utf8')
    await mkdir(path.join(root, 'dir'))
    const shell = toolEvents([{ name: 'pwsh', args: { command: 'write-output hi' } }])
    expect(await readTaskWorkspaceState(shell, 1, root)).toEqual({
      reliable: false,
      reason: 'workspace-coverage-unknown',
    })
    const unknown = toolEvents([{ name: 'custom_tool', args: {} }])
    expect((await readTaskWorkspaceState(unknown, 1, root)).reliable).toBe(false)
    const search = toolEvents([{ name: 'grep', args: { pattern: 'x', path: 'dir' } }])
    expect((await readTaskWorkspaceState(search, 1, root)).reliable).toBe(false)
    const directory = toolEvents([{ name: 'read', args: { file_path: 'dir' } }])
    expect(await readTaskWorkspaceState(directory, 1, root)).toMatchObject({
      reliable: false,
      reason: 'workspace-path-directory',
    })
    const pathEscape = toolEvents([{ name: 'write', args: { file_path: '../outside.txt' } }])
    expect(await readTaskWorkspaceState(pathEscape, 1, root)).toMatchObject({
      reliable: false,
      reason: 'workspace-path-outside-root',
    })
    const outside = await makeTempRoot()
    await writeFile(path.join(outside, 'secret.txt'), 'secret', 'utf8')
    // A directory junction works without elevated Windows symlink privileges.
    await symlink(outside, path.join(root, 'linkdir'), process.platform === 'win32' ? 'junction' : 'dir')
    const symlinkEscape = toolEvents([{ name: 'read', args: { file_path: 'linkdir/secret.txt' } }])
    expect(await readTaskWorkspaceState(symlinkEscape, 1, root)).toMatchObject({
      reliable: false,
      reason: 'workspace-path-outside-root',
    })
    const limited = toolEvents([{ name: 'write', args: { file_path: 'a.txt' } }])
    expect(await readTaskWorkspaceState(limited, 1, root, { maxBytes: 1 })).toMatchObject({
      reliable: false,
      reason: 'workspace-byte-limit',
    })
    const controller = new AbortController()
    controller.abort()
    expect(await readTaskWorkspaceState(limited, 1, root, { signal: controller.signal })).toEqual({
      reliable: false,
      reason: 'workspace-read-aborted',
    })
  })

  it('encodes explicit missing, apply_patch and PTC file references', async () => {
    const root = await makeTempRoot()
    const missingEvents = toolEvents([{ name: 'write', args: { file_path: 'new.txt' } }])
    const missing = await readTaskWorkspaceState(missingEvents, 1, root)
    expect(missing.reliable).toBe(true)
    await writeFile(path.join(root, 'new.txt'), 'created', 'utf8')
    const created = await readTaskWorkspaceState(missingEvents, 1, root)
    expect(created.reliable).toBe(true)
    expect(created.fingerprint).not.toBe(missing.fingerprint)

    await writeFile(path.join(root, 'patched.txt'), 'old', 'utf8')
    const patch = toolEvents([
      {
        name: 'apply_patch',
        args: { input: '*** Begin Patch\n*** Update File: patched.txt\n@@\n-old\n+new\n*** End Patch' },
      },
    ])
    const patched = await readTaskWorkspaceState(patch, 1, root)
    expect(patched.reliable).toBe(true)
    await writeFile(path.join(root, 'patched.txt'), 'new', 'utf8')
    const patchedChanged = await readTaskWorkspaceState(patch, 1, root)
    expect(patchedChanged.fingerprint).not.toBe(patched.fingerprint)

    const ptcEvents = new Events(2)
      .turnStart(1)
      .user('Fix the file.')
      .assistant(1, 1, 'Run the program.', {
        toolCalls: [{ id: 'run-1', name: 'run_code', arguments: '{"code":"await tools.write({})"}' }],
      })
      .toolCall(1, 1, 'run-1', 'run_code', '{"code":"await tools.write({})"}')
      .push('tool/ptc-dispatch-start', {
        rootCallId: 'run-1',
        parentCallId: 'run-1',
        subCallId: 'run-1:ptc:1',
        name: 'write',
        arguments: { file_path: 'patched.txt' },
      })
      .push('tool/ptc-dispatch', {
        rootCallId: 'run-1',
        parentCallId: 'run-1',
        subCallId: 'run-1:ptc:1',
        name: 'write',
        arguments: { file_path: 'patched.txt' },
        isError: false,
        content: [{ type: 'text', text: 'ok' }],
      })
      .build()
    const ptc = await readTaskWorkspaceState(ptcEvents, 1, root)
    expect(ptc.reliable).toBe(true)
    expect(ptc.fingerprint).toBe(patchedChanged.fingerprint)
  })
})
