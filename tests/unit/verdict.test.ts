import { describe, expect, it } from 'vitest'
import { buildEvidenceSnapshot } from '../../src/core/evidence.js'
import {
  MAX_CLARIFICATION_OPTION_CHARS,
  MAX_CLARIFICATION_OPTIONS,
  MAX_CLARIFICATIONS,
  MAX_EVIDENCE_ITEMS,
  MAX_EVIDENCE_ITEM_CHARS,
  MAX_ISSUES,
  MAX_ISSUE_TEXT_CHARS,
  MAX_SUMMARY_CHARS,
  countTopLevelMembers,
  enforceTestGate,
  parseVerificationResult,
  parseVerdict,
} from '../../src/core/verdict.js'
import type { EvidenceSnapshot, VerificationResult } from '../../src/core/types.js'
import { cartTurn, validVerdictJson } from '../helpers/fixtures.js'

const passJson = validVerdictJson()
const incomplete = {
  verdict: 'INCOMPLETE',
  summary: 'The concurrent refresh still returns 401.',
  evidence: ['The concurrent refresh test returned 401 while an ordinary login passed.'],
  issues: [
    {
      type: 'incorrect',
      requirement: 'Fix login failure during concurrent refresh.',
      finding: 'Expected 200, got 401.',
      suggestion: 'Inspect stale-token invalidation and rerun the failing test.',
    },
  ],
  clarifications: [],
}
const unverified = {
  verdict: 'UNVERIFIED',
  summary: 'The updated concurrency test result is missing.',
  evidence: ['A concurrency regression test was added.'],
  issues: [
    {
      type: 'unverified',
      requirement: 'Confirm the concurrency refresh test passes.',
      finding: 'No test execution follows the latest change.',
      suggestion: 'Run the test and inspect its exit code and output.',
    },
  ],
  clarifications: [],
}
const clarification = {
  verdict: 'NEEDS_CLARIFICATION',
  summary: 'The conflict policy for migration is undecided.',
  evidence: ['The target has records with the same key; no project policy exists.'],
  issues: [],
  clarifications: [
    {
      question: 'Which record should be kept for a duplicate key?',
      reason: 'Overwriting can lose existing target data.',
      options: ['Keep the target record', 'Overwrite with the source', 'Export conflicts separately'],
      recommendation: 'Export conflicts separately for manual review.',
    },
  ],
}
const blocked = {
  verdict: 'BLOCKED',
  summary: 'No access to the integration environment.',
  evidence: ['The integration environment denied access.'],
  issues: [
    {
      type: 'blocked',
      requirement: 'Run integration tests in the specified environment.',
      finding: 'The current identity has no access and no authorized alternative exists.',
      suggestion: 'Grant the current identity access to the integration environment.',
    },
  ],
  clarifications: [],
}
const blockedVoice = {
  verdict: 'BLOCKED',
  summary: 'No access to the integration environment.',
  evidence: ['The integration environment denied access.'],
  issues: [
    {
      type: 'blocked',
      requirement: '运行指定环境的集成测试。',
      finding: '当前身份无权访问，也没有获授权的替代环境。',
      suggestion: '请管理员为当前身份开通集成测试环境访问权限。',
    },
  ],
  clarifications: [],
}

function parse(value: unknown) {
  return parseVerificationResult(JSON.stringify(value))
}

describe('verification result protocol', () => {
  it('parses all five valid verdict shapes, including the required samples', () => {
    for (const value of [JSON.parse(passJson), incomplete, unverified, clarification, blockedVoice]) {
      const result = parse(value)
      expect(result.ok, JSON.stringify(value)).toBe(true)
      if (result.ok) expect(result.verdict.verdict).toBe(value.verdict)
    }
    const mixedIncomplete = {
      ...incomplete,
      issues: [...incomplete.issues, ...unverified.issues],
    }
    expect(parse(mixedIncomplete).ok).toBe(true)
    const open = {
      ...clarification,
      clarifications: [{ question: 'Which locale?', reason: 'It changes the result.', options: [] }],
    }
    expect(parse(open).ok).toBe(true)
  })

  it('normalizes surrounding whitespace while preserving field values', () => {
    const result = parse({
      ...incomplete,
      summary: '  Summary  ',
      evidence: ['  fact  '],
      issues: [leaveFields(incomplete.issues[0]!, { requirement: '  req  ' })],
    })
    expect(result).toEqual({
      ok: true,
      verdict: {
        ...incomplete,
        summary: 'Summary',
        evidence: ['fact'],
        issues: [{ ...incomplete.issues[0], requirement: 'req' }],
      },
    })
  })

  it('rejects ERROR and unknown verdicts as plugin errors, never as a sixth verdict', () => {
    for (const verdict of ['ERROR', 'pass', '', 1]) {
      expect(parse({ ...incomplete, verdict }).ok).toBe(false)
      if (!parse({ ...incomplete, verdict }).ok) {
        expect((parse({ ...incomplete, verdict }) as { code: string }).code).toBe('invalid-verdict')
      }
    }
  })

  it('rejects non-JSON, non-object, missing fields, unknown fields, and duplicate top-level keys', () => {
    expect(parseVerificationResult('not json')).toEqual({ ok: false, code: 'invalid-json' })
    expect(parseVerificationResult('   ')).toEqual({ ok: false, code: 'invalid-json' })
    expect(parseVerificationResult('[]')).toEqual({ ok: false, code: 'invalid-verdict' })
    expect(parseVerificationResult('{"verdict":"PASS"}')).toEqual({ ok: false, code: 'invalid-verdict' })
    expect(parse({ ...incomplete, extra: true }).ok).toBe(false)
    expect(parse({ ...incomplete, evidence: undefined }).ok).toBe(false)
    const raw =
      '{"verdict":"INCOMPLETE","summary":"one","summary":"two","evidence":[],"issues":[],"clarifications":[]}'
    expect(countTopLevelMembers(raw)).toBe(6)
    expect(parseVerificationResult(raw).ok).toBe(false)
    expect(parse({ ...incomplete, issues: [{ ...incomplete.issues[0], extra: 1 }] }).ok).toBe(false)
    expect(
      parse({ ...clarification, clarifications: [{ ...clarification.clarifications[0], extra: 1 }] }).ok,
    ).toBe(false)
  })

  it('rejects empty strings and wrong value types anywhere in the object', () => {
    const cases = [
      { ...incomplete, summary: '   ' },
      { ...incomplete, summary: 4 },
      { ...incomplete, evidence: ['ok', ' '] },
      { ...incomplete, evidence: 'not an array' },
      { ...incomplete, issues: 'not an array' },
      { ...incomplete, issues: [{ ...incomplete.issues[0], type: 'unknown' }] },
      { ...incomplete, issues: [{ ...incomplete.issues[0], finding: '' }] },
      { ...incomplete, issues: [{ ...incomplete.issues[0], requirement: 2 }] },
      { ...clarification, clarifications: [{ ...clarification.clarifications[0], reason: '' }] },
      { ...clarification, clarifications: [{ ...clarification.clarifications[0], options: ['', 'x'] }] },
      { ...clarification, clarifications: [{ ...clarification.clarifications[0], recommendation: ' ' }] },
      { ...clarification, clarifications: [{ ...clarification.clarifications[0], options: 'not-array' }] },
    ]
    for (const value of cases) expect(parse(value).ok, JSON.stringify(value)).toBe(false)
    expect(
      parse({
        ...clarification,
        clarifications: [{ ...clarification.clarifications[0], recommendation: 'ok' }],
      }).ok,
    ).toBe(true)
    expect(parse({ ...incomplete, issues: [{ ...incomplete.issues[0], type: 'missing' }] }).ok).toBe(true)
  })

  it('enforces per-field, array-count and whole-output limits', () => {
    expect(parse({ ...incomplete, summary: 'x'.repeat(MAX_SUMMARY_CHARS + 1) }).ok).toBe(false)
    expect(parse({ ...incomplete, summary: 'x'.repeat(MAX_SUMMARY_CHARS) }).ok).toBe(true)
    expect(
      parse({ ...incomplete, evidence: Array.from({ length: MAX_EVIDENCE_ITEMS + 1 }, () => 'x') }).ok,
    ).toBe(false)
    expect(parse({ ...incomplete, evidence: ['x'.repeat(MAX_EVIDENCE_ITEM_CHARS + 1)] }).ok).toBe(false)
    expect(
      parse({ ...incomplete, issues: Array.from({ length: MAX_ISSUES + 1 }, () => incomplete.issues[0]) }).ok,
    ).toBe(false)
    expect(
      parse({
        ...incomplete,
        issues: [{ ...incomplete.issues[0], finding: 'x'.repeat(MAX_ISSUE_TEXT_CHARS + 1) }],
      }).ok,
    ).toBe(false)
    expect(
      parse({
        ...clarification,
        clarifications: Array.from({ length: MAX_CLARIFICATIONS + 1 }, () => clarification.clarifications[0]),
      }).ok,
    ).toBe(false)
    expect(
      parse({
        ...clarification,
        clarifications: [
          {
            ...clarification.clarifications[0],
            options: Array.from({ length: MAX_CLARIFICATION_OPTIONS + 1 }, () => 'o'),
          },
        ],
      }).ok,
    ).toBe(false)
    expect(
      parse({
        ...clarification,
        clarifications: [
          { ...clarification.clarifications[0], options: ['x'.repeat(MAX_CLARIFICATION_OPTION_CHARS + 1)] },
        ],
      }).ok,
    ).toBe(false)
    const padded = `${'{'}${' '.repeat(32_001)}"verdict":"PASS","summary":"ok","evidence":["ok"],"issues":[],"clarifications":[]}`
    expect(parseVerificationResult(padded).ok).toBe(true)
  })

  it('rejects every cross-field contradiction in the verdict table', () => {
    const invalid: Record<string, unknown>[] = []
    // PASS with content
    invalid.push({ ...incomplete, verdict: 'PASS' })
    // PASS with a clarification
    invalid.push({ ...incomplete, verdict: 'PASS', issues: [], clarifications: clarification.clarifications })
    // INCOMPLETE without issues or only non-actionable issue types
    invalid.push({ ...incomplete, issues: [] })
    invalid.push({ ...incomplete, issues: [unverified.issues[0]] })
    invalid.push({ ...incomplete, issues: [blocked.issues[0]] })
    invalid.push({ ...incomplete, clarifications: clarification.clarifications })
    // UNVERIFIED must be non-empty and only unverified
    invalid.push({ ...unverified, issues: [] })
    invalid.push({ ...unverified, issues: [incomplete.issues[0]] })
    invalid.push({ ...unverified, issues: [...unverified.issues, blocked.issues[0]] })
    invalid.push({ ...unverified, clarifications: clarification.clarifications })
    // NEEDS_CLARIFICATION must be questions only
    invalid.push({ ...clarification, clarifications: [] })
    invalid.push({ ...clarification, issues: incomplete.issues })
    // BLOCKED only blocked issues
    invalid.push({ ...blocked, issues: [] })
    invalid.push({ ...blocked, issues: [incomplete.issues[0]] })
    invalid.push({ ...blocked, clarifications: clarification.clarifications })
    for (const value of invalid) expect(parse(value).ok, JSON.stringify(value)).toBe(false)
  })

  it('accepts a structurally valid PASS with empty evidence and no content', () => {
    expect(parse({ verdict: 'PASS', summary: 'ok', evidence: [], issues: [], clarifications: [] }).ok).toBe(
      true,
    )
  })

  it('exports the legacy function name as an alias', () => {
    expect(parseVerdict(passJson).ok).toBe(true)
  })
})

function leaveFields(base: Record<string, unknown>, overrides: Record<string, unknown>) {
  return { ...base, ...overrides }
}

describe('deterministic test gate', () => {
  const pass = {
    verdict: 'PASS',
    summary: 'ok',
    evidence: ['x'],
    issues: [],
    clarifications: [],
  } as VerificationResult

  it('leaves a PASS alone when tests were not requested or the gate is satisfied', () => {
    const withoutTests = snapshot([
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        data: {
          role: 'user',
          content: [{ type: 'text', text: '请总结这段文字。' }],
          source: { kind: 'user' },
        },
      },
      { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } },
    ])
    expect(withoutTests.gate.required).toBe(false)
    expect(enforceTestGate(pass, withoutTests)).toEqual(pass)
    const passed = snapshot(cartTurn({ test: true }).build())
    expect(passed.gate.satisfied).toBe(true)
    expect(enforceTestGate(pass, passed)).toEqual(pass)
  })

  it('turns a PASS with missing test evidence into UNVERIFIED and tells the agent to verify first', () => {
    const missing = snapshot(cartTurn({ test: false }).build())
    const result = enforceTestGate(pass, missing)
    expect(result.verdict).toBe('UNVERIFIED')
    expect(result.clarifications).toEqual([])
    expect(result.issues).toEqual([expect.objectContaining({ type: 'unverified' })])
    expect(result.issues[0]?.suggestion).toContain('先运行相关测试')
    expect(result.issues[0]?.finding).toContain('可采信的测试通过记录')
  })

  it('turns a PASS with a recorded failing test into INCOMPLETE with an incorrect finding', () => {
    const failed = snapshot(cartTurn({ test: true, testPasses: false }).build())
    const result = enforceTestGate(pass, failed)
    expect(result.verdict).toBe('INCOMPLETE')
    expect(result.issues).toHaveLength(1)
    expect(result.issues[0]?.type).toBe('incorrect')
    expect(result.issues[0]?.finding).toContain('失败')
    expect(result.clarifications).toEqual([])
  })

  it('uses English for English evidence snapshots and never changes non-PASS verdicts', () => {
    const enTurn = snapshot([
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        data: {
          role: 'user',
          content: [{ type: 'text', text: 'Fix bug X and run the tests.' }],
          source: { kind: 'user' },
        },
      },
      { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } },
    ])
    const result = enforceTestGate(pass, enTurn)
    expect(result.verdict).toBe('UNVERIFIED')
    expect(result.issues[0]?.finding).toContain('no trustworthy')
    for (const other of [
      { ...incomplete } as VerificationResult,
      { ...unverified } as VerificationResult,
      { ...blocked } as VerificationResult,
      { ...clarification } as VerificationResult,
    ]) {
      expect(enforceTestGate(other, snapshot(cartTurn({ test: false }).build()))).toBe(other)
    }
  })
})

function snapshot(events: Parameters<typeof buildEvidenceSnapshot>[0]): EvidenceSnapshot {
  const value = buildEvidenceSnapshot(events, 1)
  if (value === null) throw new Error('fixture did not build')
  return value
}
