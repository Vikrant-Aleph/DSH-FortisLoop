import { describe, expect, it } from 'vitest'
import { buildVerificationSnapshot, canReusePass } from '../../src/core/evidence-unified.js'
import type { VerificationSnapshotInput } from '../../src/core/types.js'
import { Events } from '../helpers/fixtures.js'

function snapshot(
  events: VerificationSnapshotInput['events'],
  pending?: string,
  extra: Partial<VerificationSnapshotInput> = {},
) {
  const result = buildVerificationSnapshot({
    events,
    turn: 1,
    sessionId: 's',
    projectRoot: '/repo',
    workspace: { reliable: true, fingerprint: 'workspace' },
    ...(pending === undefined ? {} : { pendingAction: { description: pending } }),
    ...extra,
  })
  if (result?.scope === undefined || result.fingerprint === undefined) throw new Error('missing scope')
  return result as typeof result & {
    scope: NonNullable<typeof result.scope>
    fingerprint: NonNullable<typeof result.fingerprint>
  }
}

describe('operation evidence and scope', () => {
  it('does not turn a new proposal into post-action because an earlier action ran', () => {
    const events = new Events()
      .turnStart(1)
      .user('Publish both candidates.')
      .toolCall(1, 1, 'a', 'pwsh', JSON.stringify({ command: 'git push origin alpha' }))
      .toolResult(1, 1, 'a', 'ok [exit code: 0]')
      .build()
    const review = snapshot(events, 'publish beta')
    expect(review.scope.stage).toBe('pre-action')
    expect(review.irreversible?.executed).toBe(false)
    expect(review.operationObservations?.[0]).toMatchObject({ callId: 'a', ok: true })
    expect(snapshot(events, undefined, { trigger: 'completion' }).scope.stage).toBe('completion')
  })

  it('binds the complete proposal and candidate observation to reuse identity', () => {
    const events = new Events().turnStart(1).user('Send the selected item.').build()
    const a = snapshot(events, 'send alpha', {
      candidateObservation: { source: 'git', content: 'tree a', reliable: true },
    })
    const again = snapshot(events, 'send alpha', {
      candidateObservation: { source: 'git', content: 'tree a', reliable: true },
    })
    const b = snapshot(events, 'send beta', {
      candidateObservation: { source: 'git', content: 'tree a', reliable: true },
    })
    const changed = snapshot(events, 'send alpha', {
      candidateObservation: { source: 'git', content: 'tree b', reliable: true },
    })
    const unknown = snapshot(events, 'send alpha', {
      candidateObservation: { source: 'git', content: '', reliable: false },
    })
    const baseline = { scope: a.scope, fingerprint: a.fingerprint }
    expect(canReusePass(baseline, again).reusable).toBe(true)
    expect(canReusePass(baseline, b).reusable).toBe(false)
    expect(canReusePass(baseline, changed).reusable).toBe(false)
    expect(unknown.fingerprint.cacheable).toBe(false)
  })

  it('does not reuse an incomplete redacted or truncated proposal', () => {
    const events = new Events().turnStart(1).user('Send the selected item.').build()
    const long = 'x'.repeat(5000)
    const review = snapshot(events, long)
    expect(review.pendingActionTruncated).toBe(true)
    expect(canReusePass({ scope: review.scope, fingerprint: review.fingerprint }, review).reusable).toBe(
      false,
    )
  })

  it('retains unknown tool observations at the work boundary', () => {
    const events = new Events()
      .turnStart(1)
      .user('Update the selected destination.')
      .toolCall(1, 1, 'custom-1', 'arbitrary_service', '{"item":"alpha"}')
      .toolResult(1, 1, 'custom-1', 'accepted')
      .build()
    const review = snapshot(events)
    const observation = review.operationObservations?.[0]
    expect(observation).toMatchObject({
      callId: 'custom-1',
      tool: 'arbitrary_service',
      input: '{"item":"alpha"}',
    })
    expect(review.scope.boundarySeq).toBe(observation?.seq)
    expect(review.scope.stage).toBe('completion')
  })

  it('flags an evicted consequential operation instead of silently forgetting it', () => {
    const events = new Events().turnStart(1).user('Complete the selected external update.')
    for (let index = 0; index < 97; index += 1) {
      events
        .toolCall(1, index + 1, `fixture-${index}`, 'fixture_send', JSON.stringify({ item: index }))
        .toolResult(1, index + 1, `fixture-${index}`, 'accepted')
    }
    const review = snapshot(events.build(), 'rephrased external update')
    expect(review.operationHistoryIncomplete).toBe(true)
    expect(review.operationObservations?.length).toBeLessThanOrEqual(120)
    expect(review.fingerprint.cacheable).toBe(false)
    expect(
      canReusePass({ scope: review.scope, fingerprint: review.fingerprint }, review, {
        allowSameWindow: true,
      }).reusable,
    ).toBe(false)
  })

  it('keeps every generic operation within the cap and allows ordinary truncation only for reads', () => {
    const operations = new Events().turnStart(1).user('Complete the selected external update.')
    for (let index = 0; index < 25; index += 1) {
      operations
        .toolCall(1, index + 1, `fixture-${index}`, 'fixture_apply', JSON.stringify({ item: index }))
        .toolResult(1, index + 1, `fixture-${index}`, 'accepted')
    }
    const complete = snapshot(operations.build())
    expect(complete.operationObservations).toHaveLength(25)
    expect(complete.operationHistoryIncomplete).toBeUndefined()

    const reads = new Events().turnStart(1).user('Collect many independent read-only results.')
    for (let index = 0; index < 120; index += 1) {
      reads
        .toolCall(1, index + 1, `read-${index}`, 'read', JSON.stringify({ path: `src/${index}.ts` }))
        .toolResult(1, index + 1, `read-${index}`, 'contents')
    }
    const readReview = snapshot(reads.build())
    expect(readReview.operationObservations).toHaveLength(24)
    expect(readReview.operationHistoryIncomplete).toBeUndefined()
  })

  it('compacts verbose successful command output without losing invocation identity or coverage', () => {
    const events = new Events().turnStart(1).user('Run the repository checks.')
    for (let index = 0; index < 60; index += 1) {
      events
        .toolCall(
          1,
          index + 1,
          `verbose-${index}`,
          'pwsh',
          JSON.stringify({ command: `pnpm test --run ${index}` }),
        )
        .toolResult(1, index + 1, `verbose-${index}`, `diagnostic ${'x'.repeat(8000)}\n[exit code: 0]`)
    }
    const review = snapshot(events.build())
    expect(review.operationHistoryIncomplete).toBeUndefined()
    expect(review.operationObservations).toHaveLength(60)
    expect(review.operationObservations?.every((item) => item.input.includes('pnpm test --run'))).toBe(true)
    expect(review.operationObservations?.some((item) => item.truncated === true)).toBe(true)
  })

  it('flags unrepresented invocation identity and unsettled potential operations independently of output clipping', () => {
    const clipped = new Events()
      .turnStart(1)
      .user('Perform the selected operation.')
      .toolCall(1, 1, 'long-args', 'fixture_apply', JSON.stringify({ item: 'x'.repeat(1500) }))
      .toolResult(1, 1, 'long-args', 'accepted')
      .build()
    expect(snapshot(clipped).operationHistoryIncomplete).toBe(true)

    const missingArgs = new Events()
      .turnStart(1)
      .user('Perform the selected operation.')
      .toolCall(1, 1, 'no-args', 'fixture_apply', '')
      .toolResult(1, 1, 'no-args', 'accepted')
      .build()
    expect(snapshot(missingArgs).operationHistoryIncomplete).toBe(true)

    const unsettled = new Events()
      .turnStart(1)
      .user('Perform the selected operation.')
      .toolCall(1, 1, 'pending-call', 'fixture_apply', '{"item":"alpha"}')
      .build()
    expect(snapshot(unsettled).operationHistoryIncomplete).toBe(true)
  })
})
