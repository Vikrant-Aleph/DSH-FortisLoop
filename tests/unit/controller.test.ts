import { describe, expect, it } from 'vitest'
import type { ResolvedConfig } from '../../src/core/config.js'
import {
  FortisLoopController,
  MAX_REVIEWS_PER_TASK,
  MAX_RETAINED_STATUSES_PER_SESSION,
  MAX_STATUS_ACTIVITIES,
  MAX_STEERS_PER_TASK,
  type TurnStoppingInput,
} from '../../src/core/controller.js'
import type {
  ActivityReporter,
  EventLike,
  EvidenceSnapshot,
  LogEntry,
  Verdict,
  VerifyResult,
} from '../../src/core/types.js'
import { cartTurn, Events } from '../helpers/fixtures.js'

const PASS: Verdict = {
  verdict: 'pass',
  reason: 'Evidence supports the requested result.',
  evidenceIds: ['E1'],
  missing: [],
}
const REVISE: Verdict = {
  verdict: 'revise',
  reason: 'A requested test result is missing.',
  evidenceIds: ['E1'],
  missing: ['Run the relevant regression tests after the latest edit.'],
}
const BLOCKED: Verdict = {
  verdict: 'blocked',
  reason: 'The user must provide test credentials.',
  evidenceIds: ['E1'],
  missing: [],
}

const verdictOutcome = (verdict: Verdict): VerifyResult => ({ kind: 'verdict', verdict })
const passOutcome = verdictOutcome(PASS)
const reviseOutcome = verdictOutcome(REVISE)
const blockedOutcome = verdictOutcome(BLOCKED)

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const noTestEvents = (): readonly EventLike[] => cartTurn({ test: false }).build()
const testedEvents = (): readonly EventLike[] => cartTurn({ test: true }).build()

interface Harness {
  controller: FortisLoopController
  logs: LogEntry[]
  verifyCalls: {
    snapshot: EvidenceSnapshot
    signal: AbortSignal
    timeoutMs: number
  }[]
  steerCalls: string[]
}

function makeHarness(config: Partial<ResolvedConfig> = {}): Harness {
  const logs: LogEntry[] = []
  const verifyCalls: Harness['verifyCalls'] = []
  const steerCalls: string[] = []
  const controller = new FortisLoopController({
    config: { enabled: true, timeoutMs: 15_000, ...config },
    log: (entry) => logs.push(entry),
  })
  return { controller, logs, verifyCalls, steerCalls }
}

function makeInput(
  events: readonly EventLike[],
  verify: (
    snapshot: EvidenceSnapshot,
    signal: AbortSignal,
    timeoutMs: number,
    report: ActivityReporter,
  ) => Promise<VerifyResult>,
  options: {
    sessionId?: string
    turn?: number
    boundarySeq?: number
    signal?: AbortSignal
    eligible?: boolean
    isCurrent?: () => boolean
    steerThrows?: boolean
  } = {},
): TurnStoppingInput {
  return {
    sessionId: options.sessionId ?? 'session-1',
    turn: options.turn ?? 1,
    boundarySeq: options.boundarySeq ?? events.at(-1)?.seq ?? 0,
    events,
    signal: options.signal ?? new AbortController().signal,
    eligible: options.eligible ?? true,
    verify,
    steer: (_text, _report) => {
      if (options.steerThrows === true) throw new Error('steer failed')
      // Recorded by the caller through the harness callback below.
    },
    ...(options.isCurrent === undefined ? {} : { isCurrent: options.isCurrent }),
  }
}

/** Build an input that records calls into one harness. */
function harnessInput(
  harness: Harness,
  events: readonly EventLike[],
  verify: (
    snapshot: EvidenceSnapshot,
    signal: AbortSignal,
    timeoutMs: number,
    report: ActivityReporter,
  ) => Promise<VerifyResult>,
  options: Parameters<typeof makeInput>[2] = {},
): TurnStoppingInput {
  return {
    ...makeInput(
      events,
      (snapshot, signal, timeoutMs, report) => {
        harness.verifyCalls.push({ snapshot, signal, timeoutMs })
        return verify(snapshot, signal, timeoutMs, report)
      },
      options,
    ),
    steer: (text, _report) => {
      if (options.steerThrows === true) throw new Error('steer failed')
      harness.steerCalls.push(text)
    },
  }
}

const always = (result: VerifyResult) => async (): Promise<VerifyResult> => result

describe('FortisLoopController', () => {
  it('passes on sufficient evidence after one review, retains per-turn reply rows, and dedupes', async () => {
    const h = makeHarness()
    const events = testedEvents()
    const input = harnessInput(h, events, always(passOutcome))
    await h.controller.handleTurnStopping(input)
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toEqual({ state: 'passed', turn: 1, tests: 'verified' })
    expect(h.controller.historyFor('session-1', 1)).toEqual([
      { state: 'reviewing', turn: 1, activities: [] },
      { state: 'passed', turn: 1, tests: 'verified' },
    ])
    expect(h.logs.map((entry) => `${entry.state}:${entry.tests ?? ''}`)).toEqual([
      'reviewing:',
      'passed:verified',
    ])
    expect(h.verifyCalls[0]?.timeoutMs).toBe(15_000)

    // Same stop notification, same or newer boundary after the terminal state: no new work.
    await h.controller.handleTurnStopping(input)
    await h.controller.handleTurnStopping(harnessInput(h, events, always(passOutcome), { boundarySeq: 999 }))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])

    // A new turn starts without a status of its own; earlier reply rows stay in memory.
    h.controller.handleTurnStart('session-1', 2)
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'passed',
      turn: 1,
      tests: 'verified',
    })
    expect(h.controller.statusFor('session-1', 1)).toEqual({
      state: 'passed',
      turn: 1,
      tests: 'verified',
    })
    expect(h.controller.historyFor('session-1', 1)).toEqual([
      { state: 'reviewing', turn: 1, activities: [] },
      { state: 'passed', turn: 1, tests: 'verified' },
    ])
    expect(h.controller.statusFor('session-1', 2)).toBeNull()
    const turn2 = new Events()
      .turnStart(2)
      .user('Explain why the cart total is wrong, just analyze it.')
      .assistant(2, 1, 'It adds shipping before checking quantity.')
      .build()
    await h.controller.handleTurnStopping(harnessInput(h, turn2, always(passOutcome), { turn: 2 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'passed',
      turn: 2,
      tests: 'not-required',
    })
    expect(h.controller.historyFor('session-1', 2)).toEqual([
      { state: 'reviewing', turn: 2, activities: [] },
      { state: 'passed', turn: 2, tests: 'not-required' },
    ])
    expect(h.controller.statusFor('session-1', 1)).toEqual({
      state: 'passed',
      turn: 1,
      tests: 'verified',
    })
    h.controller.handleTurnEnd('session-1', 2)
    // A passed badge survives its own turn end.
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
    h.controller.handleTurnStart('session-1', 3)
    expect(h.controller.statusFor('session-1', 3)).toBeNull()
    expect(h.controller.statusFor('session-1', 2)).toEqual({
      state: 'passed',
      turn: 2,
      tests: 'not-required',
    })
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'passed',
      turn: 2,
      tests: 'not-required',
    })
  })

  it('bounds the retained reply rows per session and clears them with the session', async () => {
    const h = makeHarness()
    const total = MAX_RETAINED_STATUSES_PER_SESSION + 2
    for (let turn = 1; turn <= total; turn += 1) {
      if (turn > 1) h.controller.handleTurnStart('session-1', turn)
      const events = new Events()
        .turnStart(turn)
        .user('请只分析这个数字的含义。')
        .assistant(turn, 1, '这是分析结果。')
        .build()
      await h.controller.handleTurnStopping(harnessInput(h, events, always(passOutcome), { turn }))
    }
    expect(h.controller.statusFor('session-1', total)).toEqual({
      state: 'passed',
      turn: total,
      tests: 'not-required',
    })
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'passed',
      turn: total,
      tests: 'not-required',
    })
    expect(h.controller.statusFor('session-1', total - MAX_RETAINED_STATUSES_PER_SESSION)).toBeNull()
    expect(h.controller.statusFor('session-1', total - MAX_RETAINED_STATUSES_PER_SESSION + 1)?.turn).toBe(
      total - MAX_RETAINED_STATUSES_PER_SESSION + 1,
    )
    expect(h.controller.historyFor('session-1', total)).toEqual([
      { state: 'reviewing', turn: total, activities: [] },
      { state: 'passed', turn: total, tests: 'not-required' },
    ])
    expect(h.controller.historyFor('session-1').at(-1)?.turn).toBe(total)
    expect(h.controller.historyFor('session-1', total - MAX_RETAINED_STATUSES_PER_SESSION)).toEqual([])
    expect(
      h.controller.historyFor('session-1', total - MAX_RETAINED_STATUSES_PER_SESSION + 1).at(-1)?.turn,
    ).toBe(total - MAX_RETAINED_STATUSES_PER_SESSION + 1)

    expect(h.controller.historyFor('missing-session', 1)).toEqual([])
    h.controller.handleSessionDisposed('session-1')
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.statusFor('session-1', total)).toBeNull()
    expect(h.controller.historyFor('session-1')).toEqual([])
  })

  it('sends one steer after a revise, re-reviews in the same turn, and stops the loop at the first pass', async () => {
    const h = makeHarness()
    const firstEvents = noTestEvents()
    const outcomes = [reviseOutcome, passOutcome]
    let call = 0
    const verify = async (): Promise<VerifyResult> => outcomes[call++] ?? passOutcome

    await h.controller.handleTurnStopping(harnessInput(h, firstEvents, verify))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toHaveLength(1)
    expect(h.steerCalls[0]).toContain('FortisLoop 验收补充')
    expect(h.steerCalls[0]).toContain(REVISE.missing[0] ?? 'missing')
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'remediating',
      turn: 1,
      detail: REVISE.missing.join(' '),
      activities: [],
    })
    expect(h.controller.historyFor('session-1', 1)).toEqual([
      { state: 'reviewing', turn: 1, activities: [] },
      { state: 'remediating', turn: 1, detail: REVISE.missing.join(' '), activities: [] },
    ])
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'remediating'])

    // A duplicate notification at the same stopping boundary cannot spend the re-review.
    await h.controller.handleTurnStopping(harnessInput(h, firstEvents, verify))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toHaveLength(1)

    // After the steer the loop runs another step: the boundary advances and the re-review runs.
    const secondEvents = testedEvents()
    await h.controller.handleTurnStopping(harnessInput(h, secondEvents, verify))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steerCalls).toHaveLength(1)
    expect(h.verifyCalls[1]?.snapshot.gate.satisfied).toBe(true)
    expect(h.controller.statusFor('session-1')).toEqual({ state: 'passed', turn: 1, tests: 'verified' })
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      'reviewing',
      'remediating',
      'reviewing',
      'passed',
    ])
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'remediating', 'reviewing', 'passed'])
    expect(MAX_REVIEWS_PER_TASK).toBe(8)
    expect(MAX_STEERS_PER_TASK).toBe(7)
  })

  it('keeps steering and rechecking through eight reviews, then reports not-passed and stops', async () => {
    const h = makeHarness()
    for (let round = 1; round <= MAX_REVIEWS_PER_TASK; round += 1) {
      const events = round === 1 ? noTestEvents() : testedEvents()
      const input =
        round === 1
          ? harnessInput(h, events, always(reviseOutcome))
          : harnessInput(h, events, always(reviseOutcome), { boundarySeq: 100 + round })
      await h.controller.handleTurnStopping(input)
      expect(h.verifyCalls).toHaveLength(round)
      if (round < MAX_REVIEWS_PER_TASK) {
        expect(h.steerCalls).toHaveLength(round)
        expect(h.controller.statusFor('session-1')).toEqual({
          state: 'remediating',
          turn: 1,
          detail: REVISE.missing.join(' '),
          activities: [],
        })
      } else {
        expect(h.steerCalls).toHaveLength(MAX_STEERS_PER_TASK)
      }
    }
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steerCalls).toHaveLength(7)
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'not-passed',
      turn: 1,
      detail: REVISE.missing.join(' '),
    })
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(16)
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      ...Array.from({ length: 7 }, () => ['reviewing', 'remediating']).flat(),
      'reviewing',
      'not-passed',
    ])
    expect(h.logs.at(-1)).toMatchObject({ state: 'not-passed', turn: 1 })

    // Budget exhausted: even a much later step boundary in the same turn cannot review again.
    await h.controller.handleTurnStopping(
      harnessInput(h, testedEvents(), always(reviseOutcome), { boundarySeq: 200 }),
    )
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steerCalls).toHaveLength(7)
    expect(h.controller.statusFor('session-1')?.state).toBe('not-passed')
  })

  it('handles blocked without steering and without retrying', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(harnessInput(h, events, always(blockedOutcome)))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'blocked',
      turn: 1,
      detail: BLOCKED.reason,
    })
    expect(h.logs.at(-1)?.state).toBe('blocked')
    await h.controller.handleTurnStopping(
      harnessInput(h, events, always(blockedOutcome), { boundarySeq: 500 }),
    )
    expect(h.verifyCalls).toHaveLength(1)
  })

  it('records timeout, request failures, invalid output, and missing citations as unverified, never as pass', async () => {
    for (const code of [
      'timeout',
      'request-failed',
      'invalid-stream',
      'truncated-output',
      'invalid-json',
      'invalid-verdict',
      'invalid-references',
    ] as const) {
      const h = makeHarness()
      const events = noTestEvents()
      await h.controller.handleTurnStopping(harnessInput(h, events, always({ kind: 'unverified', code })))
      expect(h.verifyCalls).toHaveLength(1)
      expect(h.steerCalls).toEqual([])
      expect(h.controller.statusFor('session-1')).toEqual({ state: 'unverified', turn: 1 })
      expect(h.logs.at(-1)).toMatchObject({ state: 'unverified', code, turn: 1 })
      // No automatic retry for an unverified result, even after a newer boundary.
      await h.controller.handleTurnStopping(
        harnessInput(h, events, always({ kind: 'unverified', code }), { boundarySeq: 900 }),
      )
      expect(h.verifyCalls).toHaveLength(1)
    }
  })

  it('turns a thrown verify error into unverified request-failed without throwing at the hook', async () => {
    const h = makeHarness()
    const verify = async (): Promise<VerifyResult> => {
      throw new Error('adapter crashed')
    }
    await expect(
      h.controller.handleTurnStopping(harnessInput(h, noTestEvents(), verify)),
    ).resolves.toBeUndefined()
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toEqual({ state: 'unverified', turn: 1 })
    expect(h.logs.at(-1)?.code).toBe('request-failed')
  })

  it('records steer failure as unverified steer-failed with no retry', async () => {
    const h = makeHarness()
    await h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), always(reviseOutcome), { steerThrows: true }),
    )
    expect(h.controller.statusFor('session-1')).toEqual({ state: 'unverified', turn: 1 })
    expect(h.logs.at(-1)).toMatchObject({ state: 'unverified', code: 'steer-failed' })
    // The throw happened in the adapter's steer closure before the controller recorded the call.
    expect(h.steerCalls).toEqual([])
  })

  it('does no work at all when disabled, ineligible, truncated, or without real user input', async () => {
    const disabled = makeHarness({ enabled: false })
    await disabled.controller.handleTurnStopping(harnessInput(disabled, noTestEvents(), always(passOutcome)))
    expect(disabled.verifyCalls).toEqual([])
    expect(disabled.steerCalls).toEqual([])
    expect(disabled.controller.statusFor('session-1')).toBeNull()
    expect(disabled.logs).toEqual([])

    const h = makeHarness()
    await h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), always(passOutcome), { eligible: false }),
    )
    const preAborted = new AbortController()
    preAborted.abort()
    await h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), always(passOutcome), { signal: preAborted.signal }),
    )
    const truncated = new Events()
      .turnStart(1)
      .user('Fix it and run tests.')
      .assistant(1, 1, 'partial', { finish: 'max-tokens' })
      .build()
    await h.controller.handleTurnStopping(harnessInput(h, truncated, always(passOutcome)))
    const scheduled = new Events().turnStart(1).user('timer', 'schedule').assistant(1, 1, 'ok').build()
    await h.controller.handleTurnStopping(harnessInput(h, scheduled, always(passOutcome)))
    await h.controller.handleTurnStopping(harnessInput(h, [], always(passOutcome)))
    expect(h.verifyCalls).toEqual([])
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.logs).toEqual([])
  })

  it('deduplicates concurrent notifications for one stop event', async () => {
    const h = makeHarness()
    const gate = deferred<VerifyResult>()
    let calls = 0
    const verify = async (): Promise<VerifyResult> => {
      calls += 1
      return gate.promise
    }
    const events = testedEvents()
    const first = h.controller.handleTurnStopping(harnessInput(h, events, verify))
    const second = h.controller.handleTurnStopping(harnessInput(h, events, verify))
    await second
    expect(calls).toBe(1)
    expect(h.controller.statusFor('session-1')?.state).toBe('reviewing')
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing'])
    gate.resolve(passOutcome)
    await first
    expect(calls).toBe(1)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('discards an in-flight review when real user input arrives, then re-reviews within the remaining budget', async () => {
    const h = makeHarness()
    let signalSeen: AbortSignal | undefined
    const verify = async (_snapshot: EvidenceSnapshot, signal: AbortSignal): Promise<VerifyResult> => {
      signalSeen = signal
      return await new Promise<VerifyResult>((resolve) => {
        if (signal.aborted) resolve({ kind: 'cancelled' })
        else {
          signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), { once: true })
        }
      })
    }
    const pending = h.controller.handleTurnStopping(harnessInput(h, noTestEvents(), verify))
    expect(signalSeen?.aborted).toBe(false)
    h.controller.handleUserInput('session-1')
    expect(signalSeen?.aborted).toBe(true)
    await pending
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()

    // The invalidated request consumed review round 1; the next completed step uses the remaining budget.
    const afterInput = testedEvents()
    const fresh = h.controller.handleTurnStopping(
      harnessInput(h, afterInput, always(passOutcome), { boundarySeq: 500 }),
    )
    await fresh
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
    expect(h.steerCalls).toEqual([])
  })

  it('does not refund the eight-review budget when user input invalidates in-flight reviews', async () => {
    const h = makeHarness()
    const abortAwaitingVerify = async (
      _snapshot: EvidenceSnapshot,
      signal: AbortSignal,
    ): Promise<VerifyResult> =>
      await new Promise<VerifyResult>((resolve) => {
        signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), { once: true })
      })
    for (let round = 1; round <= MAX_REVIEWS_PER_TASK; round += 1) {
      const pending = h.controller.handleTurnStopping(
        harnessInput(h, noTestEvents(), abortAwaitingVerify, { boundarySeq: 100 + round }),
      )
      await Promise.resolve()
      h.controller.handleUserInput('session-1')
      await pending
      expect(h.controller.statusFor('session-1')).toBeNull()
    }
    expect(h.verifyCalls).toHaveLength(MAX_REVIEWS_PER_TASK)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(
      Array.from({ length: MAX_REVIEWS_PER_TASK }, () => 'reviewing'),
    )

    // The budget is spent even though none of those eight requests produced a verdict.
    await h.controller.handleTurnStopping(
      harnessInput(h, testedEvents(), always(passOutcome), { boundarySeq: 500 }),
    )
    expect(h.verifyCalls).toHaveLength(MAX_REVIEWS_PER_TASK)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()
  })

  it('records bounded activity rows for reviewing and remediating groups', async () => {
    const h = makeHarness()
    let sawReport = false
    const verify = async (
      _snapshot: EvidenceSnapshot,
      _signal: AbortSignal,
      _timeoutMs: number,
      report: ActivityReporter,
    ): Promise<VerifyResult> => {
      sawReport = typeof report === 'function'
      report({ kind: 'thinking', text: 'inspect the evidence' })
      for (let index = 0; index < MAX_STATUS_ACTIVITIES + 5; index += 1) {
        report({ kind: 'read', text: `file-${index}.ts` })
      }
      return reviseOutcome
    }
    const input = harnessInput(h, noTestEvents(), verify)
    const originalSteer = input.steer
    input.steer = (text, report) => {
      originalSteer(text, report)
      report({ kind: 'commands', text: 'pnpm test' })
      for (let index = 0; index < MAX_STATUS_ACTIVITIES + 5; index += 1) {
        report({ kind: 'read', text: `repair-${index}.ts` })
      }
    }
    await h.controller.handleTurnStopping(input)
    expect(sawReport).toBe(true)
    const [reviewing, remediating] = h.controller.historyFor('session-1', 1)
    expect(reviewing?.state).toBe('reviewing')
    expect(reviewing?.activities).toHaveLength(MAX_STATUS_ACTIVITIES)
    expect(reviewing?.activities?.[0]).toEqual({ kind: 'thinking', text: 'inspect the evidence' })
    expect(reviewing?.activities?.[1]).toEqual({ kind: 'read', text: 'file-0.ts' })
    expect(remediating?.state).toBe('remediating')
    expect(remediating?.activities).toHaveLength(MAX_STATUS_ACTIVITIES)
    expect(remediating?.activities?.[0]).toEqual({ kind: 'commands', text: 'pnpm test' })
    expect(h.controller.statusFor('session-1')?.activities).toHaveLength(MAX_STATUS_ACTIVITIES)
  })

  it('discards stale results when the final freshness predicate fails after the await', async () => {
    const h = makeHarness()
    let current = true
    const verify = async (): Promise<VerifyResult> => {
      current = false
      return passOutcome
    }
    await h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), verify, { isCurrent: () => current }),
    )
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing'])
  })

  it('replaces a running tool activity by id with its completed detail', async () => {
    const h = makeHarness()
    const verify = async (
      _snapshot: EvidenceSnapshot,
      _signal: AbortSignal,
      _timeoutMs: number,
      report: ActivityReporter,
    ): Promise<VerifyResult> => {
      report({
        id: 'tool:c1',
        kind: 'commands',
        text: 'pnpm test',
        input: 'pnpm test',
      })
      report({
        id: 'tool:c1',
        kind: 'commands',
        text: 'pnpm test',
        input: 'pnpm test',
        output: 'Tests 5 passed (5)',
        state: 'ok',
      })
      report({ kind: 'thinking', text: 'reviewing test evidence', detail: 'reviewing test evidence' })
      return passOutcome
    }
    await h.controller.handleTurnStopping(harnessInput(h, testedEvents(), verify))
    const reviewing = h.controller.historyFor('session-1', 1)[0]
    expect(reviewing?.state).toBe('reviewing')
    expect(reviewing?.activities).toEqual([
      {
        id: 'tool:c1',
        kind: 'commands',
        text: 'pnpm test',
        input: 'pnpm test',
        output: 'Tests 5 passed (5)',
        state: 'ok',
      },
      { kind: 'thinking', text: 'reviewing test evidence', detail: 'reviewing test evidence' },
    ])
  })

  it('discards the result silently for turn cancellation or a cancelled verify result', async () => {
    const h = makeHarness()
    const controller = new AbortController()
    const pending = h.controller.handleTurnStopping(
      harnessInput(
        h,
        noTestEvents(),
        async (_snapshot, signal) =>
          await new Promise<VerifyResult>((resolve) => {
            signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), { once: true })
          }),
        { signal: controller.signal },
      ),
    )
    await Promise.resolve()
    controller.abort()
    await pending
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing'])

    await h.controller.handleTurnStopping(harnessInput(h, noTestEvents(), always({ kind: 'cancelled' })))
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.steerCalls).toEqual([])
  })

  it('aborts an in-flight review on turn end, drops the in-progress badge, and cleans the budget', async () => {
    const h = makeHarness()
    let seen: AbortSignal | undefined
    const pending = h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), async (_snapshot, signal) => {
        seen = signal
        return await new Promise<VerifyResult>((resolve) => {
          signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), { once: true })
        })
      }),
    )
    await Promise.resolve()
    expect(h.controller.statusFor('session-1')?.state).toBe('reviewing')
    h.controller.handleTurnEnd('session-1', 1)
    expect(seen?.aborted).toBe(true)
    await pending
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.steerCalls).toEqual([])
    // Another stop after a cleared budget behaves as a fresh task (new state).
    await h.controller.handleTurnStopping(harnessInput(h, testedEvents(), always(passOutcome)))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('keeps a terminal badge after its own turn end, but clears an unfinished one', async () => {
    const h = makeHarness()
    await h.controller.handleTurnStopping(harnessInput(h, testedEvents(), always(passOutcome)))
    h.controller.handleTurnEnd('session-1', 1)
    expect(h.controller.statusFor('session-1')).toEqual({ state: 'passed', turn: 1, tests: 'verified' })

    const h2 = makeHarness()
    await h2.controller.handleTurnStopping(harnessInput(h2, noTestEvents(), always(reviseOutcome)))
    expect(h2.controller.statusFor('session-1')?.state).toBe('remediating')
    h2.controller.handleTurnEnd('session-1', 1)
    expect(h2.controller.statusFor('session-1')).toBeNull()
    expect(h2.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      'reviewing',
      'remediating',
    ])
    expect(h2.steerCalls).toHaveLength(1)
  })

  it('cleans up on session disposal and plugin dispose, cancelling in-flight work', async () => {
    const h = makeHarness()
    let seen: AbortSignal | undefined
    const pending = h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), async (_snapshot, signal) => {
        seen = signal
        return await new Promise<VerifyResult>((resolve) => {
          signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), { once: true })
        })
      }),
    )
    await Promise.resolve()
    h.controller.handleSessionDisposed('session-1')
    expect(seen?.aborted).toBe(true)
    await pending
    expect(h.controller.statusFor('session-1')).toBeNull()

    const pending2 = h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), async (_snapshot, signal) => {
        seen = signal
        return await new Promise<VerifyResult>((resolve) => {
          signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), { once: true })
        })
      }),
    )
    await Promise.resolve()
    h.controller.dispose()
    expect(seen?.aborted).toBe(true)
    await pending2
    expect(h.controller.statusFor('session-1')).toBeNull()
    const callsBefore = h.verifyCalls.length
    await h.controller.handleTurnStopping(
      harnessInput(h, testedEvents(), always(passOutcome), { boundarySeq: 1000 }),
    )
    expect(h.verifyCalls).toHaveLength(callsBefore)
    expect(h.controller.statusFor('session-1')).toBeNull()
    h.controller.handleTurnStart('session-1', 2)
    h.controller.handleTurnEnd('session-1', 2)
    h.controller.handleUserInput('session-1')
    h.controller.handleSessionDisposed('session-1')
  })

  it('isolates concurrent sessions and keeps statuses and steering separate', async () => {
    const h = makeHarness()
    const gateA = deferred<VerifyResult>()
    const gateB = deferred<VerifyResult>()
    const events = noTestEvents()
    const inputA = harnessInput(h, events, async () => gateA.promise, {
      sessionId: 'session-a',
      boundarySeq: 10,
    })
    const inputB = harnessInput(h, events, async () => gateB.promise, {
      sessionId: 'session-b',
      boundarySeq: 11,
    })
    const a = h.controller.handleTurnStopping(inputA)
    const b = h.controller.handleTurnStopping(inputB)
    await Promise.resolve()
    expect(h.controller.statusFor('session-a')?.state).toBe('reviewing')
    expect(h.controller.statusFor('session-b')?.state).toBe('reviewing')
    gateA.resolve(passOutcome)
    await a
    expect(h.controller.statusFor('session-a')?.state).toBe('passed')
    expect(h.controller.statusFor('session-b')?.state).toBe('reviewing')
    gateB.resolve(reviseOutcome)
    await b
    expect(h.controller.statusFor('session-a')?.state).toBe('passed')
    expect(h.controller.statusFor('session-b')?.state).toBe('remediating')
    expect(h.steerCalls).toHaveLength(1)
    expect(h.steerCalls[0]).toContain(REVISE.missing[0] ?? 'missing')
    expect(h.verifyCalls).toHaveLength(2)
    h.controller.handleTurnEnd('session-a', 1)
    expect(h.controller.statusFor('session-a')?.state).toBe('passed')
    expect(h.controller.statusFor('session-b')?.state).toBe('remediating')
  })

  it('emits only non-sensitive status fields in logs, never user text or tool output', async () => {
    const h = makeHarness()
    const secret = `sk-${'s'.repeat(30)}`
    const events = new Events()
      .turnStart(1)
      .user(`Please fix the private flow with ${secret}`)
      .assistant(1, 1, 'Claiming success with a sensitive output.', {
        toolCalls: [{ id: 'c1', name: 'write', arguments: `{"path":"${secret}.ts"}` }],
      })
      .toolCall(1, 1, 'c1', 'write', `{"path":"${secret}.ts"}`)
      .toolResult(1, 1, 'c1', `RAW TOOL OUTPUT ${secret}`)
      .assistant(1, 2, 'Done.')
      .build()
    await h.controller.handleTurnStopping(harnessInput(h, events, always(reviseOutcome)))
    const serialised = JSON.stringify(h.logs)
    expect(serialised).not.toContain('private flow')
    expect(serialised).not.toContain('RAW TOOL OUTPUT')
    expect(serialised).not.toContain(secret)
    for (const entry of h.logs) {
      const expectedKeys = [
        'event',
        'sessionId',
        'state',
        'turn',
        ...(entry.tests === undefined ? [] : ['tests']),
        ...(entry.code === undefined ? [] : ['code']),
        ...(entry.detail === undefined ? [] : ['detail']),
      ].sort()
      expect(Object.keys(entry).sort()).toEqual(expectedKeys)
    }
  })

  it('returns safely when evidence extraction throws and when a review result arrives after task removal', async () => {
    const h = makeHarness()
    const throwingData = {
      get source(): never {
        throw new Error('malformed user payload')
      },
    }
    const brokenInput = [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: throwingData },
    ] as unknown as readonly EventLike[]
    await expect(
      h.controller.handleTurnStopping(harnessInput(h, brokenInput, always(passOutcome))),
    ).resolves.toBeUndefined()
    expect(h.verifyCalls).toEqual([])
    expect(h.logs).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()

    const verify = async (): Promise<VerifyResult> => {
      h.controller.handleSessionDisposed('session-1')
      return passOutcome
    }
    await expect(
      h.controller.handleTurnStopping(harnessInput(h, testedEvents(), verify)),
    ).resolves.toBeUndefined()
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()
  })

  it('turns a throw after cancellation into a discarded cancelled result', async () => {
    const h = makeHarness()
    const controller = new AbortController()
    const verify = async (): Promise<VerifyResult> => {
      controller.abort()
      throw new Error('thrown after abort')
    }
    await h.controller.handleTurnStopping(
      harnessInput(h, noTestEvents(), verify, { signal: controller.signal }),
    )
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing'])
  })

  it('ignores inputs for unknown sessions, terminal tasks, and nonexistent turns', async () => {
    const h = makeHarness()
    await h.controller.handleTurnStopping(harnessInput(h, testedEvents(), always(passOutcome)))
    // Terminal task is not in flight: user input is a no-op there.
    h.controller.handleUserInput('session-1')
    // Unknown sessions and turns take the cleanup fast paths.
    h.controller.handleUserInput('unknown-session')
    h.controller.handleTurnStart('unknown-session', 5)
    h.controller.handleTurnEnd('unknown-session', 5)
    h.controller.handleTurnEnd('session-1', 99)
    h.controller.handleTurnEnd('session-1', 1)
    expect(h.controller.statusFor('session-1')).toEqual({
      state: 'passed',
      turn: 1,
      tests: 'verified',
    })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steerCalls).toEqual([])
  })
})
