/**
 * Deterministic rendering for the two protocol boundaries:
 * validation lets the verifier result reach the plugin, while the main Agent
 * only ever receives the compact plugin-owned feedback template below.
 */

import type {
  Clarification,
  Language,
  ReviewErrorCode,
  VerificationIssue,
  VerificationResult,
} from './types.js'

export const VERIFICATION_TAG_OPEN = '<fortisloop-verification>'
export const VERIFICATION_TAG_CLOSE = '</fortisloop-verification>'
export const MAX_FEEDBACK_MESSAGE_CHARS = 12_000
export const MAX_PUBLIC_DETAIL_CHARS = 600

// biome-ignore lint/suspicious/noControlCharactersInRegex: sanitizing untrusted protocol text must strip control and bidi formatting characters
const CONTROL_AND_FORMAT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g

/**
 * Turn an already validated dynamic value into one inert single-line fragment.
 * Newlines and control characters cannot create forged `Status:` lines; angle
 * brackets are replaced so no value can close the outer message tag.
 */
export function sanitizeDynamicText(value: string): string {
  return value
    .replace(CONTROL_AND_FORMAT, ' ')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Stable comparison key for a clarification question. */
export function clarificationKey(value: Pick<Clarification, 'question'>): string {
  return sanitizeDynamicText(value.question).toLowerCase()
}

export function dedupeIssues(issues: readonly VerificationIssue[]): VerificationIssue[] {
  const seen = new Set<string>()
  const output: VerificationIssue[] = []
  for (const issue of issues) {
    const key = [issue.type, sanitizeDynamicText(issue.requirement), sanitizeDynamicText(issue.finding)].join(
      '\u0000',
    )
    if (seen.has(key)) continue
    seen.add(key)
    output.push(issue)
  }
  return output
}

export function dedupeClarifications(clarifications: readonly Clarification[]): Clarification[] {
  const seen = new Set<string>()
  const output: Clarification[] = []
  for (const clarification of clarifications) {
    const key = clarificationKey(clarification)
    if (seen.has(key)) continue
    seen.add(key)
    output.push(clarification)
  }
  return output
}

export type FeedbackLanguage = Language

export function isFeedbackVerdict(verdict: VerificationResult['verdict']): boolean {
  return verdict === 'INCOMPLETE' || verdict === 'UNVERIFIED' || verdict === 'NEEDS_CLARIFICATION'
}

/**
 * Render the plugin-owned message appended to the main Agent only for the
 * three actionable verdicts. PASS and BLOCKED deliberately produce no message.
 */
export function formatVerificationFeedback(
  result: VerificationResult,
  attempt: number,
  total: number,
  language: FeedbackLanguage,
): string | null {
  if (!isFeedbackVerdict(result.verdict)) return null
  const zh = language === 'zh'
  const lines = [VERIFICATION_TAG_OPEN, `Status: ${result.verdict}`, `Attempt: ${attempt}/${total}`, '']

  if (result.verdict === 'NEEDS_CLARIFICATION') {
    const clarifications = dedupeClarifications(result.clarifications)
    clarifications.forEach((clarification, index) => {
      lines.push(`${index + 1}. Question: ${sanitizeDynamicText(clarification.question)}`)
      lines.push(`   Reason: ${sanitizeDynamicText(clarification.reason)}`)
      if (clarification.options.length > 0) {
        lines.push('   Options:')
        for (const option of clarification.options) lines.push(`   - ${sanitizeDynamicText(option)}`)
      }
      if (clarification.recommendation !== undefined && clarification.recommendation.length > 0) {
        lines.push(`   Recommendation: ${sanitizeDynamicText(clarification.recommendation)}`)
      }
      if (index < clarifications.length - 1) lines.push('')
    })
    lines.push('')
    lines.push(
      zh
        ? '请用用户的语言一次问清尚未回答的关键问题，然后等待回答。不要代替用户选择，也不要继续依赖该决定的操作。'
        : 'Ask the user the unanswered key questions once, in the user’s language, then wait for an answer. Do not decide on the user’s behalf or continue work that depends on that decision.',
    )
  } else {
    const issues = dedupeIssues(result.issues)
    issues.forEach((issue, index) => {
      lines.push(`${index + 1}. Requirement: ${sanitizeDynamicText(issue.requirement)}`)
      if (issue.type === 'unverified' || result.verdict === 'UNVERIFIED') {
        lines.push(`   Missing evidence: ${sanitizeDynamicText(issue.finding)}`)
      } else {
        lines.push(`   Finding: ${sanitizeDynamicText(issue.finding)}`)
      }
      lines.push(`   Suggested action: ${sanitizeDynamicText(issue.suggestion)}`)
      if (index < issues.length - 1) lines.push('')
    })
    lines.push('')
    if (result.verdict === 'UNVERIFIED') {
      lines.push(
        zh
          ? '先验证现有实现，只有发现实际问题时才修改代码；只补需求真正缺少的证据。'
          : 'Verify the existing implementation first and modify code only if verification reveals a real problem; supply only the evidence the requirement actually needs.',
      )
    } else {
      lines.push(
        zh
          ? '请只处理上述未解决的需求，保留已完成的工作并验证修复。'
          : 'Address only the unresolved requirements above, preserve work that is already complete, and verify the fix.',
      )
    }
    lines.push(
      zh
        ? '返工仅限未满足的需求或缺失的证据，不要仅为证明索取文件、报告或权限，也不要重写聊天、重复已有回答、查看内部日志、提权或做无关操作，原始需求明确要求的除外。'
        : 'Rework only the unmet requirement or missing evidence: no proof-only requests for files, reports or permissions, chat rewrites, repeated answers, internal-log access, privilege escalation, or unrelated work unless the original request requires it.',
    )
  }

  lines.push(VERIFICATION_TAG_CLOSE)
  const message = lines.join('\n')
  if (message.length > MAX_FEEDBACK_MESSAGE_CHARS) {
    throw new Error('fortisloop: verification feedback exceeds the message length limit')
  }
  return message
}

function clipDetail(value: string): string {
  if (value.length <= MAX_PUBLIC_DETAIL_CHARS) return value
  return `${value.slice(0, MAX_PUBLIC_DETAIL_CHARS - 1).trimEnd()}…`
}

/**
 * A concise user-facing detail for the status row and status route. It uses
 * only validated human-readable values, never raw model output or protocol JSON.
 */
export function publicDetailForResult(result: VerificationResult, language: FeedbackLanguage): string {
  const zh = language === 'zh'
  const summary = sanitizeDynamicText(result.summary)
  if (result.verdict === 'PASS') return clipDetail(summary)
  if (result.verdict === 'NEEDS_CLARIFICATION') {
    const questions = result.clarifications
      .map((item) => sanitizeDynamicText(item.question))
      .join(zh ? '；' : '; ')
    return clipDetail(questions.length > 0 ? `${summary} — ${questions}` : summary)
  }
  if (result.verdict === 'BLOCKED') {
    const blockers = result.issues.map((issue) => {
      const requirement = sanitizeDynamicText(issue.requirement)
      const finding = sanitizeDynamicText(issue.finding)
      const unblock = sanitizeDynamicText(issue.suggestion)
      return zh
        ? `${requirement}: ${finding}（解除条件：${unblock}）`
        : `${requirement}: ${finding} (unblock condition: ${unblock})`
    })
    return clipDetail(blockers.length > 0 ? `${summary} — ${blockers.join(zh ? '；' : '; ')}` : summary)
  }
  const findings = result.issues
    .map((issue) => `${sanitizeDynamicText(issue.requirement)}: ${sanitizeDynamicText(issue.finding)}`)
    .join(zh ? '；' : '; ')
  return clipDetail(findings.length > 0 ? `${summary} — ${findings}` : summary)
}

const ERROR_DETAILS: Record<Language, Record<ReviewErrorCode, string>> = {
  en: {
    'request-failed':
      'Independent verification did not complete: request failed; the original turn continued.',
    'truncated-output':
      'Independent verification did not complete: the verifier subagent ended with max-tokens (output budget exhausted).',
    'invalid-json': 'Independent verification did not complete: the response was not valid JSON.',
    'invalid-verdict':
      'Independent verification did not complete: the response did not match the required schema.',
    'stage-inconsistent':
      'Independent verification did not complete: the pending-action deferral could not be reconciled. This is not approval; unchanged evidence will not be retried.',
    'invalid-stream': 'Independent verification did not complete: the response stream was interrupted.',
    'steer-failed': 'Independent verification did not complete: the feedback could not be delivered.',
  },
  zh: {
    'request-failed': '独立验收未完成：请求失败，原流程继续。',
    'truncated-output': '独立验收未完成：验收子 Agent 以 max-tokens 结束（输出预算耗尽）。',
    'invalid-json': '独立验收未完成：响应不是有效 JSON。',
    'invalid-verdict': '独立验收未完成：响应不符合规定的结构。',
    'stage-inconsistent':
      '独立验收未完成：待执行操作的延后结论无法协调。此结果不是批准；证据不变时不会重试。',
    'invalid-stream': '独立验收未完成：响应流中断。',
    'steer-failed': '独立验收未完成：反馈消息未能送达主 Agent。',
  },
}

/** Fixed, non-sensitive text for the plugin-side ERROR state. */
export function publicDetailForError(code: ReviewErrorCode, language: FeedbackLanguage): string {
  return ERROR_DETAILS[language][code]
}

const ACTIVE_REVIEW_ENDED_DETAILS: Record<Language, string> = {
  en: 'The verification ended before a verdict; the reviewed work is not approved. Submit it again for a fresh verification.',
  zh: '本次主动验收在给出结论前结束，已核查的内容未获通过。请重新发起验收以取得新的结论。',
}

/**
 * Fixed detail for an active verify_task review that was cancelled, invalidated
 * or ended without a usable verdict. It never contains model output, tool
 * arguments or task content, and it never reads as an approval.
 */
export function publicDetailForActiveReviewEnded(language: FeedbackLanguage): string {
  return ACTIVE_REVIEW_ENDED_DETAILS[language]
}

/** @deprecated Use publicDetailForActiveReviewEnded; kept for older call sites. */
export function publicDetailForActionReviewEnded(language: FeedbackLanguage): string {
  return publicDetailForActiveReviewEnded(language)
}
