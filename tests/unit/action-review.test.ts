import { describe, expect, it } from 'vitest'
import {
  type ActionReviewInput,
  type ActionReviewResult,
  FortisLoopController,
  type TurnStoppingInput,
} from '../../src/core/controller.js'
import type {
  ActivityReporter,
  ArtifactReader,
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  LogEntry,
  PendingAction,
  VerificationResult,
  VerifyResult,
  WorkspaceState,
} from '../../src/core/types.js'
import { cartTurn, Events } from '../helpers/fixtures.js'

const PASS: VerificationResult = {
  verdict: 'PASS',
  summary: 'The exact pending action is authorized and its prerequisites are met.',
  evidence: ['The user authorized this release and the tag matches the requested version.'],
  issues: [],
  clarifications: [],
}
const INCOMPLETE: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: 'The candidate still has a fixable defect.',
  evidence: ['The candidate references the previous version.'],
  issues: [
    {
      type: 'incorrect',
      requirement: 'Publish version 0.2.0.',
      finding: 'The candidate tag says v0.1.9.',
      suggestion: 'Use the exact authorized version in the tag.',
    },
  ],
  clarifications: [],
}
const UNVERIFIED: VerificationResult = {
  verdict: 'UNVERIFIED',
  summary: 'There is no recorded check that the release prerequisites pass.',
  evidence: ['The candidate command was supplied.'],
  issues: [
    {
      type: 'unverified',
      requirement: 'Confirm the release checks pass before publishing.',
      finding: 'No passing check result is recorded after the latest change.',
      suggestion: 'Run the release checks and submit the action again.',
    },
  ],
  clarifications: [],
}
const BLOCKED: VerificationResult = {
  verdict: 'BLOCKED',
  summary: 'The release environment is not available.',
  evidence: ['The environment denied access.'],
  issues: [
    {
      type: 'blocked',
      requirement: 'Publish version 0.2.0 to the release environment.',
      finding: 'No authorized deployment environment is available.',
      suggestion: 'Grant access to the release environment.',
    },
  ],
  clarifications: [],
}
const CLARIFY_Q1: VerificationResult = {
  verdict: 'NEEDS_CLARIFICATION',
  summary: 'The release channel is undecided.',
  evidence: ['Stable and beta channels both exist.'],
  issues: [],
  clarifications: [
    {
      question: 'Which release channel should receive this candidate?',
      reason: 'The channel changes who receives the release.',
      options: ['stable', 'beta'],
      recommendation: 'beta',
    },
  ],
}
const CLARIFY_Q2: VerificationResult = {
  verdict: 'NEEDS_CLARIFICATION',
  summary: 'The target repository is undecided.',
  evidence: ['Two repositories exist.'],
  issues: [],
  clarifications: [
    {
      question: 'Which repository should be the release target?',
      reason: 'The target changes where the tag is pushed.',
      options: [],
    },
  ],
}
const PENDING_ACTION: PendingAction = {
  action: 'Push release tag v0.2.0 and publish the npm package',
  target: 'origin release branch -> dsh-fortisloop@0.2.0',
  candidate: 'git tag v0.2.0 <exact release commit> && git push origin v0.2.0',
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

type Outcome = VerifyResult | VerificationResult | (() => Promise<VerifyResult | VerificationResult>)

function verifyFrom(
  h: Harness,
  outcome: Outcome,
  report?: (report: ActivityReporter) => void,
): ActionReviewInput['verify'] {
  return (snapshot, signal, reporter) => {
    h.verifyCalls.push({ snapshot, signal })
    report?.(reporter)
    if (typeof outcome === 'function') {
      return outcome().then((value) =>
        'kind' in value ? value : { kind: 'verdict' as const, verdict: value },
      )
    }
    return Promise.resolve('kind' in outcome ? outcome : { kind: 'verdict', verdict: outcome })
  }
}

function actionInput(
  h: Harness,
  events: readonly EventLike[],
  outcome: Outcome,
  options: {
    callId?: string
    turn?: number
    boundarySeq?: number
    signal?: AbortSignal
    eligible?: boolean
    waitingQuestions?: string[]
    isCurrent?: () => boolean | Promise<boolean>
    report?: (report: ActivityReporter) => void
    projectRoot?: string
    workspace?: WorkspaceState
    pendingAction?: PendingAction
    outcomes?: ReadonlyMap<string, FinalToolOutcome>
    readArtifact?: ArtifactReader
  } = {},
): ActionReviewInput {
  return {
    sessionId: 'session-1',
    callId: options.callId ?? 'action-call-1',
    turn: options.turn ?? 1,
    boundarySeq: options.boundarySeq ?? 500,
    events,
    signal: options.signal ?? new AbortController().signal,
    ...(options.pendingAction === undefined ? {} : { pendingAction: options.pendingAction }),
    ...(options.eligible === undefined ? {} : { eligible: options.eligible }),
    waitingQuestions: options.waitingQuestions ?? [],
    ...(options.isCurrent === undefined ? {} : { isCurrent: options.isCurrent }),
    ...(options.projectRoot === undefined ? {} : { projectRoot: options.projectRoot }),
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    ...(options.outcomes === undefined ? {} : { outcomes: options.outcomes }),
    ...(options.readArtifact === undefined ? {} : { readArtifact: options.readArtifact }),
    verify: verifyFrom(h, outcome, options.report),
  }
}

function passiveInput(
  h: Harness,
  events: readonly EventLike[],
  outcome: Outcome,
  options: {
    turn?: number
    boundarySeq?: number
    signal?: AbortSignal
    eligible?: boolean
    waitingQuestions?: string[]
    isCurrent?: () => boolean | Promise<boolean>
    projectRoot?: string
    workspace?: WorkspaceState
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
    ...(options.projectRoot === undefined ? {} : { projectRoot: options.projectRoot }),
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    verify: verifyFrom(h, outcome),
    steer: (text) => {
      h.steers.push(text)
    },
  }
}

const noTestEvents = () => cartTurn({ test: false }).build()
const answerEvents = () =>
  new Events(1)
    .turnStart(1)
    .user('请把这段文字翻译成英文。')
    .assistant(1, 1, 'This is the translated answer.')
    .build()

describe('managed action review: controller entry point', () => {
  it('accepts a legacy pendingAction on the active path and keeps the same unified snapshot/pass flow', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const result = await h.controller.handleActionReview(
      actionInput(h, events, PASS, { pendingAction: PENDING_ACTION }),
    )
    expect(result).toMatchObject({ kind: 'verdict', attempt: 1 })
    if (result.kind !== 'verdict') throw new Error('expected a verdict')
    expect(result.verdict.verdict).toBe('PASS')
    expect(h.steers).toEqual([])
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.verifyCalls[0]?.snapshot.pendingAction).toEqual(PENDING_ACTION)
    // A legacy pre-execution candidate is additive and never erases the main answer.
    expect(h.verifyCalls[0]?.snapshot.deliverable).toBe('This is the translated answer.')
    expect(h.verifyCalls[0]?.snapshot.requirements?.map((record) => record.text)).toEqual([
      '请把这段文字翻译成英文。',
    ])
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'passed',
      turn: 1,
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'passed'])
    expect(h.logs[0]).toMatchObject({
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.logs[1]).toMatchObject({
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.logs[1]).not.toHaveProperty('detail')

    // Without a reliable workspace fingerprint the PASS cannot be reused, so
    // the passive stop starts the next shared attempt through the same pipeline.
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toEqual([])
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed', turn: 1 })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
    expect(h.controller.statusFor('session-1')?.callId).toBeUndefined()
    const history = h.controller.historyFor('session-1', 1)
    expect(
      history.map((entry) => ({
        state: entry.state,
        trigger: entry.trigger,
        callId: entry.callId,
      })),
    ).toEqual([
      { state: 'reviewing', trigger: 'action', callId: 'action-call-1' },
      { state: 'passed', trigger: 'action', callId: 'action-call-1' },
      { state: 'reviewing', trigger: undefined, callId: undefined },
      { state: 'passed', trigger: undefined, callId: undefined },
    ])
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'passed', 'reviewing', 'passed'])
    expect(h.logs[2]?.trigger).toBeUndefined()
    expect(h.logs[2]?.callId).toBeUndefined()
  })

  it('keeps main answers across active, passive and recheck paths while allowing an active review with no final answer', async () => {
    const h = makeHarness()
    const events = new Events(1)
      .turnStart(1)
      .user('Translate hello and edit file a.md.')
      .assistant(1, 1, '你好')
      .assistant(1, 2, '你好，这是修订后的回答。')
      .build()
    const active = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'answers-active' }),
    )
    expect(active).toMatchObject({ kind: 'verdict', attempt: 1 })
    const deliverable = h.verifyCalls[0]?.snapshot.deliverable
    expect(deliverable).toContain('你好')
    expect(deliverable).toContain('修订后的回答')
    expect(deliverable?.indexOf('你好')).toBeLessThan(deliverable?.indexOf('修订后的回答') ?? -1)

    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.deliverable).toBe(deliverable)
    const recheck = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'answers-recheck', boundarySeq: 700 }),
    )
    expect(recheck).toMatchObject({ kind: 'verdict', attempt: 3 })
    expect(h.verifyCalls[2]?.snapshot.deliverable).toBe(deliverable)

    const noFinalAnswer = makeHarness()
    const workOnly = new Events(1)
      .turnStart(1)
      .user('Fix the broken parser.')
      .assistant(1, 1, 'Working.', {
        toolCalls: [{ id: 'read-1', name: 'read', arguments: '{"file_path":"parser.ts"}' }],
      })
      .toolCall(1, 1, 'read-1', 'read', '{"file_path":"parser.ts"}')
      .toolResult(1, 1, 'read-1', 'parser source')
      .build()
    const activeWithoutAnswer = await noFinalAnswer.controller.handleVerifyTask(
      actionInput(noFinalAnswer, workOnly, PASS, { callId: 'no-final-answer' }),
    )
    expect(activeWithoutAnswer).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(noFinalAnswer.verifyCalls).toHaveLength(1)
    expect(noFinalAnswer.verifyCalls[0]?.snapshot.deliverable).toBe(
      '<<<FORTISLOOP_RESPONSE 1 | with-tool-call>>>\nWorking.',
    )
    expect(noFinalAnswer.steers).toEqual([])
  })

  it('maps an unrecoverable context build failure to request-failed without a model call, verdict, steer or budget, and drops only the cached PASS', async () => {
    // An extracted main answer beyond the builder's hard limit is an internal
    // plugin failure, not an unmet user requirement.
    const hugeAnswer = new Events(1)
      .turnStart(1)
      .user('请复述这一段回答。')
      .assistant(1, 1, 'a'.repeat(64_001))
      .build()

    const active = makeHarness()
    const activeResult = await active.controller.handleVerifyTask(
      actionInput(active, hugeAnswer, PASS, { callId: 'huge-answer' }),
    )
    expect(activeResult).toEqual({ kind: 'error', code: 'request-failed', attempt: 0 })
    expect(active.verifyCalls).toEqual([])
    expect(active.steers).toEqual([])
    expect(active.logs.map((entry) => [entry.state, entry.code])).toEqual([['error', 'request-failed']])
    expect(active.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'request-failed',
      trigger: 'action',
      callId: 'huge-answer',
    })
    // No budget was consumed: a later valid request is still attempt 1.
    const retry = await active.controller.handleVerifyTask(
      actionInput(active, new Events(1).turnStart(1).user('Fix the bug.').build(), PASS, {
        callId: 'after-error',
        boundarySeq: 600,
      }),
    )
    expect(retry).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(active.verifyCalls).toHaveLength(1)

    const passive = makeHarness()
    await passive.controller.handleTurnStopping(passiveInput(passive, hugeAnswer, PASS, { boundarySeq: 500 }))
    expect(passive.verifyCalls).toEqual([])
    expect(passive.steers).toEqual([])
    expect(passive.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'request-failed',
    })
    expect(passive.logs.map((entry) => [entry.state, entry.code])).toEqual([['error', 'request-failed']])
    await passive.controller.handleTurnStopping(
      passiveInput(passive, new Events(1).turnStart(1).user('Fix the bug.').build(), PASS, {
        boundarySeq: 600,
      }),
    )
    expect(passive.verifyCalls).toHaveLength(1)
    expect(passive.verifyCalls[0]?.snapshot.deliverable).toBeUndefined()

    const cached = makeHarness()
    const options = { workspace: reliableWorkspace(), projectRoot: ROOT }
    const baseEvents = answerEvents()
    await cached.controller.handleVerifyTask(actionInput(cached, baseEvents, PASS, options))
    expect(cached.verifyCalls).toHaveLength(1)
    const failedAfterPass = await cached.controller.handleVerifyTask(
      actionInput(cached, hugeAnswer, PASS, { ...options, callId: 'huge-after-pass', boundarySeq: 600 }),
    )
    expect(failedAfterPass).toEqual({ kind: 'error', code: 'request-failed', attempt: 0 })
    expect(cached.verifyCalls).toHaveLength(1)
    expect(cached.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'request-failed',
    })
    const freshAfterError = await cached.controller.handleVerifyTask(
      actionInput(cached, baseEvents, PASS, { ...options, callId: 'after-error-pass', boundarySeq: 700 }),
    )
    expect(freshAfterError).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(cached.verifyCalls).toHaveLength(2)
  })

  it('shares one eight-review budget per session and turn across active and passive entries', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const result = await h.controller.handleActionReview(
        actionInput(h, events, PASS, {
          callId: `action-${attempt}`,
          boundarySeq: 500 + attempt * 10,
        }),
      )
      expect(result).toMatchObject({ kind: 'verdict', attempt })
    }
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.logs).toHaveLength(16)
    const ninth = await h.controller.handleActionReview(
      actionInput(h, events, PASS, { callId: 'action-9', boundarySeq: 700 }),
    )
    // The ninth request is rejected before publishing status or calling verify.
    expect(ninth).toEqual({ kind: 'not-started', reason: 'budget' })
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.logs).toHaveLength(16)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'passed',
      trigger: 'action',
      callId: 'action-8',
    })
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 800 }))
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.logs).toHaveLength(16)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(16)
  })

  it.each([
    ['INCOMPLETE', INCOMPLETE, 'incomplete'],
    ['UNVERIFIED', UNVERIFIED, 'unverified'],
    ['BLOCKED', BLOCKED, 'blocked'],
  ] as const)(
    'active %s never steers; passive stops continue shared attempts unless BLOCKED is terminal',
    async (_label, outcome, expectedState) => {
      const h = makeHarness()
      const events = noTestEvents()
      const result = await h.controller.handleActionReview(actionInput(h, events, outcome))
      expect(result).toMatchObject({ kind: 'verdict', attempt: 1 })
      expect(h.steers).toEqual([])
      expect(h.verifyCalls).toHaveLength(1)
      expect(h.controller.statusFor('session-1')).toMatchObject({
        state: expectedState,
        trigger: 'action',
        callId: 'action-call-1',
      })
      expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', expectedState])
      await h.controller.handleTurnStopping(passiveInput(h, events, outcome, { boundarySeq: 600 }))
      if (outcome.verdict === 'BLOCKED') {
        // BLOCKED is a shared terminal passive state; the explicit tool can
        // still retry, but an automatic stop does not start another review.
        expect(h.verifyCalls).toHaveLength(1)
        expect(h.steers).toEqual([])
        expect(h.controller.statusFor('session-1')).toMatchObject({
          state: 'blocked',
          trigger: 'action',
          callId: 'action-call-1',
        })
        return
      }
      expect(h.verifyCalls).toHaveLength(2)
      expect(h.steers).toHaveLength(1)
      {
        // Shared attempt numbering: active was 1, passive is 2. The active
        // verdict did not consume a steer, so the passive one still does.
        expect(h.steers[0]).toContain('Attempt: 2/8')
      }
      expect(h.controller.statusFor('session-1')).toMatchObject({ state: expectedState })
      expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
    },
  )

  it('active INCOMPLETE does not consume a passive steer slot: passive stops keep their own policy', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const first = await h.controller.handleActionReview(actionInput(h, events, INCOMPLETE))
    expect(first).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.steers).toEqual([])
    for (let attempt = 2; attempt <= 8; attempt += 1) {
      await h.controller.handleTurnStopping(
        passiveInput(h, events, INCOMPLETE, { boundarySeq: 500 + attempt * 100 }),
      )
    }
    expect(h.verifyCalls).toHaveLength(8)
    // Passive never steers on its eighth and final review. Active consumed no
    // steer, so attempts 2..7 each get their normal passive remediation.
    expect(h.steers).toHaveLength(6)
    expect(h.steers[0]).toContain('Attempt: 2/8')
    expect(h.steers[5]).toContain('Attempt: 7/8')
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'incomplete' })
  })

  it('not-started results (disabled, no snapshot, defer, waiting question, busy) publish nothing and consume no budget', async () => {
    const disabled = makeHarness({ enabled: false })
    expect(await disabled.controller.handleActionReview(actionInput(disabled, noTestEvents(), PASS))).toEqual(
      { kind: 'not-started', reason: 'disabled' },
    )
    expect(disabled.logs).toEqual([])
    expect(disabled.verifyCalls).toEqual([])

    const empty = makeHarness()
    const emptyEvents: EventLike[] = [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'assistant/message',
        seq: 2,
        data: { message: { content: [{ type: 'text', text: 'Not a task.' }] } },
      },
    ]
    expect(await empty.controller.handleActionReview(actionInput(empty, emptyEvents, PASS))).toEqual({
      kind: 'not-started',
      reason: 'no-snapshot',
    })
    expect(empty.logs).toEqual([])
    expect(empty.verifyCalls).toEqual([])
    // Still starts cleanly afterwards: no phantom state was created.
    expect(await empty.controller.handleActionReview(actionInput(empty, noTestEvents(), PASS))).toMatchObject(
      {
        kind: 'verdict',
        attempt: 1,
      },
    )
    expect(empty.verifyCalls).toHaveLength(1)

    const gated = makeHarness()
    expect(
      await gated.controller.handleActionReview(
        actionInput(gated, noTestEvents(), PASS, { eligible: false }),
      ),
    ).toEqual({ kind: 'not-started', reason: 'defer' })
    expect(
      await gated.controller.handleActionReview(
        actionInput(gated, noTestEvents(), PASS, { waitingQuestions: ['Which channel?'] }),
      ),
    ).toEqual({ kind: 'not-started', reason: 'gate' })
    expect(gated.logs).toEqual([])
    expect(gated.verifyCalls).toEqual([])
    expect(await gated.controller.handleActionReview(actionInput(gated, noTestEvents(), PASS))).toMatchObject(
      {
        kind: 'verdict',
        attempt: 1,
      },
    )

    const busy = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const first = busy.controller.handleActionReview(
      actionInput(busy, events, () => pending.promise, { callId: 'action-1', boundarySeq: 500 }),
    )
    await Promise.resolve()
    expect(busy.verifyCalls).toHaveLength(1)
    // A different scope is not coalesced into the in-flight attempt.
    const second = await busy.controller.handleActionReview(
      actionInput(busy, answerEvents(), PASS, { callId: 'action-2', boundarySeq: 550 }),
    )
    expect(second).toEqual({ kind: 'not-started', reason: 'busy' })
    expect(busy.verifyCalls).toHaveLength(1)
    expect(busy.logs.map((entry) => entry.state)).toEqual(['reviewing'])
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await first
    const third = await busy.controller.handleActionReview(
      actionInput(busy, events, PASS, { callId: 'action-3', boundarySeq: 600 }),
    )
    // The busy rejection did not consume the second slot.
    expect(third).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(busy.verifyCalls).toHaveLength(2)
  })

  it('reports active NEEDS_CLARIFICATION without steering, blocks both entries while unanswered, and resumes after a real user answer', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const result = await h.controller.handleActionReview(actionInput(h, events, CLARIFY_Q1))
    expect(result).toMatchObject({ kind: 'verdict', attempt: 1 })
    if (result.kind !== 'verdict') throw new Error('expected a verdict')
    expect(result.verdict).toEqual(CLARIFY_Q1)
    expect(h.steers).toEqual([])
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'needs-clarification',
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.controller.statusFor('session-1')?.detail).toContain('Which release channel')
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'needs-clarification'])

    // No user answer yet: an explicit tool call cannot bypass the wait and
    // must not publish another row or consume another budget slot.
    const repeated = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'repeat-while-waiting', boundarySeq: 600 }),
    )
    expect(repeated).toEqual({ kind: 'not-started', reason: 'gate' })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(2)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'needs-clarification',
      trigger: 'action',
      callId: 'action-call-1',
    })
    // Subagent result delivery and synthetic non-user input metadata cannot
    // release the clarification wait.
    h.controller.invalidateInFlight('session-1', 'fortisloop: subagent result arrived')
    h.controller.handleUserInput('session-1', { text: 'subagent result', source: 'agent-message' })

    // No user answer yet: passive stop must neither review again nor re-ask.
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 650 }))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toEqual([])
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'needs-clarification',
      trigger: 'action',
      callId: 'action-call-1',
    })

    // A real user answer clears the wait; the passive stop now gets prior
    // clarifications and completes normally without any active steer.
    h.controller.handleUserInput('session-1')
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 700 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toEqual([])
    expect(h.verifyCalls[1]?.snapshot.priorClarifications).toEqual(CLARIFY_Q1.clarifications)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
  })

  it('turns an active clarification batch that is fully answered into a protocol error and never re-asks it', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleActionReview(actionInput(h, events, CLARIFY_Q1, { callId: 'action-q1' }))
    h.controller.handleUserInput('session-1', { text: '继续', source: 'user' })
    h.controller.handleUserInput('session-1')
    const deduped = await h.controller.handleActionReview(
      actionInput(h, events, CLARIFY_Q1, { callId: 'action-repeat', boundarySeq: 550 }),
    )
    expect(deduped).toEqual({ kind: 'error', code: 'invalid-verdict', attempt: 2 })
    expect(h.steers).toEqual([])
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'invalid-verdict',
      trigger: 'action',
      callId: 'action-repeat',
    })
    // The next passive stop may retry on the remaining shared budget, but it
    // must never re-ask the already answered clarification or steer it again.
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(3)
    expect(h.steers).toEqual([])
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })

    // An explicit later call can ask a genuinely new question.
    const next = await h.controller.handleActionReview(
      actionInput(h, events, CLARIFY_Q2, { callId: 'action-q2', boundarySeq: 650 }),
    )
    expect(next).toMatchObject({ kind: 'verdict', attempt: 4 })
    if (next.kind !== 'verdict') throw new Error('expected a verdict')
    expect(next.verdict.clarifications).toEqual(CLARIFY_Q2.clarifications)
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 700 }))
    expect(h.verifyCalls).toHaveLength(4)
    h.controller.handleUserInput('session-1')
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 750 }))
    expect(h.verifyCalls).toHaveLength(5)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })
  })

  it('active verifier ERROR publishes its terminal error and a later passive stop can use the remaining shared budget', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const result = await h.controller.handleActionReview(
      actionInput(h, events, { kind: 'error', code: 'invalid-verdict' }),
    )
    expect(result).toEqual({ kind: 'error', code: 'invalid-verdict', attempt: 1 })
    expect(h.steers).toEqual([])
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'invalid-verdict',
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.controller.statusFor('session-1')?.detail).toContain('独立验收未完成')
    expect(h.logs.at(-1)).toMatchObject({
      state: 'error',
      code: 'invalid-verdict',
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.logs.at(-1)).not.toHaveProperty('detail')
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
    expect(
      h.controller.historyFor('session-1', 1).map((entry) => [entry.state, entry.trigger ?? null]),
    ).toEqual([
      ['reviewing', 'action'],
      ['error', 'action'],
      ['reviewing', null],
      ['passed', null],
    ])
  })

  it('invalidateInFlight aborts the active verifier, publishes a terminal error immediately, and discards a late PASS', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const run = h.controller.handleActionReview(actionInput(h, events, () => pending.promise))
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.verifyCalls[0]?.signal.aborted).toBe(false)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'reviewing',
      trigger: 'action',
      callId: 'action-call-1',
    })

    h.controller.invalidateInFlight('session-1')
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    // No dangling reviewing row even before the verification closure settles.
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      turn: 1,
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.controller.statusFor('session-1')?.code).toBeUndefined()
    expect(h.controller.statusFor('session-1')?.detail).toContain('未获通过')
    expect(h.logs.at(-1)).toMatchObject({
      state: 'error',
      trigger: 'action',
      callId: 'action-call-1',
    })

    pending.resolve({ kind: 'verdict', verdict: PASS })
    const result = await run
    expect(result).toEqual({ kind: 'cancelled', attempt: 1 })
    // The late PASS never became a status or a steer.
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'error', trigger: 'action' })
    expect(h.controller.statusFor('session-1')?.state).not.toBe('passed')
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      'reviewing',
      'error',
    ])
    expect(h.steers).toEqual([])

    // Passive state is unaffected: its next stop reviews normally with the
    // remaining shared budget (active consumed attempt 1).
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
  })

  it('a failed freshness check or caller cancellation publishes terminal error and never PASS', async () => {
    const stale = makeHarness()
    const events = noTestEvents()
    const staleResult = await stale.controller.handleActionReview(
      actionInput(stale, events, PASS, { isCurrent: async () => false }),
    )
    expect(staleResult).toEqual({ kind: 'cancelled', attempt: 1 })
    expect(stale.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(stale.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      'reviewing',
      'error',
    ])
    expect(stale.verifyCalls).toHaveLength(1)
    await stale.controller.handleTurnStopping(passiveInput(stale, events, PASS, { boundarySeq: 600 }))
    expect(stale.controller.statusFor('session-1')).toMatchObject({ state: 'passed' })

    const rejected = makeHarness()
    const rejectedResult = await rejected.controller.handleActionReview(
      actionInput(rejected, events, PASS, {
        isCurrent: async () => {
          throw new Error('freshness check failed')
        },
      }),
    )
    expect(rejectedResult).toEqual({ kind: 'cancelled', attempt: 1 })
    expect(rejected.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      trigger: 'action',
    })

    const aborted = makeHarness()
    const abort = new AbortController()
    const pending = deferred<VerifyResult>()
    const run = aborted.controller.handleActionReview(
      actionInput(aborted, events, () => pending.promise, { signal: abort.signal }),
    )
    await Promise.resolve()
    abort.abort()
    expect(aborted.verifyCalls[0]?.signal.aborted).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await run).toEqual({ kind: 'cancelled', attempt: 1 })
    expect(aborted.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      trigger: 'action',
    })
    expect(aborted.controller.statusFor('session-1')?.state).not.toBe('passed')
  })

  it.each([
    ['invalidateInFlight', (c: FortisLoopController) => c.invalidateInFlight('session-1')],
    ['handleUserInput', (c: FortisLoopController) => c.handleUserInput('session-1')],
    ['handleTurnStart', (c: FortisLoopController) => c.handleTurnStart('session-1', 2)],
    ['handleTurnEnd completed', (c: FortisLoopController) => c.handleTurnEnd('session-1', 1)],
    ['handleTurnEnd failed', (c: FortisLoopController) => c.handleTurnEnd('session-1', 1, 'aborted')],
    ['handleTaskCancelled', (c: FortisLoopController) => c.handleTaskCancelled('session-1')],
  ] as const)(
    '%s aborts an in-flight active review and leaves a terminal error, never a late PASS',
    async (_label, stop) => {
      const h = makeHarness()
      const pending = deferred<VerifyResult>()
      const run = h.controller.handleActionReview(
        actionInput(h, noTestEvents(), () => pending.promise, { callId: 'lifecycle-call' }),
      )
      await Promise.resolve()
      expect(h.verifyCalls).toHaveLength(1)
      stop(h.controller)
      expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
      expect(h.controller.statusFor('session-1', 1)).toMatchObject({
        state: 'error',
        trigger: 'action',
        callId: 'lifecycle-call',
      })
      expect(h.steers).toEqual([])
      pending.resolve({ kind: 'verdict', verdict: PASS })
      expect(await run).toEqual({ kind: 'cancelled', attempt: 1 })
      const history = h.controller.historyFor('session-1', 1)
      expect(history.map((entry) => entry.state)).toEqual(['reviewing', 'error'])
      expect(history.every((entry) => entry.trigger === 'action' && entry.callId === 'lifecycle-call')).toBe(
        true,
      )
      expect(h.steers).toEqual([])
    },
  )

  it('session disposal and plugin dispose clear active rows and never re-publish a late PASS', async () => {
    for (const mode of ['session', 'plugin'] as const) {
      const h = makeHarness()
      const events = noTestEvents()
      const pending = deferred<VerifyResult>()
      const run = h.controller.handleActionReview(actionInput(h, events, () => pending.promise))
      await Promise.resolve()
      expect(h.verifyCalls).toHaveLength(1)
      if (mode === 'session') h.controller.handleSessionDisposed('session-1')
      else h.controller.dispose()
      expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
      expect(h.controller.statusFor('session-1')).toBeNull()
      expect(h.controller.historyFor('session-1')).toEqual([])
      pending.resolve({ kind: 'verdict', verdict: PASS })
      expect(await run).toEqual({ kind: 'cancelled', attempt: 1 })
      expect(h.controller.statusFor('session-1')).toBeNull()
      expect(h.controller.historyFor('session-1')).toEqual([])
      if (mode === 'plugin') {
        expect(await h.controller.handleActionReview(actionInput(h, events, PASS))).toEqual({
          kind: 'not-started',
          reason: 'disabled',
        })
      }
    }
  })

  it('records reviewing activity for the active row only and forwards reports to the verifier closure', async () => {
    const h = makeHarness()
    let sawReport = false
    const result = await h.controller.handleActionReview(
      actionInput(h, noTestEvents(), PASS, {
        report: (report) => {
          sawReport = true
          report({ kind: 'commands', id: 'tool:1', text: 'pnpm test' })
        },
      }),
    )
    expect(result).toMatchObject({ kind: 'verdict' })
    expect(sawReport).toBe(true)
    const history = h.controller.historyFor('session-1', 1)
    expect(history[0]?.activities?.map((activity) => activity.text)).toEqual(['pnpm test'])
    expect(history[0]).toMatchObject({ trigger: 'action', callId: 'action-call-1' })
    expect(history[1]?.activities).toBeUndefined()
    expect(history[1]).toMatchObject({ trigger: 'action', callId: 'action-call-1' })
    expect(h.logs.every((entry) => entry.trigger === 'action' && entry.callId === 'action-call-1')).toBe(true)
  })

  it('returns the same result type for every verdict class without confusing verdicts with errors', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const outcomes: [Outcome, ActionReviewResult['kind']][] = [
      [PASS, 'verdict'],
      [INCOMPLETE, 'verdict'],
      [UNVERIFIED, 'verdict'],
      [BLOCKED, 'verdict'],
      [CLARIFY_Q1, 'verdict'],
      [{ kind: 'cancelled' }, 'cancelled'],
      [{ kind: 'error', code: 'request-failed' }, 'error'],
    ]
    let boundarySeq = 500
    for (const [outcome, expectedKind] of outcomes) {
      const result = await h.controller.handleActionReview(
        actionInput(h, events, outcome, { callId: `call-${boundarySeq}`, boundarySeq }),
      )
      expect(result.kind).toBe(expectedKind)
      boundarySeq += 10
      if (result.kind === 'verdict' && result.verdict.verdict === 'NEEDS_CLARIFICATION') {
        h.controller.handleUserInput('session-1')
        // Clear the clarification wait so the next attempts remain allowed.
      }
    }
    // Every outcome produced a terminal status; cancelled is ERROR with no PASS.
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'error', trigger: 'action' })
  })
})

const ROOT = '/repo'
function reliableWorkspace(fingerprint = 'ws-1', root = ROOT): WorkspaceState {
  return { root, reliable: true, fingerprint }
}

const SPECIFIC_INCOMPLETE: VerificationResult = {
  verdict: 'INCOMPLETE',
  summary: 'Two concrete gaps remain.',
  evidence: ['The translation omits punctuation and a proper name.'],
  issues: [
    {
      type: 'incorrect',
      requirement: '请把这段文字翻译成英文。',
      finding: '译文缺少句末标点。',
      suggestion: '补上句末标点。',
    },
    {
      type: 'missing',
      requirement: '请保留人名的英文写法。',
      finding: '人名被改写。',
      suggestion: '保留原文人名。',
    },
    {
      type: 'incorrect',
      requirement: '请把这段文字翻译成英文。',
      finding: '译文缺少句末标点。',
      suggestion: '补上句末标点。',
    },
  ],
  clarifications: [],
}

describe('unified verify_task: PASS reuse, previous findings and stage evidence', () => {
  it('reuses a reliable recent PASS across both entries without verify, budget or new status/log', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const options = { workspace: reliableWorkspace(), projectRoot: ROOT }
    const first = await h.controller.handleVerifyTask(actionInput(h, events, PASS, options))
    expect(first).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(2)
    expect(h.verifyCalls[0]?.snapshot.scope?.stage).toBe('completion')

    const activeReuse = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { ...options, callId: 'reuse-active', boundarySeq: 550 }),
    )
    expect(activeReuse).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(activeReuse.kind === 'verdict' ? activeReuse.verdict : undefined).toEqual(PASS)
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(2)

    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { ...options, boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toEqual([])
    expect(h.logs).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'passed',
      trigger: 'action',
      callId: 'action-call-1',
    })
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(2)
  })

  it('does not reuse a reliable PASS after the main answer changes in the same execution window', async () => {
    const h = makeHarness()
    const options = { workspace: reliableWorkspace(), projectRoot: ROOT }
    const firstEvents = new Events(1)
      .turnStart(1)
      .user('Fix the bug and explain it.')
      .assistant(1, 1, 'First explanation.')
      .build()
    const secondEvents = new Events(1)
      .turnStart(1)
      .user('Fix the bug and explain it.')
      .assistant(1, 1, 'First explanation.')
      .assistant(1, 2, 'Revised explanation.')
      .build()
    await h.controller.handleVerifyTask(actionInput(h, firstEvents, PASS, options))
    expect(h.verifyCalls).toHaveLength(1)
    const second = await h.controller.handleVerifyTask(
      actionInput(h, secondEvents, PASS, { ...options, callId: 'answer-changed' }),
    )
    expect(second).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.deliverable).toContain('Revised explanation')
  })

  it('re-verifies an unreliable PASS but keeps its boundary for incremental recheck', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const first = await h.controller.handleVerifyTask(actionInput(h, events, PASS, { projectRoot: ROOT }))
    expect(first).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls[0]?.snapshot.fingerprint?.cacheable).not.toBe(true)

    const second = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'second',
        boundarySeq: 550,
        projectRoot: ROOT,
      }),
    )
    expect(second).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    const snapshot = h.verifyCalls[1]?.snapshot
    expect(snapshot?.scope?.mode).toBe('incremental')
    expect(snapshot?.scope?.sinceSeq).toBe(2)
    expect(snapshot?.fingerprint?.cacheable).not.toBe(true)
    // The second PASS baseline is remembered again for the next recheck.
    expect(
      await h.controller.handleVerifyTask(
        actionInput(h, events, PASS, {
          callId: 'third',
          boundarySeq: 600,
          projectRoot: ROOT,
        }),
      ),
    ).toMatchObject({ kind: 'verdict', attempt: 3 })
  })

  it('invalidates a reliable PASS on workspace or project change and caches the new PASS after re-verification', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const first = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        workspace: reliableWorkspace('ws-1'),
        projectRoot: ROOT,
      }),
    )
    expect(first).toMatchObject({ kind: 'verdict', attempt: 1 })
    const workspaceChanged = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'ws-2',
        boundarySeq: 550,
        workspace: reliableWorkspace('ws-2'),
        projectRoot: ROOT,
      }),
    )
    expect(workspaceChanged).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.fingerprint?.workspace).toBe('ws-2')

    // The new PASS is now reusable in its own reliable window.
    const reused = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'ws-2-reuse',
        boundarySeq: 600,
        workspace: reliableWorkspace('ws-2'),
        projectRoot: ROOT,
      }),
    )
    expect(reused).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)

    const switchedProject = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'other-project',
        boundarySeq: 650,
        workspace: reliableWorkspace('ws-2', '/other'),
        projectRoot: '/other',
      }),
    )
    expect(switchedProject).toMatchObject({ kind: 'verdict', attempt: 3 })
    expect(h.verifyCalls).toHaveLength(3)
    expect(h.verifyCalls[2]?.snapshot.fingerprint?.projectRoot).toBe('/other')
  })

  it('does not reuse a PASS after requirements change in the same task', async () => {
    const h = makeHarness()
    const original = answerEvents()
    const options = { workspace: reliableWorkspace(), projectRoot: ROOT }
    await h.controller.handleVerifyTask(actionInput(h, original, PASS, options))
    const amended = new Events(1)
      .turnStart(1)
      .user('请把这段文字翻译成英文。')
      .user('请保留原文中的人名。')
      .assistant(1, 1, 'This is the translated answer.')
      .build()
    const result = await h.controller.handleVerifyTask(
      actionInput(h, amended, PASS, {
        ...options,
        callId: 'amended',
        boundarySeq: 550,
      }),
    )
    expect(result).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.scope?.requirementIds.length).toBeGreaterThan(1)
  })

  it('does not reuse a no-argument completion PASS after new execution evidence', async () => {
    const h = makeHarness()
    const prepared = new Events(1)
      .turnStart(1)
      .user('完成后发布 0.1.0 版本。')
      .assistant(1, 1, '发布准备已完成。')
      .build()
    const options = { workspace: reliableWorkspace('ws-release'), projectRoot: ROOT }
    const pre = await h.controller.handleVerifyTask(actionInput(h, prepared, PASS, options))
    expect(pre).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls[0]?.snapshot.scope?.stage).toBe('completion')
    expect(h.verifyCalls[0]?.snapshot.irreversible).toMatchObject({
      required: true,
      executed: false,
    })

    const command = JSON.stringify({ command: 'git tag v0.1.0 && git push origin v0.1.0' })
    const executed = new Events(1)
      .turnStart(1)
      .user('完成后发布 0.1.0 版本。')
      .toolCall(1, 1, 'publish-call', 'bash', command)
      .toolResult(1, 1, 'publish-call', 'pushed tag v0.1.0')
      .assistant(1, 1, '已发布。')
      .build()
    const post = await h.controller.handleVerifyTask(
      actionInput(h, executed, PASS, {
        ...options,
        callId: 'post-publish',
        boundarySeq: 600,
      }),
    )
    expect(post).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.scope?.stage).toBe('completion')
    expect(h.verifyCalls[1]?.snapshot.irreversible).toMatchObject({
      required: true,
      executed: false,
    })
    expect(h.verifyCalls[1]?.snapshot.operationObservations).toEqual(
      expect.arrayContaining([expect.objectContaining({ callId: 'publish-call', ok: true })]),
    )
  })

  it('carries specific previous findings in stable deduped order and clears them on PASS', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const first = await h.controller.handleVerifyTask(actionInput(h, events, SPECIFIC_INCOMPLETE))
    expect(first).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls[0]?.snapshot.previousFindings).toBeUndefined()
    expect(h.steers).toEqual([])

    const second = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'after-findings', boundarySeq: 550 }),
    )
    expect(second).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    const carried = h.verifyCalls[1]?.snapshot
    expect(carried?.scope?.focus.unresolved).toEqual(['R1'])
    expect(carried?.previousFindings).toEqual([
      {
        requirementId: 'R1',
        requirement: '请把这段文字翻译成英文。',
        finding: '译文缺少句末标点。',
        suggestion: '补上句末标点。',
        type: 'incorrect',
      },
      {
        requirement: '请保留人名的英文写法。',
        finding: '人名被改写。',
        suggestion: '保留原文人名。',
        type: 'missing',
      },
    ])

    await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'after-pass', boundarySeq: 600 }),
    )
    expect(h.verifyCalls).toHaveLength(3)
    expect(h.verifyCalls[2]?.snapshot.previousFindings).toBeUndefined()
    expect(h.verifyCalls[2]?.snapshot.scope?.focus.unresolved).toEqual([])
  })
})

describe('unified verify_task: coalescing parity and delivery order', () => {
  it('coalesces two concurrent same-scope active requests into one attempt and one status row', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleVerifyTask(
      actionInput(h, events, () => pending.promise, { callId: 'call-1', boundarySeq: 500 }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    const second = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'call-2', boundarySeq: 550 }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(firstResult).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(secondResult).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(secondResult.kind === 'verdict' ? secondResult.verdict : undefined).toEqual(PASS)
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(2)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'passed',
      trigger: 'action',
      callId: 'call-1',
    })
  })

  it('treats a different fingerprint on the same scope as a busy non-merge', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleVerifyTask(
      actionInput(h, events, () => pending.promise, {
        callId: 'ws-1',
        workspace: reliableWorkspace('ws-1'),
        projectRoot: ROOT,
      }),
    )
    await Promise.resolve()
    const second = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'ws-2',
        boundarySeq: 550,
        workspace: reliableWorkspace('ws-2'),
        projectRoot: ROOT,
      }),
    )
    expect(second).toEqual({ kind: 'not-started', reason: 'busy' })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(1)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await first).toMatchObject({ kind: 'verdict', attempt: 1 })
    // A later explicit call may start the next shared attempt in its own window.
    expect(
      await h.controller.handleVerifyTask(
        actionInput(h, events, PASS, {
          callId: 'ws-2-retry',
          boundarySeq: 600,
          workspace: reliableWorkspace('ws-2'),
          projectRoot: ROOT,
        }),
      ),
    ).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
  })

  it('does not merge a different scope and does not charge budget for busy rejections', async () => {
    const h = makeHarness()
    const pending = deferred<VerifyResult>()
    const first = h.controller.handleVerifyTask(
      actionInput(h, answerEvents(), () => pending.promise, { callId: 'translation' }),
    )
    await Promise.resolve()
    const busy = await h.controller.handleVerifyTask(
      actionInput(h, noTestEvents(), PASS, { callId: 'cart', boundarySeq: 550 }),
    )
    expect(busy).toEqual({ kind: 'not-started', reason: 'busy' })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(1)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await first).toMatchObject({ kind: 'verdict', attempt: 1 })
    const next = await h.controller.handleVerifyTask(
      actionInput(h, answerEvents(), PASS, { callId: 'after', boundarySeq: 600 }),
    )
    expect(next).toMatchObject({ kind: 'verdict', attempt: 2 })
  })

  it('passive-first + active join delivers the verdict only to the tool and suppresses the passive steer', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const passiveRun = h.controller.handleTurnStopping(
      passiveInput(h, events, () => pending.promise, { boundarySeq: 500 }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'joined-tool', boundarySeq: 550 }),
    )
    await Promise.resolve()
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    const [activeResult] = await Promise.all([activeRun, passiveRun])
    expect(activeResult).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(activeResult.kind === 'verdict' ? activeResult.verdict : undefined).toEqual(INCOMPLETE)
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toEqual([])
    expect(h.logs).toHaveLength(2)
    // The actual initiator (passive completion) owns the only status/log row.
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'incomplete' })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
    expect(h.controller.statusFor('session-1')?.callId).toBeUndefined()
    expect(
      h.controller.historyFor('session-1', 1).map((entry) => [entry.state, entry.trigger ?? null]),
    ).toEqual([
      ['reviewing', null],
      ['incomplete', null],
    ])

    // The active delivery consumed no auto-repair slot; the next passive stop
    // may use the next shared attempt and steer with the real shared attempt number.
    await h.controller.handleTurnStopping(passiveInput(h, events, INCOMPLETE, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Attempt: 2/8')
  })

  it('active-first + passive join waits without a second verifier or steer, and leaves the next attempt available', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, () => pending.promise, { callId: 'active-first', boundarySeq: 500 }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    let passiveSettled = false
    const passiveRun = h.controller
      .handleTurnStopping(passiveInput(h, events, INCOMPLETE, { boundarySeq: 550 }))
      .then(() => {
        passiveSettled = true
      })
    await Promise.resolve()
    await Promise.resolve()
    expect(passiveSettled).toBe(false)
    expect(h.verifyCalls).toHaveLength(1)
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    expect(await activeRun).toMatchObject({ kind: 'verdict', attempt: 1 })
    await passiveRun
    expect(h.steers).toEqual([])
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.logs).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'incomplete',
      trigger: 'action',
      callId: 'active-first',
    })

    await h.controller.handleTurnStopping(passiveInput(h, events, INCOMPLETE, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Attempt: 2/8')
  })

  it('passive-first suppresses steer only after the joining active caller actually consumes the result', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const passiveRun = h.controller.handleTurnStopping(
      passiveInput(h, events, () => pending.promise, { boundarySeq: 500 }),
    )
    await Promise.resolve()
    let checks = 0
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'stale-joiner',
        boundarySeq: 550,
        isCurrent: () => {
          checks += 1
          return checks === 1
        },
      }),
    )
    for (let i = 0; i < 5 && checks === 0; i += 1) await Promise.resolve()
    expect(checks).toBe(1)
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    const activeResult = await activeRun
    await passiveRun
    expect(activeResult).toEqual({ kind: 'cancelled', attempt: 1 })
    expect(h.verifyCalls).toHaveLength(1)
    // The active caller failed its post-merge freshness check, so it did not
    // consume the verdict; the passive initiator still delivers its steer.
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Attempt: 1/8')
  })

  it('an aborted active joiner does not suppress the passive steer and still shares the attempt number', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const passiveRun = h.controller.handleTurnStopping(
      passiveInput(h, events, () => pending.promise, { boundarySeq: 500 }),
    )
    await Promise.resolve()
    const abort = new AbortController()
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'aborted-joiner',
        boundarySeq: 550,
        signal: abort.signal,
      }),
    )
    await Promise.resolve()
    abort.abort()
    expect(await activeRun).toEqual({ kind: 'cancelled', attempt: 1 })
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    await passiveRun
    expect(h.steers).toHaveLength(1)
    expect(h.steers[0]).toContain('Attempt: 1/8')
    expect(h.verifyCalls).toHaveLength(1)
  })
})

describe('unified verify_task: shared exhaustion and in-flight eighth request', () => {
  it('alternates active and passive entries on one eight-review counter and only passive steers', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    let boundary = 500
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      boundary += 10
      if (attempt % 2 === 1) {
        const result = await h.controller.handleVerifyTask(
          actionInput(h, events, INCOMPLETE, {
            callId: `active-${attempt}`,
            boundarySeq: boundary,
          }),
        )
        expect(result).toMatchObject({ kind: 'verdict', attempt })
      } else {
        await h.controller.handleTurnStopping(passiveInput(h, events, INCOMPLETE, { boundarySeq: boundary }))
      }
    }
    expect(h.verifyCalls).toHaveLength(8)
    // Attempts 2/4/6 are passive and steer; the final 8th review never steers.
    expect(h.steers).toHaveLength(3)
    expect(h.steers.map((text) => text.match(/Attempt: (\d+)\/8/)?.[1])).toEqual(['2', '4', '6'])
    expect(h.logs).toHaveLength(16)

    boundary += 10
    expect(
      await h.controller.handleVerifyTask(
        actionInput(h, events, PASS, { callId: 'ninth-active', boundarySeq: boundary }),
      ),
    ).toEqual({ kind: 'not-started', reason: 'budget' })
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: boundary + 10 }))
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.logs).toHaveLength(16)
    expect(h.steers).toHaveLength(3)
  })

  it('seven used feedbacks still allow the eighth real verification, then the ninth active call is a budget error', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const options = { workspace: reliableWorkspace(), projectRoot: ROOT }
    for (let attempt = 1; attempt <= 7; attempt += 1) {
      await h.controller.handleTurnStopping(
        passiveInput(h, events, INCOMPLETE, {
          ...options,
          boundarySeq: 500 + attempt * 10,
        }),
      )
    }
    expect(h.verifyCalls).toHaveLength(7)
    expect(h.steers).toHaveLength(7)

    const eighth = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        ...options,
        callId: 'eighth-active',
        boundarySeq: 700,
      }),
    )
    expect(eighth).toMatchObject({ kind: 'verdict', attempt: 8 })
    expect(eighth.kind === 'verdict' ? eighth.verdict : undefined).toEqual(PASS)
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(7)

    // Even though the 8th attempt produced a cacheable PASS, verification
    // budget is exhausted: the next explicit call is an error, never PASS.
    const ninth = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        ...options,
        callId: 'ninth-active',
        boundarySeq: 710,
      }),
    )
    expect(ninth).toEqual({ kind: 'not-started', reason: 'budget' })
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.steers).toHaveLength(7)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(16)
  })

  it('allows the identical eighth in-flight request to merge, then rejects the ninth with budget', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    let boundary = 500
    for (let attempt = 1; attempt <= 7; attempt += 1) {
      boundary += 10
      const result = await h.controller.handleVerifyTask(
        actionInput(h, events, INCOMPLETE, {
          callId: `attempt-${attempt}`,
          boundarySeq: boundary,
        }),
      )
      expect(result).toMatchObject({ kind: 'verdict', attempt })
    }
    const pending = deferred<VerifyResult>()
    boundary += 10
    const eighth = h.controller.handleVerifyTask(
      actionInput(h, events, () => pending.promise, {
        callId: 'eighth',
        boundarySeq: boundary,
      }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(8)
    const joined = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'eighth-joined',
        boundarySeq: boundary + 10,
      }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(8)
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    const [eighthResult, joinedResult] = await Promise.all([eighth, joined])
    expect(eighthResult).toMatchObject({ kind: 'verdict', attempt: 8 })
    expect(joinedResult).toMatchObject({ kind: 'verdict', attempt: 8 })
    expect(h.logs).toHaveLength(16)

    const ninth = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'ninth',
        boundarySeq: boundary + 20,
      }),
    )
    expect(ninth).toEqual({ kind: 'not-started', reason: 'budget' })
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.logs).toHaveLength(16)
  })

  it('uses the reliable-pass budget rule even when later PASS outcomes are cached after every attempt', async () => {
    const h = makeHarness()
    const events = answerEvents()
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const result = await h.controller.handleVerifyTask(
        actionInput(h, events, PASS, {
          callId: `pass-${attempt}`,
          boundarySeq: 500 + attempt * 10,
          workspace: reliableWorkspace(`ws-${attempt}`),
          projectRoot: ROOT,
        }),
      )
      expect(result).toMatchObject({ kind: 'verdict', attempt })
    }
    expect(h.verifyCalls).toHaveLength(8)
    const ninth = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'pass-9',
        boundarySeq: 700,
        workspace: reliableWorkspace('ws-8'),
        projectRoot: ROOT,
      }),
    )
    expect(ninth).toEqual({ kind: 'not-started', reason: 'budget' })
    expect(h.verifyCalls).toHaveLength(8)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(16)
    await h.controller.handleTurnStopping(
      passiveInput(h, events, PASS, {
        boundarySeq: 800,
        workspace: reliableWorkspace('ws-8'),
        projectRoot: ROOT,
      }),
    )
    expect(h.verifyCalls).toHaveLength(8)
  })
})

describe('unified verify_task: invalid-verdict protocol and not-started gates', () => {
  it('turns a passive clarification batch that is fully answered into a protocol error without another steer', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(passiveInput(h, events, CLARIFY_Q1, { boundarySeq: 500 }))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    h.controller.handleUserInput('session-1')
    await h.controller.handleTurnStopping(passiveInput(h, events, CLARIFY_Q1, { boundarySeq: 600 }))
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'invalid-verdict',
    })
    expect(h.controller.statusFor('session-1')?.detail).not.toContain('Which release channel')
  })

  it('rejects disabled, aborted, deferred, gated, empty-snapshot and busy requests without status or budget', async () => {
    const disabled = makeHarness({ enabled: false })
    expect(await disabled.controller.handleVerifyTask(actionInput(disabled, noTestEvents(), PASS))).toEqual({
      kind: 'not-started',
      reason: 'disabled',
    })
    expect(disabled.logs).toEqual([])
    expect(disabled.verifyCalls).toEqual([])

    const emptied = makeHarness()
    const emptyEvents: EventLike[] = [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'assistant/message',
        seq: 2,
        data: { message: { content: [{ type: 'text', text: 'Not a task.' }] } },
      },
    ]
    expect(await emptied.controller.handleVerifyTask(actionInput(emptied, emptyEvents, PASS))).toEqual({
      kind: 'not-started',
      reason: 'no-snapshot',
    })
    expect(emptied.logs).toEqual([])
    expect(emptied.verifyCalls).toEqual([])
    expect(
      await emptied.controller.handleVerifyTask(actionInput(emptied, noTestEvents(), PASS)),
    ).toMatchObject({
      kind: 'verdict',
      attempt: 1,
    })

    const gated = makeHarness()
    expect(
      await gated.controller.handleVerifyTask(actionInput(gated, noTestEvents(), PASS, { eligible: false })),
    ).toEqual({ kind: 'not-started', reason: 'defer' })
    expect(
      await gated.controller.handleVerifyTask(
        actionInput(gated, noTestEvents(), PASS, { waitingQuestions: ['Which channel?'] }),
      ),
    ).toEqual({ kind: 'not-started', reason: 'gate' })
    const aborted = new AbortController()
    aborted.abort()
    expect(
      await gated.controller.handleVerifyTask(
        actionInput(gated, noTestEvents(), PASS, { signal: aborted.signal }),
      ),
    ).toEqual({ kind: 'not-started', reason: 'aborted' })
    expect(gated.logs).toEqual([])
    expect(gated.verifyCalls).toEqual([])
    expect(await gated.controller.handleVerifyTask(actionInput(gated, noTestEvents(), PASS))).toMatchObject({
      kind: 'verdict',
      attempt: 1,
    })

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
    expect(await trunc.controller.handleVerifyTask(actionInput(trunc, truncated, PASS))).toEqual({
      kind: 'not-started',
      reason: 'gate',
    })
    expect(trunc.verifyCalls).toEqual([])
  })

  it('clears active-pass state at disposal and rejects later tool calls as disabled', async () => {
    const h = makeHarness()
    const pending = deferred<VerifyResult>()
    const run = h.controller.handleVerifyTask(
      actionInput(h, noTestEvents(), () => pending.promise, { callId: 'disposed' }),
    )
    await Promise.resolve()
    h.controller.dispose()
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await run).toEqual({ kind: 'cancelled', attempt: 1 })
    expect(h.controller.statusFor('session-1')).toBeNull()
    expect(h.controller.historyFor('session-1')).toEqual([])
    expect(await h.controller.handleVerifyTask(actionInput(h, noTestEvents(), PASS))).toEqual({
      kind: 'not-started',
      reason: 'disabled',
    })
  })
})

describe('unified verify_task: freshness, cache and merge race coverage', () => {
  it('maps direct requirement ids, drops empty findings and conservatively maps unmatched findings', async () => {
    const h = makeHarness()
    const events = answerEvents()
    const edge: VerificationResult = {
      verdict: 'INCOMPLETE',
      summary: 'Edge findings.',
      evidence: [],
      issues: [
        { type: 'incorrect', requirement: 'R1', finding: '缺少输出。', suggestion: '' },
        { type: 'missing', requirement: 'R1', finding: '', suggestion: '补齐输出。' },
        { type: 'missing', requirement: '', finding: '', suggestion: '' },
        {
          type: 'unverified',
          requirement: '不在需求中的描述',
          finding: '无法映射。',
          suggestion: '人工确认。',
        },
      ],
      clarifications: [],
    }
    await h.controller.handleVerifyTask(actionInput(h, events, edge))
    const next = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'edge-next', boundarySeq: 550 }),
    )
    expect(next).toMatchObject({ kind: 'verdict', attempt: 2 })
    const snapshot = h.verifyCalls[1]?.snapshot
    expect(snapshot?.scope?.focus.unresolved).toEqual(['R1'])
    // The builder drops findings that lack either the concrete finding or its
    // minimal suggestion while preserving the stable order of complete items.
    expect(snapshot?.previousFindings).toEqual([
      {
        requirement: '不在需求中的描述',
        finding: '无法映射。',
        suggestion: '人工确认。',
        type: 'unverified',
      },
    ])

    const unmatched = makeHarness()
    const orphan: VerificationResult = {
      verdict: 'INCOMPLETE',
      summary: 'Unmatched finding.',
      evidence: [],
      issues: [{ type: 'missing', requirement: '未出现在需求中的项', finding: '缺失。', suggestion: '' }],
      clarifications: [],
    }
    await unmatched.controller.handleVerifyTask(actionInput(unmatched, events, orphan))
    await unmatched.controller.handleVerifyTask(
      actionInput(unmatched, events, PASS, { callId: 'orphan-next', boundarySeq: 550 }),
    )
    expect(unmatched.verifyCalls[1]?.snapshot.scope?.focus.unresolved).toEqual(['R1'])
  })

  it('forwards outcomes and artifact readers and rejects an invalid legacy candidate without state or budget', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const invalid = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        pendingAction: { action: '   ', target: 'target', candidate: 'candidate' },
      }),
    )
    expect(invalid).toEqual({ kind: 'not-started', reason: 'no-snapshot' })
    expect(h.logs).toEqual([])
    expect(h.verifyCalls).toEqual([])
    const valid = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        outcomes: new Map([['call-1', { isError: false }]]),
        readArtifact: () => undefined,
      }),
    )
    expect(valid).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls).toHaveLength(1)
  })

  it('aborts cancellation immediately when the start callback invalidates the attempt', async () => {
    const logs: LogEntry[] = []
    const h: Harness = {
      controller: undefined as unknown as FortisLoopController,
      logs,
      verifyCalls: [],
      steers: [],
    }
    let invalidated = false
    h.controller = new FortisLoopController({
      config: { enabled: true },
      log: (entry) => {
        logs.push(entry)
        if (!invalidated && entry.state === 'reviewing') {
          invalidated = true
          h.controller.invalidateInFlight('session-1')
        }
      },
    })
    const result = await h.controller.handleVerifyTask(
      actionInput(h, noTestEvents(), PASS, { callId: 'start-invalidated' }),
    )
    expect(result).toEqual({ kind: 'cancelled', attempt: 1 })
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.verifyCalls[0]?.signal.aborted).toBe(true)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      trigger: 'action',
      callId: 'start-invalidated',
    })
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      'reviewing',
      'error',
    ])
  })

  it('revalidates task/cache/current facts after an awaited PASS freshness check', async () => {
    const events = answerEvents()
    const options = { workspace: reliableWorkspace(), projectRoot: ROOT }

    const disposed = makeHarness()
    await disposed.controller.handleVerifyTask(actionInput(disposed, events, PASS, options))
    const disposedResult = await disposed.controller.handleVerifyTask(
      actionInput(disposed, events, PASS, {
        ...options,
        callId: 'dispose-during-fresh',
        isCurrent: () => {
          disposed.controller.dispose()
          return true
        },
      }),
    )
    expect(disposedResult).toEqual({ kind: 'not-started', reason: 'disabled' })
    expect(disposed.verifyCalls).toHaveLength(1)
    expect(disposed.controller.statusFor('session-1')).toBeNull()

    const aborted = makeHarness()
    await aborted.controller.handleVerifyTask(actionInput(aborted, events, PASS, options))
    const abort = new AbortController()
    const abortedResult = await aborted.controller.handleVerifyTask(
      actionInput(aborted, events, PASS, {
        ...options,
        callId: 'abort-during-fresh',
        signal: abort.signal,
        isCurrent: () => {
          abort.abort()
          return true
        },
      }),
    )
    expect(abortedResult).toEqual({ kind: 'not-started', reason: 'aborted' })
    expect(aborted.verifyCalls).toHaveLength(1)

    const stale = makeHarness()
    await stale.controller.handleVerifyTask(actionInput(stale, events, PASS, options))
    const staleResult = await stale.controller.handleVerifyTask(
      actionInput(stale, events, PASS, {
        ...options,
        callId: 'stale-during-fresh',
        isCurrent: () => false,
      }),
    )
    expect(staleResult).toEqual({ kind: 'not-started', reason: 'gate' })
    expect(stale.verifyCalls).toHaveLength(1)

    const ended = makeHarness()
    await ended.controller.handleVerifyTask(actionInput(ended, events, PASS, options))
    const endedResult = await ended.controller.handleVerifyTask(
      actionInput(ended, events, PASS, {
        ...options,
        callId: 'ended-during-fresh',
        isCurrent: () => {
          ended.controller.handleTurnEnd('session-1', 1)
          return true
        },
      }),
    )
    expect(endedResult).toEqual({ kind: 'not-started', reason: 'aborted' })
    expect(ended.verifyCalls).toHaveLength(1)
  })

  it('never consumes an old PASS when the cache is replaced or a new flight starts during the freshness check', async () => {
    const events = answerEvents()
    const options = { workspace: reliableWorkspace('ws-1'), projectRoot: ROOT }

    const cacheChanged = makeHarness()
    await cacheChanged.controller.handleVerifyTask(actionInput(cacheChanged, events, PASS, options))
    const gate = deferred<boolean>()
    const slow = cacheChanged.controller.handleVerifyTask(
      actionInput(cacheChanged, events, PASS, {
        ...options,
        callId: 'slow-ws-1',
        isCurrent: () => gate.promise,
      }),
    )
    await Promise.resolve()
    const fast = await cacheChanged.controller.handleVerifyTask(
      actionInput(cacheChanged, events, PASS, {
        callId: 'fast-ws-2',
        boundarySeq: 600,
        workspace: reliableWorkspace('ws-2'),
        projectRoot: ROOT,
      }),
    )
    expect(fast).toMatchObject({ kind: 'verdict', attempt: 2 })
    gate.resolve(true)
    expect(await slow).toMatchObject({ kind: 'verdict', attempt: 3 })
    expect(cacheChanged.verifyCalls).toHaveLength(3)
    expect(cacheChanged.verifyCalls[2]?.snapshot.fingerprint?.workspace).toBe('ws-1')

    const flightStarted = makeHarness()
    await flightStarted.controller.handleVerifyTask(actionInput(flightStarted, events, PASS, options))
    const slowGate = deferred<boolean>()
    const slowFlight = flightStarted.controller.handleVerifyTask(
      actionInput(flightStarted, events, PASS, {
        ...options,
        callId: 'slow-cache',
        isCurrent: () => slowGate.promise,
      }),
    )
    await Promise.resolve()
    const pending = deferred<VerifyResult>()
    const other = flightStarted.controller.handleVerifyTask(
      actionInput(flightStarted, events, () => pending.promise, {
        callId: 'other-window',
        boundarySeq: 650,
        workspace: reliableWorkspace('ws-2'),
        projectRoot: ROOT,
      }),
    )
    await Promise.resolve()
    slowGate.resolve(true)
    expect(await slowFlight).toEqual({ kind: 'not-started', reason: 'busy' })
    expect(flightStarted.verifyCalls).toHaveLength(2)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await other).toMatchObject({ kind: 'verdict', attempt: 2 })
  })

  it('returns busy while a finalized passive attempt is sealed for active delivery', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const passiveRun = h.controller.handleTurnStopping(
      passiveInput(h, events, () => pending.promise, { boundarySeq: 500 }),
    )
    await Promise.resolve()
    let checks = 0
    const postGate = deferred<boolean>()
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'held-joiner',
        boundarySeq: 550,
        isCurrent: () => {
          checks += 1
          return checks === 1 ? true : postGate.promise
        },
      }),
    )
    for (let i = 0; i < 10 && checks === 0; i += 1) await Promise.resolve()
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    for (let i = 0; i < 20 && checks < 2; i += 1) await Promise.resolve()
    expect(checks).toBe(2)

    const late = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'late-third', boundarySeq: 560 }),
    )
    expect(late).toEqual({ kind: 'not-started', reason: 'busy' })
    expect(h.verifyCalls).toHaveLength(1)
    postGate.resolve(true)
    expect(await activeRun).toMatchObject({ kind: 'verdict', attempt: 1 })
    await passiveRun
    expect(h.steers).toEqual([])
  })

  it('records a malformed verifier outcome as request-failed, then permits a later retry', async () => {
    const h = makeHarness()
    const malformed = {
      get verdict(): never {
        throw new Error('malformed verifier result')
      },
    } as unknown as VerificationResult
    const result = await h.controller.handleVerifyTask(
      actionInput(h, noTestEvents(), malformed, { callId: 'malformed' }),
    )
    expect(result).toEqual({ kind: 'error', code: 'request-failed', attempt: 1 })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'request-failed',
      trigger: 'action',
    })
    const retry = await h.controller.handleVerifyTask(
      actionInput(h, noTestEvents(), PASS, { callId: 'retry', boundarySeq: 600 }),
    )
    expect(retry).toMatchObject({ kind: 'verdict', attempt: 2 })
  })

  it('ignores duplicate invalidation and invalidate-after-dispose without duplicate rows', async () => {
    const h = makeHarness()
    const pending = deferred<VerifyResult>()
    const run = h.controller.handleVerifyTask(
      actionInput(h, noTestEvents(), () => pending.promise, { callId: 'double-invalidate' }),
    )
    await Promise.resolve()
    h.controller.invalidateInFlight('session-1')
    h.controller.invalidateInFlight('session-1')
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      trigger: 'action',
    })
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await run).toEqual({ kind: 'cancelled', attempt: 1 })
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(2)

    h.controller.dispose()
    h.controller.invalidateInFlight('session-1')
    expect(h.controller.statusFor('session-1')).toBeNull()
  })
})

describe('unified verify_task: coalesced joiner validation and delivery barriers', () => {
  it('passive join yields on stale freshness or its own abort without calling verify twice', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, () => pending.promise, { callId: 'active-owner' }),
    )
    await Promise.resolve()
    expect(h.verifyCalls).toHaveLength(1)
    await h.controller.handleTurnStopping(
      passiveInput(h, events, INCOMPLETE, { boundarySeq: 550, isCurrent: () => false }),
    )
    const abort = new AbortController()
    let abortedSettled = false
    const abortedRun = h.controller
      .handleTurnStopping(
        passiveInput(h, events, INCOMPLETE, {
          boundarySeq: 560,
          signal: abort.signal,
        }),
      )
      .then(() => {
        abortedSettled = true
      })
    await Promise.resolve()
    abort.abort()
    await abortedRun
    expect(abortedSettled).toBe(true)
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(await activeRun).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls).toHaveLength(1)
  })

  it('active join rejects a failed pre-merge freshness check and forwards a shared verifier error', async () => {
    const stale = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const owner = stale.controller.handleVerifyTask(
      actionInput(stale, events, () => pending.promise, { callId: 'owner' }),
    )
    await Promise.resolve()
    const staleJoin = await stale.controller.handleVerifyTask(
      actionInput(stale, events, PASS, {
        callId: 'stale-join',
        boundarySeq: 550,
        isCurrent: () => false,
      }),
    )
    expect(staleJoin).toEqual({ kind: 'cancelled', attempt: 1 })
    pending.resolve({ kind: 'verdict', verdict: PASS })
    await owner
    expect(stale.verifyCalls).toHaveLength(1)

    const errored = makeHarness()
    const errorPending = deferred<VerifyResult>()
    const ownerRun = errored.controller.handleTurnStopping(
      passiveInput(errored, events, () => errorPending.promise, { boundarySeq: 500 }),
    )
    await Promise.resolve()
    const joinError = errored.controller.handleVerifyTask(
      actionInput(errored, events, PASS, { callId: 'error-join', boundarySeq: 550 }),
    )
    await Promise.resolve()
    errorPending.resolve({ kind: 'error', code: 'invalid-json' })
    expect(await joinError).toEqual({ kind: 'error', code: 'invalid-json', attempt: 1 })
    await ownerRun
    expect(errored.verifyCalls).toHaveLength(1)
    expect(errored.controller.statusFor('session-1')).toMatchObject({
      state: 'error',
      code: 'invalid-json',
    })
  })

  it('shared passive-started invalidation cancels the active joiner and leaves one real-initiator error row', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const passiveRun = h.controller.handleTurnStopping(
      passiveInput(h, events, () => pending.promise, { boundarySeq: 500 }),
    )
    await Promise.resolve()
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'joined-invalidated', boundarySeq: 550 }),
    )
    await Promise.resolve()
    h.controller.invalidateInFlight('session-1')
    expect(await activeRun).toEqual({ kind: 'cancelled', attempt: 1 })
    await passiveRun
    pending.resolve({ kind: 'verdict', verdict: PASS })
    expect(h.controller.statusFor('session-1')).toMatchObject({ state: 'error' })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()
    expect(h.controller.historyFor('session-1', 1).map((entry) => entry.state)).toEqual([
      'reviewing',
      'error',
    ])
    expect(h.steers).toEqual([])
  })

  it('aborts a passive initiator waiting for an active confirmation without losing the active verdict', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    const pending = deferred<VerifyResult>()
    const abort = new AbortController()
    const passiveRun = h.controller.handleTurnStopping(
      passiveInput(h, events, () => pending.promise, {
        boundarySeq: 500,
        signal: abort.signal,
      }),
    )
    await Promise.resolve()
    let checks = 0
    const postGate = deferred<boolean>()
    const activeRun = h.controller.handleVerifyTask(
      actionInput(h, events, PASS, {
        callId: 'delayed-confirm',
        boundarySeq: 550,
        isCurrent: () => {
          checks += 1
          return checks === 1 ? true : postGate.promise
        },
      }),
    )
    for (let i = 0; i < 10 && checks === 0; i += 1) await Promise.resolve()
    pending.resolve({ kind: 'verdict', verdict: INCOMPLETE })
    for (let i = 0; i < 20 && checks < 2; i += 1) await Promise.resolve()
    expect(checks).toBe(2)
    abort.abort()
    await passiveRun
    expect(h.steers).toEqual([])
    postGate.resolve(true)
    expect(await activeRun).toMatchObject({ kind: 'verdict', attempt: 1 })
    expect(h.verifyCalls).toHaveLength(1)
  })
})

describe('unified verify_task: shared clarification waiting gate', () => {
  it('blocks an active call after a passive clarification until a genuine user reply, ignoring unrelated events', async () => {
    const h = makeHarness()
    const events = noTestEvents()
    await h.controller.handleTurnStopping(passiveInput(h, events, CLARIFY_Q1, { boundarySeq: 500 }))
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.logs.map((entry) => entry.state)).toEqual(['reviewing', 'needs-clarification'])

    // A tool call from the other entry point cannot bypass the pending question.
    const blocked = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'active-while-clarifying', boundarySeq: 600 }),
    )
    expect(blocked).toEqual({ kind: 'not-started', reason: 'gate' })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.logs).toHaveLength(2)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(2)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'needs-clarification',
    })
    expect(h.controller.statusFor('session-1')?.trigger).toBeUndefined()

    // Subagent delivery, a non-user source, duplicate turn metadata and a
    // repeated passive stop are irrelevant events, not user answers.
    h.controller.invalidateInFlight('session-1', 'fortisloop: subagent result arrived')
    h.controller.handleUserInput('session-1', { text: 'agent completed', source: 'subagent-settled' })
    h.controller.handleUserInput('session-1', { source: 'system' })
    h.controller.handleTurnStart('session-1', 1)
    await h.controller.handleTurnStopping(passiveInput(h, events, PASS, { boundarySeq: 650 }))
    const stillBlocked = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'still-blocked', boundarySeq: 660 }),
    )
    expect(stillBlocked).toEqual({ kind: 'not-started', reason: 'gate' })
    expect(h.verifyCalls).toHaveLength(1)
    expect(h.steers).toHaveLength(1)
    expect(h.logs).toHaveLength(2)
    expect(h.controller.historyFor('session-1', 1)).toHaveLength(2)

    // A real user-question reply releases the wait for the next shared attempt.
    h.controller.handleUserInput('session-1', {
      text: 'stable',
      source: 'user-question-reply',
    })
    const resumed = await h.controller.handleVerifyTask(
      actionInput(h, events, PASS, { callId: 'active-after-reply', boundarySeq: 700 }),
    )
    expect(resumed).toMatchObject({ kind: 'verdict', attempt: 2 })
    expect(h.verifyCalls).toHaveLength(2)
    expect(h.verifyCalls[1]?.snapshot.priorClarifications).toEqual(CLARIFY_Q1.clarifications)
    expect(h.steers).toHaveLength(1)
    expect(h.controller.statusFor('session-1')).toMatchObject({
      state: 'passed',
      trigger: 'action',
      callId: 'active-after-reply',
    })
  })

  it('accepts ask-answer and plain user replies as real answers', async () => {
    for (const hint of [{ source: 'ask-answer' }, { source: 'user', text: 'stable' }, undefined] as const) {
      const h = makeHarness()
      const events = noTestEvents()
      await h.controller.handleTurnStopping(passiveInput(h, events, CLARIFY_Q1, { boundarySeq: 500 }))
      expect(
        await h.controller.handleVerifyTask(
          actionInput(h, events, PASS, { callId: 'still-blocked', boundarySeq: 550 }),
        ),
      ).toEqual({ kind: 'not-started', reason: 'gate' })
      h.controller.handleUserInput('session-1', hint)
      expect(
        await h.controller.handleVerifyTask(
          actionInput(h, events, PASS, { callId: 'resumed', boundarySeq: 600 }),
        ),
      ).toMatchObject({ kind: 'verdict', attempt: 2 })
      expect(h.verifyCalls).toHaveLength(2)
    }
  })
})
