/**
 * DSH-FortisLoop — the thin DeepSeek Harness Host adapter.
 *
 * All decisions live in `./core`. This module observes documented Host events,
 * runs the independent verifier as a fresh child Agent with inherited tools and
 * run permissions, steers the same main Agent only with plugin-rendered feedback,
 * and exposes a small authenticated status route when the optional Web
 * Connection service is present.
 */

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'

import { createActivityCollector } from './core/activity.js'
import { resolveConfig, type ResolvedConfig } from './core/config.js'
import { FortisLoopController } from './core/controller.js'
import { isMainAgentHeader, isSubagentMessageSourceKind } from './core/evidence.js'
import {
  formatCacheHitRate,
  hitRateOf,
  summarizeReviewMetrics,
  totalInputTokensOf,
  type UsageSummary,
} from './core/metrics.js'
import { ACTION_REVIEW_SYSTEM_PROMPT, buildVerifierPrompt } from './core/prompt.js'
import { enforceTestGate, parseVerificationResult } from './core/verdict.js'
import type {
  ActivityReporter,
  ArtifactReader,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  LogEntry,
  PublicStatus,
  ReviewMetrics,
  VerifyResult,
} from './core/types.js'

/** Loader row name and diagnostics label. */
export const name = 'fortisloop'
/** The verifier is resolved at verification time through the optional subagent and agent registries. */
export const inject: string[] = []

/** Source kind carried by each plugin feedback message. */
const STEER_SOURCE_KIND = 'fortisloop-review'
/** Exact authenticated Fetch route path used by the in-reply status row. */
const STATUS_ROUTE_PATH = '/api/fortisloop.status'
/** Never load an unbounded file into the plugin process; the artifact builder bounds it again. */
const MAX_ARTIFACT_READ_BYTES = 131_072

export interface Config {
  /** Defaults to true. False skips verification and feedback. */
  enabled?: boolean
}

/** Cordis schema: validates the row and fills defaults before `apply` runs. */
export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .description('Enable independent completion checks. Defaults to true.'),
})

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

/** A one-shot structural facade for the optional browser Connection Fetch registry. */
interface FetchRoute {
  path: string
  methods: readonly string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response>
}

interface ConnectionLike {
  fetch: {
    register(route: FetchRoute): () => void | Promise<void>
  }
}

interface InjectCapable {
  inject(deps: string[], callback: (scope: Context) => void): unknown
}

/** A structural view of the Host projections service used only for read-only waiting/usage signals. */
interface ProjectionsLike {
  getProjections(
    session: unknown,
    keys?: readonly string[],
  ): { values?: Readonly<Record<string, unknown>> } | undefined
}

function optionalService<T>(ctx: Context, name: string): T | undefined {
  try {
    const context = ctx as unknown as { get(name: string): unknown }
    const value = context.get(name)
    return value !== null && typeof value === 'object' ? (value as T) : undefined
  } catch {
    return undefined
  }
}

function formatLogEntry(entry: LogEntry): string {
  const parts = [`FortisLoop`, `turn=${entry.turn}`, `state=${entry.state}`]
  if (entry.code !== undefined) parts.push(`code=${entry.code}`)
  if (entry.detail !== undefined) parts.push(`detail=${JSON.stringify(entry.detail)}`)
  parts.push(`session=${entry.sessionId}`)
  return parts.join(' ')
}

function formatMetric(value: number | undefined): string {
  return value === undefined ? 'unknown' : String(value)
}

/** Numbers-only telemetry; never includes prompts, evidence, outputs or secrets. */
function formatReviewMetrics(turn: number, metrics: ReviewMetrics): string {
  return [
    'FortisLoop review metrics',
    `turn=${turn}`,
    `attempt=${formatMetric(metrics.attempt)}`,
    `requests=${metrics.requestCount}`,
    `latencyMs=${Math.round(metrics.latencyMs)}`,
    `cacheReadTokens=${formatMetric(metrics.cacheReadTokens)}`,
    `cacheWriteTokens=${formatMetric(metrics.cacheWriteTokens)}`,
    `uncachedInputTokens=${formatMetric(metrics.uncachedInputTokens)}`,
    `outputTokens=${formatMetric(metrics.outputTokens)}`,
  ].join(' ')
}

interface UsageTotals {
  uncachedInputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  outputTokens?: number
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Optional host-main-flow usage from the existing session tokenUsage projection. */
function readSessionUsage(ctx: Context, session: unknown): UsageTotals | undefined {
  try {
    const projections = optionalService<ProjectionsLike>(ctx, 'sessionProjections')
    if (projections === undefined) return undefined
    const usage = asRecord(projections.getProjections(session, ['tokenUsage'])?.values?.['tokenUsage'])
    if (usage === undefined) return undefined
    const totals: UsageTotals = {}
    const uncached = numberField(usage['uncachedInputTokens'])
    const cacheRead = numberField(usage['cacheReadTokens'])
    const cacheWrite = numberField(usage['cacheWriteTokens'])
    const output = numberField(usage['outputTokens'])
    if (uncached !== undefined) totals.uncachedInputTokens = uncached
    if (cacheRead !== undefined) totals.cacheReadTokens = cacheRead
    if (cacheWrite !== undefined) totals.cacheWriteTokens = cacheWrite
    if (output !== undefined) totals.outputTokens = output
    return Object.keys(totals).length === 0 ? undefined : totals
  } catch {
    return undefined
  }
}

function usageDelta(
  current: UsageTotals | undefined,
  baseline: UsageTotals | undefined,
): { key: keyof UsageTotals; value: number | undefined }[] {
  const keys: (keyof UsageTotals)[] = [
    'uncachedInputTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'outputTokens',
  ]
  return keys.map((key) => {
    const now = current?.[key]
    const before = baseline?.[key]
    // Without both readings we cannot compute a turn delta; report unknown
    // rather than mislabeling the session's cumulative usage as this turn's.
    const value = now !== undefined && before !== undefined && now >= before ? now - before : undefined
    return { key, value }
  })
}

/** Numbers-only main-flow usage for the turn, computed from the existing tokenUsage projection. */
function formatMainUsage(
  turn: number,
  current: UsageTotals | undefined,
  baseline: UsageTotals | undefined,
): string {
  const delta = Object.fromEntries(usageDelta(current, baseline).map(({ key, value }) => [key, value]))
  const totals: UsageTotals = {
    ...(typeof delta['cacheReadTokens'] === 'number' ? { cacheReadTokens: delta['cacheReadTokens'] } : {}),
    ...(typeof delta['cacheWriteTokens'] === 'number' ? { cacheWriteTokens: delta['cacheWriteTokens'] } : {}),
    ...(typeof delta['uncachedInputTokens'] === 'number'
      ? { uncachedInputTokens: delta['uncachedInputTokens'] }
      : {}),
    ...(typeof delta['outputTokens'] === 'number' ? { outputTokens: delta['outputTokens'] } : {}),
  }
  return [
    'FortisLoop main flow usage',
    `turn=${turn}`,
    `requests=unknown`,
    `latencyMs=unknown`,
    `cacheReadTokens=${formatMetric(delta['cacheReadTokens'] as number | undefined)}`,
    `cacheWriteTokens=${formatMetric(delta['cacheWriteTokens'] as number | undefined)}`,
    `uncachedInputTokens=${formatMetric(delta['uncachedInputTokens'] as number | undefined)}`,
    `outputTokens=${formatMetric(delta['outputTokens'] as number | undefined)}`,
    `totalInputTokens=${formatMetric(totalInputTokensOf(totals))}`,
    `cacheHitRate=${formatCacheHitRate(hitRateOf(totals))}`,
  ].join(' ')
}

function formatReviewCacheSummary(turn: number, attempts: number, summary: UsageSummary): string {
  return [
    'FortisLoop review cache summary',
    `turn=${turn}`,
    `attempts=${attempts}`,
    `requests=${formatMetric(summary.requestCount)}`,
    `latencyMs=${formatMetric(summary.latencyMs === undefined ? undefined : Math.round(summary.latencyMs))}`,
    `cacheReadTokens=${formatMetric(summary.cacheReadTokens)}`,
    `cacheWriteTokens=${formatMetric(summary.cacheWriteTokens)}`,
    `uncachedInputTokens=${formatMetric(summary.uncachedInputTokens)}`,
    `outputTokens=${formatMetric(summary.outputTokens)}`,
    `totalInputTokens=${formatMetric(summary.totalInputTokens)}`,
    `cacheHitRate=${formatCacheHitRate(summary.cacheHitRate)}`,
  ].join(' ')
}

/**
 * Extract only questions that the Host confirms are still open/awaited.
 * `userQuestions.active` also contains `continued` timed questions that the
 * main Agent has moved past; those are answerable later and must not suppress
 * verification. Missing `state` is accepted for older projection shapes.
 */
export function activeWaitingQuestionsFromView(view: unknown): string[] {
  const record = asRecord(view)
  const active = Array.isArray(record?.['active']) ? record['active'] : []
  const questions: string[] = []
  for (const entry of active) {
    const pending = asRecord(entry)
    if (pending === undefined) continue
    const state = pending['state']
    if (state !== undefined && state !== 'open') continue
    const items = Array.isArray(pending['questions']) ? pending['questions'] : []
    for (const item of items) {
      const question = asRecord(item)?.['question']
      if (typeof question === 'string' && question.trim().length > 0) questions.push(question)
    }
  }
  return questions
}

/** Questions the Host itself confirms are still being asked/awaited by the main Agent. */
function waitingQuestionsOf(ctx: Context, agent: Agent): string[] {
  try {
    const projections = optionalService<ProjectionsLike>(ctx, 'sessionProjections')
    if (projections === undefined) return []
    const snapshot = projections.getProjections(agent.session, ['userQuestions'])
    return activeWaitingQuestionsFromView(snapshot?.values?.['userQuestions'])
  } catch {
    return []
  }
}

function makeSteerMessage(text: string): UserMessage {
  const content = Object.freeze([Object.freeze({ type: 'text' as const, text })])
  return Object.freeze({
    id: randomUUID() as UserMessage['id'],
    role: 'user' as const,
    content,
    source: Object.freeze({ kind: STEER_SOURCE_KIND }),
  }) as unknown as UserMessage
}

function userMessageText(message: unknown): string {
  const content = asRecord(message)?.['content']
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      const record = asRecord(block)
      return record?.['type'] === 'text' && typeof record['text'] === 'string' ? record['text'] : ''
    })
    .join('\n')
}

function currentRoute(agent: Agent): { provider: string; model: string } | undefined {
  const header = agent.session.requestHeader()
  const route = header?.config ?? agent.model.current()
  if (route === undefined || route.provider.length === 0 || route.model.length === 0) return undefined
  return { provider: route.provider, model: route.model }
}

/**
 * Build a read-only artifact reader rooted at the session cwd. Only paths
 * requested by task-scoped change tools are passed here; absolute/relative
 * escapes and symlinks leaving the session workspace are rejected. No file is
 * ever written, and the plugin redacts/truncates content before sending it.
 */
function makeArtifactReader(agent: Agent): ArtifactReader | undefined {
  const cwd = agent.session.header.cwd
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  let root: string
  try {
    root = fs.realpathSync(cwd)
  } catch {
    return undefined
  }
  return (requestedPath) => {
    if (requestedPath.length === 0 || requestedPath.includes('\0')) return undefined
    try {
      const candidate = path.resolve(root, requestedPath)
      const real = fs.realpathSync(candidate)
      if (real !== root && !real.startsWith(root + path.sep)) return undefined
      const stat = fs.statSync(real)
      if (!stat.isFile()) return undefined
      const length = Math.min(stat.size, MAX_ARTIFACT_READ_BYTES)
      const buffer = Buffer.alloc(length)
      const fd = fs.openSync(real, 'r')
      let read = 0
      try {
        read = fs.readSync(fd, buffer, 0, length, 0)
      } finally {
        fs.closeSync(fd)
      }
      const content = buffer.subarray(0, read).toString('utf8')
      if (content.includes('\0')) return undefined
      return {
        content,
        ...(stat.size > read ? { truncated: true } : {}),
      }
    } catch {
      return undefined
    }
  }
}

/** Structural view of a local Agent needed by the passive verification gate. */
export interface PassiveGateAgentState {
  readonly status?: unknown
  readonly inbox?: unknown
}

/** One `listDescendants()` row, read only for membership/identity. */
export interface PassiveGateDescendant {
  readonly kind?: unknown
  readonly id?: unknown
  readonly parentId?: unknown
  readonly mode?: unknown
  readonly activity?: unknown
  readonly reason?: unknown
}

/** One published activation tracked from `subagent/start`/`subagent/end`. */
export interface PassiveGateRun {
  readonly id: string
  readonly parentSessionId: string
  readonly local: boolean
}

export type PassiveGateDeferReason =
  'root-inbox-pending' | 'subagent-running' | 'subagent-settling' | 'subagent-starting' | 'external-subagent'

export type PassiveGateDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'defer'; readonly reason: PassiveGateDeferReason }
  | {
      readonly kind: 'unavailable'
      readonly reason:
        | 'subagents-unavailable'
        | 'listing-failed'
        | 'agents-unavailable'
        | 'agent-lookup-failed'
        | 'gate-failed'
    }

export interface PassiveGateObservation {
  readonly rootSessionId: string
  readonly rootInbox?: unknown
  readonly descendants: readonly PassiveGateDescendant[] | undefined
  readonly activeRuns: readonly PassiveGateRun[]
  readonly excludedChildIds?: ReadonlySet<string>
  readonly agentsAvailable: boolean
  readonly getAgent?: ((id: string) => PassiveGateAgentState | undefined) | undefined
}

function inboxMessages(inbox: unknown): readonly unknown[] {
  const record = asRecord(inbox)
  if (record === undefined) return []
  const messages: unknown[] = []
  for (const key of ['nextStep', 'nextTurn'] as const) {
    const value = record[key]
    if (Array.isArray(value)) messages.push(...value)
  }
  return messages
}

/** True when an Agent inbox still holds any parked step or turn input. */
export function inboxHasParkedMessages(inbox: unknown): boolean {
  return inboxMessages(inbox).length > 0
}

/** True when a root inbox still holds an unprocessed subagent result/message. */
export function hasPendingSubagentInboxMessages(inbox: unknown): boolean {
  return inboxMessages(inbox).some((message) => {
    const source = asRecord(asRecord(message)?.['source'])
    return isSubagentMessageSourceKind(source?.['kind'])
  })
}

/**
 * Descendant child ids belonging to this root's subtree, excluding the
 * FortisLoop verifier itself and anything it created. Only catalog rows prove
 * membership; `activity` is deliberately ignored because it only says a
 * resident Session exists, not whether the child is working.
 */
export function selectRelevantSubagentChildIds(
  rootSessionId: string,
  descendants: readonly PassiveGateDescendant[] | undefined,
  excludedChildIds: ReadonlySet<string> = new Set(),
): string[] {
  if (excludedChildIds.has(rootSessionId)) return []
  const parentOf = new Map<string, string>()
  const childIds: string[] = []
  const seen = new Set<string>()
  for (const row of Array.isArray(descendants) ? descendants : []) {
    const record = asRecord(row)
    if (record?.['kind'] !== 'child') continue
    const id = record['id']
    if (typeof id !== 'string' || id.length === 0 || id === rootSessionId || seen.has(id)) continue
    const parentId = record['parentId']
    if (typeof parentId === 'string') parentOf.set(id, parentId)
    seen.add(id)
    childIds.push(id)
  }
  const underExcluded = (id: string): boolean => {
    if (excludedChildIds.has(id)) return true
    const walked = new Set<string>()
    let current = parentOf.get(id)
    while (current !== undefined && current !== rootSessionId && !walked.has(current)) {
      if (excludedChildIds.has(current)) return true
      walked.add(current)
      current = parentOf.get(current)
    }
    return false
  }
  return childIds.filter((id) => !underExcluded(id))
}

/**
 * Select active runs belonging to this root's subtree, excluding the
 * FortisLoop verifier itself (and anything it created). Membership uses the
 * durable catalogs plus each run's durable direct creator; `activity` and
 * `capacity.running` are deliberately ignored because they include idle
 * resident children and starting/closing activations.
 */
export function selectRelevantSubagentRuns(
  rootSessionId: string,
  descendants: readonly PassiveGateDescendant[] | undefined,
  activeRuns: readonly PassiveGateRun[],
  excludedChildIds: ReadonlySet<string> = new Set(),
): PassiveGateRun[] {
  const members = new Set<string>(
    selectRelevantSubagentChildIds(rootSessionId, descendants, excludedChildIds),
  )
  if (!excludedChildIds.has(rootSessionId)) members.add(rootSessionId)
  const relevant: PassiveGateRun[] = []
  for (const run of Array.isArray(activeRuns) ? activeRuns : []) {
    const record = asRecord(run)
    if (record === undefined) continue
    const id = record['id']
    const parentSessionId = record['parentSessionId']
    const local = record['local']
    if (typeof id !== 'string' || typeof parentSessionId !== 'string' || typeof local !== 'boolean') continue
    if (excludedChildIds.has(id) || excludedChildIds.has(parentSessionId)) continue
    if (members.has(id) || members.has(parentSessionId)) {
      relevant.push({ id, parentSessionId, local })
    }
  }
  return relevant
}

/**
 * Purely classify whether passive verification must wait. A relevant active
 * local run is work while its Agent is running, starting, or settling without
 * parked input. An idle resident with parked input is waiting, not working.
 * An external active run has no local Agent to inspect and is therefore work.
 * Cataloged descendants are also inspected for live Agents that are running;
 * this covers history/missed lifecycle events after a plugin reload. An idle
 * cataloged Agent (parked or not) is not work without an active run.
 */
export function classifyPassiveGate(observation: PassiveGateObservation): PassiveGateDecision {
  if (hasPendingSubagentInboxMessages(observation.rootInbox)) {
    return { kind: 'defer', reason: 'root-inbox-pending' }
  }
  const childIds = selectRelevantSubagentChildIds(
    observation.rootSessionId,
    observation.descendants,
    observation.excludedChildIds,
  )
  const relevant = selectRelevantSubagentRuns(
    observation.rootSessionId,
    observation.descendants,
    observation.activeRuns,
    observation.excludedChildIds,
  )
  for (const run of relevant) {
    if (!run.local) return { kind: 'defer', reason: 'external-subagent' }
    if (!observation.agentsAvailable || typeof observation.getAgent !== 'function') {
      return { kind: 'unavailable', reason: 'agents-unavailable' }
    }
    let agent: PassiveGateAgentState | undefined
    try {
      agent = observation.getAgent(run.id)
    } catch {
      return { kind: 'unavailable', reason: 'agent-lookup-failed' }
    }
    // A local run can be published before its Agent is registered (starting)
    // or briefly after it leaves the registry (closing); both count as work.
    if (agent === undefined) return { kind: 'defer', reason: 'subagent-starting' }
    const record = asRecord(agent)
    if (record === undefined) return { kind: 'defer', reason: 'subagent-running' }
    if (record['status'] === 'idle') {
      let parked = false
      try {
        parked = inboxHasParkedMessages(record['inbox'])
      } catch {
        return { kind: 'unavailable', reason: 'agent-lookup-failed' }
      }
      if (parked) continue
      return { kind: 'defer', reason: 'subagent-settling' }
    }
    return { kind: 'defer', reason: 'subagent-running' }
  }
  if (childIds.length > 0) {
    if (!observation.agentsAvailable || typeof observation.getAgent !== 'function') {
      return { kind: 'unavailable', reason: 'agents-unavailable' }
    }
    for (const id of childIds) {
      let agent: PassiveGateAgentState | undefined
      try {
        agent = observation.getAgent(id)
      } catch {
        return { kind: 'unavailable', reason: 'agent-lookup-failed' }
      }
      const record = asRecord(agent)
      if (record?.['status'] === 'running') {
        return { kind: 'defer', reason: 'subagent-running' }
      }
    }
  }
  return { kind: 'allow' }
}

interface SubagentResultLike {
  output?: unknown
  structured?: unknown
  stopReason?: { readonly kind?: string } | string
  diagnostic?: string
}

interface SubagentActivationLike {
  childId: string
  result: Promise<SubagentResultLike>
  dispose(): Promise<void>
}

interface SubagentServiceLike {
  getProvider?: (name: string) => unknown
  startActivation: (spec: unknown) => Promise<SubagentActivationLike>
  rootOf?: (agent: Agent) => Agent
  listDescendants?: (rootSessionId: string, signal?: AbortSignal) => Promise<readonly PassiveGateDescendant[]>
}

interface AgentsServiceLike {
  get?: (id: string) => Agent | undefined
}

/** Maximum graceful wait for a cancelled or disposed verifier subagent to clean up. */
const SUBAGENT_DISPOSE_GRACE_MS = 1_000

function subagentStopKind(result: SubagentResultLike): string | undefined {
  if (typeof result.stopReason === 'string') return result.stopReason
  return result.stopReason !== null && typeof result.stopReason === 'object'
    ? result.stopReason.kind
    : undefined
}

function subagentOutputText(result: SubagentResultLike): string {
  if (Array.isArray(result.output)) {
    const text = result.output
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block !== null &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'text' &&
          typeof (block as { text?: unknown }).text === 'string',
      )
      .map((block) => block.text)
      .join('')
    if (text.trim().length > 0) return text
  }
  return result.structured === undefined ? '' : JSON.stringify(result.structured)
}

async function disposeSubagentQuietly(activation: SubagentActivationLike): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const disposal = Promise.resolve()
      .then(() => activation.dispose())
      .then(
        () => undefined,
        () => undefined,
      )
    const grace = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SUBAGENT_DISPOSE_GRACE_MS)
    })
    await Promise.race([disposal, grace])
  } catch {
    // Cleanup failures cannot replace a captured verification result.
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

interface ChildUsageRecord {
  inputTokens?: number | undefined
  outputTokens?: number | undefined
  cacheReadTokens?: number | undefined
  cacheWriteTokens?: number | undefined
}

function summedUsage(usages: readonly ChildUsageRecord[], field: keyof ChildUsageRecord): number | undefined {
  if (usages.length === 0) return undefined
  let total = 0
  for (const usage of usages) {
    const value = numberField(usage[field])
    if (value === undefined) return undefined
    total += value
  }
  return total
}

function subagentReviewMetrics(
  usages: readonly ChildUsageRecord[],
  requestCount: number,
  startedAt: number,
  route: { provider: string; model: string } | undefined,
  attempt: number,
): ReviewMetrics {
  const metrics: ReviewMetrics = {
    requestCount,
    latencyMs: Date.now() - startedAt,
    attempt,
  }
  const cacheReadTokens = summedUsage(usages, 'cacheReadTokens')
  const cacheWriteTokens = summedUsage(usages, 'cacheWriteTokens')
  const uncachedInputTokens = summedUsage(usages, 'inputTokens')
  const outputTokens = summedUsage(usages, 'outputTokens')
  if (cacheReadTokens !== undefined) metrics.cacheReadTokens = cacheReadTokens
  if (cacheWriteTokens !== undefined) metrics.cacheWriteTokens = cacheWriteTokens
  if (uncachedInputTokens !== undefined) metrics.uncachedInputTokens = uncachedInputTokens
  if (outputTokens !== undefined) metrics.outputTokens = outputTokens
  if (route !== undefined) metrics.route = { ...route }
  return metrics
}

async function evaluatePassiveGate(
  ctx: Context,
  agent: Agent,
  activeRuns: ReadonlyMap<string, PassiveGateRun>,
  excludedChildIds: ReadonlySet<string>,
  signal: AbortSignal | undefined,
): Promise<PassiveGateDecision> {
  try {
    const subagents = optionalService<SubagentServiceLike>(ctx, 'subagents')
    if (subagents === undefined || typeof subagents.listDescendants !== 'function') {
      return { kind: 'unavailable', reason: 'subagents-unavailable' }
    }
    const rootSessionId = String(agent.session.id)
    let descendants: readonly PassiveGateDescendant[]
    try {
      descendants = await subagents.listDescendants(rootSessionId, signal)
    } catch {
      return { kind: 'unavailable', reason: 'listing-failed' }
    }
    const agents = optionalService<AgentsServiceLike>(ctx, 'agents')
    const agentsAvailable = agents !== undefined && typeof agents.get === 'function'
    return classifyPassiveGate({
      rootSessionId,
      rootInbox: agent.inbox,
      descendants,
      activeRuns: [...activeRuns.values()],
      excludedChildIds,
      agentsAvailable,
      ...(agentsAvailable && agents !== undefined && typeof agents.get === 'function'
        ? { getAgent: (id: string) => agents.get?.(id) }
        : {}),
    })
  } catch {
    return { kind: 'unavailable', reason: 'gate-failed' }
  }
}

/**
 * Run verification as a fresh independent in-process subagent. The child has
 * its own context, the parent's tools and run permissions, and the profile's
 * model route. Its concrete activity is streamed into the reviewing status
 * entry. Only `completed` child output is parsed against the five-verdict
 * protocol. There is no replay of main-Agent conversation history and no
 * fallback to the main execution loop.
 */
async function verifyWithHost(
  ctx: Context,
  agent: Agent,
  snapshot: EvidenceSnapshot,
  signal: AbortSignal,
  attempt: number,
  report: ActivityReporter,
  onMetrics: (metrics: ReviewMetrics) => void,
  reservedChildId: string,
): Promise<VerifyResult> {
  if (signal.aborted) return { kind: 'cancelled' }
  const subagents = optionalService<SubagentServiceLike>(ctx, 'subagents')
  if (
    subagents === undefined ||
    typeof subagents.startActivation !== 'function' ||
    typeof subagents.getProvider !== 'function' ||
    subagents.getProvider('spawn') === undefined
  ) {
    return { kind: 'error', code: 'request-failed' }
  }

  const startedAt = Date.now()
  const route = currentRoute(agent)
  const usages: ChildUsageRecord[] = []
  let requestCount = 0
  const internal = new AbortController()
  let resolveExternal: ((value: 'external') => void) | undefined
  const externalPromise = new Promise<'external'>((resolve) => {
    resolveExternal = resolve
  })
  const onAbort = (): void => {
    internal.abort(signal.reason)
    resolveExternal?.('external')
  }
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()

  let activation: SubagentActivationLike | undefined
  let detachChildEvents: (() => void) | undefined
  const finish = (result: VerifyResult): VerifyResult => {
    if (result.kind === 'cancelled') return result
    const metrics = subagentReviewMetrics(usages, requestCount, startedAt, route, attempt)
    onMetrics(metrics)
    return { ...result, metrics }
  }
  try {
    const startPromise: Promise<
      { kind: 'activation'; value: SubagentActivationLike } | { kind: 'start-error'; error: unknown }
    > = subagents
      .startActivation({
        provider: 'spawn',
        label: 'FortisLoop independent verification',
        childId: reservedChildId,
        parent: agent,
        signal: internal.signal,
        delivery: 'caller',
        prompt: [{ type: 'text', text: buildVerifierPrompt(snapshot) }],
      })
      .then(
        (value) => ({ kind: 'activation' as const, value }),
        (error: unknown) => ({ kind: 'start-error' as const, error }),
      )
    const started = await Promise.race([
      startPromise,
      externalPromise.then((): { kind: 'external' } => ({ kind: 'external' })),
    ])
    if (started.kind === 'external') {
      void startPromise.then(async (later) => {
        if (later.kind === 'activation') await disposeSubagentQuietly(later.value)
      })
      return { kind: 'cancelled' }
    }
    if (started.kind === 'start-error') {
      return signal.aborted ? { kind: 'cancelled' } : finish({ kind: 'error', code: 'request-failed' })
    }
    activation = started.value

    let lastSeq = Number.NEGATIVE_INFINITY
    const childEvents = createActivityCollector()
    const ingest = (event: unknown): void => {
      try {
        const candidate = event as EventLike
        if (!Number.isFinite(candidate.seq) || candidate.seq <= lastSeq) return
        lastSeq = candidate.seq
        for (const activity of childEvents.consume(candidate)) report(activity)
        if (candidate.type === 'assistant/message' || candidate.type === 'assistant/attempt') {
          requestCount += 1
          const data = asRecord(candidate.data)
          const usage = asRecord(data?.usage)
          if (usage !== undefined) {
            usages.push({
              inputTokens: numberField(usage.inputTokens),
              outputTokens: numberField(usage.outputTokens),
              cacheReadTokens: numberField(usage.cacheReadTokens),
              cacheWriteTokens: numberField(usage.cacheWriteTokens),
            })
          }
        }
      } catch {
        // Activity rows and telemetry are display-only; they cannot invalidate a verdict.
      }
    }
    const childId = String(activation.childId)
    try {
      const eventContext = ctx as unknown as {
        on?: (name: string, listener: (session: unknown, event: unknown) => void) => unknown
      }
      if (typeof eventContext.on === 'function') {
        const detach = eventContext.on('session/event', (session, event) => {
          try {
            if (
              session !== null &&
              typeof session === 'object' &&
              String((session as { id?: unknown }).id) === childId
            ) {
              ingest(event)
            }
          } catch {
            // Ignore malformed child activity; verification still proceeds.
          }
        })
        if (typeof detach === 'function') detachChildEvents = detach as () => void
      }
    } catch {
      // The snapshot read below still collects child events when available.
    }
    const agents = optionalService<AgentsServiceLike>(ctx, 'agents')
    try {
      const child = agents?.get?.(childId)
      if (child !== undefined) {
        for (const event of child.session.snapshotEvents() as unknown as readonly EventLike[]) {
          ingest(event)
        }
      }
    } catch {
      // Activity rows and telemetry are display-only; verification still proceeds.
    }
    const resultPromise: Promise<
      { kind: 'result'; value: SubagentResultLike } | { kind: 'result-error'; error: unknown }
    > = activation.result.then(
      (value) => ({ kind: 'result' as const, value }),
      (error: unknown) => ({ kind: 'result-error' as const, error }),
    )
    const finished = await Promise.race([
      resultPromise,
      externalPromise.then((): { kind: 'external' } => ({ kind: 'external' })),
    ])
    if (finished.kind === 'external' || signal.aborted) return { kind: 'cancelled' }
    if (finished.kind === 'result-error') return finish({ kind: 'error', code: 'request-failed' })
    const stop = subagentStopKind(finished.value)
    if (stop === 'max-tokens') return finish({ kind: 'error', code: 'truncated-output' })
    if (stop === 'aborted') {
      return signal.aborted ? { kind: 'cancelled' } : finish({ kind: 'error', code: 'request-failed' })
    }
    if (stop !== 'completed') return finish({ kind: 'error', code: 'request-failed' })
    const parsed = parseVerificationResult(subagentOutputText(finished.value))
    if (!parsed.ok) return finish({ kind: 'error', code: parsed.code })
    return finish({
      kind: 'verdict',
      verdict: enforceTestGate(parsed.verdict, snapshot),
    })
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : finish({ kind: 'error', code: 'request-failed' })
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (detachChildEvents !== undefined) {
      try {
        detachChildEvents()
      } catch {
        // Cleanup failures are contained.
      }
    }
    if (activation !== undefined) await disposeSubagentQuietly(activation)
  }
}

function registerStatusRoute(ctx: Context, controller: FortisLoopController): void {
  try {
    const optional = ctx as unknown as InjectCapable
    optional.inject(['connection'], (scope) => {
      const connection = (scope as unknown as { connection: ConnectionLike }).connection
      scope.effect(
        () =>
          connection.fetch.register({
            path: STATUS_ROUTE_PATH,
            methods: ['GET'],
            requestBody: 'buffered',
            fetch: (request: Request): Promise<Response> => {
              let sessionId: string | null = null
              let turn: number | undefined
              let validTurn = true
              try {
                const params = new URL(request.url, 'http://fortisloop.local').searchParams
                sessionId = params.get('sessionId')
                const rawTurn = params.get('turn')
                if (rawTurn !== null) {
                  if (/^\d+$/.test(rawTurn)) {
                    const parsed = Number(rawTurn)
                    if (Number.isSafeInteger(parsed)) turn = parsed
                    else validTurn = false
                  } else {
                    validTurn = false
                  }
                }
              } catch {
                sessionId = null
                validTurn = false
              }
              let status: PublicStatus | null = null
              let history: PublicStatus[] = []
              if (validTurn && sessionId !== null && sessionId.length > 0 && sessionId.length <= 200) {
                status = controller.statusFor(sessionId, turn)
                history = controller.historyFor(sessionId, turn)
              }
              return Promise.resolve(
                Response.json({ status, history }, { headers: { 'cache-control': 'no-store' } }),
              )
            },
          }),
        'fortisloop: status route',
      )
    })
  } catch {
    // The in-reply status row is optional; the Host review still works without a Connection service.
  }
}

function registerActionReviewPrompt(ctx: Context): void {
  ctx.inject(['systemPrompt'], (scope) => {
    scope.systemPrompt.section({
      name: 'fortisloop-action-review',
      order: 700,
      interpolate: false,
      text: (assembly) => {
        const session = assembly.session
        return session !== undefined && isMainAgentHeader(session.header) ? ACTION_REVIEW_SYSTEM_PROMPT : ''
      },
    })
  })
}

/**
 * Mount the plugin. All listeners, routes and in-flight reviews live in one
 * Cordis effect so plugin unload removes them and aborts active work.
 */
export function apply(ctx: Context, config?: Config): void {
  const resolved: ResolvedConfig = resolveConfig(config)
  const logger = ctx.logger('fortisloop')
  const controller = new FortisLoopController({
    config: resolved,
    log: (entry) => logger.info(formatLogEntry(entry)),
  })
  const lifecycle = new AbortController()
  const active = new Set<Promise<void>>()
  const finalOutcomes = new WeakMap<Agent, Map<string, FinalToolOutcome>>()
  const reviewAttempts = new Map<string, number>()
  const reviewMetricsByTurn = new Map<string, ReviewMetrics[]>()
  const usageBaselines = new Map<string, UsageTotals | undefined>()
  const askUserCalls = new Map<string, Set<string>>()
  const activeRuns = new Map<string, PassiveGateRun>()
  const activeVerifierChildIds = new Set<string>()
  let accepting = true

  const warnGateUnavailable = (reason: string): void => {
    try {
      logger.warn(`FortisLoop passive gate skipped (${reason})`)
    } catch {
      // Best-effort diagnostics never affect the original turn.
    }
  }

  const recordFinalOutcome = (
    agent: Agent | undefined,
    callId: string,
    result: { readonly isError: boolean; readonly value?: unknown },
  ): void => {
    if (agent === undefined) return
    let map = finalOutcomes.get(agent)
    if (map === undefined) {
      map = new Map()
      finalOutcomes.set(agent, map)
    }
    const value = asRecord(result.value)
    const exitCode = value?.['exitCode']
    const outcome: FinalToolOutcome = {
      isError: result.isError,
      ...(typeof exitCode === 'number' || exitCode === null ? { exitCode } : {}),
    }
    map.set(callId, outcome)
    if (map.size > 512) {
      const oldest = map.keys().next().value
      if (oldest !== undefined) map.delete(oldest)
    }
  }

  ctx.effect(function* () {
    yield ctx.on('agent/turn-stopping', async (payload) => {
      // Disabled keeps the exact legacy path: no gate query, warning, or work.
      if (!accepting || lifecycle.signal.aborted || !resolved.enabled) return
      const work = (async (): Promise<void> => {
        try {
          const agent = payload.agent
          if (!isMainAgentHeader(agent.session.header)) return
          if (payload.signal.aborted) return
          const subagents = optionalService<SubagentServiceLike>(ctx, 'subagents')
          if (subagents !== undefined && typeof subagents.rootOf === 'function') {
            let checked = false
            let isRoot = false
            try {
              isRoot = subagents.rootOf(agent) === agent
              checked = true
            } catch {
              // An unavailable root query falls back to the header filter and legacy flow.
            }
            if (checked && !isRoot) return
          }
          const gate = await evaluatePassiveGate(
            ctx,
            agent,
            activeRuns,
            activeVerifierChildIds,
            payload.signal,
          )
          if (gate.kind === 'defer') return
          if (gate.kind === 'unavailable') warnGateUnavailable(gate.reason)
          const sessionId = String(agent.session.id)
          const boundarySeq = Number(agent.session.seq)
          const events = agent.session.snapshotEvents() as unknown as readonly EventLike[]
          const outcomes = finalOutcomes.get(agent)
          const readArtifact = makeArtifactReader(agent)
          const verifierState: { childId: string | undefined } = { childId: undefined }
          try {
            await controller.handleTurnStopping({
              sessionId,
              turn: payload.turn,
              boundarySeq,
              events,
              signal: payload.signal,
              eligible: true,
              waitingQuestions: waitingQuestionsOf(ctx, agent),
              ...(outcomes === undefined ? {} : { outcomes }),
              ...(readArtifact === undefined ? {} : { readArtifact }),
              verify: (snapshot, signal, report: ActivityReporter) => {
                const attemptKey = `${sessionId}:${payload.turn}`
                const attempt = (reviewAttempts.get(attemptKey) ?? 0) + 1
                reviewAttempts.set(attemptKey, attempt)
                const reservedChildId = String(randomUUID())
                verifierState.childId = reservedChildId
                activeVerifierChildIds.add(reservedChildId)
                return verifyWithHost(
                  ctx,
                  agent,
                  snapshot,
                  signal,
                  attempt,
                  report,
                  (metrics) => {
                    try {
                      logger.info(formatReviewMetrics(payload.turn, metrics))
                      const key = `${sessionId}:${payload.turn}`
                      const list = reviewMetricsByTurn.get(key)
                      if (list === undefined) reviewMetricsByTurn.set(key, [metrics])
                      else list.push(metrics)
                    } catch {
                      // Telemetry is best-effort and never affects verification.
                    }
                  },
                  reservedChildId,
                )
              },
              steer: (text) => {
                if (!accepting || lifecycle.signal.aborted) {
                  throw new Error('fortisloop: plugin is unloading')
                }
                agent.steer(makeSteerMessage(text))
              },
              isCurrent: async () => {
                const sessionIsFresh = (): boolean => {
                  if (!accepting || lifecycle.signal.aborted || payload.signal.aborted) return false
                  const currentSeq = Number(agent.session.seq)
                  if (!Number.isFinite(currentSeq) || currentSeq < boundarySeq) return false
                  if (currentSeq === boundarySeq) return true
                  const ownChildId = verifierState.childId
                  if (ownChildId === undefined) return false
                  let added: readonly EventLike[]
                  try {
                    added = (agent.session.snapshotEvents() as unknown as readonly EventLike[]).filter(
                      (event) => event.seq >= boundarySeq,
                    )
                  } catch {
                    return false
                  }
                  // Only this review's reserved verifier catalog is tolerated.
                  // Any other new root event invalidates the evidence snapshot.
                  return (
                    added.length > 0 &&
                    added.every(
                      (event) =>
                        event.type === 'subagent/catalog' &&
                        String(asRecord(event.data)?.['childId'] ?? '') === ownChildId,
                    )
                  )
                }
                if (!sessionIsFresh()) return false
                const excluded = new Set(activeVerifierChildIds)
                if (verifierState.childId !== undefined) excluded.add(verifierState.childId)
                const currentGate = await evaluatePassiveGate(
                  ctx,
                  agent,
                  activeRuns,
                  excluded,
                  payload.signal,
                )
                // Abort/unload or new root evidence during the query must win
                // over an unavailable lookup's legacy fallback.
                if (!sessionIsFresh()) return false
                if (currentGate.kind === 'defer') return false
                if (currentGate.kind === 'unavailable') warnGateUnavailable(currentGate.reason)
                return true
              },
            })
          } finally {
            // Keep the reserved id known through the async freshness check;
            // only this review's own catalog append may be tolerated.
            if (verifierState.childId !== undefined) {
              activeVerifierChildIds.delete(verifierState.childId)
            }
          }
        } catch {
          // A verification integration failure must never turn into a main-agent error.
          logger.warn('FortisLoop internal failure during a turn stop; the original turn continues')
        }
      })()
      active.add(work)
      try {
        await work
      } finally {
        active.delete(work)
      }
    })

    yield ctx.on('subagent/start', (info) => {
      try {
        const record = asRecord(info)
        const runId = record?.['runId']
        const id = record?.['id']
        const parentSessionId = record?.['parentSessionId']
        if (typeof runId === 'string' && typeof id === 'string' && typeof parentSessionId === 'string') {
          activeRuns.set(runId, { id, parentSessionId, local: record?.['local'] === true })
        }
      } catch {
        // Lifecycle observations are best-effort and never affect delegation.
      }
    })

    yield ctx.on('subagent/end', (info) => {
      try {
        const runId = asRecord(info)?.['runId']
        if (typeof runId === 'string') activeRuns.delete(runId)
      } catch {
        // Lifecycle observations are best-effort and never affect delegation.
      }
    })

    yield ctx.on('tools/result', (exec, result) => {
      try {
        recordFinalOutcome(exec.agent, exec.callId, result)
      } catch {
        // Observation only: a malformed final value must not affect tool dispatch.
      }
    })

    yield ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      const kind = String(message.source.kind)
      const sessionId = String(agent.session.id)
      if (kind === 'user') {
        controller.handleUserInput(sessionId, { text: userMessageText(message), source: 'user' })
      } else if (kind === 'user-question-reply') {
        controller.handleUserInput(sessionId, { source: 'user-question-reply' })
      } else if (isSubagentMessageSourceKind(kind)) {
        controller.invalidateInFlight(sessionId, 'fortisloop: subagent result arrived')
      }
    })

    yield ctx.on('session/event', (session, event) => {
      const data = asRecord(event.data)
      const sessionId = String(session.id)
      try {
        const ownVerifierCatalog =
          event.type === 'subagent/catalog' && activeVerifierChildIds.has(String(data?.['childId'] ?? ''))
        if (!ownVerifierCatalog) controller.invalidateInFlight(sessionId)
      } catch {
        // A failed invalidation check must not disrupt Session event handling.
      }
      if (event.type === 'tool/call') {
        if (data?.['name'] === 'ask_user_question' && typeof data['callId'] === 'string') {
          let calls = askUserCalls.get(sessionId)
          if (calls === undefined) {
            calls = new Set()
            askUserCalls.set(sessionId, calls)
          }
          calls.add(data['callId'])
        }
        return
      }
      if (event.type === 'tool/result') {
        const message = asRecord(data?.['message'])
        const callId = typeof message?.['toolCallId'] === 'string' ? message['toolCallId'] : undefined
        const calls = askUserCalls.get(sessionId)
        if (callId !== undefined && calls?.has(callId)) {
          calls.delete(callId)
          const errored = message?.['isError'] === true || data?.['error'] !== undefined
          let pending = false
          if (!errored) {
            try {
              const content = Array.isArray(message?.['content']) ? message['content'] : []
              const text = content
                .map((block) => {
                  const record = asRecord(block)
                  return record?.['type'] === 'text' && typeof record['text'] === 'string'
                    ? record['text']
                    : ''
                })
                .join('')
              const parsed = asRecord(JSON.parse(text))
              pending = parsed?.['pending'] === true
            } catch {
              pending = false
            }
          }
          if (!errored && !pending) controller.handleUserInput(sessionId, { source: 'ask-answer' })
        }
        return
      }
      const turn = typeof data?.['turn'] === 'number' ? data['turn'] : undefined
      if (turn === undefined) return
      const reason = asRecord(data?.['reason'])
      const reasonKind = typeof reason?.['kind'] === 'string' ? reason['kind'] : undefined
      if (event.type === 'turn/start') {
        controller.handleTurnStart(sessionId, turn)
        usageBaselines.set(`${sessionId}:${turn}`, readSessionUsage(ctx, session))
      } else if (event.type === 'turn/end') {
        controller.handleTurnEnd(sessionId, turn, reasonKind)
        const key = `${sessionId}:${turn}`
        if (reviewAttempts.has(key)) {
          try {
            logger.info(
              formatReviewCacheSummary(
                turn,
                reviewAttempts.get(key) ?? 0,
                summarizeReviewMetrics(reviewMetricsByTurn.get(key) ?? []),
              ),
            )
          } catch {
            // Usage telemetry is best effort and never affects verification.
          }
        }
        if (reviewAttempts.has(key)) {
          try {
            logger.info(formatMainUsage(turn, readSessionUsage(ctx, session), usageBaselines.get(key)))
          } catch {
            // Usage telemetry is best effort and never affects verification.
          }
        }
        reviewAttempts.delete(key)
        reviewMetricsByTurn.delete(key)
        usageBaselines.delete(key)
      }
    })

    yield ctx.on('agent/disposed', ({ agent }) => {
      const sessionId = String(agent.session.id)
      askUserCalls.delete(sessionId)
      controller.handleSessionDisposed(sessionId)
    })

    yield ctx.on('session/disposed', (session) => {
      const sessionId = String(session.id)
      askUserCalls.delete(sessionId)
      controller.handleSessionDisposed(sessionId)
    })

    yield async () => {
      accepting = false
      lifecycle.abort(new Error('fortisloop: plugin unloaded'))
      controller.dispose()
      await Promise.allSettled([...active])
    }
  }, 'fortisloop lifecycle')

  registerStatusRoute(ctx, controller)
  if (resolved.enabled) registerActionReviewPrompt(ctx)
}
