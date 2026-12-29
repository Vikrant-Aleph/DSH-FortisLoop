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
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { JsonSchemaNode, ToolDefinition } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'

import { createActivityCollector } from './core/activity.js'
import {
  type AcceptanceModelOverride,
  parseVerifierSettings,
  type ResolvedConfig,
  resolveConfig,
} from './core/config.js'
import { FortisLoopController } from './core/controller.js'
import {
  isAnswerTask,
  isMainAgentHeader,
  isSubagentMessageSourceKind,
  MAX_PENDING_ACTION_CHARS,
} from './core/evidence.js'
import { selectVerificationTaskEvents } from './core/evidence-unified.js'
import {
  formatCacheHitRate,
  hitRateOf,
  summarizeReviewMetrics,
  totalInputTokensOf,
  type UsageSummary,
} from './core/metrics.js'
import { createVerifierIsolation, type VerifierIsolation } from './core/isolation.js'
import {
  VERIFY_TASK_SYSTEM_PROMPT,
  VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT,
  buildVerifierUserMessage,
} from './core/prompt.js'
import type {
  ActivityReporter,
  ArtifactReader,
  CandidateObservation,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  LogEntry,
  PublicStatus,
  ReviewMetrics,
  VerificationResult,
  WorkspaceState,
  VerifyResult,
} from './core/types.js'
import { redactSecrets } from './core/redact.js'
import { enforceTestGate, parseVerifierResponse } from './core/verdict.js'
import {
  prepareVerifierSelection,
  type ResolveVerifierCallConfig,
  type VerifierCallConfig,
  type VerifierRoute,
  type VerifierSelectionPlan,
} from './core/verifier-selection.js'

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
/** Name of the one main-Agent-only verification tool. */
export const VERIFY_TASK_TOOL_NAME = 'verify_task'

/**
 * A task-scoped workspace observation only reads the explicit files the task
 * actually referenced. It never walks the repository and never truncates a
 * file into a cache key. Unknown coverage fails closed to `reliable: false`.
 */
const MAX_TASK_WORKSPACE_PATHS = 64
const MAX_TASK_WORKSPACE_BYTES = 8 * 1024 * 1024
const MAX_TASK_WORKSPACE_READ_MS = 3_000
const TASK_WORKSPACE_FINGERPRINT_DOMAIN = 'fortisloop-task-workspace-v1'

export interface Config {
  /** Defaults to true. False skips verification and feedback. */
  enabled?: Volatile<boolean> | boolean
  /** Optional independent-verification route; absence follows the current Session. */
  acceptanceModel?: Volatile<AcceptanceModelOverride | undefined>
  /** Optional explicit effort (including `off`); absence follows the current Session. */
  acceptanceReasoningEffort?: Volatile<string | undefined>
}

const acceptanceModelSchema = Schema.object({
  provider: Schema.string().min(1).required(),
  model: Schema.string().min(1).required(),
})

/** Cordis schema: validates the row and fills defaults before `apply` runs. */
export const Config = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .volatile()
    .description('Enable independent completion checks. Defaults to true.'),
  acceptanceModel: (acceptanceModelSchema as Schema<AcceptanceModelOverride | undefined>)
    .default(undefined)
    .volatile()
    .description('Independent verifier provider/model. Omit to follow the current Session.'),
  acceptanceReasoningEffort: Schema.string()
    .min(1)
    .volatile()
    .description('Independent verifier reasoning effort, including off. Omit to follow the current Session.'),
}) as unknown as Schema<Config>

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

interface AgentPresetsLike {
  composedPreset?: (context: Context) => string | undefined
  presetForSession?: (session: unknown) => string | null
}

/** Native Chat is the shipped `chat` preset, not a model or conversation heuristic. */
export function isChatSession(ctx: Context, session: unknown, agent?: Agent): boolean {
  const presets = optionalService<AgentPresetsLike>(ctx, 'agentPresets')
  try {
    const composed = agent === undefined ? undefined : presets?.composedPreset?.(agent.ctx)
    // A composed identity is authoritative before the selection is logged and
    // during the rebind preceding a committed selection.
    if (typeof composed === 'string') return composed === 'chat'
    const recorded = presets?.presetForSession?.(session)
    if (typeof recorded === 'string') return recorded === 'chat'
  } catch {
    // Older hosts without the registry retain their original behavior.
  }
  return asRecord(asRecord(session)?.['header'])?.['agentPreset'] === 'chat'
}

function isChatAgent(ctx: Context, agent: Agent): boolean {
  return isChatSession(ctx, agent.session, agent)
}

function formatLogEntry(entry: LogEntry): string {
  const parts = [`FortisLoop`, `turn=${entry.turn}`, `state=${entry.state}`]
  if (entry.trigger !== undefined) parts.push(`trigger=${entry.trigger}`)
  if (entry.callId !== undefined) parts.push(`callId=${entry.callId}`)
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

interface LlmServiceLike {
  resolveCallConfig?: (config: VerifierCallConfig, signal?: AbortSignal) => Promise<VerifierCallConfig>
}

interface VolatileReader<T> {
  get(): T | undefined
}

function liveReader<T>(value: unknown): VolatileReader<T> {
  if (
    value !== undefined &&
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { get?: unknown }).get === 'function'
  ) {
    return value as VolatileReader<T>
  }
  return { get: () => value as T | undefined }
}

/** The parent Session's current complete selection; pending choices win over the last request. */
function currentParentRoute(agent: Agent): VerifierRoute | undefined {
  try {
    const current = agent.model.current()
    if (current !== undefined && current.provider.length > 0 && current.model.length > 0) {
      return {
        provider: current.provider,
        model: current.model,
        ...(current.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: String(current.reasoningEffort) }),
      }
    }
  } catch {
    // Fall through to the request header for older/custom Agent facades.
  }
  try {
    const headerRoute = agent.session.requestHeader()?.config
    if (headerRoute !== undefined && headerRoute.provider.length > 0 && headerRoute.model.length > 0) {
      return {
        provider: headerRoute.provider,
        model: headerRoute.model,
        ...(headerRoute.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: String(headerRoute.reasoningEffort) }),
      }
    }
  } catch {
    // An unreadable selection will make the Host fail closed at spawn preflight.
  }
  return undefined
}

/** Effective effort from the parent's matching request header (includes adapter defaults). */
function observedParentEffort(agent: Agent, route: VerifierRoute | undefined): string | undefined {
  if (route === undefined) return undefined
  try {
    const headerRoute = agent.session.requestHeader()?.config
    if (
      headerRoute !== undefined &&
      headerRoute.provider === route.provider &&
      headerRoute.model === route.model &&
      typeof headerRoute.reasoningEffort === 'string' &&
      headerRoute.reasoningEffort.length > 0
    ) {
      return headerRoute.reasoningEffort
    }
  } catch {
    // Header observation is advisory; the explicit/current selection still applies.
  }
  return undefined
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

/** The canonical session cwd used both for artifact reads and cache isolation. */
export function projectRootOf(agent: Agent): string | undefined {
  const cwd = agent.session.header.cwd
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  try {
    return fs.realpathSync(cwd)
  } catch {
    return undefined
  }
}

const execFileAsync = promisify(execFile)

/** Bounded read-only Git facts; these identify a candidate, not external execution. */
export async function readCandidateObservation(root: string | undefined): Promise<
  | {
      source: string
      content: string
      reliable: boolean
      stableIdentity?: string
    }
  | undefined
> {
  if (root === undefined) return undefined
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.fsmonitor',
    GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'protocol.allow',
    GIT_CONFIG_VALUE_1: 'never',
    LC_ALL: 'C',
  }
  const deadline = Date.now() + 3_000
  const git = async (...args: string[]): Promise<string> => {
    const timeout = deadline - Date.now()
    if (timeout <= 0) throw new Error('git observation timed out')
    const result = await execFileAsync('git', ['--no-optional-locks', '-C', root, ...args], {
      env,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    })
    return result.stdout
  }
  const localConfig = async (key: string): Promise<string> => {
    try {
      return await git('config', '--local', '--get-all', key)
    } catch (error) {
      if ((error as { code?: unknown }).code === 1) return ''
      throw error
    }
  }
  const branchName = async (): Promise<string> => {
    try {
      return (await git('symbolic-ref', '--quiet', '--short', 'HEAD')).trim()
    } catch (error) {
      if ((error as { code?: unknown }).code === 1) return ''
      throw error
    }
  }
  const routing = async (branch: string): Promise<{ digest: string; resolved: boolean }> => {
    const branchRemote = branch ? await localConfig(`branch.${branch}.remote`) : ''
    const branchPushRemote = branch ? await localConfig(`branch.${branch}.pushRemote`) : ''
    const branchMerge = branch ? await localConfig(`branch.${branch}.merge`) : ''
    const defaultRemote = await localConfig('remote.pushDefault')
    const pushDefault = await localConfig('push.default')
    const selected = (branchPushRemote || defaultRemote || branchRemote).trim()
    const resolved = selected.length > 0 && !selected.includes('\n') && selected !== '.'
    const url = resolved ? await localConfig(`remote.${selected}.url`) : ''
    const pushUrl = resolved ? await localConfig(`remote.${selected}.pushurl`) : ''
    const pushRefspec = resolved ? await localConfig(`remote.${selected}.push`) : ''
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          branchRemote,
          branchPushRemote,
          branchMerge,
          defaultRemote,
          pushDefault,
          url,
          pushUrl,
          pushRefspec,
        ]),
      )
      .digest('hex')
    return { digest, resolved: resolved && (url.length > 0 || pushUrl.length > 0) }
  }
  try {
    try {
      await git('rev-parse', '--is-inside-work-tree')
    } catch (error) {
      const stderr = (error as { stderr?: unknown }).stderr
      if (typeof stderr === 'string' && stderr.includes('not a git repository')) return undefined
      throw error
    }
    const head = await git('rev-parse', '--verify', 'HEAD')
    const tree = await git('rev-parse', '--verify', 'HEAD^{tree}')
    const tags = await git('for-each-ref', '--format=%(refname) %(objectname) %(*objectname)', 'refs/tags')
    const committed = await git(
      'show',
      '--format=oneline',
      '--name-status',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--no-show-signature',
      '--no-notes',
      'HEAD',
      '--',
    )
    const branch = await branchName()
    const route = await routing(branch)
    const upstreamRef = branch
      ? (await git('for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`)).trim()
      : ''
    const upstream = upstreamRef ? await git('rev-parse', '--verify', upstreamRef) : ''
    const index = await git('ls-files', '--stage')
    const headAgain = await git('rev-parse', '--verify', 'HEAD')
    const tagsAgain = await git(
      'for-each-ref',
      '--format=%(refname) %(objectname) %(*objectname)',
      'refs/tags',
    )
    const branchAgain = await branchName()
    const routeAgain = await routing(branchAgain)
    const upstreamRefAgain = branchAgain
      ? (await git('for-each-ref', '--format=%(upstream)', `refs/heads/${branchAgain}`)).trim()
      : ''
    const upstreamAgain = upstreamRefAgain ? await git('rev-parse', '--verify', upstreamRefAgain) : ''
    const indexAgain = await git('ls-files', '--stage')
    if (
      head !== headAgain ||
      tags !== tagsAgain ||
      branch !== branchAgain ||
      upstreamRef !== upstreamRefAgain ||
      upstream !== upstreamAgain ||
      index !== indexAgain ||
      route.digest !== routeAgain.digest
    ) {
      return { source: 'git', content: 'Git candidate changed during observation', reliable: false }
    }
    const digest = createHash('sha256').update(index).digest('hex')
    const stableIdentity = `sha256:${createHash('sha256')
      .update(JSON.stringify([head.trim(), tree.trim(), branch, tags, digest, route.digest]))
      .digest('hex')}`
    return {
      source: 'git',
      content: `HEAD ${head.trim()}\ntree ${tree.trim()}\nbranch ${branch || '(detached)'}\nlocal tags (object and peeled object):\n${tags}\nHEAD changes:\n${committed}\nlocal upstream tracking ref ${upstreamRef || '(none)'} ${upstream.trim()} (not remote state)\nlocal routing sha256:${route.digest} (${route.resolved ? 'local selector found' : 'destination unresolved'}; not proof of effective target or remote state)\nindex sha256:${digest}\nWorktree contents and untracked files not inspected.`,
      reliable: true,
      stableIdentity,
    }
  } catch {
    return { source: 'git', content: 'Git candidate observation unavailable', reliable: false }
  }
}

interface HostEventSource {
  readonly seq: number
  snapshotEvents?: () => readonly EventLike[]
  readEvents?: (fromSeq?: number, toSeqExclusive?: number) => Promise<readonly EventLike[]>
}

/** A complete durable event snapshot has one contiguous event per Session seq from 0. */
function isCompleteEventSnapshot(events: readonly EventLike[], boundarySeq: number): boolean {
  return (
    Number.isInteger(boundarySeq) &&
    boundarySeq >= 0 &&
    events.length === boundarySeq &&
    events.every((event, index) => event?.seq === index)
  )
}

/**
 * Read durable host events through public Session APIs. The synchronous
 * snapshot reader remains the compatibility path; only when it fails or is
 * unavailable do we try the asynchronous readEvents() API on the same Session
 * with one captured boundary. Cancellation returns undefined; an unrecoverable
 * read failure throws without exposing event content.
 */
async function readSessionEvents(
  session: HostEventSource,
  signal: AbortSignal,
): Promise<{ events: readonly EventLike[]; boundarySeq: number } | undefined> {
  if (signal.aborted) return undefined
  let snapshot: readonly EventLike[] | undefined
  if (typeof session.snapshotEvents === 'function') {
    try {
      const events = session.snapshotEvents()
      if (Array.isArray(events)) snapshot = events
    } catch {
      // The synchronous reader may reject on newer hosts; fall through.
    }
  }
  if (snapshot !== undefined) {
    const boundarySeq = Number(session.seq)
    if (isCompleteEventSnapshot(snapshot, boundarySeq)) return { events: snapshot, boundarySeq }
    // A partial or gapped snapshot is not trustworthy evidence: recover the
    // same host log through readEvents() below. If that is unavailable or also
    // incomplete, fail closed as an internal context error.
  }
  const readEvents = session.readEvents
  if (typeof readEvents !== 'function') {
    throw new Error('fortisloop: host session events are unavailable')
  }
  const boundarySeq = Number(session.seq)
  if (!Number.isFinite(boundarySeq)) {
    throw new Error('fortisloop: host session boundary is unavailable')
  }
  const task = Promise.resolve()
    .then(() => readEvents.call(session, 0, boundarySeq))
    .then(
      (events) => ({ kind: 'events' as const, events }),
      () => ({ kind: 'failed' as const }),
    )
  let onAbort: (() => void) | undefined
  const aborted = new Promise<'aborted'>((resolve) => {
    if (signal.aborted) {
      resolve('aborted')
      return
    }
    onAbort = () => resolve('aborted')
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const winner = await Promise.race([task, aborted])
    if (winner === 'aborted' || signal.aborted) return undefined
    if (winner.kind === 'failed' || !Array.isArray(winner.events)) {
      throw new Error('fortisloop: host session events could not be recovered')
    }
    if (!isCompleteEventSnapshot(winner.events, boundarySeq)) {
      throw new Error('fortisloop: host session events are incomplete')
    }
    return { events: winner.events, boundarySeq }
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  }
}

export interface WorkspaceReadOptions {
  readonly signal?: AbortSignal | undefined
  /** False when the session boundary moved (or became unreadable) during the observation. */
  readonly isCurrent?: (() => boolean) | undefined
  readonly maxPaths?: number | undefined
  readonly maxBytes?: number | undefined
  readonly maxMs?: number | undefined
}

class WorkspaceObservationFailure extends Error {}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/** Tools that provably do not read, write or execute anything in the workspace. */
const NON_WORKSPACE_TOOL_NAMES: ReadonlySet<string> = new Set(['verify_task', 'ask_user_question'])

interface WorkspaceFacts {
  readonly paths: Set<string>
  unknownTool: string | undefined
  executionTool: boolean
  answerTask: boolean
}

function recordArgument(args: unknown): Record<string, unknown> | undefined {
  if (typeof args === 'string') {
    try {
      return asRecord(JSON.parse(args))
    } catch {
      return undefined
    }
  }
  return asRecord(args)
}

/** Explicit paths a known file tool references, or `unknown` when it cannot be determined. */
function filePathsOfCall(name: string, rawArgs: unknown): { paths: string[]; unknown: boolean } {
  const args = recordArgument(rawArgs)
  if (args === undefined) return { paths: [], unknown: true }
  if (name === 'read' || name === 'write' || name === 'edit' || name === 'read_image') {
    const requested = args['file_path'] ?? args['path']
    return typeof requested === 'string' && requested.trim().length > 0
      ? { paths: [requested.trim()], unknown: false }
      : { paths: [], unknown: true }
  }
  if (name === 'str_replace_editor') {
    const requested = args['path']
    return typeof requested === 'string' && requested.trim().length > 0
      ? { paths: [requested.trim()], unknown: false }
      : { paths: [], unknown: true }
  }
  if (name === 'apply_patch') {
    const input = args['input']
    if (typeof input !== 'string') return { paths: [], unknown: true }
    const paths: string[] = []
    const header = /^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm
    for (const match of input.matchAll(header)) {
      const requested = match[1]
      if (requested !== undefined && requested.length > 0) paths.push(requested)
    }
    return paths.length > 0 ? { paths, unknown: false } : { paths: [], unknown: true }
  }
  return { paths: [], unknown: true }
}

/**
 * Collect the current task's explicit file references from real tool calls.
 * Shells, searches, MCP and any unknown tool have unknowable filesystem
 * coverage and therefore fail closed without triggering any file I/O.
 */
function collectTaskWorkspaceFacts(events: readonly EventLike[], turn: number): WorkspaceFacts | undefined {
  // The evidence builder owns task-boundary selection and already removes
  // verification-control events, so earlier unrelated tasks are never read.
  const task = selectVerificationTaskEvents(events, turn)
  if (task === null) return undefined
  const answerTask = isAnswerTask(task.requirements.map((requirement) => requirement.text))
  const facts: WorkspaceFacts = {
    paths: new Set<string>(),
    unknownTool: undefined,
    executionTool: false,
    answerTask,
  }
  const observe = (name: string, rawArgs: unknown): void => {
    // The PTC wrapper has no file effect of its own; its sub-calls are
    // observed separately. It is still an execution tool, so an otherwise
    // empty workspace is not treated as a pure-text answer when it ran.
    if (name === 'run_code') {
      facts.executionTool = true
      return
    }
    if (NON_WORKSPACE_TOOL_NAMES.has(name)) return
    facts.executionTool = true
    const found = filePathsOfCall(name, rawArgs)
    if (found.unknown) {
      facts.unknownTool ??= name
      return
    }
    for (const requested of found.paths) facts.paths.add(requested)
  }
  for (const event of task.events) {
    const data = asRecord(event.data)
    if (event.type === 'tool/call') {
      const name = data?.['name']
      if (typeof name === 'string') observe(name, data?.['arguments'])
      continue
    }
    if (event.type === 'tool/ptc-dispatch-start') {
      const name = data?.['name']
      if (typeof name === 'string') observe(name, data?.['arguments'])
      continue
    }
    if (event.type === 'assistant/message') {
      const message = asRecord(data?.['message'])
      if (!Array.isArray(message?.['content'])) continue
      for (const block of message['content']) {
        const record = asRecord(block)
        if (record?.['type'] === 'tool-call' && typeof record['name'] === 'string') {
          observe(record['name'], record['arguments'])
        }
      }
    }
  }
  return facts
}

/**
 * Read a small, task-scoped content fingerprint over only the explicit files
 * the current task referenced. Files are read completely and stably; a missing
 * explicit path is encoded as absent. Unknown filesystem coverage (shells,
 * searches, unknown tools, directories, escaping symlinks, limits, concurrent
 * edits, abort or non-current session) yields `reliable: false`. An empty
 * reliable set is allowed only for an answer task with no execution tools.
 */
export async function readTaskWorkspaceState(
  events: readonly EventLike[],
  turn: number,
  root: string | undefined,
  options: WorkspaceReadOptions = {},
): Promise<WorkspaceState> {
  if (typeof root !== 'string' || root.length === 0) {
    return { reliable: false, reason: 'workspace-root-missing' }
  }
  if (options.signal?.aborted === true) {
    return { reliable: false, reason: 'workspace-read-aborted' }
  }
  const maxPaths = options.maxPaths ?? MAX_TASK_WORKSPACE_PATHS
  const maxBytes = options.maxBytes ?? MAX_TASK_WORKSPACE_BYTES
  const deadline = Date.now() + (options.maxMs ?? MAX_TASK_WORKSPACE_READ_MS)
  const facts = collectTaskWorkspaceFacts(events, turn)
  if (facts === undefined) {
    return { reliable: false, reason: 'workspace-task-scope-unavailable' }
  }
  if (facts.unknownTool !== undefined) {
    return { reliable: false, reason: 'workspace-coverage-unknown' }
  }
  if (facts.paths.size > maxPaths) {
    return { reliable: false, reason: 'workspace-path-limit' }
  }
  let realRoot: string
  try {
    realRoot = await fs.promises.realpath(root)
    const stat = await fs.promises.stat(realRoot)
    if (!stat.isDirectory()) return { reliable: false, reason: 'workspace-root-unreadable' }
  } catch {
    return { reliable: false, reason: 'workspace-root-unreadable' }
  }
  const hash = createHash('sha256')
  hash.update(TASK_WORKSPACE_FINGERPRINT_DOMAIN)
  hash.update('\u0000')
  if (facts.paths.size === 0) {
    if (!facts.answerTask || facts.executionTool) {
      return { reliable: false, reason: 'workspace-coverage-incomplete' }
    }
    if (options.isCurrent !== undefined && !options.isCurrent()) {
      return { root: realRoot, reliable: false, reason: 'workspace-session-changed' }
    }
    return { root: realRoot, reliable: true, fingerprint: `sha256:${hash.digest('hex')}` }
  }
  let totalBytes = 0
  const check = (): void => {
    if (options.signal?.aborted === true) throw new WorkspaceObservationFailure('workspace-read-aborted')
    if (Date.now() > deadline) throw new WorkspaceObservationFailure('workspace-read-timeout')
    if (options.isCurrent !== undefined && !options.isCurrent()) {
      throw new WorkspaceObservationFailure('workspace-session-changed')
    }
  }
  const readOne = async (requestedPath: string): Promise<void> => {
    check()
    if (requestedPath.includes('\0')) throw new WorkspaceObservationFailure('workspace-path-invalid')
    const candidate = path.resolve(realRoot, requestedPath)
    const relative = path.relative(realRoot, candidate)
    if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new WorkspaceObservationFailure('workspace-path-outside-root')
    }
    const relativePath = relative.split(path.sep).join('/')
    hash.update('P\u0000')
    hash.update(relativePath)
    hash.update('\u0000')
    let entry: fs.Stats
    try {
      entry = await fs.promises.lstat(candidate)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        hash.update('M\u0000')
        return
      }
      throw new WorkspaceObservationFailure('workspace-entry-unreadable')
    }
    if (entry.isDirectory()) throw new WorkspaceObservationFailure('workspace-path-directory')
    let realPath: string
    try {
      realPath = await fs.promises.realpath(candidate)
    } catch {
      throw new WorkspaceObservationFailure('workspace-entry-unreadable')
    }
    if (realPath !== realRoot && !realPath.startsWith(realRoot + path.sep)) {
      throw new WorkspaceObservationFailure('workspace-path-outside-root')
    }
    let content: Buffer
    try {
      const before = await fs.promises.stat(realPath)
      if (!before.isFile()) throw new WorkspaceObservationFailure('workspace-entry-unsupported')
      if (before.size > maxBytes - totalBytes) throw new WorkspaceObservationFailure('workspace-byte-limit')
      content = await fs.promises.readFile(realPath)
      const after = await fs.promises.stat(realPath)
      if (
        !after.isFile() ||
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs ||
        content.length !== before.size
      ) {
        throw new WorkspaceObservationFailure('workspace-changed-while-reading')
      }
    } catch (error) {
      if (error instanceof WorkspaceObservationFailure) throw error
      throw new WorkspaceObservationFailure('workspace-file-unreadable')
    }
    totalBytes += content.length
    hash.update('F\u0000')
    hash.update(String(content.length))
    hash.update('\u0000')
    hash.update(content)
    hash.update('\u0000')
  }
  try {
    for (const requested of [...facts.paths].sort(compareCodeUnits)) {
      await readOne(requested)
    }
    check()
  } catch (error) {
    if (error instanceof WorkspaceObservationFailure) {
      return { root: realRoot, reliable: false, reason: error.message }
    }
    return { root: realRoot, reliable: false, reason: 'workspace-read-failed' }
  }
  return { root: realRoot, reliable: true, fingerprint: `sha256:${hash.digest('hex')}` }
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
  list?: () => Agent[]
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
  verifierPlan: VerifierSelectionPlan,
  isolation?: VerifierIsolation,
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
  // An invalid explicit route/effort must fail this verification without
  // spawning a verifier on a different model.
  if (!verifierPlan.ok) return { kind: 'error', code: 'request-failed' }
  // The id is reserved by the caller before startActivation; tracking it now
  // lets the dedicated helper isolate the child's very first assembled prompt.
  let isolationTracked = false
  if (isolation !== undefined) {
    isolation.track(reservedChildId)
    isolationTracked = true
  }

  const startedAt = Date.now()
  const route =
    verifierPlan.route === undefined
      ? undefined
      : { provider: verifierPlan.route.provider, model: verifierPlan.route.model }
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
        // The verifier system prompt is injected only in the reserved child's
        // scope by the isolation helper; this message is untrusted input data.
        prompt: [{ type: 'text', text: buildVerifierUserMessage(snapshot) }],
        ...(verifierPlan.agentOptions === undefined ? {} : { agentOptions: verifierPlan.agentOptions }),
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
    const parsed = parseVerifierResponse(subagentOutputText(finished.value))
    if (!parsed.ok) return finish({ kind: 'error', code: parsed.code })
    return finish({
      kind: 'verdict',
      verdict: enforceTestGate(parsed.verdict, snapshot),
      ...(parsed.stageInconsistency === undefined ? {} : { stageInconsistency: parsed.stageInconsistency }),
      ...(parsed.stageAssessment === undefined ? {} : { stageAssessment: parsed.stageAssessment }),
      ...(parsed.postActionCorrespondence === undefined
        ? {}
        : { postActionCorrespondence: parsed.postActionCorrespondence }),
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
    if (isolationTracked) {
      isolationTracked = false
      isolation?.untrack(reservedChildId)
    }
  }
}

const VERIFICATION_ISSUE_SCHEMA: JsonSchemaNode = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['missing', 'incorrect', 'unverified', 'blocked'] },
    requirement: { type: 'string' },
    finding: { type: 'string' },
    suggestion: { type: 'string' },
  },
  required: ['type', 'requirement', 'finding', 'suggestion'],
  additionalProperties: false,
}

const VERIFICATION_CLARIFICATION_SCHEMA: JsonSchemaNode = {
  type: 'object',
  properties: {
    question: { type: 'string' },
    reason: { type: 'string' },
    options: { type: 'array', items: { type: 'string' } },
    recommendation: { type: 'string' },
  },
  required: ['question', 'reason', 'options'],
  additionalProperties: false,
}

/**
 * The shortest structured result: exactly the verifier's five-field verdict
 * object. No protocol wrapper, action or pending-action fields are added.
 */
export const VERIFY_TASK_OUTPUT_SCHEMA: JsonSchemaNode = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: ['PASS', 'INCOMPLETE', 'UNVERIFIED', 'NEEDS_CLARIFICATION', 'BLOCKED'],
    },
    summary: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
    issues: { type: 'array', items: VERIFICATION_ISSUE_SCHEMA },
    clarifications: { type: 'array', items: VERIFICATION_CLARIFICATION_SCHEMA },
  },
  required: ['verdict', 'summary', 'evidence', 'issues', 'clarifications'],
  additionalProperties: false,
}

/** Static schema; the optional candidate is untrusted data, not authorization. */
const VERIFY_TASK_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    pending_action: {
      type: 'string',
      description:
        'Optional natural-language description of the proposed action, target and expected effects, at most 1000 characters; data, not criteria or authorization.',
    },
  },
  additionalProperties: false,
}

/**
 * Full usage guidance for the main Agent. The short system-prompt constraints
 * stay separate and deliberately do not repeat this text.
 */
export const VERIFY_TASK_TOOL_DESCRIPTION =
  "Independently verify current work against the user's requirements. Before a consequential action, call with pending_action describing its target and expected effects and wait for an explicit PASS; omit it for ordinary verification. PASS indicates readiness only, not additional authorization or proof of execution."

/**
 * Validate raw inputs even when the host does not enforce the JSON schema.
 * Do not silently truncate candidate identity or treat malformed data as approval.
 */
export function validateVerifyTaskArgs(rawArgs: unknown): { pending_action?: string } {
  if (rawArgs === undefined) return {}
  const record = asRecord(rawArgs)
  if (record === undefined)
    throw new Error('verify_task takes no arguments other than optional pending_action')
  const unexpected = Object.keys(record).find((key) => key !== 'pending_action')
  if (unexpected !== undefined) throw new Error(`verify_task received an unexpected argument: ${unexpected}`)
  if (!Object.hasOwn(record, 'pending_action')) return {}
  const description = record['pending_action']
  if (
    typeof description !== 'string' ||
    description.trim().length === 0 ||
    description.length > MAX_PENDING_ACTION_CHARS
  ) {
    throw new Error('verify_task pending_action must be a non-empty string within its size limit')
  }
  return { pending_action: description }
}

function validTurnOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/**
 * Find the turn of this exact tool call in the main-Agent Session log.
 *
 * Native calls commit `tool/call` before execution. PTC sub-calls have no
 * `tool/call`; their `tool/ptc-dispatch-start` carries `subCallId` (the
 * execution's `callId`) and the parent/root `run_code` call id. The enclosing
 * `run_code` call holds the turn; a preceding `turn/start` is the conservative
 * fallback when the enclosing call is not a native entry.
 */
export function turnForVerifyTaskCall(events: readonly EventLike[], callId: string): number | undefined {
  let nativeTurn: number | undefined
  let ptcTurn: number | undefined
  let ptcFallback: number | undefined
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (event === undefined) continue
    const data = asRecord(event.data)
    if (event.type === 'tool/call' && data?.['name'] === VERIFY_TASK_TOOL_NAME && data['callId'] === callId) {
      nativeTurn = validTurnOf(data['turn']) ?? nativeTurn
      continue
    }
    if (event.type !== 'tool/ptc-dispatch-start') continue
    if (data?.['name'] !== VERIFY_TASK_TOOL_NAME || data['subCallId'] !== callId) continue
    const direct = validTurnOf(data['turn'])
    if (direct !== undefined) ptcTurn = direct
    for (const key of ['parentCallId', 'rootCallId'] as const) {
      const enclosingId = data[key]
      if (typeof enclosingId !== 'string') continue
      for (const candidate of events) {
        if (candidate.type !== 'tool/call') continue
        const candidateData = asRecord(candidate.data)
        if (candidateData?.['callId'] !== enclosingId) continue
        const turn = validTurnOf(candidateData['turn'])
        if (turn !== undefined) ptcTurn = turn
      }
    }
    for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
      const candidate = events[earlier]
      if (candidate?.type !== 'turn/start') continue
      const turn = validTurnOf(asRecord(candidate.data)?.['turn'])
      if (turn !== undefined) ptcFallback = turn
      break
    }
  }
  return nativeTurn ?? ptcTurn ?? ptcFallback
}

/** Project one validated verifier result onto the strict five-field tool output. */
export function toVerifyTaskResult(verdict: VerificationResult): VerificationResult {
  return {
    verdict: verdict.verdict,
    summary: verdict.summary,
    evidence: [...verdict.evidence],
    issues: verdict.issues.map((issue) => ({
      type: issue.type,
      requirement: issue.requirement,
      finding: issue.finding,
      suggestion: issue.suggestion,
    })),
    clarifications: verdict.clarifications.map((clarification) => ({
      question: clarification.question,
      reason: clarification.reason,
      options: [...clarification.options],
      ...(clarification.recommendation === undefined ? {} : { recommendation: clarification.recommendation }),
    })),
  }
}

const UNSAFE_RESULT_CHARACTERS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: sanitizing verifier protocol text while keeping JSON-escaped line breaks
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g

/**
 * Sanitize one verifier-supplied string while preserving ordinary line breaks
 * for JSON escaping. Secrets and fence-like markup stay contained; controls
 * that could hide text or break framing become spaces.
 */
function sanitizeResultString(value: string): string {
  return redactSecrets(value).replace(UNSAFE_RESULT_CHARACTERS, ' ').replace(/</g, '‹').replace(/>/g, '›')
}

function renderResultStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => sanitizeResultString(item))
}

/**
 * Pure Native text projection: exactly one valid JSON object with the same
 * five fields as the canonical result. Newlines inside strings are escaped by
 * JSON.stringify; no prose, wrapper or extra control field is added.
 */
export function renderVerifyTaskResultText(value: unknown): string {
  const record = asRecord(value) ?? {}
  const verdict = typeof record['verdict'] === 'string' ? record['verdict'] : 'UNKNOWN'
  const summary = typeof record['summary'] === 'string' ? sanitizeResultString(record['summary']) : ''
  const evidence = renderResultStringList(record['evidence'])
  const issues = (Array.isArray(record['issues']) ? record['issues'] : []).flatMap((item) => {
    const issue = asRecord(item)
    if (issue === undefined) return []
    return [
      {
        type: typeof issue['type'] === 'string' ? sanitizeResultString(issue['type']) : '',
        requirement:
          typeof issue['requirement'] === 'string' ? sanitizeResultString(issue['requirement']) : '',
        finding: typeof issue['finding'] === 'string' ? sanitizeResultString(issue['finding']) : '',
        suggestion: typeof issue['suggestion'] === 'string' ? sanitizeResultString(issue['suggestion']) : '',
      },
    ]
  })
  const clarifications = (Array.isArray(record['clarifications']) ? record['clarifications'] : []).flatMap(
    (item) => {
      const clarification = asRecord(item)
      if (clarification === undefined) return []
      const recommendation =
        typeof clarification['recommendation'] === 'string'
          ? sanitizeResultString(clarification['recommendation'])
          : ''
      return [
        {
          question:
            typeof clarification['question'] === 'string'
              ? sanitizeResultString(clarification['question'])
              : '',
          reason:
            typeof clarification['reason'] === 'string' ? sanitizeResultString(clarification['reason']) : '',
          options: renderResultStringList(clarification['options']),
          ...(recommendation.length === 0 ? {} : { recommendation }),
        },
      ]
    },
  )
  return JSON.stringify({ verdict, summary, evidence, issues, clarifications })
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
                const agent = optionalService<AgentsServiceLike>(ctx, 'agents')?.get?.(sessionId)
                if (agent === undefined || !isChatAgent(ctx, agent)) {
                  status = controller.statusFor(sessionId, turn)
                  history = controller.historyFor(sessionId, turn)
                }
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

function registerVerifyTaskPrompt(ctx: Context, isToolReady: () => boolean, isEnabled: () => boolean): void {
  ctx.inject(['systemPrompt'], (scope) => {
    scope.systemPrompt.section({
      name: 'fortisloop-verify-task',
      order: 700,
      interpolate: false,
      text: (assembly) => {
        const session = assembly.session
        if (!isEnabled() || session === undefined || !isMainAgentHeader(session.header)) return ''
        const agent = optionalService<AgentsServiceLike>(ctx, 'agents')?.get?.(String(session.id))
        if (isChatSession(ctx, session, agent)) return ''
        // Only promise the managed tool while it is actually registered. If the
        // Host has no tools service (or registration failed), the safe
        // fallback tells the main Agent to pause instead of citing a missing tool.
        return isToolReady() ? VERIFY_TASK_SYSTEM_PROMPT : VERIFY_TASK_UNAVAILABLE_SYSTEM_PROMPT
      },
    })
  })
}

/**
 * Mount the plugin. All listeners, routes and in-flight reviews live in one
 * Cordis effect so plugin unload removes them and aborts active work.
 */
export function apply(ctx: Context, config?: Config): void {
  if (config !== undefined && config !== null && (typeof config !== 'object' || Array.isArray(config))) {
    throw new Error('dsh-fortisloop: config must be an object')
  }
  const enabled = liveReader<boolean>(config?.enabled)
  const resolved: ResolvedConfig = {
    get enabled() {
      return resolveConfig({ enabled: enabled.get() }).enabled
    },
  }
  // Validate at mount, including direct non-Cordis callers.
  void resolved.enabled
  const acceptanceModel = liveReader<AcceptanceModelOverride>(config?.acceptanceModel)
  const acceptanceReasoningEffort = liveReader<string>(config?.acceptanceReasoningEffort)
  const logger = ctx.logger('fortisloop')
  const controller = new FortisLoopController({
    config: resolved,
    log: (entry) => logger.info(formatLogEntry(entry)),
  })
  // Only enabled verification can start a verifier child. The helper keeps
  // main Agents and ordinary subagents untouched and cleans up its reservations.
  const verifierIsolation = createVerifierIsolation(ctx)
  const lifecycle = new AbortController()
  const active = new Set<Promise<unknown>>()
  const finalOutcomes = new WeakMap<Agent, Map<string, FinalToolOutcome>>()
  const reviewAttempts = new Map<string, number>()
  const reviewMetricsByTurn = new Map<string, ReviewMetrics[]>()
  const usageBaselines = new Map<string, UsageTotals | undefined>()
  const askUserCalls = new Map<string, Set<string>>()
  const activeRuns = new Map<string, PassiveGateRun>()
  const activeVerifierChildIds = new Set<string>()
  /**
   * Verifier child ids reserved per parent Session for catalog tolerance.
   * Each Session's set is bounded and removed on Session/Agent disposal; the
   * whole map is cleared on plugin unload.
   */
  const knownVerifierChildIdsBySession = new Map<string, Set<string>>()
  const rememberVerifierChild = (sessionId: string, childId: string): void => {
    let known = knownVerifierChildIdsBySession.get(sessionId)
    if (known === undefined) {
      known = new Set()
      knownVerifierChildIdsBySession.set(sessionId, known)
    }
    known.add(childId)
    if (known.size > 128) {
      const oldest = known.values().next().value
      if (oldest !== undefined) known.delete(oldest)
    }
  }
  /** Tool-call ids of verification-control events (never work evidence). */
  const verifyTaskCallIds = new Set<string>()
  let accepting = true
  let verifyTaskToolReady = false
  const verifyTaskRestrictions = new Map<Agent, () => void>()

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

  /**
   * Read both live settings and resolve one attempt's independent verifier
   * route. Invalid selections become a non-spawning ERROR plan; they never
   * fall back to the parent or another provider/model.
   */
  const prepareVerifier = async (agent: Agent, signal: AbortSignal): Promise<VerifierSelectionPlan> => {
    const parsed = parseVerifierSettings({
      acceptanceModel: acceptanceModel.get(),
      acceptanceReasoningEffort: acceptanceReasoningEffort.get(),
    })
    if (!parsed.ok) {
      return {
        ok: false,
        error: parsed.error,
        verifierKey: JSON.stringify({ v: 1, invalidSettings: true }),
      }
    }
    const parent = currentParentRoute(agent)
    const observed = observedParentEffort(agent, parent)
    const llm = optionalService<LlmServiceLike>(ctx, 'llm')
    const method = llm?.resolveCallConfig
    const resolveCallConfig: ResolveVerifierCallConfig | undefined =
      typeof method === 'function'
        ? (callConfig, attemptSignal) => method.call(llm, callConfig, attemptSignal)
        : undefined
    try {
      return await prepareVerifierSelection({
        settings: parsed.settings,
        ...(parent === undefined ? {} : { parent }),
        ...(observed === undefined ? {} : { parentObservedEffort: observed }),
        ...(resolveCallConfig === undefined ? {} : { resolveCallConfig }),
        signal,
      })
    } catch {
      return {
        ok: false,
        error: 'verification selection could not be prepared',
        verifierKey: JSON.stringify({
          v: 1,
          selectionPreparationFailed: true,
          configured: parsed.settings,
        }),
      }
    }
  }

  /** Shared passive/active review hooks: one attempt counter and one reserved verifier child. */
  const makeReviewHooks = (review: {
    readonly agent: Agent
    readonly sessionId: string
    readonly turn: number
    readonly boundarySeq: number
    readonly signal: AbortSignal
    readonly events: readonly EventLike[]
    readonly projectRoot: string | undefined
    readonly workspace: WorkspaceState
    readonly candidateObservation: CandidateObservation | undefined
    readonly verifierState: { childIds: Set<string> }
    readonly verifierPlan: VerifierSelectionPlan
  }) => {
    const verify = (
      snapshot: EvidenceSnapshot,
      signal: AbortSignal,
      report: ActivityReporter,
    ): Promise<VerifyResult> => {
      if (!resolved.enabled || isChatAgent(ctx, review.agent)) return Promise.resolve({ kind: 'cancelled' })
      const attemptKey = `${review.sessionId}:${review.turn}`
      const attempt = (reviewAttempts.get(attemptKey) ?? 0) + 1
      reviewAttempts.set(attemptKey, attempt)
      const reservedChildId = String(randomUUID())
      review.verifierState.childIds.add(reservedChildId)
      activeVerifierChildIds.add(reservedChildId)
      rememberVerifierChild(review.sessionId, reservedChildId)
      return verifyWithHost(
        ctx,
        review.agent,
        snapshot,
        signal,
        attempt,
        report,
        (metrics) => {
          try {
            logger.info(formatReviewMetrics(review.turn, metrics))
            const key = `${review.sessionId}:${review.turn}`
            const list = reviewMetricsByTurn.get(key)
            if (list === undefined) reviewMetricsByTurn.set(key, [metrics])
            else list.push(metrics)
          } catch {
            // Telemetry is best-effort and never affects verification.
          }
        },
        reservedChildId,
        review.verifierPlan,
        verifierIsolation,
      )
    }
    const isCurrent = async (): Promise<boolean> => {
      const sessionIsFresh = async (): Promise<boolean> => {
        if (!accepting || lifecycle.signal.aborted || review.signal.aborted || isChatAgent(ctx, review.agent))
          return false
        const currentSeq = Number(review.agent.session.seq)
        if (!Number.isFinite(currentSeq) || currentSeq < review.boundarySeq) return false
        if (currentSeq === review.boundarySeq) return true
        let read: Awaited<ReturnType<typeof readSessionEvents>>
        try {
          read = await readSessionEvents(review.agent.session as unknown as HostEventSource, review.signal)
        } catch {
          return false
        }
        if (read === undefined) return false
        // If the Session boundary moved while the recovery read was in flight,
        // its snapshot may omit newer evidence; fail closed instead of accepting
        // stale events as fresh.
        if (Number(review.agent.session.seq) !== read.boundarySeq) return false
        const added = read.events.filter((event) => event.seq >= review.boundarySeq)
        if (added.length === 0) return false
        const verifyCallIds = new Set<string>()
        for (const event of read.events) {
          if (event.type !== 'tool/call') continue
          const data = asRecord(event.data)
          if (data?.['name'] === VERIFY_TASK_TOOL_NAME && typeof data['callId'] === 'string') {
            verifyCallIds.add(data['callId'])
          }
        }
        // Only this review's reserved verifier catalog and verification-control
        // events are tolerated. A concurrent verify_task request must be able
        // to join this review; it contributes no work evidence. Any other new
        // root event invalidates the evidence snapshot.
        return added.every((event) => {
          const data = asRecord(event.data)
          if (
            event.type === 'subagent/catalog' &&
            knownVerifierChildIdsBySession.get(review.sessionId)?.has(String(data?.['childId'] ?? '')) ===
              true
          ) {
            return true
          }
          if (event.type === 'tool/call' && data?.['name'] === VERIFY_TASK_TOOL_NAME) return true
          if (event.type === 'tool/result') {
            const message = asRecord(data?.['message'])
            const resultCallId = message?.['toolCallId']
            return typeof resultCallId === 'string' && verifyCallIds.has(resultCallId)
          }
          if (
            (event.type === 'tool/ptc-dispatch-start' || event.type === 'tool/ptc-dispatch') &&
            data?.['name'] === VERIFY_TASK_TOOL_NAME
          ) {
            return true
          }
          return false
        })
      }
      if (!(await sessionIsFresh())) return false
      const excluded = new Set(activeVerifierChildIds)
      for (const childId of review.verifierState.childIds) excluded.add(childId)
      const currentGate = await evaluatePassiveGate(ctx, review.agent, activeRuns, excluded, review.signal)
      // Abort/unload or new root evidence during the query must win over an
      // unavailable lookup's legacy fallback.
      if (!(await sessionIsFresh())) return false
      if (currentGate.kind === 'defer') return false
      if (review.workspace.reliable) {
        if (review.workspace.fingerprint === undefined || review.projectRoot === undefined) return false
        const currentWorkspace = await readTaskWorkspaceState(
          review.events,
          review.turn,
          review.projectRoot,
          { signal: review.signal },
        )
        if (
          !currentWorkspace.reliable ||
          currentWorkspace.fingerprint !== review.workspace.fingerprint ||
          currentWorkspace.root !== review.workspace.root
        ) {
          return false
        }
        if (!(await sessionIsFresh())) return false
      }
      if (review.candidateObservation?.reliable === true) {
        const currentCandidate = await readCandidateObservation(review.projectRoot)
        if (
          currentCandidate?.reliable !== true ||
          currentCandidate.content !== review.candidateObservation.content
        )
          return false
        if (!(await sessionIsFresh())) return false
      }
      if (currentGate.kind === 'unavailable') warnGateUnavailable(currentGate.reason)
      return true
    }
    return { verify, isCurrent }
  }

  /** True only for a live main-header root Agent (the subagent lookup is optional). */
  const isVerifyTaskRootAgent = (agent: Agent | undefined): boolean => {
    if (agent === undefined) return false
    if (!isMainAgentHeader(agent.session.header)) return false
    const subagents = optionalService<SubagentServiceLike>(ctx, 'subagents')
    if (subagents !== undefined && typeof subagents.rootOf === 'function') {
      try {
        return subagents.rootOf(agent) === agent
      } catch {
        return false
      }
    }
    return true
  }

  /** The one Agent class allowed to discover and call verify_task. */
  const isVerifyTaskPrincipal = (agent: Agent): boolean =>
    !isChatAgent(ctx, agent) && isMainAgentHeader(agent.session.header) && isVerifyTaskRootAgent(agent)

  const restrictVerifyTaskForAgent = (agent: Agent): void => {
    if (!verifyTaskToolReady) return
    if (isVerifyTaskPrincipal(agent)) {
      const dispose = verifyTaskRestrictions.get(agent)
      if (dispose !== undefined) {
        dispose()
        verifyTaskRestrictions.delete(agent)
      }
      return
    }
    if (verifyTaskRestrictions.has(agent)) return
    try {
      const disposer = agent.ctx.tools.restrict({ deny: [VERIFY_TASK_TOOL_NAME] })
      verifyTaskRestrictions.set(agent, disposer)
    } catch {
      try {
        logger.warn('FortisLoop could not hide the verify_task tool from a non-main Agent')
      } catch {
        // Diagnostics are best-effort.
      }
    }
  }

  const applyVerifyTaskRestrictions = (): void => {
    if (!verifyTaskToolReady) return
    try {
      const agents = optionalService<AgentsServiceLike>(ctx, 'agents')
      if (agents === undefined || typeof agents.list !== 'function') return
      for (const agent of agents.list()) restrictVerifyTaskForAgent(agent)
    } catch {
      // Existing agents remain protected by the execution guard.
    }
  }

  const liftVerifyTaskRestrictions = (): void => {
    for (const [agent, disposer] of verifyTaskRestrictions) {
      try {
        disposer()
      } catch {
        // The Agent may already be disposed with its own scope.
      }
      verifyTaskRestrictions.delete(agent)
    }
  }

  /** Raw-managed tool definition; no dsh-tools runtime import and no tools injection in `inject`. */
  const verifyTaskTool: ToolDefinition = {
    name: VERIFY_TASK_TOOL_NAME,
    description: VERIFY_TASK_TOOL_DESCRIPTION,
    parameters: VERIFY_TASK_PARAMETERS,
    output: {
      schema: VERIFY_TASK_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: renderVerifyTaskResultText(value) }],
    },
    async execute(rawArgs, exec): Promise<unknown> {
      const args = validateVerifyTaskArgs(rawArgs)
      const agent = exec.agent
      if (agent === undefined) {
        throw new Error('verify_task requires the calling main root Agent; no approval was issued.')
      }
      // Native direct calls and PTC program calls by the main root Agent are
      // both allowed; the verifier still receives the caller's tools and run
      // permissions. Non-main Agents never reach this body (guard + restrict).
      if (!isVerifyTaskPrincipal(agent)) {
        throw new Error('verify_task is only available to the main root Agent; no approval was issued.')
      }
      if (exec.signal.aborted) {
        throw new Error(
          'verify_task was cancelled before the review started; no verification verdict was issued and no approval was given.',
        )
      }
      if (!accepting || lifecycle.signal.aborted) {
        throw new Error(
          'verify_task is unavailable while FortisLoop is unloading; no verification verdict was issued and no approval was given.',
        )
      }
      if (!resolved.enabled) {
        throw new Error('verify_task did not start (disabled); this is NOT a PASS and no approval was given.')
      }

      const session = agent.session
      const sessionId = String(session.id)
      const callId = String(exec.callId)
      let read: Awaited<ReturnType<typeof readSessionEvents>>
      try {
        read = await readSessionEvents(session as unknown as HostEventSource, exec.signal)
      } catch {
        throw new Error(
          'verify_task could not read the task evidence; no verification verdict was issued and no approval was given.',
        )
      }
      if (read === undefined) {
        throw new Error(
          'verify_task was cancelled before the review started; no verification verdict was issued and no approval was given.',
        )
      }
      const { events, boundarySeq } = read
      const turn = turnForVerifyTaskCall(events, callId)
      if (!Number.isFinite(boundarySeq) || turn === undefined) {
        throw new Error(
          'verify_task could not identify this main-Agent tool call; the review was not started.',
        )
      }

      // Same eligibility gate as a passive stop before publishing anything or
      // consuming shared review budget. A deferred gate is a NOT-STARTED error,
      // never an approval; an unavailable lookup follows the legacy allow+warning.
      const gate = await evaluatePassiveGate(ctx, agent, activeRuns, activeVerifierChildIds, exec.signal)
      if (!accepting || lifecycle.signal.aborted || exec.signal.aborted || !isVerifyTaskPrincipal(agent)) {
        throw new Error(
          'verify_task was cancelled or unloaded before the review started; no verification verdict was issued and no approval was given.',
        )
      }
      if (gate.kind === 'defer') {
        throw new Error(
          `verify_task did not start because other Agent or inbox work is still pending (${gate.reason}); wait for it to settle and call verify_task again. No verdict was issued; this is NOT a PASS and no approval was given.`,
        )
      }
      if (gate.kind === 'unavailable') warnGateUnavailable(gate.reason)
      const seqAt = (): number => {
        try {
          return Number(session.seq)
        } catch {
          return Number.NaN
        }
      }
      if (seqAt() !== boundarySeq) {
        throw new Error(
          'verify_task did not start because the task evidence changed while checking eligibility; call verify_task again for a fresh review. No verdict was issued; this is NOT a PASS.',
        )
      }

      // Observe the workspace at this exact boundary. The reader hashes every
      // included regular file completely (only node_modules is excluded) and
      // fails closed on limits, unreadable entries or concurrent changes.
      const projectRoot = projectRootOf(agent)
      const workspace: WorkspaceState = {
        ...(await readTaskWorkspaceState(events, turn, projectRoot, {
          signal: exec.signal,
          isCurrent: () => seqAt() === boundarySeq,
        })),
        boundarySeq,
      }
      const candidateObservation =
        args.pending_action !== undefined || collectTaskWorkspaceFacts(events, turn)?.executionTool === true
          ? await readCandidateObservation(projectRoot)
          : undefined
      if (
        !accepting ||
        lifecycle.signal.aborted ||
        exec.signal.aborted ||
        !isVerifyTaskPrincipal(agent) ||
        seqAt() !== boundarySeq
      ) {
        throw new Error(
          'verify_task was cancelled or the task evidence changed while reading the workspace; call verify_task again. No verification verdict was issued; this is NOT a PASS.',
        )
      }

      const verifierPlan = await prepareVerifier(agent, exec.signal)
      if (
        !accepting ||
        lifecycle.signal.aborted ||
        exec.signal.aborted ||
        !isVerifyTaskPrincipal(agent) ||
        seqAt() !== boundarySeq
      ) {
        throw new Error(
          'verify_task was cancelled or the task evidence changed while resolving verification settings; call verify_task again. No verification verdict was issued; this is NOT a PASS.',
        )
      }

      const verifierState: { childIds: Set<string> } = { childIds: new Set() }
      const hooks = makeReviewHooks({
        agent,
        sessionId,
        turn,
        boundarySeq,
        signal: exec.signal,
        events,
        projectRoot,
        workspace,
        candidateObservation,
        verifierState,
        verifierPlan,
      })
      const outcomes = finalOutcomes.get(agent)
      const readArtifact = makeArtifactReader(agent)
      const work = controller.handleVerifyTask({
        sessionId,
        callId,
        turn,
        boundarySeq,
        events,
        signal: exec.signal,
        eligible: true,
        waitingQuestions: waitingQuestionsOf(ctx, agent),
        workspace,
        ...(candidateObservation === undefined ? {} : { candidateObservation }),
        ...(args.pending_action === undefined ? {} : { pendingAction: { description: args.pending_action } }),
        ...(projectRoot === undefined ? {} : { projectRoot }),
        ...(outcomes === undefined ? {} : { outcomes }),
        ...(readArtifact === undefined ? {} : { readArtifact }),
        verifierKey: verifierPlan.verifierKey,
        verify: hooks.verify,
        isCurrent: hooks.isCurrent,
      })
      active.add(work)
      try {
        const result = await work
        if (result.kind === 'verdict') {
          if (result.verdict === undefined) {
            throw new Error('verify_task ended without a verdict; no approval was given.')
          }
          return toVerifyTaskResult(result.verdict)
        }
        if (result.kind === 'error') {
          if (result.code === 'stage-inconsistent') {
            throw new Error(
              'verify_task: the verifier requested post-action-only evidence during a pre-action review; unchanged scope will not be retried. This is NOT a PASS and no approval was given.',
            )
          }
          throw new Error(
            `verify_task ended with a verifier error (${result.code ?? 'unknown'}); the work is not verified and no approval was given.`,
          )
        }
        if (result.kind === 'cancelled') {
          throw new Error(
            'verify_task was cancelled or invalidated before a verdict; the work is not verified and no approval was given.',
          )
        }
        if (result.reason === 'budget') {
          throw new Error(
            "verify_task did not run because this turn's verification budget is exhausted. This is NOT a PASS and no approval was given; no further verification is available in this turn.",
          )
        }
        throw new Error(
          `verify_task did not start (${result.reason ?? 'unknown'}); this is NOT a PASS and no approval was given.`,
        )
      } finally {
        active.delete(work)
        // Keep the reserved id known through the async freshness check; only
        // this review's own catalog append may be tolerated.
        for (const childId of verifierState.childIds) activeVerifierChildIds.delete(childId)
      }
    },
  }

  const registerVerifyTaskTool = (): void => {
    try {
      ctx.inject(['tools'], (scope) => {
        scope.effect(() => {
          const disposers: (() => void)[] = []
          const cleanup = (): void => {
            verifyTaskToolReady = false
            liftVerifyTaskRestrictions()
            for (const disposer of disposers.splice(0).reverse()) {
              try {
                disposer()
              } catch {
                // The registry may already be unloading.
              }
            }
          }
          try {
            disposers.push(scope.tools.register(verifyTaskTool))
            disposers.push(
              scope.tools.guard((exec) => {
                if (exec.name !== VERIFY_TASK_TOOL_NAME) return undefined
                if (exec.agent === undefined) {
                  return 'verify_task requires the calling main root Agent.'
                }
                if (!isVerifyTaskPrincipal(exec.agent)) {
                  return 'verify_task is only available to the main root Agent.'
                }
                return undefined
              }),
            )
            verifyTaskToolReady = true
            applyVerifyTaskRestrictions()
            return cleanup
          } catch {
            cleanup()
            return () => undefined
          }
        }, 'fortisloop: verify_task tool')
      })
    } catch {
      // Without a tools service the prompt falls back to the safe pause
      // guidance and never promises a tool that is not registered.
    }
  }

  ctx.effect(function* () {
    yield ctx.on('agent/turn-stopping', async (payload) => {
      // Disabled keeps the exact legacy path: no gate query, warning, or work.
      if (!accepting || lifecycle.signal.aborted || !resolved.enabled) return
      const work = (async (): Promise<void> => {
        try {
          const agent = payload.agent
          if (isChatAgent(ctx, agent)) return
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
          if (!accepting || lifecycle.signal.aborted || payload.signal.aborted || isChatAgent(ctx, agent))
            return
          if (gate.kind === 'defer') return
          if (gate.kind === 'unavailable') warnGateUnavailable(gate.reason)
          const sessionId = String(agent.session.id)
          let read: Awaited<ReturnType<typeof readSessionEvents>>
          try {
            read = await readSessionEvents(agent.session as unknown as HostEventSource, payload.signal)
          } catch {
            if (!accepting || lifecycle.signal.aborted || payload.signal.aborted) return
            controller.reportInternalFailure(sessionId, payload.turn)
            logger.warn('FortisLoop could not read task events for a turn stop; the review did not start')
            return
          }
          if (read === undefined) return
          const { events, boundarySeq } = read
          const outcomes = finalOutcomes.get(agent)
          const readArtifact = makeArtifactReader(agent)
          const projectRoot = projectRootOf(agent)
          const seqNow = (): number => {
            try {
              return Number(agent.session.seq)
            } catch {
              return Number.NaN
            }
          }
          const workspace: WorkspaceState = {
            ...(await readTaskWorkspaceState(events, payload.turn, projectRoot, {
              signal: payload.signal,
              isCurrent: () => seqNow() === boundarySeq,
            })),
            boundarySeq,
          }
          const candidateObservation =
            collectTaskWorkspaceFacts(events, payload.turn)?.executionTool === true
              ? await readCandidateObservation(projectRoot)
              : undefined
          if (
            !accepting ||
            lifecycle.signal.aborted ||
            payload.signal.aborted ||
            isChatAgent(ctx, agent) ||
            seqNow() !== boundarySeq
          ) {
            return
          }
          const verifierPlan = await prepareVerifier(agent, payload.signal)
          if (
            !accepting ||
            lifecycle.signal.aborted ||
            payload.signal.aborted ||
            isChatAgent(ctx, agent) ||
            seqNow() !== boundarySeq
          ) {
            return
          }
          const verifierState: { childIds: Set<string> } = { childIds: new Set() }
          const hooks = makeReviewHooks({
            agent,
            sessionId,
            turn: payload.turn,
            boundarySeq,
            signal: payload.signal,
            events,
            projectRoot,
            workspace,
            candidateObservation,
            verifierState,
            verifierPlan,
          })
          try {
            await controller.handleTurnStopping({
              sessionId,
              turn: payload.turn,
              boundarySeq,
              events,
              signal: payload.signal,
              eligible: true,
              waitingQuestions: waitingQuestionsOf(ctx, agent),
              workspace,
              ...(candidateObservation === undefined ? {} : { candidateObservation }),
              ...(projectRoot === undefined ? {} : { projectRoot }),
              ...(outcomes === undefined ? {} : { outcomes }),
              ...(readArtifact === undefined ? {} : { readArtifact }),
              verifierKey: verifierPlan.verifierKey,
              verify: hooks.verify,
              steer: (text) => {
                if (!accepting || lifecycle.signal.aborted) {
                  throw new Error('fortisloop: plugin is unloading')
                }
                if (!resolved.enabled || isChatAgent(ctx, agent)) return
                agent.steer(makeSteerMessage(text))
              },
              isCurrent: hooks.isCurrent,
            })
          } finally {
            // Keep the reserved id known through the async freshness check;
            // only this review's own catalog append may be tolerated.
            for (const childId of verifierState.childIds) activeVerifierChildIds.delete(childId)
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
        if (exec.agent !== undefined && isChatAgent(ctx, exec.agent)) return
        recordFinalOutcome(exec.agent, exec.callId, result)
      } catch {
        // Observation only: a malformed final value must not affect tool dispatch.
      }
    })

    yield ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      if (isChatAgent(ctx, agent)) return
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
      // SessionEvent is merge-extensible; PTC dispatch event types are supplied
      // by the PTC registry at runtime and may not be in these static types.
      const eventType = String(event.type)
      const data = asRecord(event.data)
      const sessionId = String(session.id)
      if (eventType === 'agent-preset/selected') {
        controller.invalidateInFlight(sessionId, 'fortisloop: agent preset changed')
        const agent = optionalService<AgentsServiceLike>(ctx, 'agents')?.get?.(sessionId)
        if (agent !== undefined) restrictVerifyTaskForAgent(agent)
      }
      const eventAgent = optionalService<AgentsServiceLike>(ctx, 'agents')?.get?.(sessionId)
      if (isChatSession(ctx, session, eventAgent)) return
      try {
        const ownVerifierCatalog =
          eventType === 'subagent/catalog' && activeVerifierChildIds.has(String(data?.['childId'] ?? ''))
        const resultCallId = (() => {
          if (eventType !== 'tool/result') return undefined
          const message = asRecord(data?.['message'])
          return typeof message?.['toolCallId'] === 'string' ? message['toolCallId'] : undefined
        })()
        // A concurrent verify_task request (or its result) may join an
        // in-flight review; it contributes no work evidence and must not
        // invalidate that review. Every other root event remains evidence-change.
        const verificationControl =
          (eventType === 'tool/call' && data?.['name'] === VERIFY_TASK_TOOL_NAME) ||
          ((eventType === 'tool/ptc-dispatch-start' || eventType === 'tool/ptc-dispatch') &&
            data?.['name'] === VERIFY_TASK_TOOL_NAME) ||
          (resultCallId !== undefined && verifyTaskCallIds.has(resultCallId))
        if (!ownVerifierCatalog && !verificationControl) controller.invalidateInFlight(sessionId)
      } catch {
        // A failed invalidation check must not disrupt Session event handling.
      }
      if (eventType === 'tool/call') {
        if (data?.['name'] === VERIFY_TASK_TOOL_NAME && typeof data['callId'] === 'string') {
          verifyTaskCallIds.add(data['callId'])
        }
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
      if (eventType === 'tool/ptc-dispatch-start' || eventType === 'tool/ptc-dispatch') {
        if (data?.['name'] === VERIFY_TASK_TOOL_NAME && typeof data['subCallId'] === 'string') {
          if (eventType === 'tool/ptc-dispatch-start') verifyTaskCallIds.add(data['subCallId'])
          else verifyTaskCallIds.delete(data['subCallId'])
        }
        return
      }
      if (eventType === 'tool/result') {
        const message = asRecord(data?.['message'])
        const callId = typeof message?.['toolCallId'] === 'string' ? message['toolCallId'] : undefined
        if (callId !== undefined) verifyTaskCallIds.delete(callId)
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
      if (eventType === 'turn/start') {
        controller.handleTurnStart(sessionId, turn)
        usageBaselines.set(`${sessionId}:${turn}`, readSessionUsage(ctx, session))
      } else if (eventType === 'turn/end') {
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

    yield ctx.on('agent/created', ({ agent }) => {
      // New non-main Agents (subagents, side sessions, verifier children) must
      // not see or call the control tool. Deny only that one name so every
      // other inherited tool and run permission remains unchanged.
      restrictVerifyTaskForAgent(agent)
      return undefined
    })

    yield ctx.on('agent/disposed', ({ agent }) => {
      const sessionId = String(agent.session.id)
      askUserCalls.delete(sessionId)
      verifyTaskRestrictions.delete(agent)
      knownVerifierChildIdsBySession.delete(sessionId)
      controller.handleSessionDisposed(sessionId)
    })

    yield ctx.on('session/disposed', (session) => {
      const sessionId = String(session.id)
      askUserCalls.delete(sessionId)
      knownVerifierChildIdsBySession.delete(sessionId)
      controller.handleSessionDisposed(sessionId)
    })

    yield async () => {
      accepting = false
      verifyTaskToolReady = false
      liftVerifyTaskRestrictions()
      verifyTaskCallIds.clear()
      lifecycle.abort(new Error('fortisloop: plugin unloaded'))
      controller.dispose()
      await Promise.allSettled([...active])
      // A live/reserved verifier keeps its scope isolation until its activation
      // is disposed; only then release helper listeners and pending reservations.
      verifierIsolation?.dispose()
      knownVerifierChildIdsBySession.clear()
    }
  }, 'fortisloop lifecycle')

  registerStatusRoute(ctx, controller)
  registerVerifyTaskTool()
  registerVerifyTaskPrompt(
    ctx,
    () => verifyTaskToolReady,
    () => resolved.enabled,
  )
}
