/**
 * Validation of the verifier's five-field JSON protocol and the deterministic
 * test-evidence safety gate. No Host object is touched in this module.
 */

import type {
  Clarification,
  EvidenceSnapshot,
  IssueType,
  ReviewErrorCode,
  VerificationIssue,
  VerificationResult,
  VerdictKind,
} from './types.js'

/** Maximum lengths keep every accepted result bounded and make feedback predictable. */
export const MAX_SUMMARY_CHARS = 600
export const MAX_EVIDENCE_ITEMS = 8
export const MAX_EVIDENCE_ITEM_CHARS = 500
export const MAX_ISSUES = 5
export const MAX_ISSUE_TEXT_CHARS = 500
export const MAX_CLARIFICATIONS = 3
export const MAX_CLARIFICATION_TEXT_CHARS = 500
export const MAX_CLARIFICATION_OPTIONS = 8
export const MAX_CLARIFICATION_OPTION_CHARS = 200
export const MAX_REVIEW_OUTPUT_CHARS = 32_000

export const VERDICT_KINDS: readonly VerdictKind[] = [
  'PASS',
  'INCOMPLETE',
  'UNVERIFIED',
  'NEEDS_CLARIFICATION',
  'BLOCKED',
]
export const ISSUE_TYPES: readonly IssueType[] = ['missing', 'incorrect', 'unverified', 'blocked']

const RESULT_KEYS = ['verdict', 'summary', 'evidence', 'issues', 'clarifications'] as const
const ISSUE_KEYS = ['type', 'requirement', 'finding', 'suggestion'] as const
const CLARIFICATION_REQUIRED_KEYS = ['question', 'reason', 'options'] as const
const CLARIFICATION_OPTIONAL_KEYS = ['recommendation'] as const

export type VerdictFailureCode = Extract<ReviewErrorCode, 'invalid-json' | 'invalid-verdict'>
export type VerdictParseResult =
  { ok: true; verdict: VerificationResult } | { ok: false; code: VerdictFailureCode }

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Count `key: value` members at JSON nesting depth one while ignoring string
 * contents. JSON.parse silently keeps only the last duplicate key, so this
 * comparison makes a repeated top-level key visible to strict validation.
 */
export function countTopLevelMembers(text: string): number {
  let depth = 0
  let count = 0
  let inString = false
  let escaped = false
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === '{' || char === '[') {
      depth += 1
    } else if (char === '}' || char === ']') {
      depth -= 1
    } else if (char === ':' && depth === 1) {
      count += 1
    }
  }
  return count
}

function exactKeys(
  value: UnknownRecord,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(value)
  return (
    keys.length >= required.length &&
    keys.length <= required.length + optional.length &&
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  )
}

function normalizedString(
  value: unknown,
  maxChars: number,
): { ok: true; value: string } | { ok: false; code: 'invalid-verdict' } {
  if (typeof value !== 'string') return { ok: false, code: 'invalid-verdict' }
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > maxChars) return { ok: false, code: 'invalid-verdict' }
  return { ok: true, value: trimmed }
}

function parseStringArray(
  value: unknown,
  maxItems: number,
  maxItemChars: number,
): { ok: true; value: string[] } | { ok: false; code: 'invalid-verdict' } {
  if (!Array.isArray(value) || value.length > maxItems) return { ok: false, code: 'invalid-verdict' }
  const output: string[] = []
  for (const item of value) {
    const parsed = normalizedString(item, maxItemChars)
    if (!parsed.ok) return parsed
    output.push(parsed.value)
  }
  return { ok: true, value: output }
}

function parseIssue(
  value: unknown,
): { ok: true; value: VerificationIssue } | { ok: false; code: 'invalid-verdict' } {
  if (!isRecord(value) || !exactKeys(value, ISSUE_KEYS)) return { ok: false, code: 'invalid-verdict' }
  const type = value['type']
  if (typeof type !== 'string' || !(ISSUE_TYPES as readonly string[]).includes(type)) {
    return { ok: false, code: 'invalid-verdict' }
  }
  const requirement = normalizedString(value['requirement'], MAX_ISSUE_TEXT_CHARS)
  if (!requirement.ok) return requirement
  const finding = normalizedString(value['finding'], MAX_ISSUE_TEXT_CHARS)
  if (!finding.ok) return finding
  const suggestion = normalizedString(value['suggestion'], MAX_ISSUE_TEXT_CHARS)
  if (!suggestion.ok) return suggestion
  return {
    ok: true,
    value: {
      type: type as IssueType,
      requirement: requirement.value,
      finding: finding.value,
      suggestion: suggestion.value,
    },
  }
}

function parseClarification(
  value: unknown,
): { ok: true; value: Clarification } | { ok: false; code: 'invalid-verdict' } {
  if (!isRecord(value) || !exactKeys(value, CLARIFICATION_REQUIRED_KEYS, CLARIFICATION_OPTIONAL_KEYS)) {
    return { ok: false, code: 'invalid-verdict' }
  }
  const question = normalizedString(value['question'], MAX_CLARIFICATION_TEXT_CHARS)
  if (!question.ok) return question
  const reason = normalizedString(value['reason'], MAX_CLARIFICATION_TEXT_CHARS)
  if (!reason.ok) return reason
  const options = parseStringArray(
    value['options'],
    MAX_CLARIFICATION_OPTIONS,
    MAX_CLARIFICATION_OPTION_CHARS,
  )
  if (!options.ok) return options
  const result: Clarification = {
    question: question.value,
    reason: reason.value,
    options: options.value,
  }
  if (Object.hasOwn(value, 'recommendation') && value['recommendation'] !== undefined) {
    const recommendation = normalizedString(value['recommendation'], MAX_CLARIFICATION_TEXT_CHARS)
    if (!recommendation.ok) return recommendation
    result.recommendation = recommendation.value
  }
  return { ok: true, value: result }
}

/** Validate the closed five-field protocol and all cross-field invariants. */
export function parseVerificationResult(rawText: string): VerdictParseResult {
  const text = rawText.trim()
  if (text.length === 0 || text.length > MAX_REVIEW_OUTPUT_CHARS) {
    return { ok: false, code: 'invalid-json' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, code: 'invalid-json' }
  }
  if (!isRecord(parsed)) return { ok: false, code: 'invalid-verdict' }
  if (!exactKeys(parsed, RESULT_KEYS)) return { ok: false, code: 'invalid-verdict' }
  if (countTopLevelMembers(text) !== Object.keys(parsed).length) {
    return { ok: false, code: 'invalid-verdict' }
  }

  const verdictKind = parsed['verdict']
  if (typeof verdictKind !== 'string' || !(VERDICT_KINDS as readonly string[]).includes(verdictKind)) {
    return { ok: false, code: 'invalid-verdict' }
  }
  const summary = normalizedString(parsed['summary'], MAX_SUMMARY_CHARS)
  if (!summary.ok) return summary
  const evidence = parseStringArray(parsed['evidence'], MAX_EVIDENCE_ITEMS, MAX_EVIDENCE_ITEM_CHARS)
  if (!evidence.ok) return evidence

  if (!Array.isArray(parsed['issues']) || parsed['issues'].length > MAX_ISSUES) {
    return { ok: false, code: 'invalid-verdict' }
  }
  const issues: VerificationIssue[] = []
  for (const rawIssue of parsed['issues']) {
    const issue = parseIssue(rawIssue)
    if (!issue.ok) return issue
    issues.push(issue.value)
  }

  if (!Array.isArray(parsed['clarifications']) || parsed['clarifications'].length > MAX_CLARIFICATIONS) {
    return { ok: false, code: 'invalid-verdict' }
  }
  const clarifications: Clarification[] = []
  for (const rawClarification of parsed['clarifications']) {
    const clarification = parseClarification(rawClarification)
    if (!clarification.ok) return clarification
    clarifications.push(clarification.value)
  }

  const kind = verdictKind as VerdictKind
  if (kind === 'PASS') {
    if (issues.length !== 0 || clarifications.length !== 0) return { ok: false, code: 'invalid-verdict' }
  } else if (kind === 'INCOMPLETE') {
    if (
      clarifications.length !== 0 ||
      issues.length === 0 ||
      !issues.some((issue) => issue.type === 'missing' || issue.type === 'incorrect')
    ) {
      return { ok: false, code: 'invalid-verdict' }
    }
  } else if (kind === 'UNVERIFIED') {
    if (
      clarifications.length !== 0 ||
      issues.length === 0 ||
      issues.some((issue) => issue.type !== 'unverified')
    ) {
      return { ok: false, code: 'invalid-verdict' }
    }
  } else if (kind === 'NEEDS_CLARIFICATION') {
    if (issues.length !== 0 || clarifications.length === 0) return { ok: false, code: 'invalid-verdict' }
  } else if (kind === 'BLOCKED') {
    if (
      clarifications.length !== 0 ||
      issues.length === 0 ||
      issues.some((issue) => issue.type !== 'blocked')
    ) {
      return { ok: false, code: 'invalid-verdict' }
    }
  }

  return {
    ok: true,
    verdict: {
      verdict: kind,
      summary: summary.value,
      evidence: evidence.value,
      issues,
      clarifications,
    },
  }
}

/** Backwards-compatible name; the new protocol has no evidence-id parameter. */
export function parseVerdict(rawText: string): VerdictParseResult {
  return parseVerificationResult(rawText)
}

function gateIssue(
  snapshot: EvidenceSnapshot,
  type: 'unverified' | 'incorrect',
  summary: string,
  requirement: string,
  finding: string,
  suggestion: string,
): VerificationResult {
  void snapshot
  return {
    verdict: type === 'incorrect' ? 'INCOMPLETE' : 'UNVERIFIED',
    summary,
    evidence: [],
    issues: [{ type, requirement, finding, suggestion }],
    clarifications: [],
  }
}

/**
 * Deterministic backstop for requested tests: a model's PASS never stands when
 * no passing test record follows the latest recognised change. A recorded test
 * failure is an explicit problem (INCOMPLETE); absent or unusable evidence is
 * UNVERIFIED and must be verified first. The model's original evidence is
 * intentionally not copied into this synthesized result because it was used to
 * support the rejected PASS rather than the remaining gap.
 */
export function enforceTestGate(verdict: VerificationResult, snapshot: EvidenceSnapshot): VerificationResult {
  if (verdict.verdict !== 'PASS' || !snapshot.gate.required || snapshot.gate.satisfied) return verdict
  const zh = snapshot.language === 'zh'
  if (snapshot.gate.latestTestOutcome === 'failed') {
    return gateIssue(
      snapshot,
      'incorrect',
      zh ? '测试记录显示最新修改后的测试仍失败。' : 'The latest test record after the latest change failed.',
      zh
        ? '修复测试失败，并在最新修改后重新验证。'
        : 'Fix the failing tests and verify again after the latest change.',
      zh ? '最新修改之后的测试记录显示失败。' : 'The test record after the latest change reports failure.',
      zh
        ? '修复失败原因，在最新修改后重新运行相关测试并确认通过。'
        : 'Fix the cause, rerun the relevant tests after the latest change, and confirm they pass.',
    )
  }
  return gateIssue(
    snapshot,
    'unverified',
    zh ? '缺少最新修改之后的测试通过记录。' : 'No passing test record exists after the latest change.',
    zh ? '用户要求运行测试并确认通过。' : 'The user requested relevant tests and a passing result.',
    zh
      ? '缺少最新修改之后、可采信的测试通过记录。'
      : 'There is no trustworthy passing test record after the latest change.',
    zh
      ? '先运行相关测试并确认通过；只有发现实际问题时才修改代码。'
      : 'Run the relevant tests first and confirm they pass; modify code only if they reveal a real problem.',
  )
}
