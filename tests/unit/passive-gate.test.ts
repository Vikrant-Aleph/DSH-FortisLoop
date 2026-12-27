import { describe, expect, it } from 'vitest'
import {
  classifyPassiveGate,
  hasPendingSubagentInboxMessages,
  inboxHasParkedMessages,
  selectRelevantSubagentChildIds,
  selectRelevantSubagentRuns,
  type PassiveGateDescendant,
  type PassiveGateObservation,
  type PassiveGateRun,
} from '../../src/index.js'

function child(id: string, parentId = 'root'): PassiveGateDescendant {
  return { kind: 'child', id, parentId, mode: 'continuable', activity: 'running' }
}

function run(id: string, parentSessionId = 'root', local = true): PassiveGateRun {
  return { id, parentSessionId, local }
}

function observation(overrides: Partial<PassiveGateObservation> = {}): PassiveGateObservation {
  return {
    rootSessionId: 'root',
    rootInbox: { nextStep: [], nextTurn: [] },
    descendants: [child('child-1')],
    activeRuns: [run('child-1')],
    agentsAvailable: true,
    getAgent: () => ({ status: 'running', inbox: { nextStep: [], nextTurn: [] } }),
    ...overrides,
  }
}

describe('passive gate inbox classification', () => {
  it('detects unprocessed subagent results/messages in both inbox queues', () => {
    const settled = { source: { kind: 'subagent-settled' } }
    const message = { source: { kind: 'agent-message' } }
    const user = { source: { kind: 'user' } }
    expect(hasPendingSubagentInboxMessages({ nextStep: [settled], nextTurn: [] })).toBe(true)
    expect(hasPendingSubagentInboxMessages({ nextStep: [], nextTurn: [message] })).toBe(true)
    expect(hasPendingSubagentInboxMessages({ nextStep: [settled, message] })).toBe(true)
    expect(hasPendingSubagentInboxMessages({ nextStep: [user], nextTurn: [user] })).toBe(false)
    expect(hasPendingSubagentInboxMessages({ nextStep: [], nextTurn: [] })).toBe(false)
    expect(hasPendingSubagentInboxMessages({})).toBe(false)
    expect(hasPendingSubagentInboxMessages(undefined)).toBe(false)
  })

  it('treats any parked step or turn input as idle waiting rather than work', () => {
    expect(inboxHasParkedMessages({ nextStep: [{}], nextTurn: [] })).toBe(true)
    expect(inboxHasParkedMessages({ nextStep: [], nextTurn: [{}] })).toBe(true)
    expect(inboxHasParkedMessages({ nextStep: [], nextTurn: [] })).toBe(false)
    expect(inboxHasParkedMessages(undefined)).toBe(false)
  })
})

describe('passive gate work classification', () => {
  it('allows verification when the subtree has no active work', () => {
    expect(classifyPassiveGate(observation({ descendants: [], activeRuns: [] }))).toEqual({
      kind: 'allow',
    })
  })

  it('treats a running local child as work', () => {
    expect(classifyPassiveGate(observation())).toEqual({
      kind: 'defer',
      reason: 'subagent-running',
    })
  })

  it('treats an idle active local child without parked input as settling work', () => {
    expect(
      classifyPassiveGate(
        observation({ getAgent: () => ({ status: 'idle', inbox: { nextStep: [], nextTurn: [] } }) }),
      ),
    ).toEqual({ kind: 'defer', reason: 'subagent-settling' })
  })

  it.each([
    ['nextStep', { nextStep: [{ source: { kind: 'subagent-settled' } }], nextTurn: [] }],
    ['nextTurn', { nextStep: [], nextTurn: [{ source: { kind: 'user' } }] }],
  ])('does not count an idle resident with parked %s input as work', (_queue, inbox) => {
    expect(
      classifyPassiveGate(
        observation({
          getAgent: () => ({ status: 'idle', inbox }),
          rootInbox: { nextStep: [], nextTurn: [] },
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })

  it('treats an external active run as work without a local Agent lookup', () => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('external-1')],
          activeRuns: [run('external-1', 'root', false)],
          getAgent: () => {
            throw new Error('external runs have no local Agent')
          },
        }),
      ),
    ).toEqual({ kind: 'defer', reason: 'external-subagent' })
  })

  it('ignores terminal/history children that have no active run and are idle or absent', () => {
    expect(
      classifyPassiveGate(
        observation({
          activeRuns: [],
          getAgent: () => ({ status: 'idle', inbox: { nextStep: [], nextTurn: [] } }),
          rootInbox: { nextStep: [], nextTurn: [] },
        }),
      ),
    ).toEqual({ kind: 'allow' })
    expect(
      classifyPassiveGate(
        observation({
          activeRuns: [],
          getAgent: () => undefined,
          rootInbox: { nextStep: [], nextTurn: [] },
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })

  it('defers for a live running descendant even when its active run was never observed', () => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('historical')],
          activeRuns: [],
          getAgent: (id) =>
            id === 'historical' ? { status: 'running', inbox: { nextStep: [], nextTurn: [] } } : undefined,
        }),
      ),
    ).toEqual({ kind: 'defer', reason: 'subagent-running' })
  })

  it.each([
    ['idle without parked input', { status: 'idle', inbox: { nextStep: [], nextTurn: [] } }],
    ['idle with parked input', { status: 'idle', inbox: { nextStep: [{}], nextTurn: [] } }],
    ['absent (historical Session)', undefined],
  ])('does not defer for a descendant that is %s without an active run', (_label, agent) => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('historical')],
          activeRuns: [],
          getAgent: () => agent,
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })

  it('excludes the reserved verifier child and its descendants', () => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('verifier-1'), child('verifier-helper', 'verifier-1')],
          activeRuns: [run('verifier-1'), run('verifier-helper', 'verifier-1')],
          excludedChildIds: new Set(['verifier-1']),
          getAgent: () => {
            throw new Error('verifier work must not be counted')
          },
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })

  it('defers for a starting local run without a registered Agent and for a nested creator', () => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [],
          activeRuns: [run('starting-child', 'root')],
          getAgent: () => undefined,
        }),
      ),
    ).toEqual({ kind: 'defer', reason: 'subagent-starting' })
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('child-1')],
          activeRuns: [run('grandchild', 'child-1')],
          getAgent: () => ({ status: 'running', inbox: { nextStep: [], nextTurn: [] } }),
        }),
      ),
    ).toEqual({ kind: 'defer', reason: 'subagent-running' })
  })

  it('defers while the root inbox still has an unprocessed subagent result/message', () => {
    const settled = observation({
      activeRuns: [],
      descendants: [],
      rootInbox: { nextStep: [{ source: { kind: 'subagent-settled' } }], nextTurn: [] },
    })
    expect(classifyPassiveGate(settled)).toEqual({
      kind: 'defer',
      reason: 'root-inbox-pending',
    })
    expect(
      classifyPassiveGate(
        observation({
          activeRuns: [],
          descendants: [],
          rootInbox: { nextStep: [], nextTurn: [{ source: { kind: 'agent-message' } }] },
        }),
      ),
    ).toEqual({ kind: 'defer', reason: 'root-inbox-pending' })
  })

  it('does not defer for ordinary user messages already parked in the root inbox', () => {
    expect(
      classifyPassiveGate(
        observation({
          activeRuns: [],
          descendants: [],
          rootInbox: { nextStep: [], nextTurn: [{ source: { kind: 'user' } }] },
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })

  it('reports missing capabilities and lookup errors without deferring', () => {
    expect(classifyPassiveGate(observation({ agentsAvailable: false }))).toEqual({
      kind: 'unavailable',
      reason: 'agents-unavailable',
    })
    expect(
      classifyPassiveGate(
        observation({
          getAgent: () => {
            throw new Error('lookup failed')
          },
        }),
      ),
    ).toEqual({ kind: 'unavailable', reason: 'agent-lookup-failed' })
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('historical')],
          activeRuns: [],
          agentsAvailable: false,
        }),
      ),
    ).toEqual({ kind: 'unavailable', reason: 'agents-unavailable' })
  })

  it('ignores diagnostic branches and idle unknown-mode rows in the descendant fallback', () => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [
            { kind: 'diagnostic', id: 'bad-branch', parentId: 'root', reason: 'unavailable' },
            { kind: 'child', id: 'unknown-child', parentId: 'root', mode: 'unknown' },
          ],
          activeRuns: [],
          getAgent: () => ({ status: 'idle', inbox: { nextStep: [], nextTurn: [] } }),
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })

  it('skips excluded verifier descendants in the live-Agent fallback', () => {
    expect(
      classifyPassiveGate(
        observation({
          descendants: [child('verifier-1'), child('verifier-helper', 'verifier-1')],
          activeRuns: [],
          excludedChildIds: new Set(['verifier-1']),
          getAgent: () => {
            throw new Error('excluded descendants must not be queried')
          },
        }),
      ),
    ).toEqual({ kind: 'allow' })
  })
})

describe('relevant active run selection', () => {
  it('selects cataloged child ids without excluded subtrees', () => {
    expect(
      selectRelevantSubagentChildIds(
        'root',
        [
          child('child-1'),
          child('nested', 'child-1'),
          child('verifier-1'),
          child('verifier-child', 'verifier-1'),
        ],
        new Set(['verifier-1']),
      ),
    ).toEqual(['child-1', 'nested'])
  })

  it('keeps only runs whose id or durable direct parent belongs to this subtree', () => {
    const selected = selectRelevantSubagentRuns(
      'root',
      [
        child('child-1'),
        child('nested', 'child-1'),
        child('verifier-1'),
        child('verifier-child', 'verifier-1'),
      ],
      [
        run('other', 'other-root'),
        run('direct', 'root'),
        run('nested-run', 'child-1'),
        run('child-1'),
        run('verifier-1'),
        run('verifier-child', 'verifier-1'),
      ],
      new Set(['verifier-1']),
    )
    expect(selected.map((entry) => entry.id)).toEqual(['direct', 'nested-run', 'child-1'])
  })
})
