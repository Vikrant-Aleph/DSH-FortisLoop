import { describe, expect, it } from 'vitest'
import { runVerification } from '../../src/core/review.js'
import { parseVerifierResponse } from '../../src/core/verdict.js'

const pass = { verdict: 'PASS', summary: 'Ready', evidence: [], issues: [], clarifications: [] }
const assessment = { kind: 'pre-action-ready', operationKey: 'operation', observationSeqs: [3, 5] }

describe('private verifier envelope', () => {
  it('transports candidate binding while the test gate still prevents an unsupported PASS', async () => {
    const bound = { ...assessment, boundStableCandidateId: 'candidate' }
    const result = await runVerification({
      snapshot: {
        turn: 1,
        evidence: [],
        language: 'en',
        gate: {
          required: true,
          satisfied: false,
          latestChangeSeq: null,
          latestTestSeq: null,
          latestTestOutcome: null,
        },
      },
      signal: new AbortController().signal,
      stream: async function* () {
        yield { type: 'text-delta', text: JSON.stringify({ result: pass, stageAssessment: bound }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    expect(result).toMatchObject({
      kind: 'verdict',
      verdict: { verdict: 'UNVERIFIED' },
      stageAssessment: bound,
    })
  })
  it('keeps the public five-field verdict and validates private readiness', () => {
    expect(parseVerifierResponse(JSON.stringify({ result: pass, stageAssessment: assessment }))).toEqual({
      ok: true,
      verdict: pass,
      stageAssessment: assessment,
    })
    expect(parseVerifierResponse(JSON.stringify(pass))).toEqual({ ok: true, verdict: pass })
  })

  it('rejects duplicate keys even inside the result or assessment', () => {
    const resultDuplicate =
      '{"result":{"verdict":"PASS","verdict":"PASS","summary":"ok","evidence":[],"issues":[],"clarifications":[]},"stageAssessment":{"kind":"pre-action-ready","operationKey":"x","observationSeqs":[]}}'
    const assessmentDuplicate =
      '{"result":{"verdict":"PASS","summary":"ok","evidence":[],"issues":[],"clarifications":[]},"stageAssessment":{"kind":"pre-action-ready","operationKey":"x","operationKey":"y","observationSeqs":[]}}'
    expect(parseVerifierResponse(resultDuplicate)).toEqual({ ok: false, code: 'invalid-verdict' })
    expect(parseVerifierResponse(assessmentDuplicate)).toEqual({ ok: false, code: 'invalid-verdict' })
  })

  it('rejects readiness on non-PASS and duplicate observation references', () => {
    expect(
      parseVerifierResponse(
        JSON.stringify({ result: pass, stageAssessment: { ...assessment, observationSeqs: [3, 3] } }),
      ),
    ).toEqual({ ok: false, code: 'invalid-verdict' })
    const nonPass = {
      verdict: 'UNVERIFIED',
      summary: 'Missing',
      evidence: [],
      issues: [{ type: 'unverified', requirement: 'R1', finding: 'Missing', suggestion: 'Check' }],
      clarifications: [],
    }
    expect(parseVerifierResponse(JSON.stringify({ result: nonPass, stageAssessment: assessment }))).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    const signal = { kind: 'pending-action-deferral', operationKey: 'operation', requirementId: 'R1' }
    expect(parseVerifierResponse(JSON.stringify({ result: nonPass, stageInconsistency: signal }))).toEqual({
      ok: true,
      verdict: nonPass,
      stageInconsistency: signal,
    })
  })
})
