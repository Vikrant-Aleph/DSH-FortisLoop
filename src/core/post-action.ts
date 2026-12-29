/** Private correspondence protocol. A model assertion selects scope, not approval. */
import type {
  CandidateObservation,
  EvidenceFingerprint,
  EvidenceSnapshot,
  PendingActionProposal,
} from './types.js'

export interface PostActionCorrespondence {
  kind: 'post-action-correspondence'
  operationKey: string
  observationRefs: { seq: number; callId: string }[]
  targetMatches: true
  candidateMatches: true
  candidateStateMatches: true
}

export interface PostActionBaseline {
  proposal: PendingActionProposal
  operationKey: string
  boundarySeq: number
  fingerprint: EvidenceFingerprint
  candidate?: CandidateObservation
  boundStableCandidateId?: string
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

/** Reject malformed, negative, ambiguous and duplicate references rather than guessing. */
export function parsePostActionCorrespondence(value: unknown): PostActionCorrespondence | undefined {
  const item = record(value)
  if (
    item === undefined ||
    !exactKeys(item, [
      'kind',
      'operationKey',
      'observationRefs',
      'targetMatches',
      'candidateMatches',
      'candidateStateMatches',
    ]) ||
    item.kind !== 'post-action-correspondence' ||
    typeof item.operationKey !== 'string' ||
    item.operationKey.length === 0 ||
    item.targetMatches !== true ||
    item.candidateMatches !== true ||
    item.candidateStateMatches !== true ||
    !Array.isArray(item.observationRefs) ||
    item.observationRefs.length === 0 ||
    item.observationRefs.length > 24
  )
    return undefined
  const refs: PostActionCorrespondence['observationRefs'] = []
  const seen = new Set<string>()
  for (const value of item.observationRefs) {
    const ref = record(value)
    if (
      ref === undefined ||
      !exactKeys(ref, ['seq', 'callId']) ||
      typeof ref.seq !== 'number' ||
      !Number.isSafeInteger(ref.seq) ||
      ref.seq < 0 ||
      typeof ref.callId !== 'string' ||
      ref.callId.length === 0
    )
      return undefined
    const key = JSON.stringify([ref.seq, ref.callId])
    if (seen.has(key)) return undefined
    seen.add(key)
    refs.push({ seq: ref.seq, callId: ref.callId })
  }
  return {
    kind: 'post-action-correspondence',
    operationKey: item.operationKey,
    observationRefs: refs,
    targetMatches: true,
    candidateMatches: true,
    candidateStateMatches: true,
  }
}

/** Only call after a fresh pre-action PASS. Preserve its complete identity and candidate. */
export function createPostActionBaseline(
  snapshot: EvidenceSnapshot,
  boundStableCandidateId?: string,
): PostActionBaseline | undefined {
  const scope = snapshot.scope
  const fingerprint = snapshot.fingerprint
  const proposal = snapshot.pendingAction
  const candidate = snapshot.candidateObservation
  if (
    scope?.stage !== 'pre-action' ||
    scope.operationKey === undefined ||
    fingerprint === undefined ||
    proposal === undefined ||
    !('description' in proposal) ||
    candidate?.reliable === false ||
    snapshot.pendingActionTruncated === true ||
    (boundStableCandidateId !== undefined &&
      (boundStableCandidateId.length === 0 || boundStableCandidateId !== candidate?.stableIdentity)) ||
    (fingerprint.workspace === undefined && boundStableCandidateId === undefined) ||
    (candidate !== undefined && candidate.stableIdentity === undefined) ||
    snapshot.truncated?.requirements === true
  )
    return undefined
  return {
    proposal: { ...proposal },
    operationKey: scope.operationKey,
    boundarySeq: scope.boundarySeq,
    fingerprint: { ...fingerprint, blockers: [...fingerprint.blockers] },
    ...(candidate === undefined ? {} : { candidate: { ...candidate } }),
    ...(boundStableCandidateId === undefined ? {} : { boundStableCandidateId }),
  }
}

/**
 * Verify the model's references against actual new host observations. Successful
 * settlement is necessary here, but is never proof of a downstream effect.
 * The verifier must still evaluate all requirements before issuing a verdict.
 */
export function validatePostActionCorrespondence(
  baseline: PostActionBaseline,
  current: EvidenceSnapshot,
  correspondence: PostActionCorrespondence,
): boolean {
  const scope = current.scope
  const fp = current.fingerprint
  const candidate = current.candidateObservation
  if (
    scope === undefined ||
    fp === undefined ||
    candidate?.reliable === false ||
    current.truncated?.requirements === true ||
    current.pendingAction !== undefined ||
    correspondence.operationKey !== baseline.operationKey ||
    scope.taskKey !== baseline.fingerprint.taskKey ||
    fp.sessionId !== baseline.fingerprint.sessionId ||
    fp.projectRoot !== baseline.fingerprint.projectRoot ||
    fp.requirementRevision !== baseline.fingerprint.requirementRevision ||
    fp.verifierKey !== baseline.fingerprint.verifierKey ||
    scope.boundarySeq <= baseline.boundarySeq ||
    (baseline.candidate !== undefined &&
      (candidate === undefined || candidate.source !== baseline.candidate.source)) ||
    (baseline.candidate?.stableIdentity !== undefined &&
      candidate?.stableIdentity !== baseline.candidate.stableIdentity) ||
    (baseline.fingerprint.workspace !== undefined && fp.workspace !== undefined
      ? fp.workspace !== baseline.fingerprint.workspace
      : baseline.boundStableCandidateId === undefined ||
        candidate?.stableIdentity !== baseline.boundStableCandidateId)
  )
    return false
  const parsed = parsePostActionCorrespondence(correspondence)
  if (parsed === undefined) return false
  const observations = current.operationObservations ?? []
  return parsed.observationRefs.every((ref) => {
    const matches = observations.filter(
      (observation) => observation.seq === ref.seq && observation.callId === ref.callId,
    )
    const observation = matches[0]
    return (
      matches.length === 1 &&
      observation !== undefined &&
      observation.seq > baseline.boundarySeq &&
      observation.seq <= scope.boundarySeq &&
      observation.ok &&
      observation.truncated !== true
    )
  })
}
