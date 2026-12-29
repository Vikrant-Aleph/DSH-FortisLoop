/**
 * Single-flight and recent-PASS coordination for the unified verification
 * service. The controller owns budgets, statuses, clarification state and
 * result delivery; this module only owns the keyed in-flight table and the
 * per-task recent PASS record so both entry points share the same facts.
 */

import type {
  EvidencePassBaseline,
  Language,
  ReviewErrorCode,
  ReviewScope,
  VerificationResult,
} from './types.js'

/** Which thin entry point actually started the verification. */
export type ReviewInitiator = 'action' | 'completion'

/** Terminal outcome shared by an attempt's initiator and its coalesced callers. */
export type ReviewResolution =
  | { kind: 'verdict'; verdict: VerificationResult; attempt: number }
  | { kind: 'error'; code: ReviewErrorCode; attempt: number }
  | { kind: 'cancelled'; attempt: number }

/** Outcome of asking active callers whether they consumed a passive-started result. */
export type ReviewWaiterOutcome = 'received' | 'none' | 'aborted'

/** A callable that joined a passive-started attempt and may receive its result. */
export interface ReviewActiveWaiter {
  /** Resolves once the waiter has confirmed whether it actually received the result. */
  readonly confirmed: Promise<boolean>
  /** True after confirm was called. */
  readonly settled: boolean
  /** Idempotently confirm whether the active caller consumed the shared result. */
  confirm(received: boolean): void
}

class ActiveWaiter implements ReviewActiveWaiter {
  private readonly promise: Promise<boolean>
  private resolveConfirmation!: (received: boolean) => void
  private settledFlag = false

  constructor() {
    this.promise = new Promise<boolean>((resolve) => {
      this.resolveConfirmation = resolve
    })
  }

  get confirmed(): Promise<boolean> {
    return this.promise
  }

  get settled(): boolean {
    return this.settledFlag
  }

  confirm(received: boolean): void {
    if (this.settledFlag) return
    this.settledFlag = true
    this.resolveConfirmation(received)
  }
}

export interface ReviewFlightOptions {
  sessionId: string
  turn: number
  scopeKey: string
  initiator: ReviewInitiator
  callId?: string | undefined
  attempt: number
  language: Language
}

/**
 * One real verifier attempt. `done` resolves only after the initiator has
 * processed the outcome (status, PASS cache and shared task flags), so every
 * coalesced caller observes exactly the same terminal result.
 */
export class ReviewFlight {
  readonly sessionId: string
  readonly turn: number
  readonly scopeKey: string
  readonly initiator: ReviewInitiator
  readonly callId?: string | undefined
  readonly attempt: number
  readonly language: Language
  readonly abort = new AbortController()
  readonly done: Promise<ReviewResolution>
  /** Resolves when this flight leaves the coordinator, after terminal handling. */
  readonly released: Promise<void>
  private resolveDone!: (resolution: ReviewResolution) => void
  private resolveReleased!: () => void
  private completedFlag = false
  private sealedFlag = false
  private finalizedFlag = false
  private invalidatedFlag = false
  private readonly waiters = new Set<ActiveWaiter>()

  constructor(options: ReviewFlightOptions) {
    this.sessionId = options.sessionId
    this.turn = options.turn
    this.scopeKey = options.scopeKey
    this.initiator = options.initiator
    this.callId = options.callId
    this.attempt = options.attempt
    this.language = options.language
    this.done = new Promise<ReviewResolution>((resolve) => {
      this.resolveDone = resolve
    })
    this.released = new Promise<void>((resolve) => {
      this.resolveReleased = resolve
    })
  }

  /** True when a terminal outcome has been resolved to the waiters. */
  get finalized(): boolean {
    return this.finalizedFlag
  }

  /** True when no new caller may join; existing waiters still get the outcome. */
  get sealed(): boolean {
    return this.sealedFlag
  }

  get invalidated(): boolean {
    return this.invalidatedFlag
  }

  /** Active callers that are still waiting for the shared result. */
  get pendingActiveWaiterCount(): number {
    let count = 0
    for (const waiter of this.waiters) {
      if (!waiter.settled) count += 1
    }
    return count
  }

  /**
   * Attach an active caller. Only callers that have not yet sealed the flight
   * can coalesce; the returned confirmation is consumed by the passive
   * initiator to suppress a duplicate steer when the tool actually receives
   * the shared verdict.
   */
  attachActiveWaiter(): ReviewActiveWaiter | undefined {
    if (this.sealedFlag || this.finalizedFlag || this.invalidatedFlag) return undefined
    const waiter = new ActiveWaiter()
    this.waiters.add(waiter)
    return waiter
  }

  /**
   * Stop accepting new waiters and capture the active callers whose delivery
   * still has to be confirmed. The initiator calls this before publishing the
   * terminal status of a passive-started attempt.
   */
  seal(): readonly ReviewActiveWaiter[] {
    this.sealedFlag = true
    return [...this.waiters]
  }

  /** Resolve the shared outcome exactly once. */
  complete(resolution: ReviewResolution): void {
    if (this.completedFlag) return
    this.completedFlag = true
    this.finalizedFlag = true
    this.sealedFlag = true
    this.resolveDone(resolution)
  }

  release(): void {
    this.resolveReleased()
  }

  /**
   * Invalidate the attempt: abort the verifier and resolve cancellation for
   * waiters immediately without waiting for a verifier that ignores signals.
   * The controller still releases the flight once its own async work settles.
   */
  cancel(message: string): void {
    if (this.invalidatedFlag) return
    this.invalidatedFlag = true
    this.sealedFlag = true
    this.abort.abort(new Error(message))
    this.complete({ kind: 'cancelled', attempt: this.attempt })
  }
}

/**
 * Keyed active-attempt table plus the most recent PASS for each task turn.
 * A task is addressed by `(sessionId, turn)` because the controller already
 * defines the budget window that way.
 */
export class ReviewCoordinator {
  private readonly flights = new Map<string, Map<number, Map<string, ReviewFlight>>>()
  private readonly passes = new Map<string, Map<number, RecentPassEntry>>()

  /** Stable identity of a scope for "same task, same scope" coalescing. */
  static scopeKey(scope: ReviewScope): string {
    return JSON.stringify([
      scope.taskKey,
      scope.operationKey ?? null,
      scope.stage,
      scope.mode,
      scope.requirementIds,
      scope.boundarySeq,
      scope.sinceSeq,
    ])
  }

  /** Find the active attempt for this exact session/turn/scope. */
  findFlight(sessionId: string, turn: number, scopeKey: string): ReviewFlight | undefined {
    return this.flights.get(sessionId)?.get(turn)?.get(scopeKey)
  }

  /** True when any attempt (including a sealed one waiting for delivery) is registered. */
  hasFlight(sessionId: string): boolean {
    // Empty turn maps are removed by releaseFlight, so a session entry is
    // non-empty exactly when at least one attempt remains registered.
    return (this.flights.get(sessionId)?.size ?? 0) > 0
  }

  /** True when this task turn already owns a registered attempt. */
  hasFlightForTask(sessionId: string, turn: number): boolean {
    return (this.flights.get(sessionId)?.get(turn)?.size ?? 0) > 0
  }

  /** All registered attempts for one session, used by lifecycle invalidation. */
  flightsInSession(sessionId: string): ReviewFlight[] {
    const result: ReviewFlight[] = []
    const sessionFlights = this.flights.get(sessionId)
    if (sessionFlights === undefined) return result
    for (const turnFlights of sessionFlights.values()) {
      for (const flight of turnFlights.values()) result.push(flight)
    }
    return result
  }

  /** Session ids that currently own an attempt or a cached PASS. */
  sessionIds(): string[] {
    return [...new Set([...this.flights.keys(), ...this.passes.keys()])]
  }

  /** Register an attempt. The controller serializes starts so one key exists at a time. */
  registerFlight(flight: ReviewFlight): void {
    let sessionFlights = this.flights.get(flight.sessionId)
    if (sessionFlights === undefined) {
      sessionFlights = new Map()
      this.flights.set(flight.sessionId, sessionFlights)
    }
    let turnFlights = sessionFlights.get(flight.turn)
    if (turnFlights === undefined) {
      turnFlights = new Map()
      sessionFlights.set(flight.turn, turnFlights)
    }
    turnFlights.set(flight.scopeKey, flight)
  }

  /** Remove a completed attempt; never removes a replacement registered under the same key. */
  releaseFlight(flight: ReviewFlight): void {
    const sessionFlights = this.flights.get(flight.sessionId)
    const turnFlights = sessionFlights?.get(flight.turn)
    if (turnFlights?.get(flight.scopeKey) !== flight) {
      flight.release()
      return
    }
    turnFlights.delete(flight.scopeKey)
    if (turnFlights.size === 0) sessionFlights?.delete(flight.turn)
    if (sessionFlights?.size === 0) this.flights.delete(flight.sessionId)
    flight.release()
  }

  /** Remember the most recent PASS for this task turn. */
  rememberPass(sessionId: string, turn: number, entry: RecentPassEntry): void {
    let sessionPasses = this.passes.get(sessionId)
    if (sessionPasses === undefined) {
      sessionPasses = new Map()
      this.passes.set(sessionId, sessionPasses)
    }
    sessionPasses.set(turn, entry)
  }

  /** The latest PASS record, if any. Only PASS outcomes are ever cached. */
  recentPass(sessionId: string, turn: number): RecentPassEntry | undefined {
    return this.passes.get(sessionId)?.get(turn)
  }

  forgetPass(sessionId: string, turn: number): void {
    const sessionPasses = this.passes.get(sessionId)
    if (sessionPasses === undefined) return
    sessionPasses.delete(turn)
    if (sessionPasses.size === 0) this.passes.delete(sessionId)
  }

  /** Drop cached PASS records for turns older than `turn` (turn-start cleanup). */
  forgetPassesBefore(sessionId: string, turn: number): void {
    const sessionPasses = this.passes.get(sessionId)
    if (sessionPasses === undefined) return
    for (const cachedTurn of [...sessionPasses.keys()]) {
      if (cachedTurn < turn) sessionPasses.delete(cachedTurn)
    }
    if (sessionPasses.size === 0) this.passes.delete(sessionId)
  }

  forgetSessionPasses(sessionId: string): void {
    this.passes.delete(sessionId)
  }

  /** Drop every registry entry for a session (only after its flights were cancelled). */
  clearSession(sessionId: string): void {
    this.flights.delete(sessionId)
    this.passes.delete(sessionId)
  }

  /** Drop everything (plugin disposal). */
  clearAll(): void {
    this.flights.clear()
    this.passes.clear()
  }
}

/** The most recent PASS plus the evidence baseline that justified it. */
export interface RecentPassEntry {
  readonly baseline: EvidencePassBaseline
  readonly resolution: Extract<ReviewResolution, { kind: 'verdict' }>
}
