import { describe, expect, it } from 'vitest'
import {
  ReviewCoordinator,
  ReviewFlight,
  type ReviewFlightOptions,
  type ReviewResolution,
} from '../../src/core/coordinator.js'
import type { ReviewScope, VerificationResult } from '../../src/core/types.js'

const PASS: VerificationResult = {
  verdict: 'PASS',
  summary: 'Evidence supports completion.',
  evidence: ['The requested work is present.'],
  issues: [],
  clarifications: [],
}

const INCOMPLETE: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: 'A gap remains.',
  evidence: [],
  issues: [
    {
      type: 'missing',
      requirement: 'Fix the bug.',
      finding: 'The bug remains.',
      suggestion: 'Apply the fix.',
    },
  ],
  clarifications: [],
}

function scope(overrides: Partial<ReviewScope> = {}): ReviewScope {
  return {
    taskKey: 'task-1',
    stage: 'completion',
    mode: 'full',
    requirementIds: ['R1', 'R2'],
    boundarySeq: 500,
    sinceSeq: null,
    focus: { unresolved: [], added: [], affected: [] },
    ...overrides,
  }
}

function flightOptions(overrides: Partial<ReviewFlightOptions> = {}): ReviewFlightOptions {
  return {
    sessionId: 'session-1',
    turn: 1,
    scopeKey: 'scope-a',
    initiator: 'action',
    callId: 'call-1',
    attempt: 1,
    language: 'en',
    ...overrides,
  }
}

describe('ReviewFlight single-flight lifecycle', () => {
  it('resolves done once, seals new joiners and idempotently completes', async () => {
    const flight = new ReviewFlight(flightOptions())
    expect(flight.finalized).toBe(false)
    expect(flight.sealed).toBe(false)
    expect(flight.invalidated).toBe(false)
    const waiter = flight.attachActiveWaiter()
    expect(waiter).toBeDefined()
    expect(flight.pendingActiveWaiterCount).toBe(1)

    const sealed = flight.seal()
    expect(sealed).toHaveLength(1)
    expect(flight.sealed).toBe(true)
    expect(flight.attachActiveWaiter()).toBeUndefined()

    const later = new ReviewFlight(flightOptions())
    const done = later.done
    later.complete({ kind: 'verdict', verdict: PASS, attempt: 3 })
    later.complete({ kind: 'verdict', verdict: INCOMPLETE, attempt: 4 })
    expect(later.finalized).toBe(true)
    expect(await done).toEqual({ kind: 'verdict', verdict: PASS, attempt: 3 })
    expect(await later.done).toEqual({ kind: 'verdict', verdict: PASS, attempt: 3 })
    expect(later.attachActiveWaiter()).toBeUndefined()
  })

  it('confirms each active waiter once and drops pending count after settlement', async () => {
    const flight = new ReviewFlight(flightOptions({ initiator: 'completion', callId: undefined }))
    const first = flight.attachActiveWaiter()!
    const second = flight.attachActiveWaiter()!
    expect(flight.pendingActiveWaiterCount).toBe(2)
    const waiters = flight.seal()
    expect(flight.attachActiveWaiter()).toBeUndefined()
    first.confirm(true)
    first.confirm(false)
    second.confirm(false)
    expect(await Promise.all(waiters.map((waiter) => waiter.confirmed))).toEqual([true, false])
    expect(first.settled).toBe(true)
    expect(flight.pendingActiveWaiterCount).toBe(0)
  })

  it('cancel aborts the verifier signal and resolves waiters as cancelled without a second outcome', async () => {
    const flight = new ReviewFlight(flightOptions())
    const waiter = flight.attachActiveWaiter()!
    let aborts = 0
    flight.abort.signal.addEventListener('abort', () => {
      aborts += 1
    })
    flight.cancel('evidence changed')
    flight.cancel('again')
    expect(aborts).toBe(1)
    expect(flight.invalidated).toBe(true)
    expect(flight.sealed).toBe(true)
    expect(flight.finalized).toBe(true)
    expect(await flight.done).toEqual({ kind: 'cancelled', attempt: 1 })
    flight.complete({ kind: 'verdict', verdict: PASS, attempt: 2 })
    expect(await flight.done).toEqual({ kind: 'cancelled', attempt: 1 })
    waiter.confirm(false)
  })

  it('does not attach active waiters to an already finalized flight', () => {
    const flight = new ReviewFlight(flightOptions())
    flight.complete({ kind: 'error', code: 'request-failed', attempt: 1 })
    expect(flight.attachActiveWaiter()).toBeUndefined()
    expect(flight.pendingActiveWaiterCount).toBe(0)
  })
})

describe('ReviewCoordinator keyed attempts and PASS cache', () => {
  it('coalesces only the same session, task turn and scope', () => {
    const coordinator = new ReviewCoordinator()
    const flight = new ReviewFlight(flightOptions())
    coordinator.registerFlight(flight)
    expect(coordinator.findFlight('session-1', 1, 'scope-a')).toBe(flight)
    expect(coordinator.findFlight('session-1', 1, 'scope-b')).toBeUndefined()
    expect(coordinator.findFlight('session-1', 2, 'scope-a')).toBeUndefined()
    expect(coordinator.findFlight('session-2', 1, 'scope-a')).toBeUndefined()
    expect(coordinator.hasFlight('session-1')).toBe(true)
    expect(coordinator.hasFlightForTask('session-1', 1)).toBe(true)
    expect(coordinator.hasFlightForTask('session-1', 2)).toBe(false)
    expect(coordinator.hasFlight('session-2')).toBe(false)
    expect(coordinator.flightsInSession('session-1')).toEqual([flight])
    expect(coordinator.sessionIds()).toEqual(['session-1'])
  })

  it('releases only the flight that still owns its key', () => {
    const coordinator = new ReviewCoordinator()
    const first = new ReviewFlight(flightOptions({ callId: 'call-1' }))
    coordinator.registerFlight(first)
    const replacement = new ReviewFlight(flightOptions({ callId: 'call-2', attempt: 2 }))
    coordinator.registerFlight(replacement)
    coordinator.releaseFlight(first)
    expect(coordinator.findFlight('session-1', 1, 'scope-a')).toBe(replacement)
    coordinator.releaseFlight(replacement)
    expect(coordinator.hasFlight('session-1')).toBe(false)
    expect(coordinator.flightsInSession('session-1')).toEqual([])
    expect(coordinator.hasFlightForTask('session-1', 1)).toBe(false)
  })

  it('derives scope keys from the review scope and ignores recheck focus priority', () => {
    const base = ReviewCoordinator.scopeKey(scope())
    expect(ReviewCoordinator.scopeKey(scope())).toBe(base)
    expect(
      ReviewCoordinator.scopeKey(scope({ focus: { unresolved: ['R1'], added: ['R2'], affected: ['R1'] } })),
    ).toBe(base)
    const variants: Partial<ReviewScope>[] = [
      { taskKey: 'task-2' },
      { stage: 'post-action' },
      { mode: 'incremental' },
      { requirementIds: ['R1'] },
      { boundarySeq: 600 },
      { sinceSeq: 500 },
    ]
    for (const variant of variants) {
      expect(ReviewCoordinator.scopeKey(scope(variant))).not.toBe(base)
    }
  })

  it('stores the most recent PASS per task turn, forgets old turns and clears sessions', () => {
    const coordinator = new ReviewCoordinator()
    const baseline = {
      scope: scope(),
      fingerprint: {
        key: 'fp-1',
        taskKey: 'task-1',
        stage: 'completion' as const,
        requirementRevision: 'req-1',
        evidenceRevision: 'ev-1',
        boundarySeq: 500,
        gate: 'not-required' as const,
        cacheable: true,
        blockers: [],
      },
    }
    const resolution: Extract<ReviewResolution, { kind: 'verdict' }> = {
      kind: 'verdict',
      verdict: PASS,
      attempt: 1,
    }
    coordinator.rememberPass('session-1', 1, { baseline, resolution })
    coordinator.rememberPass('session-1', 2, { baseline, resolution })
    coordinator.rememberPass('session-2', 1, { baseline, resolution })
    expect(coordinator.recentPass('session-1', 1)).toMatchObject({ baseline, resolution })
    expect(coordinator.recentPass('session-1', 2)?.resolution.attempt).toBe(1)
    expect(coordinator.recentPass('session-2', 1)?.resolution.attempt).toBe(1)
    expect(coordinator.recentPass('session-1', 3)).toBeUndefined()

    coordinator.forgetPassesBefore('session-1', 2)
    expect(coordinator.recentPass('session-1', 1)).toBeUndefined()
    expect(coordinator.recentPass('session-1', 2)).toBeDefined()
    coordinator.forgetPass('session-1', 2)
    expect(coordinator.recentPass('session-1', 2)).toBeUndefined()
    expect(coordinator.sessionIds()).toEqual(['session-2'])
    coordinator.forgetSessionPasses('session-2')
    expect(coordinator.sessionIds()).toEqual([])
    expect(coordinator.recentPass('session-2', 1)).toBeUndefined()
  })

  it('clearSession drops that session only and clearAll drops every registry entry', () => {
    const coordinator = new ReviewCoordinator()
    const first = new ReviewFlight(flightOptions({ sessionId: 'session-1' }))
    const second = new ReviewFlight(flightOptions({ sessionId: 'session-2' }))
    coordinator.registerFlight(first)
    coordinator.registerFlight(second)
    coordinator.rememberPass('session-1', 1, {
      baseline: {
        scope: scope(),
        fingerprint: {
          key: 'fp',
          taskKey: 'task-1',
          stage: 'completion',
          requirementRevision: 'req',
          evidenceRevision: 'ev',
          boundarySeq: 500,
          gate: 'not-required',
          cacheable: true,
          blockers: [],
        },
      },
      resolution: { kind: 'verdict', verdict: PASS, attempt: 1 },
    })
    coordinator.clearSession('session-1')
    expect(coordinator.hasFlight('session-1')).toBe(false)
    expect(coordinator.recentPass('session-1', 1)).toBeUndefined()
    expect(coordinator.hasFlight('session-2')).toBe(true)
    coordinator.clearAll()
    expect(coordinator.sessionIds()).toEqual([])
    expect(coordinator.hasFlight('session-2')).toBe(false)
  })
})
