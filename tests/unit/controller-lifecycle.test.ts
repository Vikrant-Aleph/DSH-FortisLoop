import { describe, expect, it } from 'vitest'
import { FortisLoopController } from '../../src/core/controller.js'
import type {
  ActivityReporter,
  EventLike,
  EvidenceSnapshot,
  VerificationResult,
  VerifyResult,
} from '../../src/core/types.js'
import { CART_TASK, Events, cartTurn } from '../helpers/fixtures.js'

const PASS: VerificationResult = {
  verdict: 'PASS',
  summary: 'Evidence supports completion.',
  evidence: ['The work is present.'],
  issues: [],
  clarifications: [],
}

const INCOMPLETE: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: 'A gap remains.',
  evidence: ['The fix is incomplete.'],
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function harness() {
  const verifyCalls: { snapshot: EvidenceSnapshot; signal: AbortSignal }[] = []
  const steers: string[] = []
  const controller = new FortisLoopController({ config: { enabled: true } })
  const input = (
    events: readonly EventLike[],
    outcome: VerifyResult | VerificationResult | (() => Promise<VerifyResult>),
    options: { turn?: number; boundarySeq?: number; signal?: AbortSignal } = {},
  ) => {
    const turn = options.turn ?? 1
    const result =
      typeof outcome === 'function'
        ? outcome
        : async (): Promise<VerifyResult> =>
            'kind' in outcome ? outcome : { kind: 'verdict', verdict: outcome }
    const stopping = {
      sessionId: 's',
      turn,
      boundarySeq: options.boundarySeq ?? 500,
      events,
      signal: options.signal ?? new AbortController().signal,
      eligible: true,
      verify: (snapshot: EvidenceSnapshot, signal: AbortSignal, _report: ActivityReporter) => {
        verifyCalls.push({ snapshot, signal })
        return result()
      },
      steer: (text: string) => {
        steers.push(text)
      },
      isCurrent: () => true,
    }
    return stopping
  }
  return { controller, verifyCalls, steers, input }
}

const events = () => cartTurn({ test: true }).build()

describe('FortisLoopController lifecycle and accessors', () => {
  it('returns null/empty for unknown sessions and reads explicit or highest-turn status/history', async () => {
    const h = harness()
    expect(h.controller.statusFor('missing')).toBeNull()
    expect(h.controller.historyFor('missing')).toEqual([])
    expect(h.controller.historyFor('missing', 1)).toEqual([])
    await h.controller.handleTurnStopping(h.input(events(), PASS))
    expect(h.controller.statusFor('s', 1)).toMatchObject({ state: 'passed', turn: 1 })
    expect(h.controller.statusFor('s', 99)).toBeNull()
    expect(h.controller.historyFor('s')).toHaveLength(2)
    expect(h.controller.historyFor('s', 1)).toHaveLength(2)
    const copy = h.controller.statusFor('s', 1)
    if (copy !== null) copy.state = 'error'
    expect(h.controller.statusFor('s', 1)?.state).toBe('passed')
  })

  it('ignores a turn with no real user message or only plugin feedback', async () => {
    const h = harness()
    await h.controller.handleTurnStopping(h.input([{ type: 'turn/start', seq: 1, data: { turn: 1 } }], PASS))
    expect(h.verifyCalls).toEqual([])
    const feedbackOnly = new Events(1)
      .turnStart(1)
      .push('user/message', {
        role: 'user',
        content: [{ type: 'text', text: 'plugin feedback only' }],
        source: { kind: 'fortisloop-review' },
      })
      .build()
    await h.controller.handleTurnStopping(h.input(feedbackOnly, PASS))
    expect(h.verifyCalls).toEqual([])
  })

  it('ignores duplicate in-flight stops and a stale boundary', async () => {
    const h = harness()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleTurnStopping(h.input(events(), () => pending.promise))
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    await h.controller.handleTurnStopping(h.input(events(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(1)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    expect(h.controller.statusFor('s', 1)?.state).toBe('passed')
    await h.controller.handleTurnStopping(h.input(events(), PASS, { boundarySeq: 500 }))
    expect(h.verifyCalls).toHaveLength(1)
  })

  it('discards an in-flight result after the turn ends, then allows a fresh turn budget', async () => {
    const h = harness()
    const pending = deferred<VerifyResult>()
    const firstEvents = events()
    const first = h.controller.handleTurnStopping(h.input(firstEvents, () => pending.promise))
    await Promise.resolve()
    h.controller.handleTurnEnd('s', 1)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    expect(h.controller.statusFor('s', 1)).toBeNull()
    expect(h.controller.historyFor('s', 1).map((entry) => entry.state)).toEqual(['reviewing'])

    h.controller.handleTurnStart('s', 2)
    const turn2 = new Events(900).turnStart(2).user('继续。').assistant(2, 1, '完成。').build()
    await h.controller.handleTurnStopping(h.input(turn2, PASS, { turn: 2, boundarySeq: 950 }))
    expect(h.controller.statusFor('s', 2)).toMatchObject({ state: 'passed', turn: 2 })
    expect(h.controller.statusFor('s')).toMatchObject({ state: 'passed', turn: 2 })
  })

  it('user input aborts an in-flight request and drops its late result', async () => {
    const h = harness()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleTurnStopping(h.input(events(), () => pending.promise))
    await Promise.resolve()
    h.controller.handleUserInput('s')
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    expect(h.controller.statusFor('s')).toBeNull()
    expect(h.controller.historyFor('s', 1).map((entry) => entry.state)).toEqual(['reviewing'])
  })

  it('dispose cancels in-flight work, ignores its result, and refuses later stops', async () => {
    const h = harness()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleTurnStopping(h.input(events(), () => pending.promise))
    await Promise.resolve()
    h.controller.dispose()
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    expect(h.controller.statusFor('s')).toBeNull()
    await h.controller.handleTurnStopping(h.input(events(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(1)
    h.controller.handleTurnStart('s', 2)
    h.controller.handleSessionDisposed('missing-session')
  })

  it('ignores cancellation/error results and allows the remaining review after cancel', async () => {
    const h = harness()
    const first = h.controller.handleTurnStopping(h.input(events(), { kind: 'cancelled' }))
    await first
    expect(h.controller.statusFor('s')).toBeNull()
    await h.controller.handleTurnStopping(h.input(events(), PASS, { boundarySeq: 600 }))
    expect(h.controller.statusFor('s')?.state).toBe('passed')
  })

  it('treats a verify rejection as plugin ERROR rather than a business verdict', async () => {
    const h = harness()
    await h.controller.handleTurnStopping(
      h.input(events(), async () => {
        throw new Error('aborted')
      }),
    )
    expect(h.controller.statusFor('s')).toMatchObject({ state: 'error', code: 'request-failed' })
  })

  it('uses English hints when the user request is in English', async () => {
    const h = harness()
    const english = new Events(1)
      .turnStart(1)
      .user('Fix the bug and run the regression tests.')
      .assistant(1, 1, 'Done.')
      .build()
    await h.controller.handleTurnStopping(h.input(english, INCOMPLETE))
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Address only the unresolved requirements above')
    expect(h.steers[0]).toContain('Requirement: Fix the bug.')
    expect(h.steers[0]).not.toContain('请只处理上述')
  })

  it('clears pending clarification state after session disposal and after an error terminal', async () => {
    const h = harness()
    const q = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need a choice.',
      evidence: ['Two choices.'],
      issues: [],
      clarifications: [{ question: 'Which?', reason: 'Matters.', options: [] }],
    }
    await h.controller.handleTurnStopping(h.input(events(), q))
    expect(h.steers).toHaveLength(1)
    h.controller.handleSessionDisposed('s')
    await h.controller.handleTurnStopping(h.input(events(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('s')?.state).toBe('passed')
  })

  it('does not inject a clarification if the host reports an active question while verification is finishing', async () => {
    const h = harness()
    const waiting: string[] = []
    const stopping = h.input(events(), async () => {
      waiting.push('Which export format?')
      return {
        kind: 'verdict',
        verdict: {
          verdict: 'NEEDS_CLARIFICATION',
          summary: 'Need a choice.',
          evidence: ['Two choices.'],
          issues: [],
          clarifications: [{ question: 'Which format?', reason: 'It matters.', options: [] }],
        },
      }
    })
    ;(stopping as { waitingQuestions?: string[] }).waitingQuestions = waiting
    await h.controller.handleTurnStopping(stopping)
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toEqual([])
    expect(h.controller.statusFor('s')).toMatchObject({ state: 'needs-clarification' })
  })

  it('handles lifecycle calls for unknown/same turns without disturbing an active task', async () => {
    const h = harness()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleTurnStopping(h.input(events(), () => pending.promise))
    await Promise.resolve()
    h.controller.handleTurnStart('s', 1) // same turn: kept, not aborted
    h.controller.handleTurnEnd('s', 99) // unknown turn: no-op
    h.controller.handleTurnStart('missing-session', 2)
    expect(h.verifyCalls[0]?.signal.aborted).toBe(false)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    expect(h.controller.statusFor('s')?.state).toBe('passed')
  })

  it('reports a protocol error instead of repeating an already answered clarification question', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'First question.',
      evidence: [],
      issues: [],
      clarifications: [{ question: 'Q1?', reason: 'R1', options: [] }],
    }
    const q2 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Second question.',
      evidence: [],
      issues: [],
      clarifications: [{ question: 'Q2?', reason: 'R2', options: [] }],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    h.controller.handleUserInput('s')
    h.controller.handleTurnStart('s', 2)
    const turn2 = new Events(700).turnStart(2).user('回答 Q1。').assistant(2, 1, '继续。').build()
    await h.controller.handleTurnStopping(h.input(turn2, q2, { turn: 2, boundarySeq: 800 }))
    expect(h.steers).toHaveLength(2)
    h.controller.handleUserInput('s')
    h.controller.handleTurnStart('s', 3)
    const turn3 = new Events(900).turnStart(3).user('回答 Q2。').assistant(3, 1, '继续。').build()
    await h.controller.handleTurnStopping(h.input(turn3, q1, { turn: 3, boundarySeq: 1000 }))
    // Q1 was already answered in turn 2: the empty filtered batch is a
    // verifier protocol anomaly, never a repeated question or a PASS.
    expect(h.steers).toHaveLength(2)
    expect(h.controller.statusFor('s', 3)).toMatchObject({
      state: 'error',
      code: 'invalid-verdict',
    })
  })

  it('keeps concurrent session tasks and statuses isolated', async () => {
    const h = harness()
    const pending = deferred<VerifyResult>()
    const first = h.input(events(), () => pending.promise)
    first.sessionId = 'session-a'
    const second = h.input(events(), INCOMPLETE)
    second.sessionId = 'session-b'
    const pendingStop = h.controller.handleTurnStopping(first)
    await h.controller.handleTurnStopping(second)
    expect(h.controller.statusFor('session-b')?.state).toBe('incomplete')
    expect(h.controller.statusFor('session-a')?.state).toBe('reviewing')
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Status: INCOMPLETE')
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await pendingStop
    expect(h.controller.statusFor('session-a')?.state).toBe('passed')
    expect(h.controller.statusFor('session-b')?.state).toBe('incomplete')
  })

  it('clears pending, answered and waiting clarification state on an unmarked task switch and starts fresh input and budget', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need format.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'Changes output.', options: ['CSV', 'JSON'] },
      ],
    }
    const q2 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need month.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which month?', reason: 'Changes range.', options: ['This month', 'Last month'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    // A direct option answer is an answer, not a new task: it must keep the
    // pending clarification for the next verification.
    h.controller.handleUserInput('s', { text: 'JSON', source: 'user' })
    await h.controller.handleTurnStopping(h.input(events(), q2, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.priorClarifications?.map((item) => item.question)).toEqual([
      'Which export format?',
    ])
    expect(h.steers).toHaveLength(2)

    const newTaskText = '导出报表，使用英文表头，可以上传。'
    h.controller.handleUserInput('s', { text: newTaskText, source: 'user' })
    h.controller.handleTurnStart('s', 2)
    const turn2 = new Events(500).turnStart(2).user(newTaskText).assistant(2, 1, '已按新要求导出。').build()
    await h.controller.handleTurnStopping(h.input([...events(), ...turn2], q2, { turn: 2, boundarySeq: 700 }))
    expect(h.verifyCalls).toHaveLength(3)
    expect(h.verifyCalls[2]?.snapshot.priorClarifications).toBeUndefined()
    expect(h.verifyCalls[2]?.snapshot.requirements?.map((record) => record.text)).toEqual([newTaskText])
    // The old pending/answered questions were cleared: asking the reused month
    // question is a fresh new-task question, not filtered as already answered.
    expect(h.steers).toHaveLength(3)
    expect(h.steers[2]).toContain('Which month?')
    expect(h.controller.statusFor('s', 2)?.state).toBe('needs-clarification')
  })

  it('clears pending, answered and waiting clarification state when a turn is cancelled', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need format.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'Changes output.', options: ['CSV', 'JSON'] },
      ],
    }
    const q2 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need month.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which month?', reason: 'Changes range.', options: ['This month', 'Last month'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    h.controller.handleUserInput('s', { text: 'JSON', source: 'user' })
    await h.controller.handleTurnStopping(h.input(events(), q2, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    h.controller.handleTurnEnd('s', 1, 'aborted')
    h.controller.handleTurnStart('s', 2)
    const newTaskText = '修复登录页加载速度问题。'
    const turn2 = new Events(500).turnStart(2).user(newTaskText).assistant(2, 1, '已优化。').build()
    await h.controller.handleTurnStopping(h.input([...events(), ...turn2], q2, { turn: 2, boundarySeq: 700 }))
    expect(h.verifyCalls).toHaveLength(3)
    expect(h.verifyCalls[2]?.snapshot.priorClarifications).toBeUndefined()
    expect(h.verifyCalls[2]?.snapshot.requirements?.map((record) => record.text)).toEqual([newTaskText])
    expect(h.steers).toHaveLength(3)
    expect(h.steers[2]).toContain('Which month?')

    // Explicit host cancellation helper has the same isolation guarantee.
    h.controller.handleTaskCancelled('s')
    await h.controller.handleTurnStopping(
      h.input(
        [
          ...events(),
          ...new Events(800)
            .turnStart(3)
            .user('修复登录页加载速度问题。')
            .assistant(3, 1, '已优化。')
            .build(),
        ],
        PASS,
        { turn: 3, boundarySeq: 900 },
      ),
    )
    expect(h.controller.statusFor('s', 3)?.state).toBe('passed')
    expect(h.verifyCalls).toHaveLength(4)
  })

  it('treats option-plus-refinement and empty input as answers instead of task switches', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need format.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'Changes output.', options: ['CSV', 'JSON'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    expect(h.steers).toHaveLength(1)
    h.controller.handleUserInput('s', { text: '   ', source: 'user' })
    h.controller.handleUserInput('s', { text: 'JSON，只导出本月。', source: 'user' })
    h.controller.handleUserInput('s', { text: 'JSON，导出本月报表', source: 'user' })
    h.controller.handleTaskCancelled('missing-session')
    await h.controller.handleTurnStopping(h.input(events(), PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.priorClarifications).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('s')?.state).toBe('passed')
    h.controller.dispose()
    h.controller.handleTaskCancelled('s')
  })

  it.each(['JSON', '请用英文表头'])(
    'continues the original task and pending clarification for the ordinary user answer %s',
    async (answer) => {
      const h = harness()
      const clarify = {
        verdict: 'NEEDS_CLARIFICATION' as const,
        summary: 'Need format or header language.',
        evidence: [],
        issues: [],
        clarifications: [
          {
            question: 'Which export format or header language should be used?',
            reason: 'This changes the deliverable.',
            options: ['CSV', 'JSON'],
          },
        ],
      }
      await h.controller.handleTurnStopping(h.input(events(), clarify))
      expect(h.verifyCalls).toHaveLength(1)
      h.controller.handleUserInput('s', { text: answer, source: 'user' })
      h.controller.handleTurnStart('s', 2)
      const answerTurn = new Events(500)
        .turnStart(2)
        .user(answer)
        .assistant(2, 1, '已按你的回答继续处理。')
        .build()
      await h.controller.handleTurnStopping(
        h.input([...events(), ...answerTurn], PASS, { turn: 2, boundarySeq: 700 }),
      )
      expect(h.verifyCalls).toHaveLength(2)
      expect(h.verifyCalls[1]?.snapshot.priorClarifications?.[0]?.question).toBe(
        'Which export format or header language should be used?',
      )
      const requirements = h.verifyCalls[1]?.snapshot.requirements?.map((record) => record.text) ?? []
      expect(requirements[0]).toContain('购物车')
      expect(requirements.at(-1)).toBe(answer)
      expect(h.steers).toHaveLength(1)
      expect(h.controller.statusFor('s', 2)?.state).toBe('passed')
    },
  )

  it('turns the repeated already-answered clarification batch into a protocol error without a second steer', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need the export format.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'It changes the file.', options: ['CSV', 'JSON'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    expect(h.steers).toHaveLength(1)
    h.controller.handleUserInput('s')
    await h.controller.handleTurnStopping(h.input(events(), q1, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.priorClarifications?.[0]?.question).toBe('Which export format?')
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('s')).toMatchObject({
      state: 'error',
      code: 'invalid-verdict',
    })
  })

  it('keeps the remaining pending question when a user answer resolves only part of the batch', async () => {
    const h = harness()
    const batch = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Two decisions are missing.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'It changes the file.', options: ['CSV', 'JSON'] },
        { question: 'Which month?', reason: 'It changes the range.', options: ['This month', 'Last month'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), batch))
    expect(h.steers).toHaveLength(1)
    h.controller.handleUserInput('s')
    const remaining = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'The month is still undecided.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which month?', reason: 'It changes the range.', options: ['This month', 'Last month'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), remaining, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(2)
    expect(h.steers[1]).toContain('Which month?')
    expect(h.steers[1]).not.toContain('Which export format?')
  })

  it('chains two plain text clarification answers and retains the original task, tools and pending/answered clarification state', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need format.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'Changes output.', options: ['CSV', 'JSON'] },
      ],
    }
    const q2 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need month.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which month?', reason: 'Changes range.', options: ['This month', 'Last month'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    h.controller.handleUserInput('s', { text: 'JSON', source: 'user' })
    h.controller.handleTurnStart('s', 2)
    const turn2 = new Events(500).turnStart(2).user('JSON').assistant(2, 1, '已了解。').build()
    await h.controller.handleTurnStopping(h.input([...events(), ...turn2], q2, { turn: 2, boundarySeq: 700 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.requirements?.map((record) => record.text)).toEqual([CART_TASK, 'JSON'])
    expect(h.verifyCalls[1]?.snapshot.gate).toMatchObject({ required: true, satisfied: true })
    h.controller.handleUserInput('s', { text: '本月', source: 'user' })
    h.controller.handleTurnStart('s', 3)
    const turn3 = new Events(600).turnStart(3).user('本月').assistant(3, 1, '已按本月处理。').build()
    await h.controller.handleTurnStopping(
      h.input([...events(), ...turn2, ...turn3], PASS, { turn: 3, boundarySeq: 900 }),
    )
    expect(h.verifyCalls).toHaveLength(3)
    const snapshot = h.verifyCalls[2]!.snapshot
    expect(snapshot.requirements?.map((record) => record.text)).toEqual([CART_TASK, 'JSON', '本月'])
    expect(snapshot.priorClarifications?.map((item) => item.question)).toEqual(['Which month?'])
    expect(snapshot.gate).toMatchObject({ required: true, satisfied: true, latestTestOutcome: 'passed' })
    expect(
      snapshot.evidence.some((record) => record.kind === 'tool' && record.testOutcome === 'passed'),
    ).toBe(true)
    expect(h.steers).toHaveLength(2)
    expect(h.controller.statusFor('s', 3)?.state).toBe('passed')
  })

  it('treats a standalone writing request during a pending clarification as a new task and delivers its answer', async () => {
    const h = harness()
    const q1 = {
      verdict: 'NEEDS_CLARIFICATION' as const,
      summary: 'Need export format.',
      evidence: [],
      issues: [],
      clarifications: [
        { question: 'Which export format?', reason: 'Changes output.', options: ['CSV', 'JSON'] },
      ],
    }
    await h.controller.handleTurnStopping(h.input(events(), q1))
    expect(h.steers).toHaveLength(1)
    const newTask = '写一首关于春天的诗。'
    h.controller.handleUserInput('s', { text: newTask, source: 'user' })
    h.controller.handleTurnStart('s', 2)
    const turn2 = new Events(500).turnStart(2).user(newTask).assistant(2, 1, '春天来了，花开满枝。').build()
    await h.controller.handleTurnStopping(
      h.input([...events(), ...turn2], PASS, { turn: 2, boundarySeq: 700 }),
    )
    expect(h.verifyCalls).toHaveLength(2)
    const snapshot = h.verifyCalls[1]!.snapshot
    expect(snapshot.requirements?.map((record) => record.text)).toEqual([newTask])
    expect(snapshot.priorClarifications).toBeUndefined()
    expect(snapshot.deliverable).toBe('春天来了，花开满枝。')
    expect(snapshot.evidence.filter((record) => record.kind === 'tool')).toEqual([])
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('s', 2)?.state).toBe('passed')
  })
})
