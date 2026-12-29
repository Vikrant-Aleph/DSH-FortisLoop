/**
 * Task-level state machine for the independent verification protocol:
 * five business verdicts, plugin-side ERROR, bounded remediation/recheck,
 * clarification waiting, deduplication, cancellation, and status history.
 *
 * Both entry points (`handleTurnStopping` and the no-argument `verify_task`
 * tool via `handleVerifyTask`) are thin wrappers over one private
 * `requestReview` pipeline. They share the verifier, prompt, scope, budget,
 * PASS cache, statuses, history, in-flight coalescing and invalidation. Only
 * delivery (steer vs tool result) and diagnostic source metadata differ.
 */

import type { ResolvedConfig } from './config.js'
import {
  ReviewCoordinator,
  ReviewFlight,
  type ReviewActiveWaiter,
  type ReviewInitiator,
  type ReviewWaiterOutcome,
  type RecentPassEntry,
} from './coordinator.js'
import { isContinuationRequirementText, isTruncatedTurn, normalizePendingAction } from './evidence.js'
import { buildVerificationSnapshot, canReusePass } from './evidence-unified.js'
import {
  createPostActionBaseline,
  validatePostActionCorrespondence,
  type PostActionBaseline,
} from './post-action.js'
import {
  clarificationKey,
  dedupeClarifications,
  formatVerificationFeedback,
  isFeedbackVerdict,
  publicDetailForActiveReviewEnded,
  publicDetailForError,
  publicDetailForResult,
} from './feedback.js'
import type {
  ActivityReporter,
  ArtifactReader,
  CandidateObservation,
  Clarification,
  EventLike,
  EvidenceFingerprint,
  EvidencePassBaseline,
  EvidenceSnapshot,
  FinalToolOutcome,
  Language,
  LogEntry,
  PendingActionProposal,
  PendingAction,
  PriorFinding,
  PublicStatus,
  ReviewErrorCode,
  ReviewPhase,
  ReviewScope,
  StatusActivity,
  VerificationResult,
  VerifyResult,
  WorkspaceState,
} from './types.js'

/** Default independent verification attempts per task: up to eight checks. */
export const MAX_REVIEWS_PER_TASK = 8
/** Every failed review except the last of the eight rounds can send one remediation steer. */
export const MAX_STEERS_PER_TASK = MAX_REVIEWS_PER_TASK - 1 // 7
/** In-memory history bound for per-turn reply rows in one session. */
export const MAX_RETAINED_STATUSES_PER_SESSION = 32
/** Most concrete activity rows shown under one verification group. */
export const MAX_STATUS_ACTIVITIES = 64

const ABORTED = Symbol('fortisloop-aborted')

/**
 * Resolve with an abort sentinel as soon as the supplied signal aborts. The
 * losing task promise is always observed so a late verifier rejection cannot
 * become an unhandled rejection after the request already returned.
 */
async function raceWithSignal<T>(task: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  if (signal.aborted) {
    void task.then(
      () => undefined,
      () => undefined,
    )
    return ABORTED
  }
  return await new Promise<T | typeof ABORTED>((resolve, reject) => {
    let settled = false
    const onAbort = (): void => finish(() => resolve(ABORTED))
    const finish = (complete: () => void): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      complete()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    task.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    )
  })
}

interface ReviewInputBase {
  sessionId: string
  turn: number
  boundarySeq: number
  events: readonly EventLike[]
  signal: AbortSignal
  /** False when the Host's equivalent passive gate defers this review. */
  eligible?: boolean | undefined
  outcomes?: ReadonlyMap<string, FinalToolOutcome> | undefined
  /** Questions the host confirms are currently awaited by the main Agent. */
  waitingQuestions?: readonly string[] | undefined
  /** Optional read-only file-content reader used only for task-scoped change artifacts. */
  readArtifact?: ArtifactReader | undefined
  /** Canonical project root (session cwd) for cache isolation. */
  projectRoot?: string | undefined
  /** Reliable workspace observation from the Host; absence disables PASS reuse. */
  workspace?: WorkspaceState | undefined
  /** Legacy pre-execution candidate; unified `scope.stage` replaces it. */
  pendingAction?: PendingActionProposal | PendingAction | undefined
  candidateObservation?: CandidateObservation | undefined
  /** Effective verifier identity; a change invalidates cached PASS without resetting task state. */
  verifierKey?: string | undefined
  verify: (snapshot: EvidenceSnapshot, signal: AbortSignal, report: ActivityReporter) => Promise<VerifyResult>
  /** Optional final freshness check; the adapter supplies the Agent/session identity check. */
  isCurrent?: (() => boolean | Promise<boolean>) | undefined
}

export interface TurnStoppingInput extends ReviewInputBase {
  /** False for subagents, side conversations, and other non-main sessions. */
  eligible: boolean
  steer: (text: string) => void
}

/**
 * Input for one explicit `verify_task` call. The public tool is parameterless;
 * the controller builds the same evidence snapshot as the passive stop hook
 * from the current session events and the adapter's reliable workspace read.
 */
export interface ActionReviewInput extends ReviewInputBase {
  callId: string
}

/** Preferred name for the active entry point input; old callers may use ActionReviewInput. */
export type VerifyTaskInput = ActionReviewInput

/** Why a managed action review did not start. None of these are approvals. */
export type ActionReviewNotStartedReason =
  'disabled' | 'busy' | 'budget' | 'no-snapshot' | 'gate' | 'defer' | 'aborted'

/**
 * Result of the active entry point. Only `verdict` carries a business result;
 * every error, cancellation and not-started result is an `isError` tool call.
 * The tool renders only the five-field verification verdict, never this wrapper.
 */
export type ActionReviewResult =
  | { kind: 'verdict'; verdict: VerificationResult; attempt: number }
  | { kind: 'error'; code: ReviewErrorCode; attempt: number }
  | { kind: 'cancelled'; attempt: number }
  | { kind: 'not-started'; reason: ActionReviewNotStartedReason }

export type VerifyTaskResult = ActionReviewResult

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
  /** Last requirement language seen for this task, for fixed plugin error detail. */
  language?: Language | undefined
  /** A prior verdict allows a later stop to request verification again. */
  awaitingNextReview: boolean
  /** A clarification feedback was sent; stops pass until a real user answer arrives. */
  awaitingUser: boolean
  /** Requirement ids carrying unresolved findings from the preceding review. */
  unresolved?: readonly string[] | undefined
  /** Concrete short findings from the preceding review, in stable order. */
  previousFindings?: readonly PriorFinding[] | undefined
  invalidEvidenceKeys?: Set<string> | undefined
  lastStage?: ReviewScope['stage'] | undefined
  lastReviewProvisional?: boolean | undefined
  postActionBaseline?: PostActionBaseline | undefined
  priorOperations?: NonNullable<EvidenceSnapshot['priorOperations']> | undefined
  priorOperationsOverflow?: boolean | undefined
  incompleteHistoryResults?: Map<string, { verdict: VerificationResult; attempt: number }> | undefined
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

interface FlightArgs {
  flight: ReviewFlight
  input: ActionReviewInput | TurnStoppingInput
  source: ReviewInitiator
  snapshot: EvidenceSnapshot
  verifierSnapshot: EvidenceSnapshot
  report: ActivityReporter
  state: TaskState
  suppressFeedback?: boolean
  boundStableCandidateId?: string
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
  private readonly coordinator = new ReviewCoordinator()
  private readonly flightTasks = new WeakMap<ReviewFlight, TaskState>()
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
   * Passive completion entry point. It is a thin delivery wrapper: the shared
   * request pipeline owns the attempt, and this path only supplies the steer
   * callback used for passive remediation and clarification feedback.
   */
  async handleTurnStopping(input: TurnStoppingInput): Promise<void> {
    await this.requestReview(input, 'completion')
  }

  /**
   * Active `verify_task` entry point. It calls the same request pipeline and
   * returns the tool-facing union; the Host renders only the five-field
   * VerificationResult. No parameterized candidate is required.
   */
  async handleVerifyTask(input: VerifyTaskInput): Promise<VerifyTaskResult> {
    return await this.requestReview(input, 'action')
  }

  /** Backwards-compatible name for the active entry point; no second logic path. */
  async handleActionReview(input: ActionReviewInput): Promise<ActionReviewResult> {
    return await this.handleVerifyTask(input)
  }

  /**
   * Report an unrecoverable plugin-side context failure before any model call
   * starts. This uses the existing request-failed error mechanism: it never
   * produces a verdict or PASS, never steers the main Agent to redo work, does
   * not consume the review budget, and drops only the cached PASS because the
   * current evidence could not be evaluated.
   */
  reportInternalFailure(
    sessionId: string,
    turn: number,
    options: { source?: ReviewInitiator | undefined; callId?: string | undefined } = {},
  ): ActionReviewResult {
    if (this.disposed || !this.deps.config.enabled) return this.skipped('disabled')
    const code: ReviewErrorCode = 'request-failed'
    this.coordinator.forgetPass(sessionId, turn)
    const language = this.tasks.get(sessionId)?.get(turn)?.language ?? 'en'
    const source = options.source ?? 'completion'
    this.publishStatus(sessionId, 'error', turn, {
      code,
      detail: publicDetailForError(code, language),
      ...(source === 'action' && options.callId !== undefined
        ? { trigger: 'action' as const, callId: options.callId }
        : {}),
    })
    return { kind: 'error', code, attempt: 0 }
  }

  private createTaskState(turn: number, boundarySeq: number): TaskState {
    return {
      turn,
      reviewCount: 0,
      steerCount: 0,
      lastBoundarySeq: boundarySeq,
      awaitingNextReview: true,
      awaitingUser: false,
    }
  }

  private skipped(reason: ActionReviewNotStartedReason): ActionReviewResult {
    return { kind: 'not-started', reason }
  }

  /** Status/log source metadata: only the entry point that actually started the attempt. */
  private sourceExtras(flight: ReviewFlight): { trigger?: 'action' | 'completion'; callId?: string } {
    if (flight.initiator !== 'action') return {}
    // Active flights always carry the calling tool id; passive flights return above.
    return { trigger: 'action', callId: flight.callId as string }
  }

  private scopeKeyFor(snapshot: EvidenceSnapshot): string {
    // The unified builder always fills scope and fingerprint. Including the
    // whole fingerprint key keeps same-seq snapshots with different evidence,
    // workspace or focus apart instead of silently coalescing them.
    const scopeKey = ReviewCoordinator.scopeKey(snapshot.scope as ReviewScope)
    // Scope fields alone cannot distinguish two same-seq snapshots whose
    // evidence/workspace actually differ. The fingerprint key covers those
    // reliable factors; without one, fail closed and do not coalesce.
    return `${scopeKey}|fp:${(snapshot.fingerprint as EvidenceFingerprint).key}`
  }

  /** Ignore tool-call boundary bookkeeping while retaining the actual evidence factors. */
  private invalidEvidenceKey(snapshot: EvidenceSnapshot, input: ReviewInputBase): string {
    const fp = snapshot.fingerprint as EvidenceFingerprint
    const scope = snapshot.scope as ReviewScope
    return JSON.stringify([
      scope.taskKey,
      scope.stage,
      scope.operationKey,
      scope.requirementIds,
      fp.requirementRevision,
      fp.evidenceRevision,
      fp.workspace,
      fp.gate,
      fp.verifierKey,
      input.workspace?.reliable,
      input.workspace?.root,
      input.workspace?.fingerprint,
      input.workspace?.files,
      input.candidateObservation,
      snapshot.priorOperations,
    ])
  }

  /**
   * True only when the prior PASS may be reused without running a verifier.
   * A missing/unreliable fingerprint, changed scope/fingerprint factors, or a
   * verifier error all fail closed into a fresh verification.
   */
  private passIsReusable(entry: RecentPassEntry, snapshot: EvidenceSnapshot): boolean {
    return (
      (snapshot.fingerprint as EvidenceFingerprint).cacheable === true &&
      canReusePass(entry.baseline, snapshot).reusable
    )
  }

  /** Await the adapter freshness predicate without letting cancellation hang behind it. */
  private async fresh(input: ActionReviewInput | TurnStoppingInput, signal: AbortSignal): Promise<boolean> {
    const predicate = input.isCurrent
    if (predicate === undefined) return !signal.aborted
    const check = Promise.resolve()
      .then(() => predicate())
      .then(
        (value) => value === true,
        () => false,
      )
    const raced = await raceWithSignal(check, signal)
    return raced !== ABORTED && raced === true
  }

  private unresolvedRequirementIds(
    snapshot: EvidenceSnapshot,
    verdict: VerificationResult,
  ): readonly string[] | undefined {
    const scopeIds = (snapshot.scope as ReviewScope).requirementIds
    if (verdict.issues.length === 0) return undefined
    const unresolved = new Set<string>()
    for (const issue of verdict.issues) {
      if (scopeIds.includes(issue.requirement)) {
        unresolved.add(issue.requirement)
        continue
      }
      const matched = snapshot.requirements?.find(
        (record) =>
          record.id !== undefined &&
          (record.id === issue.requirement || record.text.trim() === issue.requirement.trim()),
      )
      if (matched?.id !== undefined && scopeIds.includes(matched.id)) unresolved.add(matched.id)
    }
    // If the verifier phrased an issue outside the stable ids, fail conservatively
    // and let the recheck focus cover the complete requirement set.
    if (unresolved.size === 0) return [...scopeIds]
    return [...unresolved]
  }

  /**
   * Keep the concrete, already-bounded finding/suggestion text from the last
   * non-PASS verdict so a recheck can lead with unresolved work without
   * turning those findings into new requirements.
   */
  private previousFindingsFor(
    snapshot: EvidenceSnapshot,
    verdict: VerificationResult,
  ): readonly PriorFinding[] | undefined {
    const scopeIds = (snapshot.scope as ReviewScope).requirementIds
    const findings: PriorFinding[] = []
    const seen = new Set<string>()
    for (const issue of verdict.issues) {
      const requirement = issue.requirement.trim()
      const finding = issue.finding.trim()
      const suggestion = issue.suggestion.trim()
      if (requirement.length === 0 || (finding.length === 0 && suggestion.length === 0)) continue
      let requirementId: string | undefined
      if (scopeIds.includes(requirement)) {
        requirementId = requirement
      } else {
        const matched = snapshot.requirements?.find(
          (record) =>
            record.id !== undefined && (record.id === requirement || record.text.trim() === requirement),
        )
        if (matched?.id !== undefined && scopeIds.includes(matched.id)) requirementId = matched.id
      }
      const key = `${requirementId ?? ''}|${requirement}|${issue.type}|${finding}|${suggestion}`
      if (seen.has(key)) continue
      seen.add(key)
      findings.push({
        ...(requirementId === undefined ? {} : { requirementId }),
        requirement,
        finding,
        suggestion,
        type: issue.type,
      })
    }
    return findings.length === 0 ? undefined : findings
  }

  /**
   * One shared request pipeline. `source` only selects delivery and diagnostic
   * metadata; evidence, budget accounting, PASS reuse, coalescing, freshness,
   * invalidation and terminal state are identical for both entry points.
   */
  private async requestReview(
    input: ActionReviewInput | TurnStoppingInput,
    source: ReviewInitiator,
  ): Promise<ActionReviewResult> {
    const passive = source === 'completion'
    if (this.disposed || !this.deps.config.enabled) return this.skipped('disabled')
    if (input.signal.aborted) return this.skipped('aborted')
    if (input.eligible === false) return this.skipped('defer')
    if (isTruncatedTurn(input.events, input.turn)) return this.skipped('gate')
    if ((input.waitingQuestions?.length ?? 0) > 0) return this.skipped('gate')

    // A cache/freshness check or a coalesced flight can change the right move
    // while it is awaited; retry re-evaluates the current facts.
    for (;;) {
      const ledger = this.ensureClarification(input.sessionId)
      // Clarification is a real user decision, not an entry-point strategy.
      // Re-check on every iteration: a flight awaited below may have produced
      // a new question (and an awaiting-user wait) before this pass retries.
      if (ledger.pending.length > 0 && !ledger.userResponded && ledger.awaitingUser) {
        return this.skipped('gate')
      }

      const existingTask = this.tasks.get(input.sessionId)?.get(input.turn)
      const recentPass = this.coordinator.recentPass(input.sessionId, input.turn)
      const answeredPending = ledger.pending.length > 0 && ledger.userResponded
      if (answeredPending) ledger.answerTurns.add(input.turn)

      let snapshot: EvidenceSnapshot | null
      try {
        snapshot = buildVerificationSnapshot({
          events: input.events,
          turn: input.turn,
          boundarySeq: input.boundarySeq,
          ...(input.outcomes === undefined ? {} : { finalOutcomes: input.outcomes }),
          sessionId: input.sessionId,
          ...(input.projectRoot === undefined ? {} : { projectRoot: input.projectRoot }),
          ...(input.workspace === undefined ? {} : { workspace: input.workspace }),
          ...(recentPass === undefined ? {} : { previousPass: recentPass.baseline }),
          ...(existingTask?.unresolved === undefined ? {} : { unresolved: existingTask.unresolved }),
          ...(existingTask?.previousFindings === undefined
            ? {}
            : { previousFindings: existingTask.previousFindings }),
          ...(input.readArtifact === undefined ? {} : { readArtifact: input.readArtifact }),
          ...(input.verifierKey === undefined ? {} : { verifierKey: input.verifierKey }),
          ...(input.pendingAction !== undefined && 'description' in input.pendingAction
            ? { pendingAction: input.pendingAction }
            : {}),
          ...(input.candidateObservation === undefined
            ? {}
            : { candidateObservation: input.candidateObservation }),
          trigger: source,
          ...(answeredPending ? { continuationTurns: [...ledger.answerTurns] } : {}),
        })
        if (snapshot !== null) {
          if (existingTask !== undefined) existingTask.language = snapshot.language
          if (input.pendingAction !== undefined && !('description' in input.pendingAction)) {
            const normalized = normalizePendingAction(input.pendingAction)
            snapshot = normalized === null ? null : { ...snapshot, pendingAction: normalized }
          }
        }
      } catch {
        // A normal null means this turn has no reviewable requirement chain and
        // stays a not-started gate. A thrown builder or malformed input is a
        // plugin-side context failure: never downgrade it to "no snapshot",
        // never PASS, and never steer the main Agent to repair it.
        if (input.signal.aborted) return this.skipped('aborted')
        return this.reportInternalFailure(input.sessionId, input.turn, {
          source,
          ...(source === 'action' ? { callId: (input as ActionReviewInput).callId } : {}),
        })
      }
      if (snapshot === null) return this.skipped('no-snapshot')
      if (existingTask?.priorOperations !== undefined)
        snapshot = { ...snapshot, priorOperations: existingTask.priorOperations }

      const evidenceKey = this.invalidEvidenceKey(snapshot, input)
      const incompleteHistory = existingTask?.incompleteHistoryResults?.get(evidenceKey)
      if (
        snapshot.scope?.stage === 'pre-action' &&
        snapshot.operationHistoryIncomplete === true &&
        incompleteHistory !== undefined
      ) {
        if (
          !(await this.fresh(input, input.signal)) ||
          this.disposed ||
          !this.deps.config.enabled ||
          this.tasks.get(input.sessionId)?.get(input.turn) !== existingTask
        )
          return this.skipped('aborted')
        return { kind: 'verdict', verdict: incompleteHistory.verdict, attempt: incompleteHistory.attempt }
      }
      if (existingTask?.invalidEvidenceKeys?.has(evidenceKey)) {
        return { kind: 'error', code: 'stage-inconsistent', attempt: existingTask.reviewCount }
      }

      const provisional =
        source === 'action' && input.pendingAction === undefined
          ? existingTask?.postActionBaseline
          : undefined
      const priorOperations = existingTask?.priorOperations
      const scopeKey = `${this.scopeKeyFor(snapshot)}|prior:${JSON.stringify(priorOperations ?? [])}:${existingTask?.priorOperationsOverflow === true}${provisional === undefined ? '' : `|provisional-post:${provisional.operationKey}`}${snapshot.scope?.stage === 'pre-action' ? '|pending-pre' : ''}`
      const priorClarifications = ledger.pending.length > 0 ? ledger.pending : undefined
      const verifierSnapshot: EvidenceSnapshot = {
        ...snapshot,
        ...(priorClarifications === undefined ? {} : { priorClarifications }),
        ...(provisional === undefined ? {} : { postActionBaseline: provisional }),
        ...(priorOperations === undefined ? {} : { priorOperations }),
      }

      const flight = this.coordinator.findFlight(input.sessionId, input.turn, scopeKey)
      if (flight !== undefined) {
        if (flight.sealed || flight.finalized || flight.invalidated) {
          return this.skipped('busy')
        }
        if (passive) {
          // Two passive stops are the same delivery channel; the later one yields
          // immediately instead of waiting/duplicating feedback. A passive stop
          // does wait when an active tool attempt is already in flight.
          if (flight.initiator === 'completion') return this.skipped('busy')
          await this.joinPassiveFlight(flight, input as TurnStoppingInput)
          return this.skipped('busy')
        }
        return await this.joinActiveFlight(flight, input as ActionReviewInput)
      }

      // One attempt per session at a time (same-scope attempts were merged above).
      if (this.coordinator.hasFlight(input.sessionId)) {
        const other = this.coordinator
          .flightsInSession(input.sessionId)
          .find((item) => item.turn === input.turn)
        if (
          !passive ||
          other === undefined ||
          (!other.scopeKey.includes('|provisional-post:') && !other.scopeKey.includes('|pending-pre'))
        )
          return this.skipped('busy')
        const released = await raceWithSignal(other.released, input.signal)
        if (released === ABORTED || !(await this.fresh(input, input.signal))) return this.skipped('aborted')
        if (existingTask !== this.tasks.get(input.sessionId)?.get(input.turn)) return this.skipped('aborted')
        continue
      }

      if (passive) {
        if (existingTask !== undefined) {
          // Duplicate/stale stop boundaries and terminal non-recheckable states.
          if (
            input.boundarySeq <= existingTask.lastBoundarySeq &&
            existingTask.lastStage === 'completion' &&
            !existingTask.lastReviewProvisional
          )
            return this.skipped('busy')
          if (existingTask.awaitingUser) {
            // The entry gate above already confirmed that a real user reply
            // exists whenever a pending clarification is still awaited.
            existingTask.awaitingUser = false
          } else if (
            !existingTask.awaitingNextReview &&
            existingTask.lastStage === 'completion' &&
            !existingTask.lastReviewProvisional
          ) {
            return this.skipped('busy')
          }
        }
      }

      const reviewCount = existingTask?.reviewCount ?? 0
      if (reviewCount >= MAX_REVIEWS_PER_TASK) return this.skipped('budget')

      // Recent PASS reuse is budget-free, but never bypasses an exhausted
      // verification budget. The feedback budget is intentionally irrelevant.
      if (
        provisional === undefined &&
        priorOperations === undefined &&
        snapshot.operationHistoryIncomplete !== true &&
        recentPass !== undefined &&
        this.passIsReusable(recentPass, snapshot)
      ) {
        const current = await this.fresh(input, input.signal)
        if (this.disposed || !this.deps.config.enabled) return this.skipped('disabled')
        if (input.signal.aborted) return this.skipped('aborted')
        // After the async freshness check, the cache/task/flight facts may have
        // moved. Re-check them before delivery; otherwise retry the pipeline.
        const stateNow = this.tasks.get(input.sessionId)?.get(input.turn)
        const stillSameTask = existingTask !== undefined && stateNow === existingTask
        if (!stillSameTask) {
          // A removed task means the turn/task ended while the freshness check
          // ran; never start a fresh attempt under that stale request.
          return this.skipped('aborted')
        }
        if (this.coordinator.recentPass(input.sessionId, input.turn) !== recentPass) continue
        if (this.coordinator.hasFlight(input.sessionId)) continue
        if (!current) return this.skipped('gate')
        ;(existingTask as TaskState).lastBoundarySeq = Math.max(
          (existingTask as TaskState).lastBoundarySeq,
          input.boundarySeq,
        )
        return {
          kind: 'verdict',
          verdict: recentPass.resolution.verdict,
          attempt: recentPass.resolution.attempt,
        }
      }

      // Start one real attempt. Budget is charged only here: after gates,
      // cache and coalescing checks, immediately before the verifier is started.
      if (this.disposed || !this.deps.config.enabled) return this.skipped('disabled')
      let sessionTasks = this.tasks.get(input.sessionId)
      if (sessionTasks === undefined) {
        sessionTasks = new Map()
        this.tasks.set(input.sessionId, sessionTasks)
      }
      let state = existingTask
      if (state === undefined) {
        state = this.createTaskState(input.turn, input.boundarySeq)
        state.language = snapshot.language
        sessionTasks.set(input.turn, state)
      }
      state.reviewCount += 1
      state.lastStage = snapshot.scope?.stage
      state.lastReviewProvisional = provisional !== undefined
      state.lastBoundarySeq = Math.max(state.lastBoundarySeq, input.boundarySeq)
      if (passive) state.awaitingUser = false
      const attempt = state.reviewCount
      // Keep a prior PASS baseline cached while the attempt is in flight so a
      // concurrent request builds the same scope/fingerprint and coalesces;
      // every terminal outcome below clears or replaces it before release.

      const activities: StatusActivity[] = []
      const report = (activity: StatusActivity): void => recordActivity(activities, activity)
      const newFlight = new ReviewFlight({
        sessionId: input.sessionId,
        turn: input.turn,
        scopeKey,
        initiator: source,
        ...(source === 'action' ? { callId: (input as ActionReviewInput).callId } : {}),
        attempt,
        language: snapshot.language,
      })
      this.coordinator.registerFlight(newFlight)
      this.flightTasks.set(newFlight, state)
      this.publishStatus(input.sessionId, 'reviewing', input.turn, this.sourceExtras(newFlight), activities)
      return await this.runFlight({
        flight: newFlight,
        input,
        source,
        snapshot,
        verifierSnapshot,
        report,
        state,
      })
    }
  }

  /**
   * Passive stop hook joining an active-started attempt. It waits for the
   * shared outcome (never launching a second verifier) and never delivers a
   * steer for a result another channel owns.
   */
  private async joinPassiveFlight(flight: ReviewFlight, input: TurnStoppingInput): Promise<void> {
    const pre = await this.fresh(input, input.signal)
    if (!pre) return
    const raced = await raceWithSignal(flight.done, input.signal)
    if (raced === ABORTED) return
    // Re-check freshness after the shared result arrives; the passive joiner
    // has no delivery of its own, so a stale result is simply not consumed.
    await this.fresh(input, input.signal)
  }

  /**
   * Active tool call joining any same-scope in-flight attempt. The waiter is
   * attached before the async freshness checks so an attempt made in flight
   * remains mergeable even if the verifier finishes during the check. The
   * confirmation tells a passive initiator whether the tool actually received
   * the shared outcome before that initiator decides to steer.
   */
  private async joinActiveFlight(
    flight: ReviewFlight,
    input: ActionReviewInput,
  ): Promise<ActionReviewResult> {
    const waiter = flight.attachActiveWaiter()
    if (waiter === undefined) return this.skipped('busy')
    const attempt = flight.attempt
    const pre = await this.fresh(input, input.signal)
    if (input.signal.aborted || !pre) {
      waiter.confirm(false)
      return { kind: 'cancelled', attempt }
    }
    const raced = await raceWithSignal(flight.done, input.signal)
    if (raced === ABORTED || raced.kind === 'cancelled') {
      waiter.confirm(false)
      return { kind: 'cancelled', attempt }
    }
    const post = await this.fresh(input, input.signal)
    if (
      input.signal.aborted ||
      !post ||
      flight.invalidated ||
      this.flightTasks.get(flight) !== this.tasks.get(flight.sessionId)?.get(flight.turn)
    ) {
      waiter.confirm(false)
      return { kind: 'cancelled', attempt }
    }
    waiter.confirm(true)
    if (raced.kind === 'error') {
      return { kind: 'error', code: raced.code, attempt: raced.attempt }
    }
    return { kind: 'verdict', verdict: raced.verdict, attempt: raced.attempt }
  }

  /**
   * Ask attached active callers whether they actually received the shared
   * outcome. Only an explicit confirmation suppresses the passive steer; a
   * stale, aborted or cancelled tool caller does not consume the feedback.
   */
  private async activeDeliveryOutcome(
    waiters: readonly ReviewActiveWaiter[],
    input: ActionReviewInput | TurnStoppingInput,
  ): Promise<ReviewWaiterOutcome> {
    if (waiters.length === 0) return 'none'
    const confirmed = Promise.all(waiters.map((waiter) => waiter.confirmed))
    const raced = await raceWithSignal(confirmed, input.signal)
    if (raced === ABORTED) return 'aborted'
    return raced.some(Boolean) ? 'received' : 'none'
  }

  /** Run the actual verifier and apply the shared outcome exactly once. */
  private async runFlight(args: FlightArgs): Promise<ActionReviewResult> {
    const { flight, input, snapshot, verifierSnapshot, report, state } = args
    const attempt = flight.attempt
    try {
      const executionSignal = AbortSignal.any([input.signal, flight.abort.signal])
      let result: VerifyResult
      try {
        const verifyTask = Promise.resolve(input.verify(verifierSnapshot, executionSignal, report))
        const raced = await raceWithSignal(verifyTask, executionSignal)
        result = raced === ABORTED ? { kind: 'cancelled' } : raced
      } catch {
        result =
          executionSignal.aborted || flight.invalidated
            ? { kind: 'cancelled' }
            : { kind: 'error', code: 'request-failed' }
      }

      if (flight.invalidated) return { kind: 'cancelled', attempt }

      // Freshness stays in flight while awaited, so input/invalidation arriving
      // meanwhile discards the candidate result rather than publishing it.
      const current = await this.fresh(input, executionSignal)
      if (flight.invalidated) return { kind: 'cancelled', attempt }
      if (!current || input.signal.aborted || flight.abort.signal.aborted) {
        return this.finishWithoutVerdict(args)
      }
      if (result.kind === 'cancelled') return this.finishWithoutVerdict(args)
      if (
        result.kind === 'verdict' &&
        snapshot.scope?.stage === 'pre-action' &&
        snapshot.operationHistoryIncomplete === true &&
        (result.verdict.verdict === 'PASS' || result.stageInconsistency !== undefined)
      ) {
        const zh = snapshot.language === 'zh'
        const firstRequirementId = snapshot.scope?.requirementIds[0]
        const firstRequirement = snapshot.requirements?.find((item) => item.id === firstRequirementId)
        result = {
          kind: 'verdict',
          verdict: {
            verdict: 'UNVERIFIED',
            summary: zh
              ? '无法确认待执行操作是否已执行。'
              : 'Cannot establish whether the proposed action has already occurred.',
            evidence: [],
            issues: [
              {
                type: 'unverified',
                requirement:
                  firstRequirementId ??
                  firstRequirement?.text ??
                  (zh ? '原任务要求' : 'Original task requirements'),
                finding: zh
                  ? '部分可能产生实际影响的操作记录缺失或不完整，无法确认是否存在对应的先前操作。'
                  : 'Some potentially consequential operation records are missing or incomplete, so a corresponding prior action cannot be ruled out.',
                suggestion: zh
                  ? '先核实相关操作的实际历史和目标；仍无法确认时，向用户说明并等待明确决定。'
                  : 'Establish the relevant operation history and target first; if it remains uncertain, explain the uncertainty and wait for the user’s explicit decision.',
              },
            ],
            clarifications: [],
          },
        }
        state.incompleteHistoryResults ??= new Map()
        state.incompleteHistoryResults.set(this.invalidEvidenceKey(snapshot, input), {
          verdict: result.verdict,
          attempt: state.reviewCount,
        })
      }
      if (result.kind === 'verdict' && result.stageInconsistency !== undefined) {
        const signal = result.stageInconsistency
        const pending = snapshot.pendingAction
        const requirement = snapshot.requirements?.find((item) => item.id === signal.requirementId)
        const grounded =
          snapshot.scope?.stage === 'pre-action' &&
          pending !== undefined &&
          'description' in pending &&
          signal.kind === 'pending-action-deferral' &&
          signal.operationKey === snapshot.scope.operationKey &&
          snapshot.scope.requirementIds.includes(signal.requirementId) &&
          (result.verdict.verdict === 'INCOMPLETE' || result.verdict.verdict === 'UNVERIFIED') &&
          result.verdict.issues.some(
            (issue) =>
              issue.requirement === signal.requirementId ||
              (requirement !== undefined && issue.requirement === requirement.text),
          )
        if (!grounded || state.reviewCount >= MAX_REVIEWS_PER_TASK) {
          return this.finishStageInconsistency(args, true)
        }
        // Reconsider only this exact frozen evidence; this is a new, charged
        // verifier call and does not send the main Agent a remediation steer.
        state.reviewCount += 1
        let correction: VerifyResult
        try {
          const task = Promise.resolve(
            input.verify({ ...verifierSnapshot, stageCorrection: true }, executionSignal, report),
          )
          const retried = await raceWithSignal(task, executionSignal)
          correction = retried === ABORTED ? { kind: 'cancelled' } : retried
        } catch {
          correction = executionSignal.aborted
            ? { kind: 'cancelled' }
            : { kind: 'error', code: 'request-failed' }
        }
        if (flight.invalidated) return { kind: 'cancelled', attempt: state.reviewCount }
        const stillCurrent = await this.fresh(input, executionSignal)
        if (!stillCurrent || executionSignal.aborted || correction.kind === 'cancelled')
          return this.finishWithoutVerdict(args)
        if (correction.kind === 'verdict' && correction.stageInconsistency !== undefined) {
          return this.finishStageInconsistency(args, true)
        }
        result = correction
        args.suppressFeedback = true
      }
      if (
        result.kind === 'verdict' &&
        result.verdict.verdict === 'PASS' &&
        snapshot.scope?.stage === 'pre-action' &&
        snapshot.scope.operationKey !== undefined
      ) {
        const assessment = result.stageAssessment
        const expected = (snapshot.operationObservations ?? []).map((observation) => observation.seq)
        const alreadyPerformed =
          state.priorOperations?.some(
            (prior) =>
              prior.operationKey === snapshot.scope?.operationKey &&
              prior.requirementRevision === snapshot.fingerprint?.requirementRevision &&
              ((prior.workspace !== undefined && prior.workspace === snapshot.fingerprint?.workspace) ||
                (prior.boundStableCandidateId !== undefined &&
                  prior.boundStableCandidateId === snapshot.candidateObservation?.stableIdentity)) &&
              (prior.candidate === undefined ||
                (prior.candidate.stableIdentity !== undefined &&
                  prior.candidate.stableIdentity === snapshot.candidateObservation?.stableIdentity)),
          ) === true
        if (
          snapshot.pendingActionTruncated === true ||
          state.priorOperationsOverflow === true ||
          alreadyPerformed ||
          assessment?.kind !== 'pre-action-ready' ||
          assessment.operationKey !== snapshot.scope.operationKey ||
          (assessment.boundStableCandidateId !== undefined &&
            (snapshot.candidateObservation?.reliable !== true ||
              assessment.boundStableCandidateId !== snapshot.candidateObservation.stableIdentity)) ||
          assessment.observationSeqs.length !== expected.length ||
          expected.some((seq) => !assessment.observationSeqs.includes(seq))
        ) {
          result = { kind: 'error', code: 'invalid-verdict' }
        } else if (assessment.boundStableCandidateId !== undefined) {
          args.boundStableCandidateId = assessment.boundStableCandidateId
        }
      }
      if (result.kind === 'verdict' && result.postActionCorrespondence !== undefined) {
        const baseline = verifierSnapshot.postActionBaseline
        if (
          baseline === undefined ||
          !validatePostActionCorrespondence(baseline, snapshot, result.postActionCorrespondence)
        ) {
          result = { kind: 'error', code: 'invalid-verdict' }
        } else {
          const observations = (snapshot.operationObservations ?? []).filter(
            (observation) =>
              result.kind === 'verdict' &&
              result.postActionCorrespondence?.observationRefs.some(
                (ref) => ref.seq === observation.seq && ref.callId === observation.callId,
              ),
          )
          const prior = state.priorOperations ?? []
          const duplicate = prior.some(
            (item) =>
              item.operationKey === baseline.operationKey &&
              item.observations.some((old) =>
                observations.some((item) => item.seq === old.seq && item.callId === old.callId),
              ),
          )
          if (duplicate) {
            // The same observation must not exhaust the bounded history.
          } else if (
            prior.length >= 8 ||
            prior.reduce((count, item) => count + item.observations.length, 0) + observations.length > 24
          ) {
            state.priorOperationsOverflow = true
          } else {
            state.priorOperations = [
              ...prior,
              {
                operationKey: baseline.operationKey,
                proposal: baseline.proposal,
                requirementRevision: baseline.fingerprint.requirementRevision,
                ...(baseline.fingerprint.workspace === undefined
                  ? {}
                  : { workspace: baseline.fingerprint.workspace }),
                ...(baseline.boundStableCandidateId === undefined
                  ? {}
                  : { boundStableCandidateId: baseline.boundStableCandidateId }),
                ...(baseline.candidate === undefined ? {} : { candidate: baseline.candidate }),
                observations,
              },
            ]
          }
          const scope = snapshot.scope as ReviewScope
          const fingerprint = snapshot.fingerprint as EvidenceFingerprint
          args.snapshot = {
            ...snapshot,
            scope: { ...scope, stage: 'post-action', operationKey: baseline.operationKey },
            fingerprint: { ...fingerprint, stage: 'post-action', cacheable: false },
          }
          state.lastStage = 'post-action'
        }
      }
      if (result.kind === 'error') {
        flight.seal()
        this.coordinator.forgetPass(flight.sessionId, flight.turn)
        state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
        state.awaitingUser = false
        this.publishStatus(flight.sessionId, 'error', flight.turn, {
          code: result.code,
          detail: publicDetailForError(result.code, snapshot.language),
          ...this.sourceExtras(flight),
        })
        flight.complete({ kind: 'error', code: result.code, attempt: state.reviewCount })
        return { kind: 'error', code: result.code, attempt: state.reviewCount }
      }
      return await this.processVerdict(args, result.verdict)
    } catch {
      if (flight.finalized || flight.invalidated) return { kind: 'cancelled', attempt }
      return await this.processInternalError(args)
    } finally {
      this.coordinator.releaseFlight(flight)
    }
  }

  private finishStageInconsistency(args: FlightArgs, remember: boolean): ActionReviewResult {
    const { flight, snapshot, state, input } = args
    const attempt = state.reviewCount
    const code: ReviewErrorCode = 'stage-inconsistent'
    if (remember) {
      state.invalidEvidenceKeys ??= new Set()
      state.invalidEvidenceKeys.add(this.invalidEvidenceKey(snapshot, input))
    }
    state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
    state.awaitingUser = false
    this.coordinator.forgetPass(flight.sessionId, flight.turn)
    flight.seal()
    this.publishStatus(flight.sessionId, 'error', flight.turn, {
      code,
      detail: publicDetailForError(code, snapshot.language),
      ...this.sourceExtras(flight),
    })
    flight.complete({ kind: 'error', code, attempt })
    return { kind: 'error', code, attempt }
  }

  private async processInternalError(args: FlightArgs): Promise<ActionReviewResult> {
    const { flight, snapshot, state } = args
    const attempt = state.reviewCount
    const code: ReviewErrorCode = 'request-failed'
    flight.seal()
    this.coordinator.forgetPass(flight.sessionId, flight.turn)
    state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
    state.awaitingUser = false
    this.publishStatus(flight.sessionId, 'error', flight.turn, {
      code,
      detail: publicDetailForError(code, snapshot.language),
      ...this.sourceExtras(flight),
    })
    flight.complete({ kind: 'error', code, attempt })
    return { kind: 'error', code, attempt }
  }

  /**
   * Shared terminal handling for cancellation, invalidation and failed
   * freshness. Active participants always receive a terminal error row; a
   * passive-only attempt simply drops its in-progress row and retains budget.
   */
  private finishWithoutVerdict(args: FlightArgs): ActionReviewResult {
    const { flight, snapshot, state } = args
    const attempt = state.reviewCount
    flight.seal()
    this.coordinator.forgetPass(flight.sessionId, flight.turn)
    state.awaitingUser = false
    state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
    if (this.hasActiveParticipant(flight)) {
      this.publishStatus(flight.sessionId, 'error', flight.turn, {
        detail: publicDetailForActiveReviewEnded(snapshot.language),
        ...this.sourceExtras(flight),
      })
    } else {
      this.clearInProgressStatus(flight.sessionId, flight.turn)
    }
    flight.complete({ kind: 'cancelled', attempt })
    return { kind: 'cancelled', attempt }
  }

  private hasActiveParticipant(flight: ReviewFlight): boolean {
    return flight.initiator === 'action' || flight.pendingActiveWaiterCount > 0
  }

  private async processVerdict(args: FlightArgs, verdict: VerificationResult): Promise<ActionReviewResult> {
    const { flight, input, source, snapshot, state } = args
    const attempt = state.reviewCount
    const language = snapshot.language
    const sessionId = flight.sessionId
    // This verdict is now the most recent review outcome; a stale prior PASS
    // must never be revived by a later cache check.
    this.coordinator.forgetPass(sessionId, flight.turn)

    if (verdict.verdict === 'PASS') {
      if (snapshot.scope?.stage === 'pre-action')
        state.postActionBaseline = createPostActionBaseline(snapshot, args.boundStableCandidateId)
      this.completeClarifications(sessionId, true)
      state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
      state.awaitingUser = false
      state.unresolved = undefined
      state.previousFindings = undefined
      this.publishStatus(sessionId, 'passed', flight.turn, {
        detail: publicDetailForResult(verdict, language),
        ...this.sourceExtras(flight),
      })
      const baseline: EvidencePassBaseline = {
        scope: snapshot.scope as ReviewScope,
        fingerprint: snapshot.fingerprint as EvidenceFingerprint,
      }
      // Remember every PASS baseline, even when it cannot safely be reused
      // (for example without a reliable workspace read), so the next review
      // can still be incremental. Safe reuse is enforced separately above.
      if (args.verifierSnapshot.postActionBaseline === undefined) {
        this.coordinator.rememberPass(sessionId, flight.turn, {
          baseline,
          resolution: { kind: 'verdict', verdict, attempt },
        })
      }
      flight.seal()
      flight.complete({ kind: 'verdict', verdict, attempt })
      return { kind: 'verdict', verdict, attempt }
    }

    if (verdict.verdict === 'BLOCKED') {
      this.completeClarifications(sessionId, true)
      state.awaitingNextReview = false
      state.awaitingUser = false
      state.unresolved = this.unresolvedRequirementIds(snapshot, verdict)
      state.previousFindings = this.previousFindingsFor(snapshot, verdict)
      flight.seal()
      this.publishStatus(sessionId, 'blocked', flight.turn, {
        detail: publicDetailForResult(verdict, language),
        ...this.sourceExtras(flight),
      })
      flight.complete({ kind: 'verdict', verdict, attempt })
      return { kind: 'verdict', verdict, attempt }
    }

    if (verdict.verdict === 'NEEDS_CLARIFICATION') {
      const clarifications = this.filterClarifications(sessionId, verdict.clarifications)
      if (clarifications.length === 0) {
        // A strict NEEDS_CLARIFICATION verdict must carry 1-3 actionable
        // questions. Once every returned question has already been answered,
        // delivering an empty clarification verdict would either violate the
        // five-field protocol or re-ask the user. Treat that as a verifier
        // protocol anomaly: never a PASS and never a steer.
        this.ensureClarification(sessionId).answerTurns.clear()
        flight.seal()
        state.awaitingUser = false
        state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
        this.publishStatus(sessionId, 'error', flight.turn, {
          code: 'invalid-verdict',
          detail: publicDetailForError('invalid-verdict', language),
          ...this.sourceExtras(flight),
        })
        flight.complete({ kind: 'error', code: 'invalid-verdict', attempt })
        return { kind: 'error', code: 'invalid-verdict', attempt }
      }
      state.awaitingUser = clarifications.length > 0
      state.awaitingNextReview = false
      state.unresolved = this.unresolvedRequirementIds(snapshot, verdict)
      state.previousFindings = this.previousFindingsFor(snapshot, verdict)
      const filtered: VerificationResult = { ...verdict, clarifications }
      this.publishStatus(sessionId, 'needs-clarification', flight.turn, {
        detail: publicDetailForResult(filtered, language),
        ...this.sourceExtras(flight),
      })
      const waiters = flight.seal()
      flight.complete({ kind: 'verdict', verdict: filtered, attempt })
      const wantsClarificationSteer =
        !args.suppressFeedback &&
        source === 'completion' &&
        clarifications.length > 0 &&
        (input.waitingQuestions?.length ?? 0) === 0
      if (wantsClarificationSteer) {
        const delivery = await this.activeDeliveryOutcome(waiters, input)
        if (
          delivery !== 'received' &&
          delivery !== 'aborted' &&
          !this.disposed &&
          this.deps.config.enabled &&
          !input.signal.aborted &&
          this.tasks.get(sessionId)?.get(flight.turn) === state &&
          !flight.invalidated
        ) {
          const feedback = formatVerificationFeedback(
            filtered,
            attempt,
            MAX_REVIEWS_PER_TASK,
            language,
          ) as string
          try {
            ;(input as TurnStoppingInput).steer(feedback)
          } catch {
            this.finishError(sessionId, state, 'steer-failed', language)
          }
        }
      }
      return { kind: 'verdict', verdict: filtered, attempt }
    }

    // INCOMPLETE / UNVERIFIED: clear prior pending questions and describe the
    // gaps. Both entry points use the same state transition; only the passive
    // channel may deliver the bounded remediation steer.
    this.completeClarifications(sessionId, false)
    state.awaitingUser = false
    state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
    state.unresolved = this.unresolvedRequirementIds(snapshot, verdict)
    state.previousFindings = this.previousFindingsFor(snapshot, verdict)
    const phase: ReviewPhase = verdict.verdict === 'INCOMPLETE' ? 'incomplete' : 'unverified'
    this.publishStatus(sessionId, phase, flight.turn, {
      detail: publicDetailForResult(verdict, language),
      ...this.sourceExtras(flight),
    })
    const waiters = flight.seal()
    flight.complete({ kind: 'verdict', verdict, attempt })

    const canFeedback =
      source === 'completion' &&
      !args.suppressFeedback &&
      isFeedbackVerdict(verdict.verdict) &&
      state.reviewCount < MAX_REVIEWS_PER_TASK &&
      state.steerCount < MAX_STEERS_PER_TASK
    if (canFeedback) {
      const delivery = await this.activeDeliveryOutcome(waiters, input)
      if (delivery === 'none' && !this.disposed && this.deps.config.enabled && !input.signal.aborted) {
        // The initiator may have been invalidated/turned over while it waited
        // for attached active callers to confirm; never steer a stale task.
        if (this.tasks.get(sessionId)?.get(flight.turn) === state && !flight.invalidated) {
          const feedback = formatVerificationFeedback(
            verdict,
            attempt,
            MAX_REVIEWS_PER_TASK,
            language,
          ) as string
          try {
            ;(input as TurnStoppingInput).steer(feedback)
          } catch {
            this.finishError(sessionId, state, 'steer-failed', language)
            return { kind: 'verdict', verdict, attempt }
          }
          state.steerCount += 1
        }
      }
    }
    return { kind: 'verdict', verdict, attempt }
  }

  /**
   * Apply the session's clarification memory to one validated batch. It marks
   * questions answered by a real user reply, filters already-answered items and
   * records the new pending/awaiting state. Both entry points share this
   * dedupe ledger; only the passive path steers.
   */
  private filterClarifications(
    sessionId: string,
    incomingClarifications: readonly Clarification[],
  ): Clarification[] {
    const ledger = this.ensureClarification(sessionId)
    const incoming = dedupeClarifications(incomingClarifications)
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
          if (!newKeys.has(clarificationKey(previous))) {
            ledger.answered.add(clarificationKey(previous))
          }
        }
      }
    }
    const clarifications = incoming.filter((item) => !ledger.answered.has(clarificationKey(item)))
    ledger.pending = clarifications
    ledger.awaitingUser = clarifications.length > 0
    ledger.userResponded = false
    return clarifications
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
   * Cancel every non-finalized flight in scope. The flight resolves
   * cancellation to its waiters immediately; its own async attempt releases
   * the registry entry afterwards. PASS caches are evidence-checked, not
   * cleared here (a verifier's own settling events must not erase a PASS).
   */
  private invalidateFlight(flight: ReviewFlight, message: string, publish: boolean): void {
    const state = this.flightTasks.get(flight)
    const terminal = this.hasActiveParticipant(flight)
    flight.cancel(message)
    this.coordinator.forgetPass(flight.sessionId, flight.turn)
    if (state !== undefined) {
      state.awaitingUser = false
      state.awaitingNextReview = state.reviewCount < MAX_REVIEWS_PER_TASK
    }
    if (!publish || this.disposed) return
    if (terminal) {
      this.publishStatus(flight.sessionId, 'error', flight.turn, {
        detail: publicDetailForActiveReviewEnded(flight.language),
        ...this.sourceExtras(flight),
      })
    } else {
      this.clearInProgressStatus(flight.sessionId, flight.turn)
    }
  }

  private invalidateFlights(
    sessionId: string,
    options: {
      message: string
      turn?: number | undefined
      beforeTurn?: number | undefined
      publish: boolean
    },
  ): void {
    for (const flight of this.coordinator.flightsInSession(sessionId)) {
      if (flight.invalidated || flight.finalized) continue
      if (options.turn !== undefined && flight.turn !== options.turn) continue
      if (options.beforeTurn !== undefined && flight.turn >= options.beforeTurn) continue
      this.invalidateFlight(flight, options.message, options.publish)
    }
  }

  private publishStatus(
    sessionId: string,
    state: ReviewPhase,
    turn: number,
    extras: {
      code?: ReviewErrorCode
      detail?: string
      trigger?: 'action' | 'completion'
      callId?: string
    } = {},
    activities?: readonly StatusActivity[],
  ): void {
    const status: PublicStatus = {
      state,
      turn,
      ...(extras.detail === undefined ? {} : { detail: extras.detail }),
      ...(extras.code === undefined ? {} : { code: extras.code }),
      ...(activities === undefined ? {} : { activities }),
      ...(extras.trigger === undefined ? {} : { trigger: extras.trigger }),
      ...(extras.callId === undefined ? {} : { callId: extras.callId }),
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
      ...(extras.trigger === undefined ? {} : { trigger: extras.trigger }),
      ...(extras.callId === undefined ? {} : { callId: extras.callId }),
    })
  }

  private clearInProgressStatus(sessionId: string, turn: number): void {
    const sessionStatuses = this.statuses.get(sessionId)
    if (sessionStatuses === undefined) return
    const status = sessionStatuses.get(turn)
    // Clear only a passive reviewing row that ended without a verdict. An
    // active participant always receives its own terminal error/verdict row.
    if (status !== undefined && status.state === 'reviewing') {
      sessionStatuses.delete(turn)
    }
    if (sessionStatuses.size === 0) this.statuses.delete(sessionId)
  }

  /** Abort and drop stale tasks from older turns; keep their terminal status rows. */
  handleTurnStart(sessionId: string, turn: number): void {
    if (this.disposed) return
    this.invalidateFlights(sessionId, {
      message: 'fortisloop: turn ended',
      beforeTurn: turn,
      publish: true,
    })
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks !== undefined) {
      for (const [taskTurn, task] of sessionTasks) {
        if (taskTurn >= turn) continue
        this.clearInProgressStatus(sessionId, taskTurn)
        sessionTasks.delete(taskTurn)
        void task
      }
      if (sessionTasks.size === 0) this.tasks.delete(sessionId)
    }
    this.coordinator.forgetPassesBefore(sessionId, turn)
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
    const containsPendingOption = ledger.pending.some((question) =>
      question.options.some((option) => {
        const label = option.trim().toLowerCase()
        return label.length > 1 && lower.includes(label)
      }),
    )
    if (containsPendingOption && trimmed.length <= 24) return false
    return true
  }

  private abortAndDropTasks(sessionId: string, message: string): void {
    this.invalidateFlights(sessionId, { message, publish: true })
    const sessionTasks = this.tasks.get(sessionId)
    if (sessionTasks !== undefined) {
      for (const turn of sessionTasks.keys()) this.clearInProgressStatus(sessionId, turn)
      this.tasks.delete(sessionId)
    }
    this.coordinator.forgetSessionPasses(sessionId)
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
    this.invalidateFlights(sessionId, {
      message: 'fortisloop: turn ended',
      turn,
      publish: true,
    })
    const sessionTasks = this.tasks.get(sessionId)
    const task = sessionTasks?.get(turn)
    if (task !== undefined) {
      sessionTasks?.delete(turn)
      if (sessionTasks?.size === 0) this.tasks.delete(sessionId)
      void task
    }
    this.coordinator.forgetPass(sessionId, turn)
    this.clearInProgressStatus(sessionId, turn)
  }

  /**
   * Only a genuine user reply may release a clarification wait. Hosts also
   * route user-question and ask-answer replies here; subagent messages arrive
   * through invalidateInFlight/subagent paths and must never count as answers.
   * An omitted source keeps compatibility with the in-process tests and older
   * callers that used this method without metadata.
   */
  private isGenuineUserReply(input?: UserInputHint): boolean {
    if (input === undefined || input.source === undefined) return true
    return input.source === 'user' || input.source === 'user-question-reply' || input.source === 'ask-answer'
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
    if (this.isGenuineUserReply(input) && ledger !== undefined && ledger.pending.length > 0) {
      ledger.userResponded = true
      ledger.awaitingUser = false
    }
    this.invalidateFlights(sessionId, {
      message: 'fortisloop: user input changed',
      publish: true,
    })
  }

  /** The agent/session was disposed; nothing from its in-flight work may apply. */
  handleSessionDisposed(sessionId: string): void {
    this.invalidateFlights(sessionId, {
      message: 'fortisloop: session disposed',
      publish: false,
    })
    this.tasks.delete(sessionId)
    this.coordinator.clearSession(sessionId)
    this.statuses.delete(sessionId)
    this.histories.delete(sessionId)
    this.clarifications.delete(sessionId)
  }

  /** Plugin unload: cancel every in-flight request, clear all task and status state. */
  dispose(): void {
    this.disposed = true
    const sessionIds = new Set<string>([
      ...this.tasks.keys(),
      ...this.clarifications.keys(),
      ...this.coordinator.sessionIds(),
    ])
    for (const sessionId of sessionIds) this.handleSessionDisposed(sessionId)
    this.coordinator.clearAll()
    this.statuses.clear()
    this.histories.clear()
    this.clarifications.clear()
    this.tasks.clear()
  }

  /**
   * Discard an in-flight review because new evidence changed. The attempt's
   * consumed budget is deliberately retained. Cached PASS results are left to
   * the evidence fingerprint; verifier-internal settling events must not erase
   * an otherwise reliable recent PASS.
   */
  invalidateInFlight(sessionId: string, reason = 'fortisloop: evidence changed'): void {
    if (this.disposed) return
    this.invalidateFlights(sessionId, { message: reason, publish: true })
  }
}
