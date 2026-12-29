import { describe, expect, it } from 'vitest'
import {
  FortisLoopController,
  MAX_RETAINED_STATUSES_PER_SESSION,
  MAX_REVIEWS_PER_TASK,
  MAX_STEERS_PER_TASK,
  type TurnStoppingInput,
} from '../../src/core/controller.js'
import type {
  ActivityReporter,
  EventLike,
  EvidenceSnapshot,
  LogEntry,
  ReviewErrorCode,
  VerificationResult,
  VerifyResult,
} from '../../src/core/types.js'
import { Events, cartTurn } from '../helpers/fixtures.js'

const PASS: VerificationResult = {
  verdict: 'PASS',
  summary: 'Evidence supports completion.',
  evidence: ['Tests passed after the fix.'],
  issues: [],
  clarifications: [],
}
const INCOMPLETE: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: 'One requirement remains unfixed.',
  evidence: ['The latest test still fails.'],
  issues: [
    {
      type: 'incorrect',
      requirement: 'Fix the regression.',
      finding: 'The regression test still fails.',
      suggestion: 'Fix the cause and run the test again.',
    },
  ],
  clarifications: [],
}
const UNVERIFIED: VerificationResult = {
  verdict: 'UNVERIFIED',
  summary: 'The latest test result is missing.',
  evidence: ['The test file was added.'],
  issues: [
    {
      type: 'unverified',
      requirement: 'Confirm the new test passes.',
      finding: 'There is no test result after the latest change.',
      suggestion: 'Run the test before changing code.',
    },
  ],
  clarifications: [],
}
const BLOCKED: VerificationResult = {
  verdict: 'BLOCKED',
  summary: 'The integration environment is inaccessible.',
  evidence: ['The environment denied access.'],
  issues: [
    {
      type: 'blocked',
      requirement: 'Run the integration test.',
      finding: 'No authorized environment is available.',
      suggestion: 'Grant access to the integration environment.',
    },
  ],
  clarifications: [],
}
const CLARIFY_Q1: VerificationResult = {
  verdict: 'NEEDS_CLARIFICATION',
  summary: 'The export format is undecided.',
  evidence: ['CSV and JSON are both possible.'],
  issues: [],
  clarifications: [
    {
      question: 'Which export format do you want?',
      reason: 'The format changes the deliverable.',
      options: ['CSV', 'JSON'],
      recommendation: 'JSON.',
    },
  ],
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

interface Harness {
  controller: FortisLoopController
  logs: LogEntry[]
  verifyCalls: { snapshot: EvidenceSnapshot; signal: AbortSignal }[]
  steers: string[]
}

function makeHarness(config: Partial<{ enabled: boolean }> = {}): Harness {
  const logs: LogEntry[] = []
  const verifyCalls: Harness['verifyCalls'] = []
  const steers: string[] = []
  const controller = new FortisLoopController({
    config: { enabled: true, ...config },
    log: (entry) => logs.push(entry),
  })
  return { controller, logs, verifyCalls, steers }
}

function inputFor(
  h: Harness,
  events: readonly EventLike[],
  outcome: VerifyResult | VerificationResult | (() => Promise<VerifyResult | VerificationResult>),
  options: {
    boundarySeq?: number
    turn?: number
    signal?: AbortSignal
    eligible?: boolean
    waitingQuestions?: string[]
    isCurrent?: () => boolean | Promise<boolean>
    report?: (report: ActivityReporter) => void
  } = {},
): TurnStoppingInput {
  return {
    sessionId: 'session-1',
    turn: options.turn ?? 1,
    boundarySeq: options.boundarySeq ?? 500,
    events,
    signal: options.signal ?? new AbortController().signal,
    eligible: options.eligible ?? true,
    waitingQuestions: options.waitingQuestions ?? [],
    ...(options.isCurrent === undefined ? {} : { isCurrent: options.isCurrent }),
    verify: (snapshot, signal, report) => {
      h.verifyCalls.push({ snapshot, signal })
      options.report?.(report)
      if (typeof outcome === 'function') {
        return outcome().then((value) =>
          'kind' in value ? value : { kind: 'verdict' as const, verdict: value },
        )
      }
      return Promise.resolve('kind' in outcome ? outcome : { kind: 'verdict', verdict: outcome })
    },
    steer: (text) => {
      h.steers.push(text)
    },
  }
}

const noTestEvents = () => cartTurn({ test: false }).build()
function nextTurnEvents(turn: number, text: string, start = 500): readonly EventLike[] {
  return new Events(start).turnStart(turn).user(text).assistant(turn, 1, '已根据你的选择处理。').build()
}

describe('FortisLoopController verification protocol', () => {
  it('uses the required default budgets (8 reviews, 7 remediation feedbacks)', () => {
    expect(MAX_REVIEWS_PER_TASK).toBe(8)
    expect(MAX_STEERS_PER_TASK).toBe(7)
    expect(MAX_RETAINED_STATUSES_PER_SESSION).toBe(32)
  })

  it.each([
    ['PASS', PASS, 'passed'],
    ['BLOCKED', BLOCKED, 'blocked'],
  ] as const)(
    '%s shows its own state with a concise detail and never injects',
    async (_label, outcome, expected) => {
      const h = makeHarness()
      await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), outcome))
      expect(h.verifyCalls).toHaveLength(1)
      expect(h.steers).toEqual([])
      expect(h.controller.statusFor('session-1')).toMatchObject({
        state: expected,
        turn: 1,
        detail: expect.stringContaining(outcome.summary),
      })
      expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
        'reviewing',
        expected,
      ])
      expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', expected])
      expect(h.logs[1]).not.toHaveProperty('detail')
      // BLOCKED is terminal for passive stops. A PASS without a reliable
      // fingerprint cannot be cached and must be reverified at a new stop.
      await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), outcome, { boundarySeq: 600 }))
      expect(h.verifyCalls).toHaveLength(_label === 'PASS' ? 2 : 1)
    },
  )

  it('puts an ERROR verdict in the plugin-side error state, never injects, and allows a later passive retry', async () => {
    const h = makeHarness()
    const outcome: VerifyResult = { kind: 'error', code: 'invalid-verdict' }
    await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), outcome))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toEqual([])
    const status = h.controller.statusFor('session-1')
    expect(status).toMatchObject({ state: 'error', code: 'invalid-verdict', turn: 1 })
    expect(status?.detail).toContain('独立验收未完成')
    expect(status?.detail).not.toContain('Summary')
    expect(h.logs.at(-1)).toMatchObject({ state: 'error', code: 'invalid-verdict' })
    await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })
    expect(h.steers).toEqual([])
  })

  it('maps runtime errors to error, never business UNVERIFIED', async () => {
    for (const code of ['request-failed', 'invalid-json', 'steer-failed'] as ReviewErrorCode[]) {
      const h = makeHarness()
      await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), { kind: 'error', code }))
      expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'error', code })
      expect(h.steers).toEqual([])
    }
    const h = makeHarness()
    await h.controller.handleTurnStopping(
      inputFor(h, noTestEvents(), async () => {
        throw new Error('boom')
      }),
    )
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'error', code: 'request-failed' })
  })

  it('INCOMPLETE → PASS uses exactly two reviews and one templated remediation feedback', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(inputFor(h, events, INCOMPLETE))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('<fortisloop-verification>\nStatus: INCOMPLETE\nAttempt: 1/8')
    expect(h.steers[0]).toContain('Finding: The regression test still fails.')
    expect(h.steers[0]).toContain('</fortisloop-verification>')
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'incomplete', turn: 1 })
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'incomplete'])

    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed', turn: 1 })
    expect(h.verifyCalls.map((call) => call.signal.aborted)).toEqual([false, false])
  })

  it('UNVERIFIED → PASS asks to verify first and keeps the feedback non-accusatory', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(inputFor(h, events, UNVERIFIED))
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Status: UNVERIFIED')
    expect(h.steers[0]).toContain('Missing evidence: There is no test result after the latest change.')
    expect(h.steers[0]).toContain('先验证现有实现')
    expect(h.steers[0]).not.toContain('Finding:')
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('eight failed reviews never reset the budget or inject a ninth verification', async () => {
    for (const [first, second, finalState] of [
      [INCOMPLETE, INCOMPLETE, 'incomplete'],
      [INCOMPLETE, UNVERIFIED, 'unverified'],
      [UNVERIFIED, INCOMPLETE, 'incomplete'],
      [UNVERIFIED, UNVERIFIED, 'unverified'],
    ] as const) {
      const h = makeHarness()
      const events = noTestEvents()
      for (let attempt = 1; attempt <= 8; attempt += 1) {
        await h.controller.handleTurnStopping(
          inputFor(h, events, attempt % 2 === 1 ? first : second, { boundarySeq: 600 + attempt * 100 }),
        )
      }
      expect(h.verifyCalls).toHaveLength(8)
      expect(h.steers).toHaveLength(7)
      expect(h.steers[0]).toContain('Attempt: 1/8')
      expect(h.steers[6]).toContain('Attempt: 7/8')
      expect(h.controller.statusFor('session-1')).toMatchObject({ state: finalState, turn: 1 })
      expect(h.controller.statusFor('session-1')?.detail).toContain(second.issues[0]!.finding)
      // Duplicate stop at the same boundary and any later stop after the final result are no-ops.
      await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 1400 }))
      await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 1500 }))
      expect(h.verifyCalls).toHaveLength(8)
      expect(h.steers).toHaveLength(7)
    }
  })

  it('a disabled plugin, an ineligible turn, a truncated turn or a waiting user question makes no verifier call', async () => {
    const disabled = makeHarness({ enabled: false })
    await disabled.controller.handleTurnStopping(inputFor(disabled, noTestEvents(), PASS))
    expect(disabled.verifyCalls).toEqual([])
    expect(disabled.steers).toEqual([])

    const waiting = makeHarness()
    await waiting.controller.handleTurnStopping(
      inputFor(waiting, noTestEvents(), PASS, { waitingQuestions: ['Which export format?'] }),
    )
    expect(waiting.verifyCalls).toEqual([])
    expect(waiting.steers).toEqual([])
    // After the host wait clears and the user answers, verification proceeds normally.
    waiting.controller.handleUserInput('session-1')
    await waiting.controller.handleTurnStopping(
      inputFor(waiting, noTestEvents(), PASS, { boundarySeq: 600, waitingQuestions: [] }),
    )
    expect(waiting.verifyCalls).toHaveLength(1)

    const ineligible = makeHarness()
    await ineligible.controller.handleTurnStopping(
      inputFor(ineligible, noTestEvents(), PASS, { eligible: false }),
    )
    expect(ineligible.verifyCalls).toEqual([])

    const aborted = new AbortController()
    aborted.abort()
    const cancelledHarness = makeHarness()
    await cancelledHarness.controller.handleTurnStopping(
      inputFor(cancelledHarness, noTestEvents(), PASS, { signal: aborted.signal }),
    )
    expect(cancelledHarness.verifyCalls).toEqual([])

    const truncated: EventLike[] = [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        data: { role: 'user', content: [{ type: 'text', text: '请修复问题。' }], source: { kind: 'user' } },
      },
      {
        type: 'assistant/message',
        seq: 3,
        data: {
          turn: 1,
          step: 1,
          message: { role: 'assistant', content: [{ type: 'text', text: 'partial' }] },
          stream: [{ type: 'chunk', chunk: { type: 'finish', reason: { kind: 'max-tokens' } } }],
        },
      },
    ]
    const trunc = makeHarness()
    await trunc.controller.handleTurnStopping(inputFor(trunc, truncated, PASS))
    expect(trunc.verifyCalls).toEqual([])
  })

  it('NEEDS_CLARIFICATION injects one question, never consumes a remediation, and yields until a real answer', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(inputFor(h, events, CLARIFY_Q1))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Status: NEEDS_CLARIFICATION\nAttempt: 1/8')
    expect(h.steers[0]).toContain('Question: Which export format do you want?')
    expect(h.steers[0]).toContain('Options:\n   - CSV\n   - JSON')
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'needs-clarification' })
    expect(h.controller.statusFor('session-1')?.detail).toContain('Which export format')

    // Main Agent has not asked the user yet and stops again: zero extra reviews/injections.
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)

    // A real user answer clears the wait; the same turn may use its remaining reviews.
    h.controller.handleUserInput('session-1')
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 700 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
    // q1 was the only pending question and was resolved by the non-clarification verdict.
    expect(h.verifyCalls[1]?.snapshot.priorClarifications).toHaveLength(1)
  })

  it('a clarification found at the final review still asks once, then does not run a ninth review in the same turn', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    for (let attempt = 1; attempt <= 7; attempt += 1) {
      await h.controller.handleTurnStopping(
        inputFor(h, events, INCOMPLETE, { boundarySeq: 600 + attempt * 100 }),
      )
    }
    await h.controller.handleTurnStopping(inputFor(h, events, CLARIFY_Q1, { boundarySeq: 1400 }))
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(8)
    expect(h.steers[7]).toContain('Attempt: 8/8')
    expect(h.steers[7]).toContain('Status: NEEDS_CLARIFICATION')
    expect(h.controller.statusFor('session-1')?.state).toBe('needs-clarification')
    h.controller.handleUserInput('session-1')
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 1500 }))
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(8)
  })

  it('a host-confirmed active question at stop yields without review; no duplicate question is injected', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(
      inputFor(h, events, PASS, { waitingQuestions: ['Which export format do you want?'] }),
    )
    expect(h.verifyCalls).toHaveLength(0)
    expect(h.steers).toHaveLength(0)
    expect(h.controller.statusFor('session-1')).toBeNull()
    // Once the host confirms the user answered, the next stop may proceed.
    h.controller.handleUserInput('session-1')
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(1)
  })

  it('uses a new turn budget after a user answer, passes prior questions into verification, and dedupes answered questions', async () => {
    const h = makeHarness()
    const first = noTestEvents()
    await h.controller.handleTurnStopping(inputFor(h, first, CLARIFY_Q1))
    expect(h.steers).toHaveLength(1)
    h.controller.handleUserInput('session-1')
    h.controller.handleTurnStart('session-1', 2)
    const turn2 = nextTurnEvents(2, '第二个，只导出本月。')
    // The next turn asks a different remaining question; q1 must not be asked again.
    const secondQuestion: VerificationResult = {
      verdict: 'NEEDS_CLARIFICATION',
      summary: 'The remaining date range is unclear.',
      evidence: [],
      issues: [],
      clarifications: [
        {
          question: 'Which month should be exported?',
          reason: 'The range changes the report.',
          options: ['This month', 'Last month'],
        },
      ],
    }
    await h.controller.handleTurnStopping(inputFor(h, turn2, secondQuestion, { turn: 2 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.priorClarifications?.map((q) => q.question)).toEqual([
      'Which export format do you want?',
    ])
    expect(h.steers).toHaveLength(2)
    expect(h.steers[1]).toContain('Attempt: 1/8')
    expect(h.steers[1]).toContain('Which month should be exported?')
    expect(h.steers[1]).not.toContain('Which export format do you want?')
    // A later result must not re-ask an answered question even if the model returns it again.
    h.controller.handleUserInput('session-1')
    h.controller.handleTurnStart('session-1', 3)
    const turn3 = nextTurnEvents(3, '本月，JSON。', 900)
    const repeatAnswered: VerificationResult = {
      ...CLARIFY_Q1,
      clarifications: [
        CLARIFY_Q1.clarifications[0]!,
        { question: 'Which year?', reason: 'The year changes the range.', options: [] },
      ],
    }
    await h.controller.handleTurnStopping(inputFor(h, turn3, repeatAnswered, { turn: 3 }))
    expect(h.steers).toHaveLength(3)
    expect(h.steers[2]).toContain('Which year?')
    expect(h.steers[2]).not.toContain('Which export format do you want?')
  })

  it('a valid user answer in a new turn resets both budgets after a terminal incomplete task', async () => {
    const h = makeHarness()
    const first = noTestEvents()
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      await h.controller.handleTurnStopping(
        inputFor(h, first, INCOMPLETE, { boundarySeq: 500 + attempt * 100 }),
      )
    }
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(7)
    h.controller.handleTurnEnd('session-1', 1)
    h.controller.handleTurnStart('session-1', 2)
    const turn2 = nextTurnEvents(2, '再试一次。')
    await h.controller.handleTurnStopping(inputFor(h, turn2, INCOMPLETE, { turn: 2 }))
    expect(h.verifyCalls).toHaveLength(9)
    expect(h.steers).toHaveLength(8)
    expect(h.steers[7]).toContain('Attempt: 1/8')
  })

  it('does not inject a feedback message when its delivery throws; it becomes plugin ERROR', async () => {
    const h = makeHarness()
    const input = inputFor(h, noTestEvents(), INCOMPLETE)
    input.steer = () => {
      throw new Error('cannot steer')
    }
    await h.controller.handleTurnStopping(input)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'error', code: 'steer-failed' })
    expect(h.logs.at(-1)).toMatchObject({ state: 'error', code: 'steer-failed' })
    await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(1)
  })

  it('cancellation or a stale result discards in-flight work while retaining consumed budget', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const abort = new AbortController()
    const first = h.controller.handleTurnStopping(
      inputFor(h, events, () => pending.promise, { signal: abort.signal }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    abort.abort()
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    expect(h.controller.statusFor('session-1')).toBeNull()
    // The cancelled attempt consumed one review; the next stop can use the second one.
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('a failed final freshness predicate discards the verdict and allows only the remaining budget', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    let current = true
    const pending = h.controller.handleTurnStopping(
      inputFor(
        h,
        events,
        () => {
          current = false
          return Promise.resolve(PASS)
        },
        { isCurrent: () => current },
      ),
    )
    await pending
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(['reviewing'])
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('awaits an async freshness predicate and discards a stale verdict', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    let checks = 0
    const pending = h.controller.handleTurnStopping(
      inputFor(h, events, PASS, {
        isCurrent: async () => {
          await Promise.resolve()
          checks += 1
          return false
        },
      }),
    )
    await pending
    expect(checks).toBe(1)
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(['reviewing'])
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('treats a rejected freshness check as stale and never publishes the verdict', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(
      inputFor(h, events, PASS, {
        isCurrent: async () => {
          await Promise.resolve()
          throw new Error('freshness lookup failed')
        },
      }),
    )
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(['reviewing'])
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('keeps the attempt in flight during an async freshness check and discards it if invalidated', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: (current: boolean) => void
    const freshness = new Promise<boolean>((resolve) => {
      release = resolve
    })
    const run = h.controller.handleTurnStopping(
      inputFor(h, events, PASS, {
        isCurrent: () => {
          entered()
          return freshness
        },
      }),
    )
    await enteredPromise
    h.controller.invalidateInFlight('session-1')
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    release(true)
    await run
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(['reviewing'])
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('discards the verdict when the stop signal aborts during an async freshness check', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const abort = new AbortController()
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: (current: boolean) => void
    const freshness = new Promise<boolean>((resolve) => {
      release = resolve
    })
    const run = h.controller.handleTurnStopping(
      inputFor(h, events, PASS, {
        signal: abort.signal,
        isCurrent: () => {
          entered()
          return freshness
        },
      }),
    )
    await enteredPromise
    abort.abort()
    release(true)
    await run
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(['reviewing'])
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('handles synchronous invalidation from verify without retaining or accepting the flight', async () => {
    const h = makeHarness()
    const pending = deferred<VerifyResult>()
    const run = h.controller.handleTurnStopping(
      inputFor(h, noTestEvents(), () => {
        h.controller.invalidateInFlight('session-1')
        return pending.promise
      }),
    )
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    await run
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.steers).toEqual([])
    await h.controller.handleTurnStopping(inputFor(h, noTestEvents(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')?.state).toBe('passed')
  })

  it('invalidates only the in-flight attempt while retaining its consumed budget', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const run = h.controller.handleTurnStopping(inputFor(h, events, () => pending.promise))
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.verifyCalls[0]?.signal.aborted).toBe(false)
    h.controller.invalidateInFlight('session-1')
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    await run
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual(['reviewing'])
    expect(h.steers).toEqual([])

    // The invalidated attempt consumed one review; only seven remain.
    for (let attempt = 2; attempt <= 8; attempt += 1) {
      await h.controller.handleTurnStopping(
        inputFor(h, events, INCOMPLETE, { boundarySeq: 500 + attempt * 100 }),
      )
    }
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(6)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'incomplete' })
    await h.controller.handleTurnStopping(inputFor(h, events, PASS, { boundarySeq: 2000 }))
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(6)
    // Invalidation never alters a terminal status or unrelated session state.
    h.controller.invalidateInFlight('session-1')
    h.controller.invalidateInFlight('unknown-session')
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'incomplete' })
  })

  it('retains bounded status history, clears in-progress rows at turn end, and clears all session state on dispose', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(inputFor(h, events, PASS))
    for (let turn = 2; turn <= MAX_RETAINED_STATUSES_PER_SESSION + 3; turn += 1) {
      h.controller.handleTurnStart('session-1', turn)
      const turnEvents = nextTurnEvents(turn, '继续。', 1000 + turn * 10)
      await h.controller.handleTurnStopping(
        inputFor(h, turnEvents, PASS, { turn, boundarySeq: 1000 + turn * 10 }),
      )
    }
    expect(h.controller.historyFor('session-1').length).toBeGreaterThan(0)
    expect(h.controller.statusFor('session-1')?.turn).toBe(MAX_RETAINED_STATUSES_PER_SESSION + 3)
    h.controller.handleSessionDisposed('session-1')
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1')).toEqual([])
  })

  it('forwards activity reports and keeps activities on reviewing entries only', async () => {
    const h = makeHarness()
    let sawReport = false
    await h.controller.handleTurnStopping(
      inputFor(h, noTestEvents(), PASS, {
        report: (report) => {
          sawReport = true
          report({ kind: 'read', id: 'tool:1', text: 'file.ts' })
          report({ kind: 'read', id: 'tool:1', text: 'file.ts updated' })
          report({ kind: 'commands', text: 'npm test' })
        },
      }),
    )
    expect(sawReport).toBe(true)
    const history = h.controller.historyFor('session-1', 1)
    expect(history[0]?.activities?.map((a) => a.text)).toEqual(['file.ts updated', 'npm test'])
    expect(history[1]?.activities).toBeUndefined()
  })
})
