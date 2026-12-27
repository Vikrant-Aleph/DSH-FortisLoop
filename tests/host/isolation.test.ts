/**
 * Real 0.3.0-rc.5 Agent Loop integration for verifier-only request isolation.
 *
 * The test injects the same project-instruction, skill, reminder and context
 * classes that real host plugins provide, then captures the actual assembled
 * model requests for a tracked verifier and an untracked ordinary child.
 */

import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, type GenerateOptions, LlmAdapter, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as subagentPlugin from '@deepseek-ai/dsh-subagent'
import * as spawnSubagentPlugin from '@deepseek-ai/dsh-subagent-spawn-in-process'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type {} from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'

import {
  createVerifierIsolation,
  LEGACY_ACTION_REVIEW_TOOL_NAME,
  VERIFIER_BLOCKED_TOOL_NAMES,
  VERIFIER_SYSTEM_SECTION_NAME,
  VERIFY_TASK_TOOL_NAME,
} from '../../src/core/isolation.js'
import { buildVerifierUserMessage, VERIFIER_SYSTEM_PROMPT } from '../../src/core/prompt.js'
import type { EvidenceSnapshot } from '../../src/core/types.js'

const PROVIDER = 'isolation-test'
const MODEL = 'scripted-isolation-model'
const PASS_OUTPUT = JSON.stringify({
  verdict: 'PASS',
  summary: 'The required evidence is present.',
  evidence: ['The scripted evidence supports the requirement.'],
  issues: [],
  clarifications: [],
})

const MARKERS = {
  progressSection: 'ISOLATION_TEST_PROGRESS_SECTION',
  harnessSection: 'ISOLATION_TEST_HARNESS_SOURCE_SECTION',
  webSurfaceSection: 'ISOLATION_TEST_WEB_SURFACE_SECTION',
  fileReferenceSection: 'ISOLATION_TEST_FILE_REFERENCE_SECTION',
  deliverableReferenceSection: 'ISOLATION_TEST_DELIVERABLE_REFERENCE_SECTION',
  harnessContext: 'ISOLATION_TEST_HARNESS_SOURCE_CONTEXT',
  webSurfaceContext: 'ISOLATION_TEST_WEB_SURFACE_CONTEXT',
  unknownSafetySection: 'ISOLATION_TEST_UNKNOWN_SAFETY_SECTION',
  unknownSafetyContext: 'ISOLATION_TEST_UNKNOWN_SAFETY_CONTEXT',
  toolGuidance: 'ISOLATION_TEST_PWSH_TOOL_GUIDANCE',
  ptcGuidance: 'ISOLATION_TEST_PTC_GUIDANCE',
  blockedWriteGuidance: 'ISOLATION_TEST_BLOCKED_WRITE_GUIDANCE',
  blockedCuaGuidance: 'ISOLATION_TEST_BLOCKED_CUA_GUIDANCE',
  subagentIdentity: 'ISOLATION_TEST_SUBAGENT_IDENTITY_CONTEXT',
  subagentDepth: 'ISOLATION_TEST_SUBAGENT_DEPTH_CONTEXT',
  sandbox: 'ISOLATION_TEST_SAFETY_SANDBOX_POLICY',
  approval: 'ISOLATION_TEST_SAFETY_APPROVAL_POLICY',
  instruction: 'ISOLATION_TEST_AGENTS_INSTRUCTIONS',
  skillCatalog: 'ISOLATION_TEST_SKILL_CATALOG',
  reminder: 'ISOLATION_TEST_TIME_REMINDER',
} as const

const SNAPSHOT: EvidenceSnapshot = {
  turn: 1,
  evidence: [],
  gate: {
    required: false,
    satisfied: true,
    latestChangeSeq: null,
    latestTestSeq: null,
    latestTestOutcome: null,
  },
  language: 'en',
  requirements: [{ text: 'Verify the delivered change against the user request.' }],
  deliverable: 'ISOLATION_TEST_DELIVERABLE',
}

const textStream = (value: string): AsyncIterable<StreamChunk> =>
  (async function* () {
    yield { type: 'text-delta', index: 0, text: value } satisfies StreamChunk
    yield { type: 'finish', reason: { kind: 'stop' } } satisfies StreamChunk
  })()

class CaptureModel extends LlmAdapter {
  readonly requests = new Map<string, GenerateOptions>()

  override stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.set(String(options.sessionId), options)
    return textStream(PASS_OUTPUT)
  }
}

function messageText(message: unknown): string {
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

function requestText(options: GenerateOptions): string {
  return [options.system ?? '', ...(options.messages as readonly unknown[]).map(messageText)]
    .filter((text) => text.length > 0)
    .join('\n')
}

function requestSystemText(options: GenerateOptions): string {
  return [
    options.system ?? '',
    ...(options.messages as readonly unknown[])
      .filter((message) => (message as { role?: unknown } | undefined)?.role === 'system')
      .map(messageText),
  ]
    .filter((text) => text.length > 0)
    .join('\n')
}

function requestUserText(options: GenerateOptions): string {
  return (options.messages as readonly unknown[])
    .filter((message) => (message as { role?: unknown } | undefined)?.role === 'user')
    .map(messageText)
    .filter((text) => text.length > 0)
    .join('\n')
}

function toolNames(options: GenerateOptions): string[] {
  return (options.tools ?? []).map((tool) => tool.name)
}

function registerTools(ctx: Context, calls: string[]): void {
  ctx.tools.register(
    defineContentToolFixture({
      name: 'pwsh',
      description: 'Run one verification shell command.',
      parameters: { command: { type: 'string', required: true } },
      execute: async (args) => {
        calls.push(String(args['command']))
        return [{ type: 'text', text: 'verification command result' }]
      },
    }),
  )
  ctx.tools.register(
    defineContentToolFixture({
      name: 'read',
      description: 'Read one verification file.',
      parameters: { path: { type: 'string', required: true } },
      execute: async (args) => [{ type: 'text', text: `read ${String(args['path'])}` }],
    }),
  )
  ctx.tools.register(
    defineContentToolFixture({
      name: VERIFY_TASK_TOOL_NAME,
      description: 'The main-Agent-only managed review tool.',
      parameters: {},
      execute: async () => [{ type: 'text', text: 'main-only result' }],
    }),
  )
  ctx.tools.register(
    defineContentToolFixture({
      name: LEGACY_ACTION_REVIEW_TOOL_NAME,
      description: 'The legacy main-Agent-only managed review tool.',
      parameters: {},
      execute: async () => [{ type: 'text', text: 'legacy main-only result' }],
    }),
  )
  const registered = new Set(['pwsh', 'read', VERIFY_TASK_TOOL_NAME, LEGACY_ACTION_REVIEW_TOOL_NAME])
  for (const name of VERIFIER_BLOCKED_TOOL_NAMES) {
    if (registered.has(name)) continue
    registered.add(name)
    ctx.tools.register(
      defineContentToolFixture({
        name,
        description: `blocked verifier tool probe: ${name}`,
        parameters: {},
        execute: async () => [{ type: 'text', text: 'blocked verifier tool probe' }],
      }),
    )
  }
  for (const name of [
    'read_image',
    'glob',
    'grep',
    'job_list',
    'job_output',
    'job_kill',
    'web_search',
    'web_fetch',
    'skill',
    'cordis_inspect',
    'load_workspace_dependencies',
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
    if (registered.has(name)) continue
    registered.add(name)
    ctx.tools.register(
      defineContentToolFixture({
        name,
        description: `preserved verifier tool probe: ${name}`,
        parameters: {},
        execute: async () => [{ type: 'text', text: 'preserved verifier tool probe' }],
      }),
    )
  }
}

function injectedMessage(kind: string, text: string) {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind } as never,
  })
}

describe('verifier-only context isolation in the real 0.3.0-rc.5 request assembly', () => {
  it('removes project/system/skills instructions only from the tracked verifier and keeps its safety context, tools and protocol', async () => {
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
      const toolCalls: string[] = []
      registerTools(ctx, toolCalls)
      const adapter = new CaptureModel()
      ctx.llm.registerAdapter([PROVIDER], adapter)

      // These use the real host section/context names from DSH 0.3/0.4.
      // They remain available to the main Agent and ordinary children, while
      // unknown safety and necessary tool guidance must survive for verifiers.
      ctx.systemPrompt.section({
        name: 'behavior:progress-updates',
        order: 100,
        text: MARKERS.progressSection,
      })
      ctx.systemPrompt.section({
        name: 'context:file-reference',
        order: 900,
        text: MARKERS.fileReferenceSection,
      })
      ctx.systemPrompt.section({
        name: 'tool:write',
        order: 1200,
        text: MARKERS.blockedWriteGuidance,
      })
      ctx.systemPrompt.section({
        name: 'computer-use:dsh-cua',
        order: 3000,
        text: MARKERS.blockedCuaGuidance,
      })
      ctx.systemPrompt.section({
        name: 'tool:pwsh',
        order: 1010,
        text: MARKERS.toolGuidance,
      })
      ctx.systemPrompt.section({
        name: 'tools:ptc-only',
        order: 800,
        text: MARKERS.ptcGuidance,
      })
      ctx.systemPrompt.section({
        name: 'ui:deliverable-file-references',
        order: 9000,
        text: MARKERS.deliverableReferenceSection,
      })
      ctx.systemPrompt.section({
        name: 'harness:source',
        order: 10000,
        text: MARKERS.harnessSection,
      })
      ctx.systemPrompt.section({
        name: 'app:web-surface',
        order: 10100,
        text: MARKERS.webSurfaceSection,
      })
      ctx.systemPrompt.section({
        name: 'safety:isolation-test',
        order: 3100,
        text: MARKERS.unknownSafetySection,
      })
      ctx.systemPrompt.context({
        name: 'harness:source',
        order: 200,
        text: MARKERS.harnessContext,
      })
      ctx.systemPrompt.context({
        name: 'app:web-surface',
        order: 210,
        text: MARKERS.webSurfaceContext,
      })
      ctx.systemPrompt.context({
        name: 'safety:isolation-test',
        order: 112,
        text: MARKERS.unknownSafetyContext,
      })
      ctx.systemPrompt.context({
        name: 'subagent:identity',
        order: 120,
        text: MARKERS.subagentIdentity,
      })
      ctx.systemPrompt.context({
        name: 'tool:subagent:depth',
        order: 120,
        text: MARKERS.subagentDepth,
      })
      ctx.systemPrompt.context({
        name: 'sandbox:policy',
        order: 110,
        text: MARKERS.sandbox,
      })
      ctx.systemPrompt.context({
        name: 'approval:policy',
        order: 115,
        text: MARKERS.approval,
      })
      ctx.on('agent/pre-step', async (_payload, next) => {
        const decision = await next()
        if (decision.kind === 'reject') return decision
        return {
          ...decision,
          messages: [
            ...decision.messages,
            injectedMessage('agent-instructions', MARKERS.instruction),
            injectedMessage('skill-catalog', MARKERS.skillCatalog),
            injectedMessage('time-context', MARKERS.reminder),
          ],
        }
      })
      await ctx.plugin(subagentPlugin.default as never, undefined as never)
      await ctx.plugin(spawnSubagentPlugin as never, undefined as never)

      const isolation = createVerifierIsolation(ctx)
      try {
        const harness = await mountAgentLoopTestHarness(ctx)
        const parent = await harness.create(
          brandString<SessionId>('isolation-main'),
          { provider: PROVIDER, model: MODEL },
          { cwd: process.cwd() },
        )

        const verifierId = brandString<SessionId>('isolation-verifier')
        isolation.track(verifierId)
        const verifierActivation = await ctx.subagents.startActivation({
          provider: 'spawn',
          label: 'isolation verifier',
          childId: verifierId,
          parent,
          signal: new AbortController().signal,
          delivery: 'caller',
          prompt: [{ type: 'text', text: buildVerifierUserMessage(SNAPSHOT) }],
        })
        await verifierActivation.result
        await verifierActivation.dispose()

        const ordinaryId = brandString<SessionId>('isolation-ordinary-child')
        const ordinaryActivation = await ctx.subagents.startActivation({
          provider: 'spawn',
          label: 'ordinary child',
          childId: ordinaryId,
          parent,
          signal: new AbortController().signal,
          delivery: 'caller',
          prompt: [{ type: 'text', text: 'ORDINARY_CHILD_TASK' }],
        })
        await ordinaryActivation.result
        await ordinaryActivation.dispose()

        // After unloading, an id that was reserved and then released must not
        // retain any isolation from the old helper.
        const releasedId = 'isolation-released-id'
        isolation.track(releasedId)
        isolation.untrack(releasedId)
        isolation.dispose()
        const releasedActivation = await ctx.subagents.startActivation({
          provider: 'spawn',
          label: 'released child',
          childId: brandString<SessionId>(releasedId),
          parent,
          signal: new AbortController().signal,
          delivery: 'caller',
          prompt: [{ type: 'text', text: 'RELEASED_CHILD_TASK' }],
        })
        await releasedActivation.result
        await releasedActivation.dispose()

        const verifierRequest = adapter.requests.get(verifierId)
        const ordinaryRequest = adapter.requests.get(ordinaryId)
        const releasedRequest = adapter.requests.get(releasedId)
        expect(verifierRequest).toBeDefined()
        expect(ordinaryRequest).toBeDefined()
        expect(releasedRequest).toBeDefined()
        if (verifierRequest === undefined || ordinaryRequest === undefined || releasedRequest === undefined) {
          return
        }

        const verifierSystem = requestSystemText(verifierRequest)
        const verifierUser = requestUserText(verifierRequest)
        const verifierAll = requestText(verifierRequest)
        const ordinarySystem = requestSystemText(ordinaryRequest)
        const ordinaryUser = requestUserText(ordinaryRequest)
        const ordinaryAll = requestText(ordinaryRequest)
        const releasedSystem = requestSystemText(releasedRequest)
        const releasedUser = requestUserText(releasedRequest)

        // The verifier persona appears once in the system channel and is not
        // repeated in the user/task payload (the adapter sends only the data
        // message). Tool, PTC and unknown safety sections remain.
        const verifierIdentity = VERIFIER_SYSTEM_PROMPT.trim().split('\n')[0] ?? ''
        expect(verifierIdentity.length).toBeGreaterThan(0)
        expect(verifierSystem).toContain(VERIFIER_SYSTEM_PROMPT.trim())
        expect(verifierAll.split(verifierIdentity).length - 1).toBe(1)
        expect(verifierUser).toContain(buildVerifierUserMessage(SNAPSHOT))
        expect(verifierUser).toContain('Agent lead sent a message:')
        expect(verifierSystem).toContain(MARKERS.unknownSafetySection)
        expect(verifierSystem).toContain(MARKERS.toolGuidance)
        expect(verifierSystem).toContain(MARKERS.ptcGuidance)

        // Known development/planning/progress/answer-format sections and
        // automatic project, skill and reminder messages are removed. The task
        // and safety/runtime facts (including unknown safety facts) remain.
        expect(verifierAll).not.toContain(MARKERS.progressSection)
        expect(verifierAll).not.toContain(MARKERS.harnessSection)
        expect(verifierAll).not.toContain(MARKERS.webSurfaceSection)
        expect(verifierAll).not.toContain(MARKERS.fileReferenceSection)
        expect(verifierAll).not.toContain(MARKERS.deliverableReferenceSection)
        expect(verifierAll).not.toContain(MARKERS.blockedWriteGuidance)
        expect(verifierAll).not.toContain(MARKERS.blockedCuaGuidance)
        expect(verifierAll).not.toContain(MARKERS.harnessContext)
        expect(verifierAll).not.toContain(MARKERS.webSurfaceContext)
        expect(verifierUser).toContain(MARKERS.subagentIdentity)
        expect(verifierAll).not.toContain(MARKERS.subagentDepth)
        expect(verifierAll).not.toContain(MARKERS.instruction)
        expect(verifierAll).not.toContain(MARKERS.skillCatalog)
        expect(verifierAll).not.toContain(MARKERS.reminder)
        expect(verifierUser).toContain(MARKERS.sandbox)
        expect(verifierUser).toContain(MARKERS.approval)
        expect(verifierUser).toContain(MARKERS.unknownSafetyContext)
        expect(verifierUser).toContain('Current working directory:')
        expect(verifierUser).toContain('your permission scope was fixed')

        // Control: the ordinary child keeps the normal inherited sections,
        // contexts, project instructions and skill/reminder messages.
        expect(ordinarySystem).toContain(MARKERS.progressSection)
        expect(ordinarySystem).toContain(MARKERS.harnessSection)
        expect(ordinarySystem).toContain(MARKERS.webSurfaceSection)
        expect(ordinarySystem).toContain(MARKERS.fileReferenceSection)
        expect(ordinarySystem).toContain(MARKERS.deliverableReferenceSection)
        expect(ordinarySystem).toContain(MARKERS.blockedWriteGuidance)
        expect(ordinarySystem).toContain(MARKERS.blockedCuaGuidance)
        expect(ordinarySystem).toContain(MARKERS.unknownSafetySection)
        expect(ordinarySystem).toContain(MARKERS.toolGuidance)
        expect(ordinarySystem).toContain(MARKERS.ptcGuidance)
        expect(ordinarySystem).not.toContain(verifierIdentity)
        expect(ordinaryUser).toContain(MARKERS.harnessContext)
        expect(ordinaryUser).toContain(MARKERS.webSurfaceContext)
        expect(ordinaryUser).toContain(MARKERS.subagentIdentity)
        expect(ordinaryUser).toContain(MARKERS.subagentDepth)
        expect(ordinaryUser).toContain(MARKERS.unknownSafetyContext)
        expect(ordinaryUser).toContain(MARKERS.instruction)
        expect(ordinaryUser).toContain(MARKERS.skillCatalog)
        expect(ordinaryUser).toContain(MARKERS.reminder)
        expect(ordinaryUser).toContain(MARKERS.sandbox)
        expect(ordinaryAll).toContain('Agent lead sent a message:')

        // Disposal cleared the previously reserved state too.
        expect(releasedSystem).not.toContain(verifierIdentity)
        expect(releasedSystem).toContain(MARKERS.progressSection)
        expect(releasedSystem).toContain(MARKERS.harnessSection)
        expect(releasedSystem).toContain(MARKERS.unknownSafetySection)
        expect(releasedUser).toContain(MARKERS.instruction)

        // Known non-verification workflow tools are denied only for the
        // verifier. Read/search/shell, skill, PTC/custom tools and the
        // ordinary child's full tool set remain intact.
        const verifierTools = toolNames(verifierRequest)
        const ordinaryTools = toolNames(ordinaryRequest)
        for (const name of VERIFIER_BLOCKED_TOOL_NAMES) {
          expect(verifierTools).not.toContain(name)
          expect(ordinaryTools).toContain(name)
        }
        for (const name of [
          'pwsh',
          'read',
          'read_image',
          'glob',
          'grep',
          'job_list',
          'job_output',
          'job_kill',
          'web_search',
          'web_fetch',
          'skill',
          'cordis_inspect',
          'load_workspace_dependencies',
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
          expect(verifierTools).toContain(name)
          expect(ordinaryTools).toContain(name)
        }
        expect(verifierTools.length).toBeLessThan(ordinaryTools.length)
        expect(toolCalls).toEqual([])
      } finally {
        isolation.dispose()
      }
    } finally {
      await (ctx as unknown as { fiber: { dispose(): Promise<void> } }).fiber.dispose()
    }
  })

  it('shadows a parent complete persona for the verifier without changing the ordinary child complete prompt', async () => {
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
      const toolCalls: string[] = []
      registerTools(ctx, toolCalls)
      const adapter = new CaptureModel()
      ctx.llm.registerAdapter([PROVIDER], adapter)
      ctx.systemPrompt.section({
        name: VERIFIER_SYSTEM_SECTION_NAME,
        order: 0,
        text: 'PARENT_COMPLETE_PERSONA',
        complete: true,
      })
      await ctx.plugin(subagentPlugin.default as never, undefined as never)
      await ctx.plugin(spawnSubagentPlugin as never, undefined as never)

      const isolation = createVerifierIsolation(ctx)
      try {
        const harness = await mountAgentLoopTestHarness(ctx)
        const parent = await harness.create(
          brandString<SessionId>('isolation-complete-main'),
          { provider: PROVIDER, model: MODEL },
          { cwd: process.cwd() },
        )
        const verifierId = brandString<SessionId>('isolation-complete-verifier')
        isolation.track(verifierId)
        const verifierActivation = await ctx.subagents.startActivation({
          provider: 'spawn',
          label: 'complete persona reset verifier',
          childId: verifierId,
          parent,
          signal: new AbortController().signal,
          delivery: 'caller',
          prompt: [{ type: 'text', text: buildVerifierUserMessage(SNAPSHOT) }],
        })
        await verifierActivation.result
        await verifierActivation.dispose()

        const ordinaryId = brandString<SessionId>('isolation-complete-ordinary')
        const ordinaryActivation = await ctx.subagents.startActivation({
          provider: 'spawn',
          label: 'complete persona ordinary child',
          childId: ordinaryId,
          parent,
          signal: new AbortController().signal,
          delivery: 'caller',
          prompt: [{ type: 'text', text: 'COMPLETE_PERSONA_ORDINARY_TASK' }],
        })
        await ordinaryActivation.result
        await ordinaryActivation.dispose()

        const verifierRequest = adapter.requests.get(verifierId)
        const ordinaryRequest = adapter.requests.get(ordinaryId)
        expect(verifierRequest).toBeDefined()
        expect(ordinaryRequest).toBeDefined()
        if (verifierRequest === undefined || ordinaryRequest === undefined) return

        const verifierSystem = requestSystemText(verifierRequest)
        const verifierAll = requestText(verifierRequest)
        const ordinarySystem = requestSystemText(ordinaryRequest)
        const verifierIdentity = VERIFIER_SYSTEM_PROMPT.trim().split('\n')[0] ?? ''
        expect(verifierIdentity.length).toBeGreaterThan(0)

        // The verifier's non-complete same-name section shadows the parent's
        // complete persona. The verifier prompt is present once; the parent
        // complete text is gone.
        expect(verifierSystem).toContain(VERIFIER_SYSTEM_PROMPT.trim())
        expect(verifierSystem).not.toContain('PARENT_COMPLETE_PERSONA')
        expect(verifierAll.split(verifierIdentity).length - 1).toBe(1)
        // The complete parent persona still applies untouched to an ordinary
        // child, so the shadow is strictly verifier-scoped.
        expect(ordinarySystem.trim()).toBe('PARENT_COMPLETE_PERSONA')
        expect(ordinarySystem).not.toContain(verifierIdentity)
        expect(toolCalls).toEqual([])
      } finally {
        isolation.dispose()
      }
    } finally {
      await (ctx as unknown as { fiber: { dispose(): Promise<void> } }).fiber.dispose()
    }
  })
})
