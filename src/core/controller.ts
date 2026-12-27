/**
 * Task-level state machine for the independent verification protocol:
 * five business verdicts, plugin-side ERROR, bounded remediation/recheck,
 * clarification waiting, deduplication, cancellation, and status history.
 *
 * The controller is host-agnostic. Each stop supplies a `verify` closure and
 * lifecycle inputs; the adapter supplies a `steer` callback and the host's
 * currently waiting user-question texts.
 */

import {
  clarificationKey,
  dedupeClarifications,
  formatVerificationFeedback,
  isFeedbackVerdict,
  publicDetailForError,
  publicDetailForResult,
} from './feedback.js'
import { buildEvidenceSnapshot, isContinuationRequirementText, isTruncatedTurn } from './evidence.js'
import type {
  ActivityReporter,
  ArtifactReader,
  Clarification,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  Language,
  LogEntry,
  PublicStatus,
  ReviewErrorCode,
  ReviewPhase,
  StatusActivity,
  VerificationResult,
  VerifyResult,
} from './types.js'
import type { ResolvedConfig } from './config.js'

/** Default independent verification attempts per task: up to eight checks. */
export const MAX_REVIEWS_PER_TASK = 8
/** Every failed review except the last of the eight rounds can send one remediation steer. */
export const MAX_STEERS_PER_TASK = MAX_REVIEWS_PER_TASK - 1 // 7
/** In-memory history bound for per-turn reply rows in one session. */
export const MAX_RETAINED_STATUSES_PER_SESSION = 32
/** Most concrete activity rows shown under one verification group. */
export const MAX_STATUS_ACTIVITIES = 64

export interface TurnStoppingInput {
  sessionId: string
  turn: number
  boundarySeq: number
  events: readonly EventLike[]
  signal: AbortSignal
  /** False for subagents, side conversations, and other non-main sessions. */
  eligible: boolean
  outcomes?: ReadonlyMap<string, FinalToolOutcome> | undefined
  /** Questions the host confirms are currently being asked and awaited by the main Agent. */
  waitingQuestions?: readonly string[] | undefined
  /** Optional read-only file-content reader used only for task-scoped change artifacts. */
  readArtifact?: ArtifactReader | undefined
  verify: (snapshot: EvidenceSnapshot, signal: AbortSignal, report: ActivityReporter) => Promise<VerifyResult>
  steer: (text: string) => void
  /** Optional final freshness check; the adapter supplies the Agent/session identity check. */
  isCurrent?: (() => boolean | Promise<boolean>) | undefined
}

/** Source hint supplied by the Host when a real user input arrives. */
export interface UserInputHint {
  text?: string
  source?: string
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
  reviewCount: number
  steerCount: number
  lastBoundarySeq: number
  inFlight: boolean
  invalidated: boolean
  /** A prior review asked for INCOMPLETE/UNVERIFIED; a later stop may recheck. */
  awaitingNextReview: boolean
  /** A clarification feedback was sent; stops pass until a real user answer arrives. */
  awaitingUser: boolean
  abort: AbortController
}

/** Per-session clarification memory: asked/pending/answered keys survive turn boundaries. */
interface ClarificationState {
  pending: Clarification[]
  answered: Set<string>
  awaitingUser: boolean
  userResponded: boolean
  /** Turns containing ordinary user answers in the current clarification chain. */
  answerTurns: Set<number>
}

/**
 * State is isolated by session and turn. Budgets reset for a new turn after a
 * valid user answer; clarification memory stays in the session until the task
 * completes, a new task starts, or the session/plugin is disposed.
 */
export class FortisLoopController {
  private readonly tasks = new Map<string, Map<number, TaskState>>()
  private readonly statuses = new Map<string, Map<number, PublicStatus>>()
  private readonly histories = new Map<string, Map<number, PublicStatus[]>>()
  private readonly clarifications = new Map<string, ClarificationState>()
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
    // A host-confirmed pending user question means the main Agent is already
    // waiting for the human. Yield now: no verification, no duplicate question.
    if ((input.waitingQuestions?.length ?? 0) > 0) return

    const sessionClarification = this.ensureClarification(input.sessionId)
    if (
      sessionClarification.pending.length > 0 &&
      !sessionClarification.userResponded &&
      sessionClarification.awaitingUser
    ) {
      return
    }

    let snapshot: EvidenceSnapshot | null
    try {
      const answeredPending = sessionClarification.pending.length > 0 && sessionClarification.userResponded
      if (answeredPending) sessionClarification.answerTurns.add(input.turn)
      snapshot = buildEvidenceSnapshot(input.events, input.turn, input.outcomes, {
        ...(answeredPending ? { continuationTurns: [...sessionClarification.answerTurns] } : {}),
        ...(input.readArtifact === undefined ? {} : { readArtifact: input.readArtifact }),
      })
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
        reviewCount: 0,
        steerCount: 0,
        lastBoundarySeq: input.boundarySeq,
        inFlight: false,
        invalidated: false,
        awaitingNextReview: true,
        awaitingUser: false,
        abort: new AbortController(),
      }
      sessionTasks.set(input.turn, state)
    } else {
      if (state.inFlight || state.invalidated) return
      if (input.boundarySeq <= state.lastBoundarySeq) return
      if (state.awaitingUser) {
        if (!sessionClarification.userResponded) return
        state.awaitingUser = false
      } else if (!state.awaitingNextReview) {
        return
      }
      if (state.reviewCount >= MAX_REVIEWS_PER_TASK) return
      state.lastBoundarySeq = input.boundarySeq
    }

    state.invalidated = false
    state.inFlight = true
    state.reviewCount += 1
    const attempt = state.reviewCount
    const activities: StatusActivity[] = []
    const report = (activity: StatusActivity): void => recordActivity(activities, activity)
    this.publishStatus(input.sessionId, 'reviewing', input.turn, {}, activities)

    const verifySignal = AbortSignal.any([input.signal, state.abort.signal])
    const priorClarifications =
      sessionClarification.pending.length > 0 ? sessionClarification.pending : undefined
    const verifierSnapshot: EvidenceSnapshot =
      priorClarifications === undefined ? snapshot : { ...snapshot, priorClarifications }
    let result: VerifyResult
    try {
      result = await input.verify(verifierSnapshot, verifySignal, report)
    } catch {
      result =
        verifySignal.aborted || state.invalidated
          ? { kind: 'cancelled' }
          : { kind: 'error', code: 'request-failed' }
    }

    // The task may have been replaced, cleared, or disposed while we awaited.
    if (this.disposed) return
    if (this.tasks.get(input.sessionId)?.get(input.turn) !== state) return

    if (state.invalidated || input.signal.aborted || state.abort.signal.aborted) {
      this.suspendTask(input.sessionId, state)
      return
    }
    let current = true
    if (input.isCurrent !== undefined) {
      try {
        current = await input.isCurrent()
      } catch {
        current = false
      }
    }
    // Keep the task in-flight during the async freshness check so input,
    // disposal, turn changes, or evidence invalidation arriving meanwhile
    // still abort and discard this attempt.
    if (this.disposed) return
    if (this.tasks.get(input.sessionId)?.get(input.turn) !== state) return
    state.inFlight = false
    if (!current || state.invalidated || input.signal.aborted || state.abort.signal.aborted) {
      this.suspendTask(input.sessionId, state)
      return
    }
    if (result.kind === 'cancelled') {
      this.suspendTask(input.sessionId, state)
      return
    }
    if (result.kind === 'error') {
      this.finishError(input.sessionId, state, result.code, snapshot.language)
      return
    }

    const verdict = result.verdict
    if (verdict.verdict === 'PASS') {
      this.completeClarifications(input.sessionId, true)
      state.awaitingNextReview = false
      state.awaitingUser = false
      this.publishStatus(input.sessionId, 'passed', state.turn, {
        detail: publicDetailForResult(verdict, snapshot.language),
      })
      return
    }
    if (verdict.verdict === 'BLOCKED') {
      this.completeClarifications(input.sessionId, true)
      state.awaitingNextReview = false
      state.awaitingUser = false
      this.publishStatus(input.sessionId, 'blocked', state.turn, {
        detail: publicDetailForResult(verdict, snapshot.language),
      })
      return
    }
    if (verdict.verdict === 'NEEDS_CLARIFICATION') {
      this.handleClarificationResult(input, state, verdict, snapshot.language, attempt)
      return
    }

    // INCOMPLETE or UNVERIFIED: clear any prior pending questions; a fresh
    // non-clarification verdict supersedes them. Resolved answers are remembered
    // only for this session's dedupe memory.
    this.completeClarifications(input.sessionId, false)
    state.awaitingUser = false
    const verdictState: ReviewPhase = verdict.verdict === 'INCOMPLETE' ? 'incomplete' : 'unverified'
    const detail = publicDetailForResult(verdict, snapshot.language)
    const canFeedback = state.reviewCount < MAX_REVIEWS_PER_TASK && state.steerCount < MAX_STEERS_PER_TASK
    if (canFeedback && isFeedbackVerdict(verdict.verdict)) {
      let feedback: string
      try {
        feedback = formatVerificationFeedback(verdict, attempt, MAX_REVIEWS_PER_TASK, snapshot.language) ?? ''
      } catch {
        this.finishError(input.sessionId, state, 'steer-failed', snapshot.language)
        return
      }
      try {
        input.steer(feedback)
      } catch {
        this.finishError(input.sessionId, state, 'steer-failed', snapshot.language)
        return
      }
      state.steerCount += 1
      state.awaitingNextReview = true
    } else {
      state.awaitingNextReview = false
    }
    this.publishStatus(input.sessionId, verdictState, state.turn, { detail })
    return
  }

  /** Handle a validated NEEDS_CLARIFICATION result: ask at most once, then yield. */
  private handleClarificationResult(
    input: TurnStoppingInput,
    state: TaskState,
    verdict: VerificationResult,
    language: Language,
    attempt: number,
  ): void {
    const ledger = this.ensureClarification(input.sessionId)
    const incoming = dedupeClarifications(verdict.clarifications)
    const newKeys = new Set(incoming.map((item) => clarificationKey(item)))
    if (ledger.userResponded) {
      const previousKeys = new Set(ledger.pending.map((item) => clarificationKey(item)))
      // If the verifier returns the exact same pending batch after a real
      // user answer, those questions were the ones just answered; do not ask
      // them again. A narrowed batch (a proper subset) is the partial-answer
      // signal and its remaining items must be kept.
      const unchangedBatch =
        previousKeys.size > 0 &&
        previousKeys.size === newKeys.size &&
        [...previousKeys].every((key) => newKeys.has(key))
      if (unchangedBatch) {
        for (const key of previousKeys) ledger.answered.add(key)
      } else {
        for (const previous of ledger.pending) {
          if (!newKeys.has(clarificationKey(previous))) ledger.answered.add(clarificationKey(previous))
        }
      }
    }
    const clarifications = incoming.filter((item) => !ledger.answered.has(clarificationKey(item)))
    ledger.pending = clarifications
    ledger.awaitingUser = clarifications.length > 0
    ledger.userResponded = false
    state.awaitingUser = clarifications.length > 0
    state.awaitingNextReview = false

    // Publish the user-facing state before any injection so the question is
    // visible through the existing channel even if the main Agent never asks.
    const filtered: VerificationResult = { ...verdict, clarifications }
    this.publishStatus(input.sessionId, 'needs-clarification', state.turn, {
      detail: publicDetailForResult(filtered, language),
    })

    if (clarifications.length === 0) {
      ledger.answerTurns.clear()
      return
    }
    // The host may already be waiting on a user question. Never inject a
    // duplicate; the pending ledger remains for a later answer or recheck.
    if ((input.waitingQuestions?.length ?? 0) > 0) return
    let feedback: string
    try {
      feedback = formatVerificationFeedback(filtered, attempt, MAX_REVIEWS_PER_TASK, language) ?? ''
    } catch {
      this.finishError(input.sessionId, state, 'steer-failed', language)
      return
    }
    try {
      input.steer(feedback)
    } catch {
      this.finishError(input.sessionId, state, 'steer-failed', language)
    }
  }

  private finishError(sessionId: string, state: TaskState, code: ReviewErrorCode, language: Language): void {
    state.awaitingNextReview = false
    state.awaitingUser = false
    this.publishStatus(sessionId, 'error', state.turn, {
      code,
      detail: publicDetailForError(code, language),
    })
  }

  private ensureClarification(sessionId: string): ClarificationState {
    let ledger = this.clarifications.get(sessionId)
    if (ledger === undefined) {
      ledger = {
        pending: [],
        answered: new Set(),
        awaitingUser: false,
        userResponded: false,
        answerTurns: new Set(),
      }
      this.clarifications.set(sessionId, ledger)
    }
    return ledger
  }

  /** Move past pending clarification questions. A completed task clears dedupe memory too. */
  private completeClarifications(sessionId: string, completedTask: boolean): void {
    const ledger = this.ensureClarification(sessionId)
    if (ledger.userResponded) {
      for (const pending of ledger.pending) ledger.answered.add(clarificationKey(pending))
    }
    ledger.pending = []
    ledger.awaitingUser = false
    ledger.userResponded = false
    ledger.answerTurns.clear()
    if (completedTask) ledger.answered.clear()
  }

  /**
   * A stale or invalidated review drops its result and in-progress status but
   * keeps the task's consumed budget counters. A later stop boundary in the
   * same task may continue with the remaining budget.
   */
  private suspendTask(sessionId: string, state: TaskState): void {
    state.inFlight = false
    state.invalidated = false
    state.awaitingUser = false
    state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
    state.abort = new AbortController()
    this.clearInProgressStatus(sessionId, state.turn)
  }

  private publishStatus(
    sessionId: string,
    state: ReviewPhase,
    turn: number,
    extras: { code?: ReviewErrorCode; detail?: string } = {},
    activities?: readonly StatusActivity[],
  ): void {
    const status: PublicStatus = {
      state,
      turn,
      ...(extras.detail === undefined ? {} : { detail: extras.detail }),
      ...(extras.code === undefined ? {} : { code: extras.code }),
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
      const oldest = sessionHistories.keys().next().value as number
      sessionHistories.delete(oldest)
      sessionStatuses.delete(oldest)
    }
    // Logs contain only lifecycle facts and codes. Model-generated summaries,
    // questions, evidence text, secrets and the raw response never reach logs.
    this.deps.log?.({
      event: 'status',
      sessionId,
      turn,
      state,
      ...(extras.code === undefined ? {} : { code: extras.code }),
    })
  }

  private clearInProgressStatus(sessionId: string, turn: number): void {
    const sessionStatuses = this.statuses.get(sessionId)
    if (sessionStatuses === undefined) return
    const status = sessionStatuses.get(turn)
    if (status !== undefined && status.state === 'reviewing') sessionStatuses.delete(turn)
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

  /**
   * A genuine user request can start a new task even in the middle of an old
   * clarification wait. Continuation/answer messages (including direct option
   * choices) keep the clarification memory; an unmarked standalone request
   * clears old pending/answered/waiting state and starts with fresh budgets.
   */
  private startsNewTask(ledger: ClarificationState, text: string): boolean {
    const trimmed = text.trim()
    if (trimmed.length === 0) return false
    if (isContinuationRequirementText(trimmed)) return false
    const clauses = trimmed
      .split(/[，,。；;\n]/)
      .map((clause) => clause.trim())
      .filter((clause) => clause.length > 0)
    const requestVerb =
      /(修复|修好|实现|重构|调试|添加|删除|移除|创建|编写|生成|分析|解释|翻译|导出|部署|安装|修改|更新|排查|整理|设计|撰写|改写|写|创作|总结|回答|查询|运行|执行|测试|\bfix\b|\bimplement\b|\bcreate\b|\bwrite\b|\banaly[sz]e\b|\bexplain\b|\btranslate\b|\bexport\b|\bdeploy\b|\bmodify\b|\bupdate\b|\badd\b|\bremove\b|\brun\b|\btest\b)/i
    const requestPrefix = /^(?:请|麻烦|帮我|帮忙|给我|please\b|can you\b|could you\b|i (?:need|want)\b)/i
    const firstClause = clauses[0] ?? trimmed
    // A short leading answer followed by a refinement ("JSON，只导出本月")
    // is still an answer to the pending question, not a new task.
    if (
      clauses.length > 1 &&
      firstClause.length <= 20 &&
      !requestVerb.test(firstClause) &&
      clauses.slice(1).some((clause) => isContinuationRequirementText(clause))
    ) {
      return false
    }
    // An answer to a pending clarification may itself read like a request
    // ("请用英文表头"). Keep such short answer-style wording as continuation.
    if (
      ledger.pending.length > 0 &&
      trimmed.length <= 40 &&
      /^(?:请|麻烦|帮我)?(?:用|使用|保留|改成|改为|改回|换成)/.test(trimmed)
    ) {
      return false
    }
    // A bare request prefix ("请...") is not enough to start a new task: a
    // substantive request action is required.
    if (!requestVerb.test(trimmed)) return false
    const lower = trimmed.toLowerCase()
    const startsWithPendingOption = ledger.pending.some((question) =>
      question.options.some((option) => {
        const label = option.trim().toLowerCase()
        return label.length > 1 && lower.startsWith(label)
      }),
    )
    const containsPendingOption = ledger.pending.some((question) =>
      question.options.some((option) => {
        const label = option.trim().toLowerCase()
        return label.length > 1 && lower.includes(label)
      }),
    )
    if (containsPendingOption && trimmed.length <= 24) return false
    if (startsWithPendingOption && !requestPrefix.test(trimmed) && trimmed.length <= 24) return false
    return true
  }

  private abortAndDropTasks(sessionId: string, message: string): void {
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks === undefined) return
    for (const [turn, task] of sessionTasks) {
      task.invalidated = true
      task.abort.abort(new Error(message))
      this.clearInProgressStatus(sessionId, turn)
    }
    this.tasks.delete(sessionId)
  }

  /** Clear old pending/answered/waiting clarification state on task switch or cancellation. */
  private clearTaskClarifications(sessionId: string): void {
    this.clarifications.delete(sessionId)
    this.abortAndDropTasks(sessionId, 'fortisloop: task switched or cancelled')
  }

  /** Host cancellation signal without a turn completion (also called from handleTurnEnd). */
  handleTaskCancelled(sessionId: string): void {
    if (this.disposed) return
    this.clearTaskClarifications(sessionId)
  }

  /**
   * Drop one turn's budget state and remove only its unfinished status. A
   * cancelled/failed turn (`reason` present and not `completed`) also clears
   * old clarification memory so stale questions never reach a later task.
   */
  handleTurnEnd(sessionId: string, turn: number, reason?: string): void {
    if (reason !== undefined && reason !== 'completed') {
      this.clearTaskClarifications(sessionId)
      this.clearInProgressStatus(sessionId, turn)
      return
    }
    const sessionTasks = this.tasks.get(sessionId)
    const task = sessionTasks?.get(turn)
    if (task !== undefined) {
      if (task.inFlight) {
        task.invalidated = true
        task.abort.abort(new Error('fortisloop: turn ended'))
      }
      // A pending clarification survives into the next turn so the user's
      // answer can be merged with the original requirement. Non-clarification
      // tasks simply drop their per-turn state.
      if (task.inFlight) {
        this.suspendTask(sessionId, task)
      }
      sessionTasks?.delete(turn)
      if (sessionTasks?.size === 0) this.tasks.delete(sessionId)
    }
    this.clearInProgressStatus(sessionId, turn)
  }

  /** A real user message (or a host user-question reply) invalidates in-flight work and answers pending questions. */
  handleUserInput(sessionId: string, input?: UserInputHint): void {
    if (input?.source === 'user' && typeof input.text === 'string') {
      const existing = this.clarifications.get(sessionId)
      const hasMemory =
        existing !== undefined &&
        (existing.pending.length > 0 ||
          existing.answered.size > 0 ||
          existing.awaitingUser ||
          existing.userResponded)
      if (existing !== undefined && hasMemory && this.startsNewTask(existing, input.text)) {
        this.clearTaskClarifications(sessionId)
        return
      }
    }
    const ledger = this.clarifications.get(sessionId)
    if (ledger !== undefined && ledger.pending.length > 0) {
      ledger.userResponded = true
      ledger.awaitingUser = false
    }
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
    this.clarifications.delete(sessionId)
  }

  /** Plugin unload: cancel every in-flight request, clear all task and status state. */
  dispose(): void {
    this.disposed = true
    for (const sessionId of [...this.tasks.keys()]) this.handleSessionDisposed(sessionId)
    this.statuses.clear()
    this.histories.clear()
    this.clarifications.clear()
  }

  /**
   * Discard an in-flight review because new main-Agent activity changed its
   * evidence. The review's consumed budget is deliberately retained.
   */
  invalidateInFlight(sessionId: string, reason = 'fortisloop: evidence changed'): void {
    if (this.disposed) return
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks === undefined) return
    for (const task of sessionTasks.values()) {
      if (!task.inFlight || task.invalidated) continue
      task.invalidated = true
      task.abort.abort(new Error(reason))
    }
  }
}
