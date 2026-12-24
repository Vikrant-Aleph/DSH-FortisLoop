/**
 * Strict parsing of the verifier's four-field JSON result and the
 * deterministic evidence policy that runs after model judgement.
 */

import { safeOneLine, truncateMiddle } from './text.js'
import type { EvidenceSnapshot, UnverifiedCode, Verdict, VerdictKind } from './types.js'

export const MAX_REASON_CHARS = 600
export const MAX_MISSING_ITEMS = 6
export const MAX_MISSING_ITEM_CHARS = 240
export const MAX_EVIDENCE_IDS = 24
export const MAX_REVIEW_OUTPUT_CHARS = 16_000
export const MAX_STATUS_DETAIL_CHARS = 200

export type VerdictParseFailure = Extract<
  UnverifiedCode,
  'invalid-json' | 'invalid-verdict' | 'invalid-references'
>

export type VerdictParseResult = { ok: true; verdict: Verdict } | { ok: false; code: VerdictParseFailure }

const VERDICT_KEYS = ['evidenceIds', 'missing', 'reason', 'verdict'] as const
const VERDICT_KINDS: readonly VerdictKind[] = ['pass', 'revise', 'blocked']

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Count `key: value` members at JSON nesting depth one while ignoring string
 * contents. JSON.parse silently keeps only the last duplicate key, so this
 * comparison makes a repeated key visible to strict validation.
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
      continue
    }
    if (char === '{' || char === '[') depth += 1
    else if (char === '}' || char === ']') depth -= 1
    else if (char === ':' && depth === 1) count += 1
  }
  return count
}

function parseStringList(
  value: unknown,
): { ok: true; items: string[] } | { ok: false; code: VerdictParseFailure } {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    return { ok: false, code: 'invalid-verdict' }
  }
  return { ok: true, items: value as string[] }
}

/**
 * Validate only the closed protocol: one JSON object, exactly four keys, a
 * known verdict, bounded text fields, unique real evidence ids, and the
 * verdict-specific missing/evidence invariants.
 */
export function parseVerdict(rawText: string, validEvidenceIds: ReadonlySet<string>): VerdictParseResult {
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
  const keys = Object.keys(parsed)
  if (
    keys.length !== VERDICT_KEYS.length ||
    VERDICT_KEYS.some((key) => !Object.hasOwn(parsed, key)) ||
    countTopLevelMembers(text) !== keys.length
  ) {
    return { ok: false, code: 'invalid-verdict' }
  }

  const verdictKind = parsed['verdict']
  if (typeof verdictKind !== 'string' || !(VERDICT_KINDS as readonly string[]).includes(verdictKind)) {
    return { ok: false, code: 'invalid-verdict' }
  }
  const reasonRaw = parsed['reason']
  if (typeof reasonRaw !== 'string') return { ok: false, code: 'invalid-verdict' }
  const reason = truncateMiddle(safeOneLine(reasonRaw), MAX_REASON_CHARS)
  if (reason.length === 0) return { ok: false, code: 'invalid-verdict' }

  const evidenceParsed = parseStringList(parsed['evidenceIds'])
  if (!evidenceParsed.ok) return evidenceParsed
  if (evidenceParsed.items.length > MAX_EVIDENCE_IDS) return { ok: false, code: 'invalid-verdict' }
  if (new Set(evidenceParsed.items).size !== evidenceParsed.items.length) {
    return { ok: false, code: 'invalid-verdict' }
  }
  if (evidenceParsed.items.some((id) => !validEvidenceIds.has(id))) {
    return { ok: false, code: 'invalid-references' }
  }

  const missingParsed = parseStringList(parsed['missing'])
  if (!missingParsed.ok) return missingParsed
  if (missingParsed.items.length > MAX_MISSING_ITEMS) return { ok: false, code: 'invalid-verdict' }
  const missing: string[] = []
  for (const rawItem of missingParsed.items) {
    const item = truncateMiddle(safeOneLine(rawItem), MAX_MISSING_ITEM_CHARS)
    if (item.length === 0) return { ok: false, code: 'invalid-verdict' }
    missing.push(item)
  }

  const kind = verdictKind as VerdictKind
  if (kind === 'pass') {
    if (missing.length !== 0 || evidenceParsed.items.length === 0) {
      return { ok: false, code: 'invalid-verdict' }
    }
  } else if (kind === 'revise' && missing.length === 0) {
    return { ok: false, code: 'invalid-verdict' }
  }

  return {
    ok: true,
    verdict: {
      verdict: kind,
      reason,
      evidenceIds: [...evidenceParsed.items],
      missing,
    },
  }
}

/**
 * Deterministic backstop for the test rule: a `pass` never stands when the
 * user asked for tests and the latest recognised change has no later passing
 * test record. The model's unsupported pass becomes one concrete revise gap.
 */
export function enforceTestGate(verdict: Verdict, snapshot: EvidenceSnapshot): Verdict {
  if (verdict.verdict !== 'pass' || !snapshot.gate.required || snapshot.gate.satisfied) return verdict
  const zh = snapshot.language === 'zh'
  return {
    verdict: 'revise',
    reason: zh
      ? '要求测试通过，但最新修改之后没有可采信的测试通过记录。'
      : 'Tests were requested, but there is no passing test record after the latest change.',
    evidenceIds: [...verdict.evidenceIds],
    missing: [
      zh
        ? '在最新修改之后运行相关测试，并保留测试通过的结果。'
        : 'Run the relevant tests after the latest change and record a passing result.',
    ],
  }
}

/** Indicator used by the in-reply status row when a pass is recorded. */
export function testSummaryForPass(snapshot: EvidenceSnapshot): 'verified' | 'not-required' {
  return snapshot.gate.required && snapshot.gate.satisfied ? 'verified' : 'not-required'
}

/**
 * A concise reason for the visible status row and log: the missing gaps for
 * a revise, otherwise the verifier's short reason. Already redacted and
 * one-lined by `parseVerdict`; re-clipped here so a blocked reason stays short.
 */
export function verdictDetail(verdict: Verdict): string {
  const text = verdict.verdict === 'revise' ? verdict.missing.join(' ') : verdict.reason
  return truncateMiddle(safeOneLine(text), MAX_STATUS_DETAIL_CHARS)
}
