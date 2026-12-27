import { describe, expect, it, vi } from 'vitest'

import {
  createVerifierIsolation,
  LEGACY_ACTION_REVIEW_TOOL_NAME,
  VERIFIER_BLOCKED_CONTEXT_NAMES,
  VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS,
  VERIFIER_BLOCKED_SECTION_NAMES,
  VERIFIER_BLOCKED_TOOL_NAMES,
  VERIFIER_SYSTEM_SECTION_NAME,
  VERIFY_TASK_TOOL_NAME,
} from '../../src/core/isolation.js'
import { VERIFIER_SYSTEM_PROMPT } from '../../src/core/prompt.js'

interface Listener {
  readonly fn: (...args: unknown[]) => unknown
  readonly scope?: string
}

interface FakeAgentState {
  readonly sections: Record<string, unknown>[]
  readonly sectionLifted: number
  readonly restrictions: Record<string, unknown>[]
  readonly restrictionLifted: number
  readonly guards: ((execution: unknown) => unknown)[]
}

class FakeHost {
  readonly listeners = new Map<string, Listener[]>()
  readonly agentStates = new WeakMap<object, FakeAgentState>()
  readonly state: { sectionsLifted: number; restrictionsLifted: number; guardsLifted: number } = {
    sectionsLifted: 0,
    restrictionsLifted: 0,
    guardsLifted: 0,
  }
  readonly ctx: Record<string, unknown>

  constructor() {
    this.ctx = {
      on: (name: string, fn: (...args: unknown[]) => unknown, options?: { prepend?: boolean } | boolean) => {
        return this.addListener(name, fn, typeof options === 'boolean' ? { prepend: options } : options)
      },
    }
  }

  addListener(
    name: string,
    fn: (...args: unknown[]) => unknown,
    options?: { prepend?: boolean },
    scope?: string,
  ): () => void {
    const listener: Listener = {
      fn,
      ...(scope === undefined ? {} : { scope }),
    }
    const prepend = options?.prepend === true
    const listeners = this.listeners.get(name) ?? []
    if (prepend) listeners.unshift(listener)
    else listeners.push(listener)
    this.listeners.set(name, listeners)
    return () => {
      const current = this.listeners.get(name)
      if (current === undefined) return
      const index = current.indexOf(listener)
      if (index >= 0) current.splice(index, 1)
      if (current.length === 0) this.listeners.delete(name)
    }
  }

  makeAgent(id: string, withSystemPrompt = true): { agent: Record<string, unknown>; state: FakeAgentState } {
    const state: FakeAgentState = {
      sections: [],
      sectionLifted: 0,
      restrictions: [],
      restrictionLifted: 0,
      guards: [],
    }
    const agent: Record<string, unknown> = {
      id,
      session: { id },
      ctx: {
        on: (name: string, fn: (...args: unknown[]) => unknown, options?: { prepend?: boolean } | boolean) =>
          this.addListener(name, fn, typeof options === 'boolean' ? { prepend: options } : options, id),
        ...(withSystemPrompt
          ? {
              systemPrompt: {
                section: (definition: Record<string, unknown>) => {
                  state.sections.push(definition)
                  return () => {
                    const index = state.sections.indexOf(definition)
                    if (index >= 0) state.sections.splice(index, 1)
                    this.state.sectionsLifted += 1
                  }
                },
              },
            }
          : {}),
        tools: {
          restrict: (filter: Record<string, unknown>) => {
            state.restrictions.push(filter)
            return () => {
              const index = state.restrictions.indexOf(filter)
              if (index >= 0) state.restrictions.splice(index, 1)
              this.state.restrictionsLifted += 1
            }
          },
          guard: (guard: (execution: unknown) => unknown) => {
            state.guards.push(guard)
            return () => {
              const index = state.guards.indexOf(guard)
              if (index >= 0) state.guards.splice(index, 1)
              this.state.guardsLifted += 1
            }
          },
        },
      },
    }
    this.agentStates.set(agent, state)
    return { agent, state }
  }

  async emit(name: string, ...args: unknown[]): Promise<void> {
    for (const listener of [...(this.listeners.get(name) ?? [])]) {
      const result = listener.fn(...args)
      if (result !== null && typeof result === 'object' && 'then' in result) {
        await result
      }
    }
  }

  async waterfall(name: string, base: unknown[], final: () => unknown): Promise<unknown> {
    const subjectRecord =
      name === 'agent/pre-step'
        ? (base[0] as { agent?: { id?: unknown } } | undefined)
        : name === 'system-prompt/assemble'
          ? (base[1] as { agent?: { id?: unknown } } | undefined)
          : undefined
    const subjectId = typeof subjectRecord?.agent?.id === 'string' ? subjectRecord.agent.id : undefined
    const hooks = [...(this.listeners.get(name) ?? [])].filter(
      (listener) => listener.scope === undefined || listener.scope === subjectId,
    )
    let index = 0
    const dispatch = async (): Promise<unknown> => {
      const hook = hooks[index]
      index += 1
      if (hook === undefined) return final()
      let called = false
      const next = () => {
        if (called) throw new Error('next() called multiple times')
        called = true
        return dispatch()
      }
      return hook.fn(...base, next)
    }
    return dispatch()
  }
}

function trackedIsolation(host: FakeHost, options?: { promptText?: string; deniedTools?: string[] }) {
  return createVerifierIsolation(host.ctx, options)
}

describe('verifier isolation: scoped prompt and tool boundary', () => {
  it('isolates only a tracked child by shadowing the persona section and applying a targeted deny filter', async () => {
    const host = new FakeHost()
    const main = host.makeAgent('main')
    const ordinary = host.makeAgent('ordinary-child')
    const verifier = host.makeAgent('verifier-child')
    const isolation = trackedIsolation(host)
    isolation.track('verifier-child')

    await host.emit('agent/created', { agent: main.agent })
    await host.emit('agent/created', { agent: ordinary.agent })
    await host.emit('agent/created', { agent: verifier.agent })
    await host.emit('agent/created', { agent: verifier.agent })

    expect(main.state.sections).toEqual([])
    expect(main.state.restrictions).toEqual([])
    expect(ordinary.state.sections).toEqual([])
    expect(ordinary.state.restrictions).toEqual([])
    expect(verifier.state.sections).toHaveLength(1)
    expect(verifier.state.sections[0]).toMatchObject({
      name: VERIFIER_SYSTEM_SECTION_NAME,
      interpolate: false,
      text: VERIFIER_SYSTEM_PROMPT,
    })
    expect(verifier.state.sections[0]).not.toHaveProperty('complete')
    expect(verifier.state.restrictions).toEqual([{ deny: [...VERIFIER_BLOCKED_TOOL_NAMES] }])
    expect(verifier.state.restrictions[0]).not.toHaveProperty('allow')
    expect(verifier.state.guards).toHaveLength(1)
    const guard = verifier.state.guards[0]
    expect(guard?.({ name: 'cua_run_code' })).toMatch(/denies tool "cua_run_code"/)
    expect(guard?.({ name: 'read' })).toBeUndefined()
    expect(guard?.({ name: 'get_goal' })).toBeUndefined()
    expect(guard?.({})).toBeUndefined()

    await host.emit('agent/disposed', { agent: verifier.agent })
    expect(verifier.state.sections).toEqual([])
    expect(verifier.state.restrictions).toEqual([])
    expect(verifier.state.guards).toEqual([])
    expect(main.state.sections).toEqual([])
    expect(ordinary.state.restrictions).toEqual([])
    isolation.dispose()
  })

  it('accepts a custom prompt and additional denied tools without dropping the required deny defaults', async () => {
    const host = new FakeHost()
    const verifier = host.makeAgent('verifier-custom')
    const isolation = trackedIsolation(host, {
      promptText: 'CUSTOM VERIFIER SYSTEM',
      deniedTools: ['skill', 'verify_task', '  '],
    })
    isolation.track('verifier-custom')
    await host.emit('agent/created', { agent: verifier.agent })
    expect(verifier.state.sections[0]).toMatchObject({ text: 'CUSTOM VERIFIER SYSTEM' })
    expect(verifier.state.restrictions).toEqual([{ deny: [...VERIFIER_BLOCKED_TOOL_NAMES, 'skill'] }])
    isolation.untrack('verifier-custom')
    await host.emit('agent/disposed', { agent: verifier.agent })
    isolation.dispose()
  })

  it('keeps read-only queries, read/search/shell, skill and PTC tools out of the deny filter', () => {
    expect(VERIFIER_BLOCKED_TOOL_NAMES).toContain(VERIFY_TASK_TOOL_NAME)
    expect(VERIFIER_BLOCKED_TOOL_NAMES).toContain(LEGACY_ACTION_REVIEW_TOOL_NAME)
    for (const denied of [
      'write',
      'edit',
      'apply_patch',
      'subagent',
      'send_message',
      'todo_write',
      'schedule_create',
      'schedule_edit',
      'timeline_tree',
      'timeline_tasks',
      'team_task_create',
      'team_task_update',
      'create_goal',
      'update_goal',
      'cua_run_code',
      'codex_image_generate',
    ]) {
      expect(VERIFIER_BLOCKED_TOOL_NAMES).toContain(denied)
    }
    for (const kept of [
      'read',
      'read_image',
      'glob',
      'grep',
      'pwsh',
      'bash',
      'job_output',
      'job_kill',
      'web_fetch',
      'skill',
      'run_code',
      'exit_plan_mode',
      'document_render',
      'exa_search',
      'custom_read_tool',
      'get_goal',
      'schedule_list',
      'schedule_view',
      'timeline_pull',
      'timeline_read',
      'team_task_list',
      'team_task_get',
      'list_agents',
      'list_subagent_models',
      'wait_agent',
    ]) {
      expect(VERIFIER_BLOCKED_TOOL_NAMES).not.toContain(kept)
    }
  })

  it('fails closed when the child cannot own its verifier system prompt', async () => {
    const host = new FakeHost()
    const broken = host.makeAgent('broken-verifier', false)
    const isolation = trackedIsolation(host)
    isolation.track('broken-verifier')
    await expect(host.emit('agent/created', { agent: broken.agent })).rejects.toThrow(
      /requires the Agent systemPrompt service/,
    )
    expect(broken.state.restrictions).toEqual([])
    isolation.untrack('broken-verifier')
    isolation.dispose()
  })

  it('requires a host context with event registration', () => {
    expect(() => createVerifierIsolation({})).toThrow(/requires a context with on/)
  })
})

describe('verifier isolation: request assembly', () => {
  it('removes known unrelated sections and contexts while keeping unknown safety and tool guidance', async () => {
    const host = new FakeHost()
    host.addListener('system-prompt/assemble', async (...args: unknown[]) => {
      const next = args[2] as () => Promise<Record<string, unknown>>
      const result = await next()
      return {
        ...result,
        sections: [
          ...(result['sections'] as unknown[]),
          { name: 'behavior:progress-updates', text: 'INJECTED PROGRESS GUIDANCE' },
          { name: 'fortisloop-verify-task', text: 'INJECTED FORTISLOOP PROMPT' },
        ],
        contexts: [
          ...(result['contexts'] as unknown[]),
          { name: 'harness:source', text: 'DSH checkout path' },
          { name: 'app:web-surface', text: 'Web GUI instructions' },
        ],
      }
    })
    const verifier = host.makeAgent('verifier-assembly')
    const main = host.makeAgent('main-assembly')
    const isolation = trackedIsolation(host)
    isolation.track('verifier-assembly')
    await host.emit('agent/created', { agent: verifier.agent })

    const blockedSectionEntries = VERIFIER_BLOCKED_SECTION_NAMES.map((name) => ({
      name,
      text: `BLOCKED ${name}`,
    }))
    const blockedContextEntries = VERIFIER_BLOCKED_CONTEXT_NAMES.map((name) => ({
      name,
      text: `BLOCKED ${name}`,
    }))
    const base = {
      sections: [
        {
          name: VERIFIER_SYSTEM_SECTION_NAME,
          order: 0,
          interpolate: false,
          text: VERIFIER_SYSTEM_PROMPT,
        },
        ...blockedSectionEntries,
        { name: 'fortisloop-verify-task', text: 'FORTISLOOP DUPLICATE PROMPT' },
        { name: 'safety:unknown-host', text: 'UNKNOWN HOST SAFETY SECTION' },
        { name: 'plan:policy', text: 'PLAN MODE READ-ONLY CONSTRAINT' },
        { name: 'tool:pwsh', text: 'PWSH TOOL GUIDANCE' },
        { name: 'tools:ptc-only', text: 'PTC PROGRAM GUIDANCE' },
        { text: 'UNKNOWN NAMELESS SECTION' },
      ],
      contexts: [
        { name: 'working-directory:current', text: 'cwd' },
        { name: 'exec-host-policy:current', text: 'host' },
        { name: 'sandbox:policy', text: 'SAFETY: sandbox policy' },
        { name: 'approval:policy', text: 'SAFETY: approval policy' },
        { name: 'subagent:delegation', text: 'SAFETY: fixed permission scope' },
        ...blockedContextEntries,
        { name: 'subagent:identity', text: 'REQUIRED SUBAGENT IDENTITY' },
        { name: 'timeline:state', text: 'REQUIRED TIMELINE STATE' },
        { name: 'safety:unknown-host', text: 'UNKNOWN HOST SAFETY CONTEXT' },
        { text: 'UNKNOWN NAMELESS CONTEXT' },
      ],
    }
    const verifierAssembly = (await host.waterfall(
      'system-prompt/assemble',
      [{}, { agent: verifier.agent, session: verifier.agent['session'] }],
      () => base,
    )) as { sections: Record<string, unknown>[]; contexts: Record<string, unknown>[] }

    const verifierSectionNames = verifierAssembly.sections.map((entry) => entry['name'])
    expect(verifierSectionNames).toContain(VERIFIER_SYSTEM_SECTION_NAME)
    expect(verifierSectionNames).toContain('safety:unknown-host')
    expect(verifierSectionNames).toContain('plan:policy')
    expect(verifierSectionNames).toContain('tool:pwsh')
    expect(verifierSectionNames).toContain('tools:ptc-only')
    for (const blocked of VERIFIER_BLOCKED_SECTION_NAMES) {
      expect(verifierSectionNames).not.toContain(blocked)
    }
    expect(verifierSectionNames).not.toContain('fortisloop-verify-task')
    expect(verifierAssembly.sections).toContainEqual({
      name: 'safety:unknown-host',
      text: 'UNKNOWN HOST SAFETY SECTION',
    })
    expect(verifierAssembly.sections).toContainEqual({
      name: 'tool:pwsh',
      text: 'PWSH TOOL GUIDANCE',
    })
    expect(verifierAssembly.sections).toContainEqual({
      name: 'tools:ptc-only',
      text: 'PTC PROGRAM GUIDANCE',
    })
    expect(verifierAssembly.sections).toContainEqual({
      name: 'plan:policy',
      text: 'PLAN MODE READ-ONLY CONSTRAINT',
    })
    expect(verifierAssembly.sections).toContainEqual({ text: 'UNKNOWN NAMELESS SECTION' })
    expect(verifierAssembly.contexts.map((entry) => entry['name'])).toEqual([
      'working-directory:current',
      'exec-host-policy:current',
      'sandbox:policy',
      'approval:policy',
      'subagent:delegation',
      'subagent:identity',
      'timeline:state',
      'safety:unknown-host',
      undefined,
    ])
    for (const blocked of VERIFIER_BLOCKED_CONTEXT_NAMES) {
      expect(verifierAssembly.contexts.map((entry) => entry['name'])).not.toContain(blocked)
    }

    const mainAssembly = (await host.waterfall(
      'system-prompt/assemble',
      [{}, { agent: main.agent, session: main.agent['session'] }],
      () => base,
    )) as { sections: unknown[]; contexts: unknown[] }
    expect(mainAssembly.sections).toContainEqual({
      name: 'behavior:progress-updates',
      text: 'INJECTED PROGRESS GUIDANCE',
    })
    expect(mainAssembly.sections).toContainEqual({
      name: 'fortisloop-verify-task',
      text: 'INJECTED FORTISLOOP PROMPT',
    })
    expect(mainAssembly.sections).toContainEqual({
      name: 'tool:write',
      text: 'BLOCKED tool:write',
    })
    expect(mainAssembly.sections).toContainEqual({
      name: 'safety:unknown-host',
      text: 'UNKNOWN HOST SAFETY SECTION',
    })
    expect(mainAssembly.contexts).toContainEqual({
      name: 'harness:source',
      text: 'DSH checkout path',
    })
    expect(mainAssembly.contexts).toContainEqual({
      name: 'safety:unknown-host',
      text: 'UNKNOWN HOST SAFETY CONTEXT',
    })
    expect(mainAssembly.sections).toContainEqual({ text: 'UNKNOWN NAMELESS SECTION' })
    isolation.dispose()
  })

  it('fails closed if an unshadowed complete host section would replace the verifier prompt', async () => {
    const host = new FakeHost()
    const verifier = host.makeAgent('verifier-complete-conflict')
    const main = host.makeAgent('main-complete')
    const isolation = trackedIsolation(host)
    isolation.track('verifier-complete-conflict')
    await host.emit('agent/created', { agent: verifier.agent })
    const base = {
      sections: [
        {
          name: 'host:unknown-complete-safety',
          order: 0,
          text: 'HOST COMPLETE SAFETY PROMPT',
          complete: true,
        },
      ],
      contexts: [],
    }
    for (const invalid of [
      undefined,
      { sections: 'invalid-sections', contexts: [] },
      { sections: [], contexts: 'invalid-contexts' },
    ]) {
      await expect(
        host.waterfall(
          'system-prompt/assemble',
          [{}, { agent: verifier.agent, session: verifier.agent['session'] }],
          () => invalid,
        ),
      ).rejects.toThrow(/invalid prompt assembly/)
    }
    await expect(
      host.waterfall(
        'system-prompt/assemble',
        [{}, { agent: verifier.agent, session: verifier.agent['session'] }],
        () => base,
      ),
    ).rejects.toThrow(/unsupported complete system prompt section/)
    await expect(
      host.waterfall(
        'system-prompt/assemble',
        [{}, { agent: main.agent, session: main.agent['session'] }],
        () => base,
      ),
    ).resolves.toEqual(base)
    isolation.dispose()
  })

  it('drops known instruction/status messages while keeping runtime facts, PTC notices and unknown safety notices', async () => {
    const host = new FakeHost()
    const blockedMessages = VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS.map((kind) => ({
      source: { kind },
      content: `${kind} INSTRUCTION`,
    }))
    const preservedMessages = [
      { source: { kind: 'runtime-context' }, content: 'runtime safety facts' },
      { source: { kind: 'host-safety:custom' }, content: 'UNKNOWN HOST SAFETY NOTICE' },
      { source: { kind: 'ptc-mode' }, content: 'PTC MODE NOTICE' },
      { source: { kind: 'tool-jobs' }, content: 'background job notice' },
      { source: { kind: 'user' }, content: 'EXPLICIT USER REQUIREMENT' },
      { source: { kind: 'user-question-reply' }, content: 'EXPLICIT USER ANSWER' },
      { source: { kind: 'skill-invocation' }, content: 'ON-DEMAND SKILL INSTRUCTIONS' },
      { source: { kind: 'plan-mode' }, content: 'HOST PLAN-MODE NOTICE' },
      { source: { kind: 'latest-reminder' }, content: 'HOST DATE RUNTIME FACT' },
      { source: { kind: 'repeat-tool-reminder' }, content: 'HOST REPEAT-TOOL GUARD' },
      { source: { kind: 'action-cards' }, content: 'EXPLICIT ACTION CARD DECISION' },
      { source: { kind: 'plugin-reference' }, content: 'EXPLICIT PLUGIN REFERENCE' },
      { source: { kind: 'cua-held-inputs' }, content: 'CUA HELD INPUT SAFETY' },
      { content: 'UNKNOWN NAMELESS MESSAGE' },
    ]
    host.addListener('agent/pre-step', async (...args: unknown[]) => {
      const next = args[1] as () => Promise<Record<string, unknown>>
      const decision = await next()
      if (decision['kind'] !== 'enter') return decision
      return {
        ...decision,
        messages: [...(decision['messages'] as unknown[]), ...blockedMessages, ...preservedMessages],
      }
    })
    const verifier = host.makeAgent('verifier-pre-step')
    const ordinary = host.makeAgent('ordinary-pre-step')
    const initial = [
      { source: { kind: 'agent-message' }, content: 'SNAPSHOT TASK' },
      { source: { kind: 'agent-instructions' }, content: 'base project instruction' },
      { source: { kind: 'runtime-context' }, content: 'base runtime safety context' },
      { source: { kind: 'host-safety:initial' }, content: 'initial unknown safety context' },
    ]
    const isolation = trackedIsolation(host)
    isolation.track('verifier-pre-step')
    await host.emit('agent/created', { agent: verifier.agent })

    const verifierDecision = (await host.waterfall('agent/pre-step', [{ agent: verifier.agent }], () => ({
      kind: 'enter',
      messages: initial,
    }))) as { kind: string; messages: Record<string, unknown>[] }
    expect(verifierDecision.kind).toBe('enter')
    expect(verifierDecision.messages).toEqual([
      { source: { kind: 'agent-message' }, content: 'SNAPSHOT TASK' },
      { source: { kind: 'runtime-context' }, content: 'base runtime safety context' },
      { source: { kind: 'host-safety:initial' }, content: 'initial unknown safety context' },
      { source: { kind: 'runtime-context' }, content: 'runtime safety facts' },
      { source: { kind: 'host-safety:custom' }, content: 'UNKNOWN HOST SAFETY NOTICE' },
      { source: { kind: 'ptc-mode' }, content: 'PTC MODE NOTICE' },
      { source: { kind: 'tool-jobs' }, content: 'background job notice' },
      { source: { kind: 'user' }, content: 'EXPLICIT USER REQUIREMENT' },
      { source: { kind: 'user-question-reply' }, content: 'EXPLICIT USER ANSWER' },
      { source: { kind: 'skill-invocation' }, content: 'ON-DEMAND SKILL INSTRUCTIONS' },
      { source: { kind: 'plan-mode' }, content: 'HOST PLAN-MODE NOTICE' },
      { source: { kind: 'latest-reminder' }, content: 'HOST DATE RUNTIME FACT' },
      { source: { kind: 'repeat-tool-reminder' }, content: 'HOST REPEAT-TOOL GUARD' },
      { source: { kind: 'action-cards' }, content: 'EXPLICIT ACTION CARD DECISION' },
      { source: { kind: 'plugin-reference' }, content: 'EXPLICIT PLUGIN REFERENCE' },
      { source: { kind: 'cua-held-inputs' }, content: 'CUA HELD INPUT SAFETY' },
      { content: 'UNKNOWN NAMELESS MESSAGE' },
    ])
    const verifierSources = verifierDecision.messages.map(
      (message) => (message['source'] as { kind?: string } | undefined)?.kind,
    )
    for (const kind of VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS) {
      expect(verifierSources).not.toContain(kind)
    }
    expect(JSON.stringify(verifierDecision)).not.toContain('base project instruction')
    expect(JSON.stringify(verifierDecision)).toContain('UNKNOWN HOST SAFETY NOTICE')
    expect(JSON.stringify(verifierDecision)).toContain('PTC MODE NOTICE')

    const cleanHost = new FakeHost()
    const cleanVerifier = cleanHost.makeAgent('verifier-safe-nothing-to-filter')
    const cleanIsolation = trackedIsolation(cleanHost)
    cleanIsolation.track('verifier-safe-nothing-to-filter')
    await cleanHost.emit('agent/created', { agent: cleanVerifier.agent })
    const safeDecision = {
      kind: 'enter',
      messages: [{ source: { kind: 'agent-message' }, content: 'ONLY TASK' }],
    }
    await expect(
      cleanHost.waterfall('agent/pre-step', [{ agent: cleanVerifier.agent }], () => safeDecision),
    ).resolves.toBe(safeDecision)
    const malformedDecision = { kind: 'enter', messages: 'not-an-array' }
    await expect(
      cleanHost.waterfall('agent/pre-step', [{ agent: cleanVerifier.agent }], () => malformedDecision),
    ).resolves.toBe(malformedDecision)
    cleanIsolation.dispose()

    const ordinaryDecision = (await host.waterfall('agent/pre-step', [{ agent: ordinary.agent }], () => ({
      kind: 'enter',
      messages: initial,
    }))) as { kind: string; messages: Record<string, unknown>[] }
    expect(ordinaryDecision.messages).toHaveLength(
      initial.length + blockedMessages.length + preservedMessages.length,
    )
    expect(JSON.stringify(ordinaryDecision)).toContain('agent-instructions INSTRUCTION')
    expect(JSON.stringify(ordinaryDecision)).toContain('skill-catalog INSTRUCTION')
    expect(JSON.stringify(ordinaryDecision)).toContain('UNKNOWN HOST SAFETY NOTICE')

    const rejection = { kind: 'reject' as const }
    await expect(
      host.waterfall('agent/pre-step', [{ agent: verifier.agent }], () => rejection),
    ).resolves.toEqual(rejection)
    isolation.dispose()
  })
})

describe('verifier isolation: tracking lifetime and cleanup', () => {
  it('keeps an in-flight reservation isolated across untrack, then releases it on disposal', async () => {
    const host = new FakeHost()
    const late = host.makeAgent('late-verifier')
    const live = host.makeAgent('live-verifier')
    const isolation = trackedIsolation(host)

    isolation.track('late-verifier')
    isolation.track('late-verifier')
    isolation.untrack('late-verifier')
    await host.emit('agent/created', { agent: late.agent })
    expect(late.state.sections).toHaveLength(1)
    expect(late.state.restrictions).toHaveLength(1)
    await host.emit('agent/disposed', { agent: late.agent })
    expect(late.state.sections).toEqual([])
    expect(late.state.restrictions).toEqual([])

    isolation.track('live-verifier')
    await host.emit('agent/created', { agent: live.agent })
    isolation.untrack('live-verifier')
    expect(live.state.sections).toHaveLength(1)
    const stillIsolated = (await host.waterfall(
      'system-prompt/assemble',
      [{}, { agent: live.agent, session: live.agent['session'] }],
      () => ({
        sections: [
          { name: 'behavior:progress-updates', text: 'PROGRESS GUIDANCE' },
          { name: 'safety:host', text: 'HOST SAFETY' },
        ],
        contexts: [],
      }),
    )) as { sections: Record<string, unknown>[] }
    expect(stillIsolated.sections).toEqual([{ name: 'safety:host', text: 'HOST SAFETY' }])
    await host.emit('agent/disposed', { agent: live.agent })
    expect(live.state.sections).toEqual([])
    expect(live.state.restrictions).toEqual([])
    isolation.dispose()
  })

  it('isolates concurrent verifiers independently and removes every registration on dispose', async () => {
    const host = new FakeHost()
    const first = host.makeAgent('verifier-one')
    const second = host.makeAgent('verifier-two')
    const main = host.makeAgent('main-after-unload')
    const isolation = trackedIsolation(host)
    isolation.track('verifier-one')
    isolation.track('verifier-two')
    await host.emit('agent/created', { agent: first.agent })
    await host.emit('agent/created', { agent: second.agent })
    expect(first.state.sections).toHaveLength(1)
    expect(second.state.sections).toHaveLength(1)

    await host.emit('agent/disposed', { agent: first.agent })
    expect(first.state.sections).toEqual([])
    expect(second.state.sections).toHaveLength(1)
    expect(host.state.sectionsLifted).toBe(1)

    isolation.dispose()
    isolation.dispose()
    expect(host.state.sectionsLifted).toBe(2)
    expect(host.state.restrictionsLifted).toBe(2)
    expect(host.listeners.size).toBe(0)
    isolation.track('verifier-after-dispose')
    await host.emit('agent/created', { agent: main.agent })
    expect(main.state.sections).toEqual([])
    expect(main.state.restrictions).toEqual([])
    expect(second.state.sections).toEqual([])
    isolation.untrack('verifier-two')
  })
})

describe('verifier isolation: coverage of fallback, rollback and retention paths', () => {
  it('falls back for a blank prompt, tolerates no tool service, and ignores malformed agent ids', async () => {
    const host = new FakeHost()
    const child = host.makeAgent('verifier-no-tools')
    delete (child.agent['ctx'] as Record<string, unknown>)['tools']
    const isolation = trackedIsolation(host, { promptText: '   ' })
    isolation.track('verifier-no-tools')
    isolation.track('')
    await host.emit('agent/created', { agent: child.agent })
    expect(child.state.sections[0]).toMatchObject({ text: VERIFIER_SYSTEM_PROMPT })
    expect(child.state.restrictions).toEqual([])
    await host.emit('agent/created', { agent: {} })
    await host.emit('agent/disposed', { agent: {} })
    isolation.untrack('unknown-child')
    await host.emit('agent/disposed', { agent: child.agent })
    isolation.dispose()
  })

  it('fails closed and rolls back prompt, tool and child middleware ownership failures', async () => {
    const host = new FakeHost()
    const isolation = trackedIsolation(host)

    const noPrompt = host.makeAgent('verifier-no-prompt-owner')
    const promptRegistry = (noPrompt.agent['ctx'] as Record<string, unknown>)['systemPrompt'] as {
      section: unknown
    }
    promptRegistry.section = () => undefined
    isolation.track('verifier-no-prompt-owner')
    await expect(host.emit('agent/created', { agent: noPrompt.agent })).rejects.toThrow(
      /could not own the verifier system prompt/,
    )

    const noToolOwner = host.makeAgent('verifier-no-tool-owner')
    const tools = (noToolOwner.agent['ctx'] as Record<string, unknown>)['tools'] as {
      restrict: unknown
    }
    tools.restrict = () => undefined
    isolation.track('verifier-no-tool-owner')
    await expect(host.emit('agent/created', { agent: noToolOwner.agent })).rejects.toThrow(
      /could not own the verifier tool restriction/,
    )
    expect(noToolOwner.state.sections).toEqual([])

    const noEvents = host.makeAgent('verifier-no-event-owner')
    delete (noEvents.agent['ctx'] as Record<string, unknown>)['on']
    isolation.track('verifier-no-event-owner')
    await expect(host.emit('agent/created', { agent: noEvents.agent })).rejects.toThrow(
      /requires the Agent event service/,
    )
    expect(noEvents.state.sections).toEqual([])
    expect(noEvents.state.restrictions).toEqual([])

    const noAssemblyOwner = host.makeAgent('verifier-no-assembly-owner')
    const noAssemblyCtx = noAssemblyOwner.agent['ctx'] as Record<string, unknown>
    const registerChild = noAssemblyCtx['on'] as (...args: unknown[]) => unknown
    let listenerCalls = 0
    noAssemblyCtx['on'] = (...args: unknown[]) => {
      listenerCalls += 1
      return listenerCalls === 2 ? undefined : registerChild(...args)
    }
    isolation.track('verifier-no-assembly-owner')
    await expect(host.emit('agent/created', { agent: noAssemblyOwner.agent })).rejects.toThrow(
      /could not own the verifier assembly filter/,
    )
    expect(noAssemblyOwner.state.sections).toEqual([])
    expect(noAssemblyOwner.state.restrictions).toEqual([])
    const underTest = [{ source: { kind: 'agent-instructions' }, content: 'SHOULD NOT BE FILTERED' }]
    const untouched = await host.waterfall('agent/pre-step', [{ agent: noAssemblyOwner.agent }], () => ({
      kind: 'enter',
      messages: underTest,
    }))
    expect(untouched).toEqual({ kind: 'enter', messages: underTest })

    isolation.dispose()
  })

  it('removes already-owned host listeners when a later registration fails during setup', () => {
    let calls = 0
    let removed = 0
    const ctx = {
      on: () => {
        calls += 1
        return calls === 1
          ? () => {
              removed += 1
            }
          : undefined
      },
    }
    expect(() => createVerifierIsolation(ctx)).toThrow(/could not listen to agent\/disposed/)
    expect(removed).toBe(1)
  })

  it('contains throwing child disposers during cleanup', async () => {
    const host = new FakeHost()
    const child = host.makeAgent('verifier-throwing-cleanup')
    const promptRegistry = (child.agent['ctx'] as Record<string, unknown>)['systemPrompt'] as {
      section: (...args: unknown[]) => unknown
    }
    const registerSection = promptRegistry.section
    promptRegistry.section = (...args: unknown[]) => {
      registerSection(...args)
      return () => {
        throw new Error('cleanup exploded')
      }
    }
    const isolation = trackedIsolation(host)
    isolation.track('verifier-throwing-cleanup')
    await host.emit('agent/created', { agent: child.agent })
    await expect(host.emit('agent/disposed', { agent: child.agent })).resolves.toBeUndefined()
    isolation.dispose()
  })

  it('expires pending reservations and re-tracks them without stale isolation', async () => {
    vi.useFakeTimers()
    try {
      const host = new FakeHost()
      const isolation = trackedIsolation(host)
      isolation.track('verifier-expiring')
      isolation.untrack('verifier-expiring')
      isolation.untrack('verifier-expiring')
      isolation.track('verifier-expiring')
      isolation.untrack('verifier-expiring')
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      const expired = host.makeAgent('verifier-expiring')
      await host.emit('agent/created', { agent: expired.agent })
      expect(expired.state.sections).toEqual([])
      expect(expired.state.restrictions).toEqual([])

      isolation.track('verifier-disposed-reservation')
      isolation.untrack('verifier-disposed-reservation')
      isolation.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds pending reservations and replaces an existing child owner cleanly', async () => {
    const host = new FakeHost()
    const isolation = trackedIsolation(host)
    isolation.track('still-active-reservation')
    for (let index = 0; index < 257; index += 1) {
      isolation.track(`pending-${index}`)
      isolation.untrack(`pending-${index}`)
    }
    const evicted = host.makeAgent('pending-0')
    await host.emit('agent/created', { agent: evicted.agent })
    expect(evicted.state.sections).toEqual([])

    const previous = host.makeAgent('pending-256')
    await host.emit('agent/created', { agent: previous.agent })
    expect(previous.state.sections).toHaveLength(1)
    const replacement = host.makeAgent('pending-256')
    await host.emit('agent/created', { agent: replacement.agent })
    expect(previous.state.sections).toEqual([])
    expect(replacement.state.sections).toHaveLength(1)
    await host.emit('agent/disposed', { agent: previous.agent })
    expect(replacement.state.sections).toHaveLength(1)
    await host.emit('agent/disposed', { agent: replacement.agent })
    expect(replacement.state.sections).toEqual([])
    isolation.dispose()
  })
})
