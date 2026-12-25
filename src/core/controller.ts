/**
 * Task-level state machine: review budgets, deduplication, cancellation,
 * stale-result discard, publication, and bounded steering attempts.
 *
 * The controller is host-agnostic. Each turn supplies a `verify` closure and
 * a `steer` closure; lifecycle signals arrive as plain method calls from the
 * thin DSH adapter.
 */

import { buildEvidenceSnapshot, isTruncatedTurn } from './evidence.js'
import { renderSteerMessage } from './steer.js'
import type {
  ActivityReporter,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  LogEntry,
  PublicStatus,
  ReviewPhase,
  StatusActivity,
  TestSummary,
  UnverifiedCode,
  VerifyResult,
} from './types.js'
import { testSummaryForPass, verdictDetail } from './verdict.js'
import type { ResolvedConfig } from './config.js'

/** Total independent verification requests for one task; the initial review counts as round 1. */
export const MAX_REVIEWS_PER_TASK = 8
/** Every revise except the last of the eight review rounds can send one gap steer. */
export const MAX_STEERS_PER_TASK = MAX_REVIEWS_PER_TASK - 1
/** In-memory history bound for per-turn reply rows in one session. */
export const MAX_RETAINED_STATUSES_PER_SESSION = 32
/** Most concrete activity rows shown under one reviewing/remediating group. */
export const MAX_STATUS_ACTIVITIES = 64
const IN_PROGRESS: readonly ReviewPhase[] = ['reviewing', 'remediating']

export interface TurnStoppingInput {
  sessionId: string
  turn: number
  boundarySeq: number
  events: readonly EventLike[]
  signal: AbortSignal
  /** False for subagents, side conversations, and other non-main sessions. */
  eligible: boolean
  outcomes?: ReadonlyMap<string, FinalToolOutcome> | undefined
  verify: (
    snapshot: EvidenceSnapshot,
    signal: AbortSignal,
    timeoutMs: number,
    report: ActivityReporter,
  ) => Promise<VerifyResult>
  steer: (text: string, report: ActivityReporter) => void
  /** Optional final freshness check; the adapter supplies the Agent/session identity check. */
  isCurrent?: (() => boolean) | undefined
}

export interface ControllerDeps {
  config: ResolvedConfig
  log?: ((entry: LogEntry) => void) | undefined
}

function recordActivity(activities: StatusActivity[], activity: StatusActivity): void {
  const index =
    activity.id === undefined ? -1 : activities.findIndex((existing) => existing.id === activity.id)
  if (index >= 0) {
    activities[index] = { ...activity }
    return
  }
  if (activities.length < MAX_STATUS_ACTIVITIES) activities.push({ ...activity })
}

interface TaskState {
  turn: number
  phase: ReviewPhase
  reviewCount: number
  steerCount: number
  lastBoundarySeq: number
  inFlight: boolean
  invalidated: boolean
  abort: AbortController
}

/**
 * State is isolated by session and turn. A bounded history of per-turn public
 * status transitions is retained per session for the in-reply rows. Latest
 * in-progress statuses clear at turn end, while the published transitions stay
 * in their turn's history; all state clears on session disposal or unload.
 */
export class FortisLoopController {
  private readonly tasks = new Map<string, Map<number, TaskState>>()
  private readonly statuses = new Map<string, Map<number, PublicStatus>>()
  private readonly histories = new Map<string, Map<number, PublicStatus[]>>()
  private disposed = false

  constructor(private readonly deps: ControllerDeps) {}

  /** One turn's status when `turn` is given, otherwise the highest-turn status. */
  statusFor(sessionId: string, turn?: number): PublicStatus | null {
    const sessionStatuses = this.statuses.get(sessionId)
    if (sessionStatuses === undefined) return null
    if (turn !== undefined) {
      const status = sessionStatuses.get(turn)
      return status === undefined ? null : { ...status }
    }
    let latest: PublicStatus | undefined
    for (const status of sessionStatuses.values()) {
      if (latest === undefined || status.turn > latest.turn) latest = status
    }
    return latest === undefined ? null : { ...latest }
  }

  /**
   * Every published status transition for one turn, oldest first. When `turn`
   * is omitted, return the highest-turn history so the route keeps a compatible
   * "latest turn" fallback.
   */
  historyFor(sessionId: string, turn?: number): PublicStatus[] {
    const sessionHistories = this.histories.get(sessionId)
    if (sessionHistories === undefined) return []
    let selected: readonly PublicStatus[] | undefined
    if (turn !== undefined) {
      selected = sessionHistories.get(turn)
    } else {
      let latestTurn: number | undefined
      for (const candidate of sessionHistories.keys()) {
        if (latestTurn === undefined || candidate > latestTurn) latestTurn = candidate
      }
      selected = latestTurn === undefined ? undefined : sessionHistories.get(latestTurn)
    }
    return selected === undefined ? [] : selected.map((status) => ({ ...status }))
  }

  /**
   * Handle one awaited `agent/turn-stopping` notification. The returned
   * promise is the same promise the host awaits; duplicates and terminal
   * states return immediately without issuing another request.
   */
  async handleTurnStopping(input: TurnStoppingInput): Promise<void> {
    if (this.disposed || !this.deps.config.enabled || !input.eligible) return
    if (input.signal.aborted) return
    if (isTruncatedTurn(input.events, input.turn)) return

    let snapshot: EvidenceSnapshot | null
    try {
      snapshot = buildEvidenceSnapshot(input.events, input.turn, input.outcomes)
    } catch {
      return
    }
    if (snapshot === null) return

    let sessionTasks = this.tasks.get(input.sessionId)
    if (sessionTasks === undefined) {
      sessionTasks = new Map()
      this.tasks.set(input.sessionId, sessionTasks)
    }
    let state = sessionTasks.get(input.turn)
    if (state === undefined) {
      state = {
        turn: input.turn,
        phase: 'reviewing',
        reviewCount: 0,
        steerCount: 0,
        lastBoundarySeq: input.boundarySeq,
        inFlight: false,
        invalidated: false,
        abort: new AbortController(),
      }
      sessionTasks.set(input.turn, state)
    } else {
      // A terminal state never reviews again. The same stop boundary is a
      // duplicate; a legitimate re-review only follows a newer step boundary.
      if (state.phase !== 'remediating' || state.inFlight) return
      if (input.boundarySeq <= state.lastBoundarySeq) return
      if (state.reviewCount >= MAX_REVIEWS_PER_TASK) return
      state.lastBoundarySeq = input.boundarySeq
    }

    if (this.tasks.get(input.sessionId)?.get(input.turn) !== state) return
    state.invalidated = false
    state.inFlight = true
    state.phase = 'reviewing'
    state.reviewCount += 1
    const activities: StatusActivity[] = []
    const report = (activity: StatusActivity): void => recordActivity(activities, activity)
    this.publishStatus(input.sessionId, 'reviewing', input.turn, {}, activities)

    const verifySignal = AbortSignal.any([input.signal, state.abort.signal])
    let result: VerifyResult
    try {
      result = await input.verify(snapshot, verifySignal, this.deps.config.timeoutMs, report)
    } catch {
      result =
        verifySignal.aborted || state.invalidated
          ? { kind: 'cancelled' }
          : { kind: 'unverified', code: 'request-failed' }
    }

    // The task may have been replaced, cleared, or disposed while we awaited.
    if (this.disposed) return
    if (this.tasks.get(input.sessionId)?.get(input.turn) !== state) return
    state.inFlight = false

    if (state.invalidated || input.signal.aborted || state.abort.signal.aborted) {
      this.suspendTask(input.sessionId, state)
      return
    }
    if (input.isCurrent !== undefined && !input.isCurrent()) {
      this.suspendTask(input.sessionId, state)
      return
    }
    if (result.kind === 'cancelled') {
      this.suspendTask(input.sessionId, state)
      return
    }

    if (result.kind === 'unverified') {
      this.finishUnverified(input.sessionId, state, result.code)
      return
    }

    const { verdict } = result
    if (verdict.verdict === 'pass') {
      state.phase = 'passed'
      this.publishStatus(input.sessionId, 'passed', state.turn, {
        tests: testSummaryForPass(snapshot),
      })
      return
    }
    if (verdict.verdict === 'blocked') {
      state.phase = 'blocked'
      this.publishStatus(input.sessionId, 'blocked', state.turn, { detail: verdictDetail(verdict) })
      return
    }

    // A revise is actionable only while both the review and steering budgets remain.
    if (state.reviewCount >= MAX_REVIEWS_PER_TASK || state.steerCount >= MAX_STEERS_PER_TASK) {
      state.phase = 'not-passed'
      this.publishStatus(input.sessionId, 'not-passed', state.turn, { detail: verdictDetail(verdict) })
      return
    }

    const repairActivities: StatusActivity[] = []
    const reportRepair = (activity: StatusActivity): void => recordActivity(repairActivities, activity)
    try {
      input.steer(renderSteerMessage(verdict, snapshot.language), reportRepair)
    } catch {
      this.finishUnverified(input.sessionId, state, 'steer-failed')
      return
    }
    state.steerCount += 1
    state.phase = 'remediating'
    this.publishStatus(
      input.sessionId,
      'remediating',
      state.turn,
      { detail: verdictDetail(verdict) },
      repairActivities,
    )
  }

  private finishUnverified(sessionId: string, state: TaskState, code: UnverifiedCode): void {
    state.phase = 'unverified'
    this.publishStatus(sessionId, 'unverified', state.turn, { code })
  }

  /**
   * A stale or invalidated review drops its result and in-progress status but
   * keeps the task's consumed budget counters. The next stop boundary in the
   * same task continues with the remaining 8-review / 7-steer budget instead
   * of receiving a fresh one.
   */
  private suspendTask(sessionId: string, state: TaskState): void {
    state.inFlight = false
    state.invalidated = false
    state.phase = 'remediating'
    // The previous controller was aborted (by user input, the turn signal, or
    // disposal); a fresh one lets a later stop in a still-live task be checked.
    state.abort = new AbortController()
    this.clearInProgressStatus(sessionId, state.turn)
  }

  private publishStatus(
    sessionId: string,
    state: ReviewPhase,
    turn: number,
    extras: { tests?: TestSummary; code?: UnverifiedCode; detail?: string } = {},
    activities?: readonly StatusActivity[],
  ): void {
    const status: PublicStatus = {
      state,
      turn,
      ...(extras.tests === undefined ? {} : { tests: extras.tests }),
      ...(extras.detail === undefined ? {} : { detail: extras.detail }),
      ...(activities === undefined ? {} : { activities }),
    }
    let sessionStatuses = this.statuses.get(sessionId)
    if (sessionStatuses === undefined) {
      sessionStatuses = new Map()
      this.statuses.set(sessionId, sessionStatuses)
    }
    sessionStatuses.set(turn, status)
    let sessionHistories = this.histories.get(sessionId)
    if (sessionHistories === undefined) {
      sessionHistories = new Map()
      this.histories.set(sessionId, sessionHistories)
    }
    const history = sessionHistories.get(turn)
    if (history === undefined) sessionHistories.set(turn, [{ ...status }])
    else history.push({ ...status })
    while (sessionHistories.size > MAX_RETAINED_STATUSES_PER_SESSION) {
      const oldest = sessionHistories.keys().next().value
      if (oldest === undefined) break
      sessionHistories.delete(oldest)
      sessionStatuses.delete(oldest)
    }
    this.deps.log?.({
      event: 'status',
      sessionId,
      turn,
      state,
      ...(extras.tests === undefined ? {} : { tests: extras.tests }),
      ...(extras.code === undefined ? {} : { code: extras.code }),
      ...(extras.detail === undefined ? {} : { detail: extras.detail }),
    })
  }

  private clearInProgressStatus(sessionId: string, turn: number): void {
    const sessionStatuses = this.statuses.get(sessionId)
    if (sessionStatuses === undefined) return
    const status = sessionStatuses.get(turn)
    if (status !== undefined && IN_PROGRESS.includes(status.state)) sessionStatuses.delete(turn)
    if (sessionStatuses.size === 0) this.statuses.delete(sessionId)
  }

  /** Abort and drop stale tasks from older turns; keep their terminal status rows. */
  handleTurnStart(sessionId: string, turn: number): void {
    if (this.disposed) return
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks === undefined) return
    for (const [taskTurn, task] of sessionTasks) {
      if (taskTurn >= turn) continue
      task.invalidated = true
      task.abort.abort(new Error('fortisloop: turn ended'))
      this.clearInProgressStatus(sessionId, taskTurn)
      sessionTasks.delete(taskTurn)
    }
    if (sessionTasks.size === 0) this.tasks.delete(sessionId)
  }

  /** Drop one completed/aborted turn's budget state and remove only its unfinished status. */
  handleTurnEnd(sessionId: string, turn: number): void {
    const sessionTasks = this.tasks.get(sessionId)
    const task = sessionTasks?.get(turn)
    if (task !== undefined) {
      if (task.inFlight) {
        task.invalidated = true
        task.abort.abort(new Error('fortisloop: turn ended'))
      }
      sessionTasks?.delete(turn)
      if (sessionTasks?.size === 0) this.tasks.delete(sessionId)
    }
    this.clearInProgressStatus(sessionId, turn)
  }

  /** A real user message invalidated in-flight work; discard its stale result. */
  handleUserInput(sessionId: string): void {
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks === undefined) return
    for (const task of sessionTasks.values()) {
      if (!task.inFlight || task.invalidated) continue
      task.invalidated = true
      task.abort.abort(new Error('fortisloop: user input changed'))
    }
  }

  /** The agent/session was disposed; nothing from its in-flight work may apply. */
  handleSessionDisposed(sessionId: string): void {
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks !== undefined) {
      for (const task of sessionTasks.values()) {
        task.invalidated = true
        task.abort.abort(new Error('fortisloop: session disposed'))
      }
      this.tasks.delete(sessionId)
    }
    this.statuses.delete(sessionId)
    this.histories.delete(sessionId)
  }

  /** Plugin unload: cancel every in-flight request, clear all task and status state. */
  dispose(): void {
    this.disposed = true
    for (const sessionId of [...this.tasks.keys()]) this.handleSessionDisposed(sessionId)
    this.statuses.clear()
    this.histories.clear()
  }
}
