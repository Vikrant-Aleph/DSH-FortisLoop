import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { describe, expect, it, vi } from 'vitest'
import { apply, isChatSession } from '../../src/index.js'

describe('native Chat preset eligibility', () => {
  it('prefers the live composition, then the recorded selection, without model heuristics', () => {
    let composed: string | undefined = 'chat'
    let recorded: string | null = 'standard'
    const registry = { composedPreset: () => composed, presetForSession: () => recorded }
    const ctx = {
      get: (name: string) => (name === 'agentPresets' ? registry : undefined),
    } as unknown as Context
    const session = { header: {} }
    const agent = { ctx: {}, session } as unknown as Agent
    expect(isChatSession(ctx, session, agent)).toBe(true)
    composed = 'standard'
    recorded = 'chat'
    expect(isChatSession(ctx, session, agent)).toBe(false)
    composed = undefined
    expect(isChatSession(ctx, session, agent)).toBe(true)
    recorded = 'ptc'
    expect(isChatSession(ctx, session, agent)).toBe(false)
    expect(isChatSession({ get: () => undefined } as unknown as Context, { header: {} })).toBe(false)
  })

  it('does not read evidence or inject guidance and hides the tool for a Chat agent', async () => {
    const listeners = new Map<string, (...args: any[]) => any>()
    const restrictions: unknown[] = []
    const lift = vi.fn()
    let mode = 'chat'
    let enabled = true
    const snapshot = vi.fn(() => [])
    const startActivation = vi.fn()
    const getProjections = vi.fn()
    const session = { id: 'chat-session', header: {}, seq: 0, snapshotEvents: snapshot }
    const agent = {
      session,
      ctx: {
        tools: {
          restrict: (filter: unknown) => {
            restrictions.push(filter)
            return lift
          },
        },
      },
    }
    let prompt: any
    let tool: any
    const services: Record<string, any> = {
      agentPresets: { composedPreset: () => mode, presetForSession: () => mode },
      agents: { list: () => [agent], get: () => agent },
      subagents: { startActivation },
      sessionProjections: { getProjections },
      tools: {
        register: (value: unknown) => {
          tool = value
          return () => {}
        },
        guard: () => () => {},
      },
      systemPrompt: {
        section: (value: unknown) => {
          prompt = value
        },
      },
    }
    const ctx: any = {
      get: (name: string) => services[name],
      logger: () => ({ info: () => {}, warn: () => {} }),
      on: (name: string, fn: (...args: any[]) => any) => {
        listeners.set(name, fn)
        return () => {}
      },
      inject: (deps: string[], fn: (scope: any) => void) => {
        if (deps.every((name) => services[name])) fn({ ...services, effect: (fn: () => unknown) => fn() })
      },
      effect: (fn: () => Generator) => {
        for (const _ of fn()) {
        }
      },
    }
    apply(ctx, { enabled: { get: () => enabled } as never })
    expect(restrictions).toEqual([{ deny: ['verify_task'] }])
    expect(prompt.text({ session })).toBe('')
    await listeners.get('agent/turn-stopping')?.({ agent, turn: 1, signal: new AbortController().signal })
    listeners.get('session/event')?.(session, { type: 'turn/start', data: { turn: 1 } })
    expect(snapshot).not.toHaveBeenCalled()
    expect(startActivation).not.toHaveBeenCalled()
    expect(getProjections).not.toHaveBeenCalled()
    await expect(tool.execute({}, { agent, signal: new AbortController().signal })).rejects.toThrow()
    expect(snapshot).not.toHaveBeenCalled()
    mode = 'standard'
    listeners.get('session/event')?.(session, { type: 'agent-preset/selected', data: { agentPreset: mode } })
    expect(lift).toHaveBeenCalledOnce()
    expect(prompt.text({ session })).not.toBe('')
    enabled = false
    expect(prompt.text({ session })).toBe('')
    await expect(tool.execute({}, { agent, signal: new AbortController().signal })).rejects.toThrow(
      /disabled/i,
    )
    enabled = true
    expect(prompt.text({ session })).not.toBe('')
    mode = 'chat'
    listeners.get('session/event')?.(session, { type: 'agent-preset/selected', data: { agentPreset: mode } })
    expect(restrictions).toHaveLength(2)
    expect(prompt.text({ session })).toBe('')
  })
})
