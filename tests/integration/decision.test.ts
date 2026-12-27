import { describe, expect, it } from 'vitest'
import { FortisLoopController, type TurnStoppingInput } from '../../src/core/controller.js'
import { runVerification } from '../../src/core/review.js'
import type { EventLike, EvidenceSnapshot, LogEntry, VerificationResult } from '../../src/core/types.js'
import { Events, cartTurn } from '../helpers/fixtures.js'

type Responder = (
  snapshot: EvidenceSnapshot,
  attempt: number,
) => VerificationResult | Promise<VerificationResult>

async function* modelStream(text: string): AsyncGenerator<unknown> {
  for (let index = 0; index < text.length; index += 17) {
    yield { type: 'text-delta', index: 0, text: text.slice(index, index + 17) }
  }
  yield { type: 'usage', usage: { inputTokens: 20, cacheReadTokens: 30, outputTokens: 10 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

const PASS: VerificationResult = {
  verdict: 'PASS',
  summary: 'All requested work is supported.',
  evidence: ['Tests passed.'],
  issues: [],
  clarifications: [],
}
const CLARIFY: VerificationResult = {
  verdict: 'NEEDS_CLARIFICATION',
  summary: 'The report date range is undecided.',
  evidence: ['The request does not state a month.'],
  issues: [],
  clarifications: [
    {
      question: 'Which month should the report cover?',
      reason: 'The range changes the report.',
      options: ['This month', 'Last month'],
    },
  ],
}

function mount() {
  const logs: LogEntry[] = []
  const steers: string[] = []
  const snapshots: EvidenceSnapshot[] = []
  const controller = new FortisLoopController({
    config: { enabled: true },
    log: (e) => logs.push(e),
  })
  const stop = async (
    events: readonly EventLike[],
    responder: Responder,
    options: { turn?: number; boundarySeq?: number; waitingQuestions?: string[] } = {},
  ) => {
    const turn = options.turn ?? 1
    const input: TurnStoppingInput = {
      sessionId: 'session-cart',
      turn,
      boundarySeq: options.boundarySeq ?? 500,
      events,
      signal: new AbortController().signal,
      eligible: true,
      waitingQuestions: options.waitingQuestions ?? [],
      verify: async (snapshot, signal) => {
        snapshots.push(snapshot)
        const attempt = snapshots.length
        const verdict = await responder(snapshot, attempt)
        return runVerification({
          snapshot,
          signal,
          stream: () => modelStream(JSON.stringify(verdict)),
        })
      },
      steer: (text) => {
        steers.push(text)
      },
      isCurrent: () => true,
    }
    await controller.handleTurnStopping(input)
  }
  return { controller, logs, steers, snapshots, stop, status: () => controller.statusFor('session-cart') }
}

describe('core decision flow with the five-verdict protocol', () => {
  it('first asks the agent to verify missing tests, then accepts a later passing test', async () => {
    const h = mount()
    const claimOnly = cartTurn({ test: false }).build()
    await h.stop(claimOnly, () => PASS)
    expect(h.snapshots).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Status: UNVERIFIED')
    expect(h.steers[0]).toContain('Missing evidence:')
    expect(h.steers[0]).toContain('先验证现有实现')
    expect(h.status()).toMatchObject({ state: 'unverified' })

    const withTest = cartTurn({ test: true }).build()
    await h.stop(
      withTest,
      (snapshot) => {
        expect(snapshot.gate.satisfied).toBe(true)
        return PASS
      },
      { boundarySeq: 600 },
    )
    expect(h.snapshots).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.status()).toMatchObject({ state: 'passed' })
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'unverified', 'reviewing', 'passed'])
  })

  it('reports a known failing test as INCOMPLETE and preserves the remaining gap in the final status', async () => {
    const h = mount()
    const failed = cartTurn({ test: true, testPasses: false }).build()
    await h.stop(failed, () => PASS)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Status: INCOMPLETE')
    expect(h.steers[0]).toContain('Finding:')
    expect(h.steers[0]).not.toContain('Missing evidence:')
    for (let attempt = 2; attempt <= 8; attempt += 1) {
      await h.stop(failed, () => PASS, { boundarySeq: 500 + attempt * 100 })
    }
    expect(h.snapshots).toHaveLength(8)
    expect(h.steers).toHaveLength(7)
    expect(h.status()?.state).toBe('incomplete')
    expect(h.status()?.detail).toContain('测试')
  })

  it('handles clarification -> question -> stop -> user answer -> verification in the next turn', async () => {
    const h = mount()
    const first = new Events(1)
      .turnStart(1)
      .user('请导出报表。')
      .assistant(1, 1, '你想导出什么格式？')
      .build()
    await h.stop(first, () => CLARIFY)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Status: NEEDS_CLARIFICATION\nAttempt: 1/8')
    expect(h.steers[0]).toContain('Question: Which month should the report cover?')
    expect(h.status()?.state).toBe('needs-clarification')
    // A second stop without an answer yields: no recheck and no duplicate feedback.
    await h.stop(first, () => PASS, { boundarySeq: 600 })
    expect(h.snapshots).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    // The user replies in a new turn; the original question is supplied as clarification context.
    h.controller.handleUserInput('session-cart')
    h.controller.handleTurnStart('session-cart', 2)
    const second = new Events(700)
      .turnStart(2)
      .user('第二个，只导出本月。')
      .assistant(2, 1, '已按本月 JSON 导出。')
      .build()
    await h.stop(
      second,
      (snapshot) => {
        expect(snapshot.priorClarifications?.[0]?.question).toBe('Which month should the report cover?')
        expect(snapshot.requirements?.some((r) => r.text.includes('第二个'))).toBe(true)
        return PASS
      },
      { turn: 2, boundarySeq: 800 },
    )
    expect(h.snapshots).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.status()).toMatchObject({ state: 'passed', turn: 2 })
  })

  it('a host-confirmed pending user question at stop skips verification entirely', async () => {
    const h = mount()
    const events = new Events(1).turnStart(1).user('请导出报表。').assistant(1, 1, '请选择格式？').build()
    await h.stop(events, () => PASS, { waitingQuestions: ['请选择格式？'] })
    expect(h.snapshots).toHaveLength(0)
    expect(h.steers).toHaveLength(0)
    expect(h.status()).toBeNull()
  })

  it('records provider usage metrics and a safe structured prompt across both attempts', async () => {
    const h = mount()
    const events = cartTurn({ test: false }).build()
    let metrics: unknown
    await h.controller.handleTurnStopping({
      sessionId: 'session-cart',
      turn: 1,
      boundarySeq: 500,
      events,
      signal: new AbortController().signal,
      eligible: true,
      verify: async (snapshot, signal) => {
        const result = await runVerification({
          snapshot,
          signal,
          attempt: 1,
          route: { provider: 'p', model: 'm' },
          stream: () =>
            modelStream(
              JSON.stringify({
                verdict: 'INCOMPLETE',
                summary: 'x',
                evidence: [],
                issues: [{ type: 'incorrect', requirement: 'r', finding: 'f', suggestion: 's' }],
                clarifications: [],
              }),
            ),
        })
        metrics = result.metrics
        return result
      },
      steer: () => undefined,
    })
    expect(metrics).toMatchObject({
      requestCount: 1,
      attempt: 1,
      cacheReadTokens: 30,
      uncachedInputTokens: 20,
      outputTokens: 10,
    })
  })

  it('verifies from a blocking ask answer and later from a reply-only timed-answer turn', async () => {
    const h = mount()
    const askArgs = JSON.stringify({ questions: [{ id: 'format', question: 'Which export format?' }] })
    const askOutput = JSON.stringify({ answers: [{ id: 'format', selected: ['JSON'] }] })
    const blocking = new Events(1)
      .turnStart(1)
      .user('请导出报表。')
      .assistant(1, 1, '需要确认格式。', {
        toolCalls: [{ id: 'ask-blocking', name: 'ask_user_question', arguments: askArgs }],
      })
      .toolCall(1, 1, 'ask-blocking', 'ask_user_question', askArgs)
      .toolResult(1, 1, 'ask-blocking', askOutput)
      .assistant(1, 2, '已按 JSON 导出。')
      .build()
    await h.stop(blocking, (snapshot) => {
      expect(snapshot.requirements?.at(-1)).toEqual({
        id: 'R2',
        text: 'JSON',
        context: 'Which export format?',
        turn: 1,
        seq: 5,
        source: 'clarification',
      })
      return PASS
    })
    expect(h.status()).toMatchObject({ state: 'passed', turn: 1 })

    h.controller.handleTurnStart('session-cart', 2)
    const payload = {
      kind: 'answer_to_pending_question',
      tool: 'ask_user_question',
      callId: 'ask-timed',
      questions: [{ id: 'month', question: 'Which month should be exported?' }],
      answers: [{ id: 'month', selected: ['This month'] }],
    }
    const reply = new Events(100)
      .turnStart(2)
      .push('user/message', {
        id: 'reply-2',
        role: 'user',
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        source: { kind: 'user-question-reply', callId: 'ask-timed', outcome: 'answered' },
      })
      .assistant(2, 1, '已按本月导出。')
      .build()
    await h.stop(
      [...blocking, ...reply],
      (snapshot) => {
        expect(snapshot.requirements?.at(-1)).toEqual({
          id: 'R3',
          text: 'This month',
          context: 'Which month should be exported?',
          turn: 2,
          seq: 101,
          source: 'clarification',
        })
        return PASS
      },
      { turn: 2, boundarySeq: 900 },
    )
    expect(h.status()).toMatchObject({ state: 'passed', turn: 2 })
    expect(h.snapshots).toHaveLength(2)
  })
})
