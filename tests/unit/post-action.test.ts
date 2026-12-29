import { describe, expect, it } from 'vitest'
import {
  createPostActionBaseline,
  parsePostActionCorrespondence,
  validatePostActionCorrespondence,
} from '../../src/core/post-action.js'
import type { EvidenceSnapshot } from '../../src/core/types.js'

const pre: EvidenceSnapshot = {
  turn: 1,
  evidence: [],
  gate: {
    required: false,
    satisfied: true,
    latestChangeSeq: null,
    latestTestSeq: null,
    latestTestOutcome: null,
  },
  language: 'en',
  scope: {
    taskKey: 'task',
    operationKey: 'proposal-hash',
    stage: 'pre-action',
    mode: 'full',
    requirementIds: ['R1'],
    boundarySeq: 10,
    sinceSeq: null,
    focus: { unresolved: [], added: [], affected: [] },
  },
  fingerprint: {
    key: 'k',
    sessionId: 'session',
    projectRoot: 'root',
    taskKey: 'task',
    stage: 'pre-action',
    requirementRevision: 'requirements',
    evidenceRevision: 'evidence',
    workspace: 'stable-workspace',
    verifierKey: 'model',
    boundarySeq: 10,
    gate: 'not-required',
    cacheable: false,
    blockers: [],
  },
  pendingAction: { description: 'Send candidate A to target B' },
  candidateObservation: {
    source: 'git',
    content: 'exact candidate state',
    reliable: true,
    stableIdentity: 'immutable',
  },
}
const { pendingAction: _pendingAction, ...preWithoutPending } = pre
void _pendingAction
const current: EvidenceSnapshot = {
  ...preWithoutPending,
  scope: { ...pre.scope!, stage: 'completion', boundarySeq: 20 },
  fingerprint: { ...pre.fingerprint!, stage: 'completion', boundarySeq: 20 },
  operationObservations: [
    {
      seq: 15,
      callId: 'call',
      tool: 'arbitrary-tool',
      input: 'candidate A to target B',
      output: 'settled',
      ok: true,
    },
  ],
}
const raw = {
  kind: 'post-action-correspondence',
  operationKey: 'proposal-hash',
  observationRefs: [{ seq: 15, callId: 'call' }],
  targetMatches: true,
  candidateMatches: true,
  candidateStateMatches: true,
}

describe('private post-action correspondence', () => {
  it('accepts only a well-formed semantic assertion grounded in a new actual observation', () => {
    const baseline = createPostActionBaseline(pre)!
    const match = parsePostActionCorrespondence(raw)!
    expect(validatePostActionCorrespondence(baseline, current, match)).toBe(true)
    expect(validatePostActionCorrespondence(baseline, { ...current, operationObservations: [] }, match)).toBe(
      false,
    )
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...current, operationObservations: [{ ...current.operationObservations![0]!, seq: 10 }] },
        { ...match, observationRefs: [{ seq: 10, callId: 'call' }] },
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...current, operationObservations: [{ ...current.operationObservations![0]!, truncated: true }] },
        match,
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...current, operationObservations: [{ ...current.operationObservations![0]!, ok: false }] },
        match,
      ),
    ).toBe(false)
  })

  it('rejects changed candidate, task identity, truncation and invented references', () => {
    const baseline = createPostActionBaseline(pre)!
    const match = parsePostActionCorrespondence(raw)!
    const { workspace: _workspace, ...withoutWorkspace } = pre.fingerprint!
    void _workspace
    expect(createPostActionBaseline({ ...pre, fingerprint: withoutWorkspace })).toBeUndefined()
    expect(
      createPostActionBaseline({
        ...pre,
        candidateObservation: { source: 'git', content: 'candidate', reliable: true },
      }),
    ).toBeUndefined()
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...current, fingerprint: { ...current.fingerprint!, workspace: 'changed' } },
        match,
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...current, candidateObservation: { source: 'other', content: 'different', reliable: true } },
        match,
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...current, fingerprint: { ...current.fingerprint!, requirementRevision: 'changed' } },
        match,
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(
        baseline,
        {
          ...current,
          truncated: {
            requirements: true,
            evidence: false,
            workspace: false,
            deliverable: false,
            artifacts: false,
          },
        },
        match,
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(baseline, current, {
        ...match,
        observationRefs: [{ seq: 15, callId: 'invented' }],
      }),
    ).toBe(false)
    expect(
      createPostActionBaseline({
        ...pre,
        candidateObservation: { ...pre.candidateObservation!, reliable: false },
      }),
    ).toBeUndefined()
  })

  it('compares stable candidate identity without requiring identical mutable Git status', () => {
    const baseline = createPostActionBaseline({
      ...pre,
      candidateObservation: { ...pre.candidateObservation!, stableIdentity: 'immutable' },
    })!
    const match = parsePostActionCorrespondence(raw)!
    expect(
      validatePostActionCorrespondence(
        baseline,
        {
          ...current,
          candidateObservation: {
            source: 'git',
            content: 'changed upstream',
            reliable: true,
            stableIdentity: 'immutable',
          },
        },
        match,
      ),
    ).toBe(true)
    expect(
      validatePostActionCorrespondence(
        baseline,
        {
          ...current,
          candidateObservation: {
            source: 'git',
            content: 'changed',
            reliable: true,
            stableIdentity: 'different',
          },
        },
        match,
      ),
    ).toBe(false)
  })

  it('allows missing workspace only for an explicitly bound unchanged stable candidate', () => {
    const { workspace: _before, ...before } = pre.fingerprint!
    const { workspace: _after, ...after } = current.fingerprint!
    void _before
    void _after
    const match = parsePostActionCorrespondence(raw)!
    const noWorkspace = { ...pre, fingerprint: before }
    expect(createPostActionBaseline(noWorkspace)).toBeUndefined()
    expect(createPostActionBaseline(noWorkspace, 'different')).toBeUndefined()
    const baseline = createPostActionBaseline(noWorkspace, 'immutable')!
    expect(validatePostActionCorrespondence(baseline, { ...current, fingerprint: after }, match)).toBe(true)
    expect(
      validatePostActionCorrespondence(
        baseline,
        {
          ...current,
          fingerprint: after,
          candidateObservation: { ...current.candidateObservation!, stableIdentity: 'different' },
        },
        match,
      ),
    ).toBe(false)
    const withWorkspace = createPostActionBaseline(pre, 'immutable')!
    expect(
      validatePostActionCorrespondence(
        withWorkspace,
        { ...current, fingerprint: { ...current.fingerprint!, workspace: 'different' } },
        match,
      ),
    ).toBe(false)
  })

  it('allows non-Git candidates and unrelated evidence truncation', () => {
    const { candidateObservation: _candidate, ...genericPre } = pre
    const { candidateObservation: _currentCandidate, ...genericCurrent } = current
    void _candidate
    void _currentCandidate
    const baseline = createPostActionBaseline(genericPre)!
    const match = parsePostActionCorrespondence(raw)!
    const { workspace: _workspace, ...withoutWorkspace } = genericPre.fingerprint!
    void _workspace
    expect(createPostActionBaseline({ ...genericPre, fingerprint: withoutWorkspace })).toBeUndefined()
    expect(createPostActionBaseline({ ...pre, pendingActionTruncated: true })).toBeUndefined()
    expect(
      validatePostActionCorrespondence(
        baseline,
        { ...genericCurrent, fingerprint: { ...genericCurrent.fingerprint!, workspace: 'changed' } },
        match,
      ),
    ).toBe(false)
    expect(
      validatePostActionCorrespondence(
        baseline,
        {
          ...genericCurrent,
          truncated: {
            requirements: false,
            evidence: true,
            workspace: false,
            deliverable: false,
            artifacts: false,
          },
        },
        match,
      ),
    ).toBe(true)
  })

  it('rejects untyped, negative, duplicate and extraneous model metadata', () => {
    expect(parsePostActionCorrespondence({ ...raw, targetMatches: false })).toBeUndefined()
    expect(
      parsePostActionCorrespondence({
        ...raw,
        observationRefs: [raw.observationRefs[0], raw.observationRefs[0]],
      }),
    ).toBeUndefined()
    expect(parsePostActionCorrespondence({ ...raw, extra: true })).toBeUndefined()
    expect(parsePostActionCorrespondence({ ...raw, observationRefs: [] })).toBeUndefined()
  })
})
