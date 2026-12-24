import { describe, expect, it } from 'vitest'
import { buildEvidenceSnapshot } from '../../src/core/evidence.js'
import {
  countTopLevelMembers,
  enforceTestGate,
  MAX_EVIDENCE_IDS,
  MAX_MISSING_ITEM_CHARS,
  MAX_MISSING_ITEMS,
  MAX_REASON_CHARS,
  MAX_REVIEW_OUTPUT_CHARS,
  parseVerdict,
  testSummaryForPass,
} from '../../src/core/verdict.js'
import type { EvidenceSnapshot, Verdict } from '../../src/core/types.js'
import { cartTurn, Events, verdictObject } from '../helpers/fixtures.js'

const ids = new Set(['E1', 'E2', 'E3', 'E4'])

describe('strict verdict parsing', () => {
  it('accepts the three closed verdict shapes', () => {
    const pass = parseVerdict(JSON.stringify(verdictObject('pass')), ids)
    expect(pass).toEqual({
      ok: true,
      verdict: {
        verdict: 'pass',
        reason: 'Evidence supports the requested result.',
        evidenceIds: ['E1'],
        missing: [],
      },
    })
    const revise = parseVerdict(JSON.stringify(verdictObject('revise')), ids)
    expect(revise.ok && revise.verdict.verdict === 'revise' && revise.verdict.missing.length === 1).toBe(true)
    const blocked = parseVerdict(
      JSON.stringify({
        verdict: 'blocked',
        reason: 'The user must supply API credentials.',
        evidenceIds: [],
        missing: [],
      }),
      ids,
    )
    expect(blocked.ok && blocked.verdict.verdict === 'blocked' && blocked.verdict.missing.length === 0).toBe(
      true,
    )
  })

  it('allows a revise with no cited evidence but requires a non-empty gap', () => {
    const revise = parseVerdict(
      JSON.stringify({
        verdict: 'revise',
        reason: 'Missing tests.',
        evidenceIds: [],
        missing: ['Run tests.'],
      }),
      ids,
    )
    expect(revise.ok && revise.verdict.evidenceIds.length === 0).toBe(true)
    const missingEmpty = parseVerdict(JSON.stringify(verdictObject('revise', { missing: [] })), ids)
    expect(missingEmpty).toEqual({ ok: false, code: 'invalid-verdict' })
  })

  it('rejects invalid JSON, oversize output, and non-object top-level values', () => {
    expect(parseVerdict('', ids)).toEqual({ ok: false, code: 'invalid-json' })
    expect(parseVerdict('not json', ids)).toEqual({ ok: false, code: 'invalid-json' })
    expect(parseVerdict('   ', ids)).toEqual({ ok: false, code: 'invalid-json' })
    const oversized = `{"verdict":"pass","reason":"${'a'.repeat(MAX_REVIEW_OUTPUT_CHARS)}","evidenceIds":["E1"],"missing":[]}`
    expect(oversized.length).toBeGreaterThan(MAX_REVIEW_OUTPUT_CHARS)
    expect(parseVerdict(oversized, ids)).toEqual({ ok: false, code: 'invalid-json' })
    for (const value of ['[]', 'null', '42', '"text"']) {
      expect(parseVerdict(value, ids)).toEqual({ ok: false, code: 'invalid-verdict' })
    }
  })

  it('requires exactly the four keys and rejects duplicate top-level keys', () => {
    const missing = { verdict: 'pass', reason: 'ok', evidenceIds: ['E1'] }
    expect(parseVerdict(JSON.stringify(missing), ids)).toEqual({ ok: false, code: 'invalid-verdict' })
    const extra = { ...verdictObject('pass'), confidence: 1 }
    expect(parseVerdict(JSON.stringify(extra), ids)).toEqual({ ok: false, code: 'invalid-verdict' })
    const duplicate =
      '{"verdict":"pass","reason":"ok","reason":"looks fine","evidenceIds":["E1"],"missing":[]}'
    expect(parseVerdict(duplicate, ids)).toEqual({ ok: false, code: 'invalid-verdict' })
    expect(countTopLevelMembers('{"a":1,"b":"x:y","c":{"d":2},"e":[1]}')).toBe(4)
    expect(countTopLevelMembers('{"a":"brace } not real"}')).toBe(1)
  })

  it('rejects unknown verdicts and malformed scalar/array fields', () => {
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { verdict: 'unverified' })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { reason: 12 })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { reason: '   \n ' })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { evidenceIds: 'E1' })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { evidenceIds: [1] })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { missing: 'x' })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('revise', { missing: [''] })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('revise', { missing: [1] })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
  })

  it('rejects forged references, duplicate ids, and oversized id/missing lists', () => {
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { evidenceIds: ['E99'] })), ids)).toEqual({
      ok: false,
      code: 'invalid-references',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { evidenceIds: ['E1', 'E1'] })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    const manyIds = Array.from({ length: MAX_EVIDENCE_IDS + 1 }, (_value, index) => `E${index + 1}`)
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { evidenceIds: manyIds })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { evidenceIds: [] })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
    expect(parseVerdict(JSON.stringify(verdictObject('pass', { missing: ['unexpected gap'] })), ids)).toEqual(
      { ok: false, code: 'invalid-verdict' },
    )
    const tooManyMissing = Array.from({ length: MAX_MISSING_ITEMS + 1 }, (_value, index) => `gap ${index}`)
    expect(parseVerdict(JSON.stringify(verdictObject('revise', { missing: tooManyMissing })), ids)).toEqual({
      ok: false,
      code: 'invalid-verdict',
    })
  })

  it('normalises overlong strings to one bounded line instead of forwarding formatting', () => {
    const longReason = `${'a '.repeat(500)}\n second line`
    const longGap = `${'b\n'.repeat(300)}`
    const parsed = parseVerdict(
      JSON.stringify(verdictObject('revise', { reason: longReason, missing: [longGap] })),
      ids,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.verdict.reason.length).toBeLessThanOrEqual(MAX_REASON_CHARS)
    expect(parsed.verdict.reason).not.toContain('\n')
    expect(parsed.verdict.missing[0]?.length).toBeLessThanOrEqual(MAX_MISSING_ITEM_CHARS)
    expect(parsed.verdict.missing[0]).not.toContain('\n')
  })

  it('redacts secrets echoed by the verifier before storing the verdict', () => {
    const secret = `sk-${'z'.repeat(30)}`
    const parsed = parseVerdict(
      JSON.stringify(verdictObject('blocked', { reason: `Needs credential ${secret}`, evidenceIds: [] })),
      ids,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.verdict.reason).not.toContain(secret)
    expect(parsed.verdict.reason).toContain('[REDACTED]')
  })
})

describe('deterministic test gate enforcement', () => {
  function snap(options: { test: boolean; required?: boolean }): EvidenceSnapshot {
    if (options.required === false) {
      const events = new Events()
        .turnStart(1)
        .user('Explain why the cart total is wrong. Just analyze it.')
        .assistant(1, 1, 'The total adds shipping before checking quantity.')
        .build()
      return buildEvidenceSnapshot(events, 1) as EvidenceSnapshot
    }
    return buildEvidenceSnapshot(cartTurn({ test: options.test }).build(), 1) as EvidenceSnapshot
  }

  const passVerdict = (snapshot: EvidenceSnapshot): Verdict => ({
    verdict: 'pass',
    reason: 'Done.',
    evidenceIds: [snapshot.evidence[0]?.id ?? 'E1'],
    missing: [],
  })

  it('does not trust a pass when tests were requested but no recent passing test exists', () => {
    const snapshot = snap({ test: false })
    const enforced = enforceTestGate(passVerdict(snapshot), snapshot)
    expect(enforced.verdict).toBe('revise')
    expect(enforced.missing).toHaveLength(1)
    expect(enforced.missing[0]).toContain('测试')
    expect(enforced.reason).toContain('没有可采信')
    expect(enforced.evidenceIds).toEqual(['E1'])
  })

  it('uses an English gap when the user request is English', () => {
    const events = new Events()
      .turnStart(1)
      .user('Fix the bug and run the tests.')
      .assistant(1, 1, 'Done.')
      .build()
    const snapshot = buildEvidenceSnapshot(events, 1) as EvidenceSnapshot
    const enforced = enforceTestGate(passVerdict(snapshot), snapshot)
    expect(enforced.verdict).toBe('revise')
    expect(enforced.missing[0]).toContain('Run the relevant tests')
    expect(enforced.reason).toContain('no passing test record')
  })

  it('accepts a pass when the latest test evidence after the change passed', () => {
    const snapshot = snap({ test: true })
    const verdict = passVerdict(snapshot)
    expect(enforceTestGate(verdict, snapshot)).toBe(verdict)
    expect(testSummaryForPass(snapshot)).toBe('verified')
  })

  it('does not require tests for analysis-only tasks and reports the summary accordingly', () => {
    const snapshot = snap({ test: false, required: false })
    expect(snapshot.gate.required).toBe(false)
    const verdict = passVerdict(snapshot)
    expect(enforceTestGate(verdict, snapshot)).toBe(verdict)
    expect(testSummaryForPass(snapshot)).toBe('not-required')
  })

  it('leaves revise and blocked untouched, even when tests were requested', () => {
    const snapshot = snap({ test: false })
    const revise: Verdict = {
      verdict: 'revise',
      reason: 'Missing tests.',
      evidenceIds: ['E1'],
      missing: ['Run tests.'],
    }
    expect(enforceTestGate(revise, snapshot)).toBe(revise)
    const blocked: Verdict = {
      verdict: 'blocked',
      reason: 'Needs credentials.',
      evidenceIds: [],
      missing: [],
    }
    expect(enforceTestGate(blocked, snapshot)).toBe(blocked)
  })

  it('reports a failing latest test as failing the gate even if an earlier test passed', () => {
    const snapshot = buildEvidenceSnapshot(
      cartTurn({ test: true, testPasses: false }).build(),
      1,
    ) as EvidenceSnapshot
    expect(snapshot.gate.satisfied).toBe(false)
    expect(enforceTestGate(passVerdict(snapshot), snapshot).verdict).toBe('revise')
  })
})
