/**
 * Request-time isolation for FortisLoop verifier children.
 *
 * The verifier is still a spawned child under the parent's preset, so it needs
 * its own persona, no project-workspace instruction messages, and no unrelated
 * development/planning/delegation context. Registration is deliberately scoped
 * to the reserved verifier child: main Agents and ordinary subagents keep the
 * host's normal context and inheritance. Only known unrelated sources are
 * removed; unknown and safety-bearing host/plugin contributions are retained.
 */

import { VERIFIER_SYSTEM_PROMPT } from './prompt.js'

/** Main-Agent-only managed review tool; verifiers must not see or call it. */
export const VERIFY_TASK_TOOL_NAME = 'verify_task'

/** Legacy managed review name retained during the rename to verify_task. */
export const LEGACY_ACTION_REVIEW_TOOL_NAME = 'fortisloop_action_review'

/**
 * Shadow the predictable persona source used by shipped complete presets.
 * Reusing the name replaces the parent persona without making this section
 * complete, so the verifier keeps safety and tool guidance that the host adds.
 */
export const VERIFIER_SYSTEM_SECTION_NAME = 'deployment:persona-prefix'

/**
 * Known unrelated system sections removed from a verifier request. Tool
 * guidance, PTC/program instructions, MCP tool guidance and unknown sections
 * are deliberately retained. Plan-mode sections are also retained because a
 * deployment can attach read-only/permission constraints there; the fresh
 * verifier session does not inherit the parent's plan mode.
 */
export const VERIFIER_BLOCKED_SECTION_NAMES = [
  'harness:identity',
  'deployment:persona-suffix',
  'behavior:progress-updates',
  'team:policy',
  'timeline:planning',
  'harness:source',
  'app:web-surface',
  'ui:deliverable-file-references',
  'context:file-reference',
  'tool:write',
  'tool:edit',
  'tool:apply_patch',
  'tool:goal',
  'tool:schedule',
  'tool:subagent',
  'tool:subagent_fork',
  'tool:todo',
  'tool:todo_write',
  'tool:pty',
  'tool:pty-panel',
  'computer-use:dsh-cua',
  'mcp-resource-servers',
] as const

/**
 * Known unrelated runtime contexts removed from a verifier request. Working
 * directory, sandbox, approval, execution-host, required subagent identity,
 * required timeline state and unknown contexts remain available.
 */
export const VERIFIER_BLOCKED_CONTEXT_NAMES = [
  'harness:source',
  'app:web-surface',
  'tool:subagent:depth',
  'tool:subagent_fork:depth',
] as const

/**
 * Known instruction/status message sources that must not enter a verifier
 * step. Runtime facts, tool continuation notices, PTC notices and unknown
 * sources stay intact.
 */
export const VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS = [
  'agent-instructions',
  'skill-catalog',
  'time-context',
  'goal',
  'todo-reminder',
  'timeline-priority',
] as const

/**
 * Known built-in and installed workflow tools that mutate files/config,
 * message or manage agents, plan/track progress, schedule work, or drive the
 * desktop/media. Read-only query tools (`get_goal`, `schedule_list/view`,
 * `timeline_pull/read`, `team_task_list/get`, `list_agents`,
 * `list_subagent_models`, `wait_agent`), read/search/shell tools, the
 * on-demand skill tool, read-only third-party tools, unknown/custom tools and
 * the PTC `run_code` entry are deliberately absent. `timeline_tree` and
 * `timeline_tasks` remain denied because they append plan-state changes, and
 * `schedule_create/edit` and `team_task_create/update` remain denied because
 * their read tools have separate mutating siblings. Unknown third-party tools
 * remain governed by the verifier's read-only instructions and host permissions.
 */
export const VERIFIER_BLOCKED_TOOL_NAMES = [
  VERIFY_TASK_TOOL_NAME,
  LEGACY_ACTION_REVIEW_TOOL_NAME,
  'apply_patch',
  'write',
  'edit',
  'str_replace_editor',
  'ask_user_question',
  'present',
  'send_message',
  'create_goal',
  'update_goal',
  'todo_write',
  'interrupt_agent',
  'subagent',
  'subagent_fork',
  'schedule_create',
  'schedule_edit',
  'timeline_tree',
  'timeline_tasks',
  'timeline_reply',
  'team_task_create',
  'team_task_update',
  'enter_worktree',
  'exit_worktree',
  'terminal_open',
  'terminal_send',
  'terminal_read',
  'terminal_signal',
  'terminal_close',
  'terminal_list',
  'plugin_manager',
  'cua_run_code',
  'document_convert',
  'document_recalculate',
  'office_convert',
  'office_recalculate',
  'codex_image_generate',
  'codex_sketch',
  'codex_subscription_preferences',
  'opencode_bridge_context',
  'opencode_bridge_log',
] as const

const DEFAULT_DENIED_TOOLS: readonly string[] = VERIFIER_BLOCKED_TOOL_NAMES

/** How long a not-yet-created verifier reservation remains protected after release. */
const PENDING_RESERVATION_TTL_MS = 10 * 60_000
const MAX_PENDING_RESERVATIONS = 256

export interface VerifierIsolationOptions {
  /** Complete verifier system prompt. Defaults to the fixed verifier instructions. */
  promptText?: string
  /** Extra tool names denied only in verifier scopes, in addition to the defaults. */
  deniedTools?: readonly string[]
}

export interface VerifierIsolation {
  /** Reserve a child id before startActivation so its creation can be isolated. */
  track(childId: string): void
  /** Release a reservation. An in-flight or live child stays isolated until disposal. */
  untrack(childId: string): void
  /** Remove every listener, child registration and pending reservation. */
  dispose(): void
}

type UnknownRecord = Record<string, unknown>
type Disposer = () => void
type Timer = ReturnType<typeof setTimeout>

interface VerifierScopeState {
  active: boolean
  readonly disposers: Disposer[]
  agent?: unknown
  timer: Timer | undefined
}

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

function idOf(value: unknown): string | undefined {
  const id = asRecord(value)?.['id']
  return typeof id === 'string' ? id : undefined
}

function blockedContext(entry: unknown): boolean {
  const name = asRecord(entry)?.['name']
  return typeof name === 'string' && (VERIFIER_BLOCKED_CONTEXT_NAMES as readonly string[]).includes(name)
}

function blockedSection(section: unknown): boolean {
  const name = asRecord(section)?.['name']
  if (typeof name !== 'string') return false
  return (
    name.startsWith('fortisloop-') || (VERIFIER_BLOCKED_SECTION_NAMES as readonly string[]).includes(name)
  )
}

function blockedMessage(message: unknown): boolean {
  const kind = asRecord(asRecord(message)?.['source'])?.['kind']
  return (
    typeof kind === 'string' && (VERIFIER_BLOCKED_MESSAGE_SOURCE_KINDS as readonly string[]).includes(kind)
  )
}

function filterPreStepDecision(decision: unknown): unknown {
  const record = asRecord(decision)
  if (record?.['kind'] !== 'enter' || !Array.isArray(record['messages'])) return decision
  const kept = record['messages'].filter((message) => !blockedMessage(message))
  return kept.length === record['messages'].length ? decision : { ...record, messages: kept }
}

function filterPromptPresentation(assembly: unknown): unknown {
  const record = asRecord(assembly)
  const contexts = record?.['contexts']
  const sections = record?.['sections']
  if (record === undefined || !Array.isArray(sections) || !Array.isArray(contexts)) {
    throw new Error('FortisLoop verifier isolation received an invalid prompt assembly')
  }
  // A complete host section would be restored after this waterfall and
  // replace the verifier persona. Fail closed instead of running with a
  // different (or duplicated) identity.
  if (sections.some((section) => asRecord(section)?.['complete'] === true)) {
    throw new Error('FortisLoop verifier isolation encountered an unsupported complete system prompt section')
  }
  return {
    ...record,
    sections: sections.filter((section) => !blockedSection(section)),
    contexts: contexts.filter((context) => !blockedContext(context)),
  }
}

function callDisposer(disposer: Disposer): void {
  try {
    disposer()
  } catch {
    // A disposed scope may already have released the registration.
  }
}

function requireDisposer(value: unknown, message: string): Disposer {
  if (typeof value !== 'function') throw new Error(message)
  return value as Disposer
}

function runVerifierPreStepFilter(...args: unknown[]): unknown {
  const next = args[1] as () => unknown
  return Promise.resolve(next()).then(filterPreStepDecision)
}

function runVerifierAssemblyFilter(...args: unknown[]): unknown {
  const next = args[2] as () => unknown
  return Promise.resolve(next()).then(filterPromptPresentation)
}

function deniedToolsOf(options: VerifierIsolationOptions): readonly string[] {
  const names = new Set(DEFAULT_DENIED_TOOLS)
  for (const requested of options.deniedTools ?? []) {
    const name = requested.trim()
    if (name.length > 0) names.add(name)
  }
  return [...names]
}

/**
 * Apply the verifier-only prompt and tool restriction to one child scope.
 * Returns exact disposers; a required prompt registration failure is thrown so
 * the reserved child cannot start with the parent's unrestricted prompt.
 */
function applyVerifierScope(
  agent: unknown,
  promptText: string,
  deniedTools: readonly string[],
  preStepFilter: (...args: unknown[]) => unknown,
  assemblyFilter: (...args: unknown[]) => unknown,
): Disposer[] {
  const agentRecord = asRecord(agent)
  const scope = asRecord(agentRecord?.['ctx'])
  const promptRegistry = asRecord(scope?.['systemPrompt'])
  const registerSection = promptRegistry?.['section']
  if (typeof registerSection !== 'function') {
    throw new Error('FortisLoop verifier isolation requires the Agent systemPrompt service')
  }

  const disposers: Disposer[] = []
  try {
    disposers.push(
      requireDisposer(
        registerSection.call(promptRegistry, {
          name: VERIFIER_SYSTEM_SECTION_NAME,
          order: 0,
          interpolate: false,
          text: promptText,
        }),
        'FortisLoop verifier isolation could not own the verifier system prompt',
      ),
    )

    const tools = asRecord(scope?.['tools'])
    const restrict = tools?.['restrict']
    if (typeof restrict === 'function') {
      disposers.push(
        requireDisposer(
          restrict.call(tools, { deny: [...deniedTools] }),
          'FortisLoop verifier isolation could not own the verifier tool restriction',
        ),
      )
    }
    // Some built-ins (notably the computer-use program entry) are included by
    // providers in the Agent's own scope, which tools.restrict() deliberately
    // does not mask. Deny those blocked names again at execution time.
    const guard = tools?.['guard']
    if (typeof guard === 'function') {
      disposers.push(
        requireDisposer(
          guard.call(tools, (execution: unknown) => {
            const name = asRecord(execution)?.['name']
            return typeof name === 'string' && deniedTools.includes(name)
              ? `FortisLoop verifier isolation denies tool "${name}"`
              : undefined
          }),
          'FortisLoop verifier isolation could not own the verifier tool guard',
        ),
      )
    }

    // Preset rows can load after this plugin and register their own prepended
    // pre-step/assembly middleware. Register on this child, last, so the
    // filters run outside every already-active parent/preset provider.
    const childOn = scope?.['on']
    if (typeof childOn !== 'function') {
      throw new Error('FortisLoop verifier isolation requires the Agent event service')
    }
    disposers.push(
      requireDisposer(
        childOn.call(scope, 'agent/pre-step', preStepFilter, { prepend: true }),
        'FortisLoop verifier isolation could not own the verifier pre-step filter',
      ),
    )
    disposers.push(
      requireDisposer(
        childOn.call(scope, 'system-prompt/assemble', assemblyFilter, { prepend: true }),
        'FortisLoop verifier isolation could not own the verifier assembly filter',
      ),
    )
    return disposers
  } catch (error) {
    for (const disposer of disposers.reverse()) callDisposer(disposer)
    throw error
  }
}

/**
 * Install verifier-only request isolation and return its reservation handle.
 * Track the reserved child id before startActivation; the helper applies the
 * prompt and tool restriction in `agent/created`, filters the assembly and
 * project-instruction messages before each request, and cleans up on child
 * disposal, untrack, and plugin unload.
 */
export function createVerifierIsolation(
  ctx: unknown,
  options: VerifierIsolationOptions = {},
): VerifierIsolation {
  const host = asRecord(ctx)
  const on = host?.['on']
  if (host === undefined || typeof on !== 'function') {
    throw new TypeError('createVerifierIsolation requires a context with on()')
  }

  const promptText =
    typeof options.promptText === 'string' && options.promptText.trim().length > 0
      ? options.promptText
      : VERIFIER_SYSTEM_PROMPT
  const deniedTools = deniedToolsOf(options)
  const states = new Map<string, VerifierScopeState>()
  const globalDisposers: Disposer[] = []
  let disposed = false

  const cleanupState = (id: string, state: VerifierScopeState): void => {
    states.delete(id)
    if (state.timer !== undefined) clearTimeout(state.timer)
    for (const disposer of state.disposers.splice(0).reverse()) callDisposer(disposer)
  }

  const trimPendingReservations = (): void => {
    const pending: [string, VerifierScopeState][] = []
    for (const [id, state] of states) {
      if (!state.active && state.agent === undefined) pending.push([id, state])
    }
    while (pending.length > MAX_PENDING_RESERVATIONS) {
      const [id, state] = pending.shift() as [string, VerifierScopeState]
      cleanupState(id, state)
    }
  }

  const retainPendingReservation = (id: string, state: VerifierScopeState): void => {
    if (state.timer !== undefined) return
    const timer = setTimeout(() => cleanupState(id, state), PENDING_RESERVATION_TTL_MS)
    timer.unref()
    state.timer = timer
    trimPendingReservations()
  }

  const register = (
    name: string,
    listener: (...args: unknown[]) => unknown,
    optionsForListener?: { prepend?: boolean },
  ): void => {
    globalDisposers.push(
      requireDisposer(
        on.call(ctx, name, listener, optionsForListener),
        `FortisLoop verifier isolation could not listen to ${name}`,
      ),
    )
  }

  try {
    register('agent/created', (...args: unknown[]): unknown => {
      const agent = asRecord(args[0])?.['agent']
      const id = idOf(agent)
      if (id === undefined) return undefined
      const state = states.get(id)
      if (state === undefined) return undefined
      if (state.agent === agent) return undefined
      if (state.agent !== undefined) {
        for (const disposer of state.disposers.splice(0).reverse()) callDisposer(disposer)
      }
      state.disposers.push(
        ...applyVerifierScope(
          agent,
          promptText,
          deniedTools,
          runVerifierPreStepFilter,
          runVerifierAssemblyFilter,
        ),
      )
      state.agent = agent
      if (state.timer !== undefined) {
        clearTimeout(state.timer)
        state.timer = undefined
      }
      return undefined
    })

    register('agent/disposed', (...args: unknown[]): unknown => {
      const agent = asRecord(args[0])?.['agent']
      const id = idOf(agent)
      if (id === undefined) return undefined
      const state = states.get(id)
      if (state !== undefined && state.agent === agent) cleanupState(id, state)
      return undefined
    })
  } catch (error) {
    for (const disposer of globalDisposers.splice(0).reverse()) callDisposer(disposer)
    throw error
  }

  return {
    track(childId: string): void {
      if (disposed || childId.length === 0) return
      let state = states.get(childId)
      if (state === undefined) {
        state = { active: true, disposers: [], timer: undefined }
        states.set(childId, state)
        return
      }
      state.active = true
      if (state.timer !== undefined) {
        clearTimeout(state.timer)
        state.timer = undefined
      }
    },
    untrack(childId: string): void {
      if (disposed) return
      const state = states.get(childId)
      if (state === undefined) return
      state.active = false
      // A timed-out start can publish its child after untrack. Keep protecting
      // that reserved id until it is disposed, or bound the never-created case.
      if (state.agent === undefined) retainPendingReservation(childId, state)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      for (const disposer of globalDisposers.splice(0).reverse()) callDisposer(disposer)
      for (const [id, state] of [...states]) cleanupState(id, state)
    },
  }
}
